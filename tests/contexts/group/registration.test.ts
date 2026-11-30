import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { groupAccess, groupRegistration } from "../../../src/contexts/group/index.ts";
import type { GroupDatabase, GroupStatement } from "../../../src/contexts/group/index.ts";
import { newUuid7 } from "../../../src/contexts/group/registration-secrets.ts";

const migrations = "db/migrations";
const hour = 60 * 60_000;
const week = 7 * 24 * hour;
const start = Date.UTC(2027, 0, 1);
const secrets = { auth: "fixture-auth", invite: "fixture-invite", setup: "fixture-setup" };
let sqlite: DatabaseSync;
let db: GroupDatabase;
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
  now = start;
  discardRegistration = vi.fn<DiscardRegistration>().mockResolvedValue(undefined);
  service = groupRegistration({ db, secrets, now: () => now, discardRegistration });
});

afterEach(() => sqlite.close());

async function registration(ticket: string | null, authUserId: string) {
  const proof = await service.verifyTicket(ticket);
  if (!proof) throw new Error("fixture ticket missing");
  return { authUserId, registrationTicketId: proof.ticketId };
}

async function owner() {
  const setup = await service.verifySetup({ passphrase: secrets.setup });
  const session = await registration(setup.ticket, "owner");
  return service.completeSetup(session, setup.ticket, { groupId: newUuid7(now), groupName: "Band", displayName: "Owner" });
}

async function invite(groupId: string, maxUses = 1) {
  return service.issueInvite("owner", groupId, { id: newUuid7(now), expiresAt: now + week, maxUses });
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
    const input = { id: newUuid7(now), expiresAt: now + 1, maxUses: 1 };
    for (const invalid of [
      { expiresAt: now }, { expiresAt: now + week + 1 }, { expiresAt: "tomorrow" },
      { maxUses: 0 }, { maxUses: 11 }, { maxUses: "1" }, { extra: "unknown" },
    ]) {
      await expect(service.issueInvite("owner", groupId, { ...input, ...invalid }))
        .rejects.toMatchObject({ code: "invalid_input" });
    }
    const first = await service.issueInvite("owner", groupId, input);
    expect(first.status).toBe(201);
    expect(await service.issueInvite("owner", groupId, input)).toEqual({ ...first, status: 200 });
    await expect(service.issueInvite("owner", groupId, { ...input, maxUses: 2 })).rejects.toMatchObject({ code: "id_conflict" });
    const stored = sqlite.prepare("SELECT * FROM groups_invite_links").get();
    expect(stored?.token_hash).toHaveLength(64);
    expect(Object.values(stored ?? {})).not.toContain(first.token);
    expect(await service.readInvite(first.token, null)).toMatchObject({ usable: true, registered: false, ticket: expect.any(String) });
    now++;
    await expect(service.readInvite(first.token, null)).rejects.toMatchObject({ code: "invite_unusable" });
    const another = await invite(groupId, 10);
    sqlite.exec("UPDATE groups_invite_links SET revoked_at = 1");
    await expect(service.readInvite(another.token, null)).rejects.toMatchObject({ code: "invite_unusable" });
    await expect(service.readInvite("missing", null)).rejects.toMatchObject({ code: "invite_unusable" });
    expect(count("groups_invite_links")).toBe(2);
  });

  it("restricts reads to members and issuance to shared-group owners", async () => {
    const { groupId } = await owner();
    const { token } = await invite(groupId);
    const { ticket } = await service.readInvite(token, null);
    await service.acceptInvite(token, await registration(ticket, "member"), ticket, { displayName: "Member" });
    const access = groupAccess(db);
    const { actor, group } = await access.requireGroup("member", groupId);
    expect(group.isOwner).toBe(false);
    const personal = sqlite.prepare("SELECT id FROM groups_groups WHERE kind = 'personal' AND owner_user_id = ?").get(actor.id);
    const input = { id: newUuid7(now), expiresAt: now + week, maxUses: 10 };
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
  it("lets only one of two new members claim the last place and discards only the losing registration", async () => {
    const { groupId } = await owner();
    const { token } = await invite(groupId);
    const first = await service.readInvite(token, null);
    const second = await service.readInvite(token, null);
    const sessions = await Promise.all([registration(first.ticket, "one"), registration(second.ticket, "two")]);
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

  it("rejects a ticket for another invite, then joins an already registered user without a ticket or name", async () => {
    const { groupId, userId } = await owner();
    const first = await invite(groupId);
    const second = await invite(groupId);
    const { ticket } = await service.readInvite(first.token, null);
    const session = await registration(ticket, "member");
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
    expect(await service.verifySetup({ passphrase: secrets.setup })).toEqual({ ownerExists: true, ticket: null });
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
