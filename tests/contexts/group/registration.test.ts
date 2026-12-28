import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { groupRequest } from "../../../routes/api/_group.ts";
import { groupAccess, groupRegistration, readRegistrationCookie, registrationAuth } from "../../../src/contexts/group/index.ts";
import type { GroupDatabase, GroupStatement, RegistrationSession } from "../../../src/contexts/group/index.ts";
import { newUuid7 } from "../../../src/contexts/group/registration-secrets.ts";

const migrations = "db/migrations";
const hour = 60 * 60_000;
const week = 7 * 24 * hour;
const start = Date.UTC(2027, 0, 1);
const secrets = { auth: "fixture-auth", invite: "fixture-invite", setup: "fixture-setup" };
let sqlite: DatabaseSync;
let sendSqlite: DatabaseSync;
let db: GroupDatabase;
let sendDb: GroupDatabase;
let now: number;
let service: ReturnType<typeof groupRegistration>;
type DiscardRegistration = Parameters<typeof groupRegistration>[0]["discardRegistration"];
let discardRegistration: ReturnType<typeof vi.fn<DiscardRegistration>>;

function database(sqlite: DatabaseSync): GroupDatabase {
  class Statement implements GroupStatement {
    constructor(readonly sql: string, readonly values: (string | number | null)[] = []) {}
    bind(...values: (string | number | null)[]): Statement { return new Statement(this.sql, values); }
    async first<T>(): Promise<T | null> {
      return (sqlite.prepare(this.sql).get(...this.values) as T | undefined) ?? null;
    }
    async all<T>(): Promise<{ results: T[] }> { return this.execute<T>(); }
    execute<T>(): { results: T[] } {
      return { results: sqlite.prepare(this.sql).all(...this.values) as T[] };
    }
  }
  return {
    prepare: (sql) => new Statement(sql),
    async batch<T>(statements: GroupStatement[]) {
      sqlite.exec("BEGIN");
      try {
        const results = statements.map((stmt) => (stmt as Statement).execute<T>());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

beforeEach(() => {
  sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(migrations).filter((file) => file.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(join(migrations, file), "utf8"));
  }
  db = database(sqlite);
  sendSqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(migrations, "send-log")).filter((file) => file.endsWith(".sql")).sort()) {
    sendSqlite.exec(readFileSync(join(migrations, "send-log", file), "utf8"));
  }
  sendDb = database(sendSqlite);
  now = start;
  discardRegistration = vi.fn<DiscardRegistration>().mockResolvedValue(undefined);
  service = groupRegistration({ db, secrets, now: () => now, discardRegistration });
});

afterEach(() => { sqlite.close(); sendSqlite.close(); });

async function registration(ticket: string | null, authUserId: string) {
  const proof = await service.verifyTicket(ticket);
  if (!proof) throw new Error("fixture ticket missing");
  return { authSessionId: `session-${authUserId}`, authUserId, registrationTicketId: proof.ticketId, recoveryId: null };
}

async function persistedRegistration(ticket: string | null, authUserId: string) {
  const session = await registration(ticket, authUserId);
  sqlite.prepare(`INSERT INTO auth_user (id, name, email, emailVerified, createdAt, updatedAt, ticketId)
    VALUES (?, 'Fixture', ?, 0, ?, ?, ?)`).run(authUserId, `${authUserId}@example.invalid`, now, now, session.registrationTicketId);
  sqlite.prepare(`INSERT INTO auth_passkey (id, userId, publicKey, credentialID, counter, deviceType, backedUp)
    VALUES (?, ?, 'public', ?, 0, 'singleDevice', 0)`).run(`key-${authUserId}`, authUserId, `credential-${authUserId}`);
  sqlite.prepare(`INSERT INTO auth_session (id, userId, token, expiresAt, createdAt, updatedAt, registrationTicketId)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(session.authSessionId, authUserId, `fixture-${authUserId}`, now + week, now, now,
    session.registrationTicketId);
  return session;
}

async function owner() {
  const setup = await service.verifySetup({ passphrase: secrets.setup });
  const session = await persistedRegistration(setup.ticket, "owner");
  return service.completeSetup(session, setup.ticket, { groupId: newUuid7(now), groupName: "Band", displayName: "Owner" });
}

async function invite(groupId: string, maxUses = 1) {
  return service.issueInvite("owner", groupId, { id: newUuid7(now), expiresInDays: 7, maxUses });
}

function count(table: string) {
  return sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n;
}

describe("A01 registration entrance and session boundaries", () => {
  it("validates a signed ticket independently of the final request and binds that request to its registration session", async () => {
    const { ticket } = await service.verifySetup({ passphrase: secrets.setup });
    const session = await registration(ticket, "owner");
    const input = { groupId: newUuid7(now), groupName: "Band", displayName: "Owner" };
    expect(await service.verifyTicket(ticket)).toMatchObject({ entrance: { kind: "setup" }, expiresAt: start + 600_000 });
    expect(await service.verifyTicket(ticket?.replace(/.$/u, (suffix) => suffix === "a" ? "b" : "a") ?? null)).toBeNull();
    expect(await service.verifyTicket(null)).toBeNull();
    await expect(service.completeSetup(null, ticket, input)).rejects.toMatchObject({ code: "unauthenticated" });
    await expect(service.completeSetup({ ...session, registrationTicketId: null }, ticket, input))
      .rejects.toMatchObject({ code: "forbidden" });
    now += 600_000;
    expect(await service.verifyTicket(ticket)).toBeNull();
    await expect(service.completeSetup(session, ticket, input)).rejects.toMatchObject({ code: "forbidden" });
    expect(count("groups_users")).toBe(0);
  });

  it("distinguishes absent, unregistered and withdrawing sessions", async () => {
    const access = groupAccess(db);
    await expect(access.requireUser(null)).rejects.toMatchObject({ code: "unauthenticated" });
    await expect(access.requireUser("unknown")).rejects.toMatchObject({ code: "not_registered" });
    await owner();
    expect(await access.requireUser("owner")).toMatchObject({ status: "active" });
    sqlite.exec("UPDATE groups_users SET status = 'withdrawing'");
    await expect(access.requireUser("owner")).rejects.toMatchObject({ code: "account_closing" });
  });
});

describe("A02 invitation issuance and visibility", () => {
  it("validates expiry and count bounds, and stores only the invite hash", async () => {
    const { groupId } = await owner();
    const input = { id: newUuid7(now), expiresInDays: 1, maxUses: 1 };
    for (const invalid of [
      { expiresInDays: 0 }, { expiresInDays: 8 }, { expiresInDays: 1.5 }, { expiresInDays: "1" },
      { maxUses: 0 }, { maxUses: 11 }, { maxUses: "1" }, { extra: "unknown" },
    ]) {
      await expect(service.issueInvite("owner", groupId, { ...input, ...invalid }))
        .rejects.toMatchObject({ code: "invalid_input" });
    }
    const first = await service.issueInvite("owner", groupId, input);
    expect(first.status).toBe(201);
    now++;
    expect(await service.issueInvite("owner", groupId, input)).toEqual({ ...first, status: 200 });
    await expect(service.issueInvite("owner", groupId, { ...input, maxUses: 2 })).rejects.toMatchObject({ code: "id_conflict" });
    const stored = sqlite.prepare("SELECT * FROM groups_invite_links").get();
    expect(stored?.token_hash).toHaveLength(64);
    expect(Object.values(stored ?? {})).not.toContain(first.token);
    expect(await service.readInvite(first.token, null)).toMatchObject({ usable: true, registered: false, ticket: expect.any(String) });
    now = start + 24 * hour;
    await expect(service.readInvite(first.token, null)).rejects.toMatchObject({ code: "invite_unusable" });
    const another = await invite(groupId, 10);
    sqlite.exec("UPDATE groups_invite_links SET revoked_at = 1");
    await expect(service.readInvite(another.token, null)).rejects.toMatchObject({ code: "invite_unusable" });
    await expect(service.readInvite("missing", null)).rejects.toMatchObject({ code: "invite_unusable" });
    expect(count("groups_invite_links")).toBe(2);
  });

  it("keeps existing links usable without guessing their original duration", async () => {
    const { groupId } = await owner();
    const input = { id: newUuid7(now), expiresInDays: 1, maxUses: 1 };
    const { token } = await service.issueInvite("owner", groupId, input);
    const originalExpiry = now + hour;
    sqlite.prepare("UPDATE groups_invite_links SET expires_in_days = NULL, expires_at = ? WHERE id = ?")
      .run(originalExpiry, input.id);
    await expect(service.issueInvite("owner", groupId, input)).rejects.toMatchObject({ code: "id_conflict" });
    expect(await service.readInvite(token, null)).toMatchObject({ usable: true });
    now = originalExpiry;
    await expect(service.readInvite(token, null)).rejects.toMatchObject({ code: "invite_unusable" });
  });

  it("restricts reads to members and issuance to shared-group owners", async () => {
    const { groupId } = await owner();
    const { token } = await invite(groupId);
    const { ticket } = await service.readInvite(token, null);
    await service.acceptInvite(token, await persistedRegistration(ticket, "member"), ticket, { displayName: "Member" });
    const access = groupAccess(db);
    expect((await access.me("owner")).canIssueRecoveryLinks).toBe(true);
    expect((await access.me("member")).canIssueRecoveryLinks).toBe(false);
    const { actor, group } = await access.requireGroup("member", groupId);
    expect(group.isOwner).toBe(false);
    const personal = sqlite.prepare("SELECT id FROM groups_groups WHERE kind = 'personal' AND owner_user_id = ?").get(actor.id);
    const input = { id: newUuid7(now), expiresInDays: 7, maxUses: 10 };
    await expect(service.issueInvite("member", groupId, input)).rejects.toMatchObject({ code: "forbidden" });
    await expect(service.issueInvite("member", String(personal?.id), input)).rejects.toMatchObject({ code: "forbidden" });
    await expect(access.requireGroup("owner", String(personal?.id))).rejects.toMatchObject({ code: "not_found" });
    await expect(access.requireGroup("owner", newUuid7(now))).rejects.toMatchObject({ code: "not_found" });
    sqlite.prepare("UPDATE groups_groups SET status = 'disbanding' WHERE id = ?").run(groupId);
    expect((await access.requireGroup("owner", groupId)).group.status).toBe("disbanding");
    await expect(db.batch([access.membershipGuard(actor.id, groupId)])).rejects.toThrow(/write_guard/u);
  });
});

describe("A03 atomic invitation acceptance", () => {
  it("discards the bound registration if its invite was removed, but not on an unrelated token", async () => {
    const { groupId } = await owner();
    const link = await invite(groupId);
    const entry = await service.readInvite(link.token, null);
    const session = await registration(entry.ticket, "pending");
    sqlite.prepare("DELETE FROM groups_invite_links").run();

    await expect(service.acceptInvite("not-the-link", session, entry.ticket, { displayName: "Pending" }))
      .rejects.toMatchObject({ code: "invite_unusable" });
    await expect(service.acceptInvite(link.token, { ...session, registrationTicketId: null }, entry.ticket,
      { displayName: "Pending" })).rejects.toMatchObject({ code: "invite_unusable" });
    expect(discardRegistration).not.toHaveBeenCalled();

    await expect(service.acceptInvite(link.token, session, entry.ticket, { displayName: "Pending" }))
      .rejects.toMatchObject({ code: "invite_unusable" });
    expect(discardRegistration).toHaveBeenCalledExactlyOnceWith(session);
    expect(count("groups_users")).toBe(1);
  });

  it("lets only one of two new members claim the last place and discards only the losing registration", async () => {
    const { groupId } = await owner();
    const { token } = await invite(groupId);
    const first = await service.readInvite(token, null);
    const second = await service.readInvite(token, null);
    const sessions = await Promise.all([persistedRegistration(first.ticket, "one"), persistedRegistration(second.ticket, "two")]);
    const results = await Promise.allSettled([
      service.acceptInvite(token, sessions[0], first.ticket, { displayName: "One" }),
      service.acceptInvite(token, sessions[1], second.ticket, { displayName: "Two" }),
    ]);
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(results.find(({ status }) => status === "rejected")).toMatchObject({ reason: { code: "invite_unusable" } });
    const loser = sessions[results.findIndex(({ status }) => status === "rejected")];
    const winner = sessions[results.findIndex(({ status }) => status === "fulfilled")];
    expect(discardRegistration).toHaveBeenCalledExactlyOnceWith(loser);
    expect(await service.acceptInvite(token, winner, null, {})).toEqual({ groupId });
    expect(count("groups_users")).toBe(2);
    expect(count("groups_groups")).toBe(3);
    expect(count("groups_members")).toBe(4);
    expect(sqlite.prepare("SELECT used_count FROM groups_invite_links").get()?.used_count).toBe(1);
    expect(count("write_guards")).toBe(0);
  });

  it("does not consume an invite if restart deletes the provisional credentials before the accept batch", async () => {
    const { groupId } = await owner();
    const first = await invite(groupId);
    const second = await invite(groupId);
    const entry = await service.readInvite(first.token, null);
    const pending = await persistedRegistration(entry.ticket, "pending");
    const discard = registrationAuth(db, sendDb).discard;
    const restart = groupRegistration({ db, secrets, now: () => now, discardRegistration: discard });
    const accept = groupRegistration({
      db: {
        ...db,
        async batch<T>(statements: GroupStatement[]) {
          await restart.restartInvite(second.token, pending, entry.ticket);
          return db.batch<T>(statements);
        },
      },
      secrets, now: () => now, discardRegistration: discard,
    });
    await expect(accept.acceptInvite(first.token, pending, entry.ticket, { displayName: "Pending" }))
      .rejects.toMatchObject({ code: "invite_unusable" });
    expect(count("groups_users")).toBe(1);
    expect(count("groups_groups")).toBe(2);
    expect(count("groups_members")).toBe(2);
    expect(count("write_guards")).toBe(0);
    expect(sqlite.prepare("SELECT sum(used_count) AS n FROM groups_invite_links").get()?.n).toBe(0);
  });

  it("rejects a ticket for another invite, then joins an already registered user without a ticket or name", async () => {
    const { groupId, userId } = await owner();
    const first = await invite(groupId);
    const second = await invite(groupId);
    const { ticket } = await service.readInvite(first.token, null);
    const session = await persistedRegistration(ticket, "member");
    await expect(service.acceptInvite(second.token, session, ticket, { displayName: "Member" }))
      .rejects.toMatchObject({ code: "forbidden" });
    await service.acceptInvite(first.token, session, ticket, { displayName: "Member" });
    const newGroup = newUuid7(now);
    sqlite.prepare("INSERT INTO groups_groups VALUES (?, 'Second', ?, 'shared', 'active', ?)").run(newGroup, userId, now);
    sqlite.prepare("INSERT INTO groups_members VALUES (?, ?, ?, 'active')").run(newGroup, userId, now);
    const { token } = await invite(newGroup);
    expect(await service.acceptInvite(token, { ...session, registrationTicketId: null }, null, {})).toEqual({ groupId: newGroup });
    expect(count("groups_users")).toBe(2);
    expect(count("groups_groups")).toBe(4);
    expect(discardRegistration).not.toHaveBeenCalled();
  });
});

describe("A04 first registration", () => {
  it("locks on the fifth miss and resets on a correct attempt at the exact deadline", async () => {
    for (let i = 1; i <= 6; i++) {
      await expect(service.verifySetup({ passphrase: "wrong" }))
        .rejects.toMatchObject({ code: i < 5 ? "forbidden" : "too_many_attempts" });
    }
    now += hour - 1;
    await expect(service.verifySetup({ passphrase: secrets.setup })).rejects.toMatchObject({ code: "too_many_attempts" });
    now++;
    expect(await service.verifySetup({ passphrase: secrets.setup })).toEqual({ ownerExists: false, ticket: expect.any(String) });
    expect(sqlite.prepare("SELECT failed_count, locked_until FROM groups_setup_state").get())
      .toEqual({ failed_count: 0, locked_until: null });
  });

  it("accepts one first owner, even if both callers present the same ticket", async () => {
    const { ticket } = await service.verifySetup({ passphrase: secrets.setup });
    const sessions = await Promise.all([registration(ticket, "one"), registration(ticket, "two")]);
    const groupId = newUuid7(now);
    const results = await Promise.allSettled(sessions.map((session) =>
      service.completeSetup(session, ticket, { groupId, groupName: "Band", displayName: "Owner" })));
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(results.find(({ status }) => status === "rejected")).toMatchObject({ reason: { code: "setup_closed" } });
    expect(discardRegistration).toHaveBeenCalledExactlyOnceWith(sessions[results.findIndex(({ status }) => status === "rejected")]);
    expect(count("groups_users")).toBe(1);
    expect(count("groups_groups")).toBe(2);
    expect(count("groups_members")).toBe(2);
    expect(count("write_guards")).toBe(0);
    const recovery = await service.verifySetup({ passphrase: secrets.setup });
    expect(recovery.ownerExists).toBe(true);
    expect(await service.verifyTicket(recovery.ticket)).toMatchObject({ entrance: { kind: "recovery" } });
  });
});

it("C06 enforces foreign keys and one personal group per user in the generated schema", async () => {
  const { groupId, userId } = await owner();
  expect(() => sqlite.prepare("DELETE FROM groups_users WHERE id = ?").run(userId)).toThrow(/FOREIGN KEY/u);
  expect(() => sqlite.prepare("INSERT INTO groups_groups VALUES (?, 'Duplicate', ?, 'personal', 'active', ?)")
    .run(newUuid7(now), userId, now)).toThrow(/UNIQUE/u);
  await invite(groupId);
  sqlite.prepare("DELETE FROM groups_groups WHERE id = ?").run(groupId);
  expect(count("groups_invite_links")).toBe(0);
  expect(count("groups_members")).toBe(1);
});

it("A01/C06 atomically marks a ticket used and discards only its unclaimed auth credentials", async () => {
  const auth = registrationAuth(db, sendDb);
  const { ticket } = await service.verifySetup({ passphrase: secrets.setup });
  const pending = await registration(ticket, "pending");
  const ticketId = pending.registrationTicketId;
  const expiry = start + 600_000;
  expect(await auth.isUsed(ticketId)).toBe(false);
  expect(await Promise.all([auth.claim(ticketId, expiry, now), auth.claim(ticketId, expiry, now)])).toEqual([true, false]);
  expect(await auth.claim("expired", start, start)).toBe(false);
  sqlite.prepare("INSERT INTO auth_user (id, name, email, emailVerified, createdAt, updatedAt, ticketId) VALUES (?, 'Fixture', ?, 0, ?, ?, ?)")
    .run(pending.authUserId, "pending@example.invalid", now, now, ticketId);
  sqlite.prepare("INSERT INTO auth_user (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('other', 'Fixture', 'other@example.invalid', 0, ?, ?)")
    .run(now, now);
  sqlite.prepare("INSERT INTO auth_passkey (id, userId, publicKey, credentialID, counter, deviceType, backedUp) VALUES (?, ?, 'public', ?, 0, 'singleDevice', 0)")
    .run("fixture-key", "pending", "fixture-credential");
  sqlite.prepare("INSERT INTO auth_session (id, userId, token, expiresAt, createdAt, updatedAt) VALUES (?, ?, 'placeholder', ?, ?, ?)")
    .run("fixture-session", "pending", expiry, now, now);
  await auth.discard({ ...pending, registrationTicketId: "another-ticket" });
  expect(count("auth_passkey")).toBe(1);
  await auth.discard(pending);
  expect(count("auth_passkey")).toBe(0);
  expect(count("auth_session")).toBe(0);
  expect(sqlite.prepare("SELECT id FROM auth_user").all()).toEqual([{ id: "other" }]);
  expect(await auth.isUsed(ticketId)).toBe(true);
});

describe("HTTP entry points", () => {
  const origin = "https://yoin.example";

  function request(operation: Parameters<typeof groupRequest>[0], options: {
    session?: Parameters<typeof groupRequest>[3]; id?: string; input?: unknown; cookie?: string; origin?: string;
    database?: GroupDatabase;
  } = {}) {
    const headers = new Headers({ Origin: options.origin ?? origin });
    if (options.cookie) headers.set("Cookie", options.cookie);
    return groupRequest(operation, new Request(origin + "/api/test", {
      headers, ...(options.input === undefined ? {} : { method: "POST", body: JSON.stringify(options.input) }),
    }), {
      DB: options.database ?? db, SEND_LOG_DB: sendDb, BETTER_AUTH_SECRET: secrets.auth, INVITE_TOKEN_SECRET: secrets.invite,
      RECOVERY_TOKEN_SECRET: "fixture-recovery", SETUP_PASSPHRASE: secrets.setup, MAINTENANCE: "0",
    }, options.session ?? null, options.id ?? "");
  }

  it("A01 requires a session and returns a sanitized problem for unexpected errors", async () => {
    for (const [operation, input] of [
      ["me", undefined], ["myGroups", undefined], ["group", undefined], ["members", undefined],
      ["createGroup", {}], ["issueInvite", {}], ["acceptInvite", {}], ["completeSetup", {}], ["restartInvite", {}],
    ] as const) {
      expect((await request(operation, { input })).status).toBe(401);
    }
    await owner();
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const dbError = new Error("synthetic-sensitive-fixture");
      const brokenDb: GroupDatabase = {
        ...db,
        prepare: (sql) => {
          if (sql === "SELECT createdAt FROM auth_session WHERE id = ? AND userId = ?") return db.prepare(sql);
          throw dbError;
        },
      };
      const response = await request("me", {
        database: brokenDb,
        session: { authSessionId: "session-owner", authUserId: "owner", registrationTicketId: null, recoveryId: null },
      });
      expect(response.headers.get("Content-Type")).toBe("application/problem+json");
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(await response.json()).toEqual({ type: "about:blank", status: 500, title: "Internal Server Error", code: "internal" });
      expect(log).toHaveBeenCalledExactlyOnceWith("api_unhandled_error", "me", "Error");
      expect(JSON.stringify(log.mock.calls)).not.toContain("synthetic-sensitive-fixture");
    } finally {
      log.mockRestore();
    }
  });

  it("A04 issues a ticket only in a host-only HttpOnly cookie and enforces same-origin writes", async () => {
    const input = { passphrase: secrets.setup };
    expect((await request("verifySetup", { input, origin: "https://other.example" })).status).toBe(403);
    const response = await request("verifySetup", { input });
    const header = response.headers.get("Set-Cookie") ?? "";
    expect(header).toMatch(/^__Host-yoin\.registration=.+; Path=\/; Max-Age=600; Secure; HttpOnly; SameSite=Lax$/u);
    expect(readRegistrationCookie(new Headers({ Cookie: header.split(";")[0] }))).not.toBeNull();
    expect(await response.json()).toEqual({ ownerExists: false });
    await owner();
    const closed = await request("verifySetup", { input });
    expect(await closed.json()).toEqual({ ownerExists: true });
    expect(closed.headers.get("Set-Cookie")).toContain("Max-Age=600");
    expect(closed.headers.get("Set-Cookie")).toContain("recovery.");
  });

  it("A03 allows a provisional browser to restart with a usable second invite without ending a registered session", async () => {
    using clock = vi.spyOn(Date, "now").mockReturnValue(now);
    const { groupId } = await owner();
    const first = await invite(groupId);
    const second = await invite(groupId);
    const entry = await service.readInvite(first.token, null);
    const pending = await persistedRegistration(entry.ticket, "pending");
    const winnerEntry = await service.readInvite(first.token, null);
    const winner = await persistedRegistration(winnerEntry.ticket, "winner");
    const cookie = `__Host-yoin.registration=${entry.ticket}`;

    const requestFirst = () => request("readInvite", { id: first.token, session: pending, cookie });
    const continuing = await requestFirst();
    expect(continuing.status).toBe(200);
    expect(continuing.headers.getSetCookie()).toEqual([]);
    expect((await request("restartInvite", { id: first.token, session: pending, cookie, input: {} })).status).toBe(403);

    await service.acceptInvite(first.token, winner, winnerEntry.ticket, { displayName: "Winner" });
    const full = await requestFirst();
    expect(full.status).toBe(409);
    expect(full.headers.getSetCookie()).toEqual([]);

    const secondRead = await request("readInvite", { id: second.token, session: pending, cookie, origin: "https://elsewhere.example" });
    expect(secondRead.status).toBe(200);
    expect(await secondRead.json()).toEqual({ groupName: "Band", usable: true, registered: false, member: false });
    expect(secondRead.headers.getSetCookie()).toEqual([]);
    const crossOrigin = await request("restartInvite", {
      id: second.token, session: pending, cookie, input: {}, origin: "https://elsewhere.example",
    });
    expect(crossOrigin.status).toBe(403);
    expect(crossOrigin.headers.getSetCookie()).toEqual([]);
    expect((await request("restartInvite", { id: first.token, session: pending, cookie, input: {} })).status).toBe(409);
    const passkey = sqlite.prepare("SELECT id FROM auth_passkey WHERE userId = ?");
    const authSession = sqlite.prepare("SELECT id FROM auth_session WHERE id = ?");
    expect(passkey.get(pending.authUserId)).toEqual({ id: "key-pending" });
    expect(authSession.get(pending.authSessionId)).toEqual({ id: pending.authSessionId });
    const restart = await request("restartInvite", { id: second.token, session: pending, cookie, input: {} });
    expect(restart.status).toBe(200);
    expect(await restart.json()).toEqual({ registered: false });
    expect(passkey.get(pending.authUserId)).toBeUndefined();
    expect(authSession.get(pending.authSessionId)).toBeUndefined();
    expect(passkey.get(winner.authUserId)).toEqual({ id: "key-winner" });
    expect(authSession.get(winner.authSessionId)).toEqual({ id: winner.authSessionId });
    const [issued, expired] = restart.headers.getSetCookie();
    expect(expired).toBe("__Host-yoin.session_token=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax");
    const nextCookie = issued.split(";")[0];
    const nextTicket = readRegistrationCookie(new Headers({ Cookie: nextCookie }));
    const next = await persistedRegistration(nextTicket, "next");
    expect(next.registrationTicketId).not.toBe(pending.registrationTicketId);
    expect((await request("acceptInvite", {
      id: second.token, session: pending, cookie: nextCookie, input: { displayName: "Pending" },
    })).status).toBe(401);
    expect((await request("acceptInvite", {
      id: second.token, session: next, cookie: nextCookie, input: { displayName: "Next" },
    })).status).toBe(200);
    expect(discardRegistration).not.toHaveBeenCalled();
    const registered = await request("readInvite", { id: second.token, session: next });
    expect(registered.status).toBe(200);
    expect(registered.headers.getSetCookie()).toEqual([]);
    expect((await request("restartInvite", { id: second.token, session: next, input: {} })).status).toBe(403);
  });

  it("A04 allows reopening the same valid invite after the provisional ticket expires", async () => {
    using clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    const { groupId } = await owner();
    const link = await invite(groupId);
    const entry = await service.readInvite(link.token, null);
    const pending = await persistedRegistration(entry.ticket, "pending");
    const oldCookie = `__Host-yoin.registration=${entry.ticket}`;
    const input = { displayName: "Member" };
    now += 600_000;

    expect((await request("acceptInvite", {
      id: link.token, session: pending, cookie: oldCookie, input,
    })).status).toBe(403);

    const reopened = await request("readInvite", { id: link.token, session: pending });
    expect(reopened.status).toBe(200);
    expect(reopened.headers.getSetCookie()).toEqual([]);
    const restart = await request("restartInvite", { id: link.token, session: pending, input: {} });
    expect(restart.status).toBe(200);
    const [issued, expired] = restart.headers.getSetCookie();
    expect(expired).toBe("__Host-yoin.session_token=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax");
    const cookie = issued.split(";")[0];
    const next = await persistedRegistration(readRegistrationCookie(new Headers({ Cookie: cookie })), "next");
    expect((await request("acceptInvite", { id: link.token, session: pending, cookie, input })).status).toBe(401);
    expect((await request("acceptInvite", { id: link.token, session: next, cookie, input })).status).toBe(200);
  });

  it("A02 lists only accessible groups and members and issues a seven-day invite despite a fast client clock", async () => {
    const ownerGroup = await owner();
    const session: RegistrationSession = { authSessionId: "session-owner", authUserId: "owner", registrationTicketId: null, recoveryId: null };
    const { groupId } = ownerGroup;
    expect(await (await request("me", { session })).json()).toMatchObject({ personalGroupId: expect.any(String), canIssueRecoveryLinks: true });
    expect(await (await request("myGroups", { session })).json()).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: groupId, isOwner: true, memberCount: 1 }),
    ]));
    expect(await (await request("group", { id: groupId, session })).json()).toMatchObject({ id: groupId, name: "Band" });
    expect(await (await request("members", { id: groupId, session })).json()).toEqual([
      expect.objectContaining({ userId: ownerGroup.userId, displayName: "Owner", joinedAt: expect.stringMatching(/\+09:00$/u) }),
    ]);
    const input = { id: newUuid7(now), name: "Another" };
    expect((await request("createGroup", { input, session })).status).toBe(201);
    expect((await request("createGroup", { input, session })).status).toBe(200);
    const serverBefore = Date.now();
    const inviteInput = { id: newUuid7(serverBefore + 2 * 60_000), expiresInDays: 7, maxUses: 1 };
    const issued = await request("issueInvite", { input: inviteInput, session, id: groupId });
    const serverAfter = Date.now();
    expect(issued.status).toBe(201);
    const result = await issued.json();
    if (!result || typeof result !== "object" || !("url" in result) || typeof result.url !== "string") {
      throw new Error("Missing invite URL");
    }
    const url = new URL(result.url);
    expect(url.pathname).toBe("/join");
    const invite = await request("readInvite", { id: url.searchParams.get("token") ?? "" });
    expect(await invite.json()).toMatchObject({ usable: true, registered: false });
    const storedInvite = () => sqlite.prepare("SELECT expires_at, expires_in_days FROM groups_invite_links WHERE id = ?")
      .get(inviteInput.id);
    const stored = storedInvite();
    expect(stored?.expires_in_days).toBe(7);
    expect(stored?.expires_at).toBeGreaterThanOrEqual(serverBefore + week);
    expect(stored?.expires_at).toBeLessThanOrEqual(serverAfter + week);

    const retry = await request("issueInvite", { input: inviteInput, session, id: groupId });
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual(result);
    expect(storedInvite()).toEqual(stored);
    const conflict = await request("issueInvite", { input: { ...inviteInput, expiresInDays: 6 }, session, id: groupId });
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({ code: "id_conflict" });
    const { id, maxUses } = inviteInput;
    for (const invalid of [{ id, maxUses }, ...[0, 8, 1.5].map((expiresInDays) => ({ id, maxUses, expiresInDays }))]) {
      const response = await request("issueInvite", { input: invalid, session, id: groupId });
      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({ code: "invalid_input" });
    }
    expect((await request("members", { session, id: newUuid7(now) })).status).toBe(404);
  });
});
