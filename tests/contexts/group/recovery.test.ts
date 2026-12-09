import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { groupRequest } from "../../../routes/api/_group.ts";
import {
  groupRecovery, groupRegistration, readRegistrationCookie, recoveryRecordWindow, registrationAuth, verifyRegistrationTicket,
} from "../../../src/contexts/group/index.ts";
import type { GroupDatabase, GroupStatement, RegistrationSession } from "../../../src/contexts/group/index.ts";
import { newUuid7 } from "../../../src/contexts/group/registration-secrets.ts";

const migrations = "db/migrations";
const week = 7 * 24 * 60 * 60_000;
const recoveryLinkRetention = week;
const secrets = { auth: "fixture-auth", invite: "fixture-invite", setup: "fixture-setup", recovery: "fixture-recovery" };
let sqlite: DatabaseSync;
let sendSqlite: DatabaseSync;
let db: GroupDatabase;
let sendDb: GroupDatabase;
let now: number;
let registration: ReturnType<typeof groupRegistration>;
let recovery: ReturnType<typeof groupRecovery>;

function database(sqliteDatabase: DatabaseSync): GroupDatabase {
  class Statement implements GroupStatement {
    constructor(readonly sql: string, readonly values: (string | number | null)[] = []) {}
    bind(...values: (string | number | null)[]): Statement { return new Statement(this.sql, values); }
    async first<T>(): Promise<T | null> {
      return (sqliteDatabase.prepare(this.sql).get(...this.values) as T | undefined) ?? null;
    }
    async all<T>(): Promise<{ results: T[] }> { return this.execute<T>(); }
    execute<T>(): { results: T[] } {
      return { results: sqliteDatabase.prepare(this.sql).all(...this.values) as T[] };
    }
  }
  return {
    prepare: (sql) => new Statement(sql),
    async batch<T>(statements: GroupStatement[]) {
      sqliteDatabase.exec("BEGIN");
      try {
        const results = statements.map((statement) => (statement as Statement).execute<T>());
        sqliteDatabase.exec("COMMIT");
        return results;
      } catch (error) {
        sqliteDatabase.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

function makeRecovery(sendDatabase = sendDb) {
  return groupRecovery({ db, sendLogDb: sendDatabase, secrets, now: () => now });
}

function sendTime() {
  return sendSqlite.prepare("SELECT CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) AS now").get()?.now as number;
}

function addPasskey(authUserId: string, id: string, credentialId: string) {
  sqlite.prepare(`INSERT INTO auth_passkey (id, userId, publicKey, credentialID, counter, deviceType, backedUp)
    VALUES (?, ?, 'public', ?, 0, 'singleDevice', 0)`).run(id, authUserId, credentialId);
}

function addSession(authUserId: string, id: string, recoveryId: string | null = null, createdAt = now) {
  sqlite.prepare(`INSERT INTO auth_session (id, userId, token, expiresAt, createdAt, updatedAt, recoveryId)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, authUserId, `token-${id}`, now + week, createdAt, createdAt, recoveryId);
}

function addAuthUser(authUserId: string) {
  sqlite.prepare(`INSERT INTO auth_user (id, name, email, emailVerified, createdAt, updatedAt)
    VALUES (?, 'Fixture', ?, 0, ?, ?)`).run(authUserId, `${authUserId}@example.invalid`, now, now);
  addPasskey(authUserId, `passkey-old-${authUserId}`, `credential-old-${authUserId}`);
  addSession(authUserId, `session-old-${authUserId}`);
}

function session(authUserId: string, id = `session-old-${authUserId}`, recoveryId: string | null = null): RegistrationSession {
  return { authSessionId: id, authUserId, registrationTicketId: null, recoveryId };
}

async function createOwner() {
  const setup = await registration.verifySetup({ passphrase: secrets.setup });
  const proof = await verifyRegistrationTicket(secrets.auth, setup.ticket, now);
  if (proof === null) throw new Error("setup ticket missing");
  addAuthUser("auth-owner");
  const registrationSession: RegistrationSession = {
    authSessionId: "session-old-auth-owner", authUserId: "auth-owner", registrationTicketId: proof.ticketId, recoveryId: null,
  };
  const result = await registration.completeSetup(registrationSession, setup.ticket, {
    groupId: newUuid7(now), groupName: "Band", displayName: "Owner",
  });
  return { ...result, authUserId: "auth-owner", userId: result.userId };
}

function createMember(groupId: string, authUserId = "auth-member", displayName = "Member") {
  addAuthUser(authUserId);
  const userId = newUuid7(now);
  sqlite.prepare(`INSERT INTO groups_users (id, auth_user_id, display_name, status, created_at)
    VALUES (?, ?, ?, 'active', ?)`).run(userId, authUserId, displayName, now);
  addMembership(groupId, userId);
  return { userId, authUserId, displayName };
}

function addMembership(groupId: string, userId: string) {
  sqlite.prepare(`INSERT INTO groups_members (group_id, user_id, joined_at, status)
    VALUES (?, ?, ?, 'active')`).run(groupId, userId, now);
}

async function memberRecovery() {
  const ownerData = await createOwner();
  const member = createMember(ownerData.groupId);
  const issued = await recovery.issueRecoveryLink(ownerData.authUserId, ownerData.groupId, member.userId, { id: newUuid7(now) });
  const read = await recovery.readRecoveryLink(issued.token);
  const proof = await verifyRegistrationTicket(secrets.auth, read.ticket, now);
  if (proof?.entrance.kind !== "recovery") throw new Error("recovery ticket missing");
  return { owner: ownerData, member, issued, read, recoveryId: proof.entrance.recoveryId, ticket: read.ticket };
}

async function registerRecoveryPasskey(authUserId: string, recoveryId: string, label: string) {
  const credentialId = `credential-${label}`;
  const passkeyId = `passkey-${label}`;
  const sessionId = `session-${label}`;
  await recovery.writeRegisteredCredentials({
    id: passkeyId, name: null, publicKey: "public", userId: authUserId, credentialID: credentialId,
    counter: 0, deviceType: "singleDevice", backedUp: false, transports: "", createdAt: now, aaguid: null,
  }, {
    id: sessionId, expiresAt: now + week, token: `token-${sessionId}`, createdAt: now, updatedAt: now,
    ipAddress: "", userAgent: "", userId: authUserId, registrationTicketId: `ticket-${label}`, recoveryId,
  });
  return { credentialId, passkeyId, sessionId };
}

function passkeyIds(authUserId: string) {
  return sqlite.prepare("SELECT id FROM auth_passkey WHERE userId = ? ORDER BY id").all(authUserId).map((row) => row.id);
}

function sessionIds(authUserId: string) {
  return sqlite.prepare("SELECT id FROM auth_session WHERE userId = ? ORDER BY id").all(authUserId).map((row) => row.id);
}

function linkState(token: string) {
  return sqlite.prepare(`SELECT used_at AS usedAt, revoked_at AS revokedAt, recovery_attempts AS recoveryAttempts,
    completed_recovery_id AS completedRecoveryId FROM groups_recovery_links WHERE token_hash IN (
      SELECT token_hash FROM groups_recovery_links
    ) ORDER BY created_at DESC LIMIT 1`).get() as {
      usedAt: number | null; revokedAt: number | null; recoveryAttempts: string; completedRecoveryId: string | null;
    } | undefined;
}

function latestLink() {
  return sqlite.prepare(`SELECT id, used_at AS usedAt, revoked_at AS revokedAt, recovery_attempts AS recoveryAttempts,
    completed_recovery_id AS completedRecoveryId FROM groups_recovery_links ORDER BY created_at DESC LIMIT 1`).get() as {
      id: string; usedAt: number | null; revokedAt: number | null; recoveryAttempts: string; completedRecoveryId: string | null;
    } | undefined;
}

function revocation(recoveryId: string) {
  return sendSqlite.prepare(`SELECT status, kept_passkey_id AS keptPasskeyId, session_id AS sessionId,
    recovery_link_id AS recoveryLinkId, revoked_at AS revokedAt, abort_reason AS abortReason
    FROM revocations WHERE id = ?`).get(recoveryId) as {
      status: string; keptPasskeyId: string; sessionId: string; recoveryLinkId: string | null;
      revokedAt: number | null; abortReason: string | null;
    } | undefined;
}

function setMemberTicketTime(linkId: string, recoveryId: string, ticketIssuedAt: number) {
  sqlite.prepare("UPDATE groups_recovery_links SET recovery_attempts = json_set(recovery_attempts, ?, ?) WHERE id = ?")
    .run(`$.${recoveryId}.ticket_issued_at`, ticketIssuedAt, linkId);
}

beforeEach(() => {
  sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(migrations).filter((file) => file.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(join(migrations, file), "utf8"));
  }
  sendSqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(migrations, "send-log")).filter((file) => file.endsWith(".sql")).sort()) {
    sendSqlite.exec(readFileSync(join(migrations, "send-log", file), "utf8"));
  }
  db = database(sqlite);
  sendDb = database(sendSqlite);
  now = Date.now();
  registration = groupRegistration({ db, secrets, now: () => now, discardRegistration: async () => {} });
  recovery = makeRecovery();
});

afterEach(() => { sqlite.close(); sendSqlite.close(); });

describe("A05 member recovery links", () => {
  it("issues idempotently, rejects forbidden targets, and invalidates replaced links without deleting credentials", async () => {
    const ownerData = await createOwner();
    const member = createMember(ownerData.groupId);
    const input = { id: newUuid7(now) };
    const first = await recovery.issueRecoveryLink(ownerData.authUserId, ownerData.groupId, member.userId, input);
    expect(first.status).toBe(201);
    now += 1;
    expect(await recovery.issueRecoveryLink(ownerData.authUserId, ownerData.groupId, member.userId, input))
      .toEqual({ ...first, status: 200 });
    await expect(recovery.issueRecoveryLink(member.authUserId, ownerData.groupId, member.userId, { id: newUuid7(now) }))
      .rejects.toMatchObject({ code: "forbidden" });
    await expect(recovery.issueRecoveryLink(ownerData.authUserId, ownerData.groupId, ownerData.userId, { id: newUuid7(now) }))
      .rejects.toMatchObject({ code: "forbidden" });
    await expect(recovery.issueRecoveryLink(ownerData.authUserId, ownerData.groupId, newUuid7(now), { id: newUuid7(now) }))
      .rejects.toMatchObject({ code: "not_found" });

    const beforePasskeys = passkeyIds(member.authUserId);
    const beforeSessions = sessionIds(member.authUserId);
    const second = await recovery.issueRecoveryLink(ownerData.authUserId, ownerData.groupId, member.userId, { id: newUuid7(now) });
    expect(second.status).toBe(201);
    expect(passkeyIds(member.authUserId)).toEqual(beforePasskeys);
    expect(sessionIds(member.authUserId)).toEqual(beforeSessions);
    await expect(recovery.readRecoveryLink(first.token)).rejects.toMatchObject({ code: "recovery_unusable" });
    expect((await recovery.readRecoveryLink(second.token)).displayName).toBe("Member");
  });

  it("accepts an id-only body and rejects an extra key, an array, and null with invalid_input", async () => {
    const ownerData = await createOwner();
    const member = createMember(ownerData.groupId);
    const issue = (input: unknown) => recovery.issueRecoveryLink(
      ownerData.authUserId, ownerData.groupId, member.userId, input,
    );

    await expect(issue({ id: newUuid7(now) })).resolves.toMatchObject({ status: 201 });
    await expect(issue({ id: newUuid7(now), note: "extra" })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(issue([{ id: newUuid7(now) }])).rejects.toMatchObject({ code: "invalid_input" });
    await expect(issue(null)).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("limits replacement invalidation to links issued by the first owner", async () => {
    const ownerData = await createOwner();
    const target = createMember(ownerData.groupId, "auth-target", "Target");
    const outsider = createMember(ownerData.groupId, "auth-outsider", "Outsider");
    const otherGroupId = newUuid7(now);
    await registration.createGroup(outsider.authUserId, { id: otherGroupId, name: "Other band" });
    addMembership(otherGroupId, target.userId);
    const first = await recovery.issueRecoveryLink(ownerData.authUserId, ownerData.groupId, target.userId, { id: newUuid7(now) });
    const otherLinkId = newUuid7(now);
    sqlite.prepare(`INSERT INTO groups_recovery_links
      (id, user_id, group_id, created_by, token_hash, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(otherLinkId, target.userId, otherGroupId, outsider.userId, `other-token-${otherLinkId}`, now + 24 * 60 * 60_000, now);

    now += 1;
    const second = await recovery.issueRecoveryLink(ownerData.authUserId, ownerData.groupId, target.userId, { id: newUuid7(now) });
    expect(second.status).toBe(201);
    await expect(recovery.readRecoveryLink(first.token)).rejects.toMatchObject({ code: "recovery_unusable" });
    await expect(recovery.readRecoveryLink(second.token)).resolves.toMatchObject({ displayName: "Target" });
    expect(sqlite.prepare("SELECT revoked_at AS revokedAt FROM groups_recovery_links WHERE id = ?").get(otherLinkId)?.revokedAt).toBeNull();
  });

  it("does not let a same-id retry revoke a replacement that commits first", async () => {
    const ownerData = await createOwner();
    const member = createMember(ownerData.groupId);
    const input = { id: newUuid7(now) };
    const original = await recovery.issueRecoveryLink(ownerData.authUserId, ownerData.groupId, member.userId, input);
    expect(original.status).toBe(201);
    let replacementToken = "";
    let raced = false;
    const racingDb: GroupDatabase = {
      prepare: (sql) => db.prepare(sql),
      batch: async <T>(statements: GroupStatement[]) => {
        if (!raced) {
          raced = true;
          now += 1;
          const replacement = await recovery.issueRecoveryLink(ownerData.authUserId, ownerData.groupId, member.userId, { id: newUuid7(now) });
          replacementToken = replacement.token;
        }
        return db.batch<T>(statements);
      },
    };
    const racingRecovery = groupRecovery({ db: racingDb, sendLogDb: sendDb, secrets, now: () => now });

    await expect(racingRecovery.issueRecoveryLink(ownerData.authUserId, ownerData.groupId, member.userId, input))
      .resolves.toEqual({ token: original.token, status: 200 });
    expect(raced).toBe(true);
    await expect(recovery.readRecoveryLink(replacementToken)).resolves.toMatchObject({ displayName: "Member" });
    await expect(recovery.readRecoveryLink(original.token)).rejects.toMatchObject({ code: "recovery_unusable" });
  });

  it("rejects expired and used links with the same problem and completes recovery for the original user", async () => {
    const fixture = await memberRecovery();
    const auth = registrationAuth(db, sendDb);
    const registered = await registerRecoveryPasskey(fixture.member.authUserId, fixture.recoveryId, "new-member");
    await recovery.finalizeRecovery(fixture.recoveryId, registered.credentialId);

    const link = latestLink();
    expect(link?.usedAt).not.toBeNull();
    expect(link?.completedRecoveryId).toBe(fixture.recoveryId);
    expect(JSON.parse(link?.recoveryAttempts ?? "")).toEqual({});
    expect(passkeyIds(fixture.member.authUserId)).toEqual([registered.passkeyId]);
    expect(sessionIds(fixture.member.authUserId)).toEqual([registered.sessionId]);
    expect(revocation(fixture.recoveryId)).toMatchObject({
      status: "completed", keptPasskeyId: registered.passkeyId, sessionId: registered.sessionId,
    });
    expect(await auth.canSignIn(registered.credentialId)).toBe(true);
    expect(await auth.canSignIn(`credential-old-${fixture.member.authUserId}`)).toBe(false);
    expect(await recovery.readMemberResult(fixture.issued.token, fixture.ticket)).toEqual({ recovered: true });
    expect(revocation(fixture.recoveryId)?.status).toBe("completed");
    await expect(recovery.readRecoveryLink(fixture.issued.token)).rejects.toMatchObject({ code: "recovery_unusable" });

    now += 1;
    const expired = await recovery.issueRecoveryLink(fixture.owner.authUserId, fixture.owner.groupId, fixture.member.userId, { id: newUuid7(now) });
    const expireLatest = sqlite.prepare("UPDATE groups_recovery_links SET expires_at = ? WHERE token_hash = (SELECT token_hash FROM groups_recovery_links ORDER BY created_at DESC LIMIT 1)");
    expireLatest.run(now + 1);
    await expect(recovery.readRecoveryLink(expired.token)).resolves.toMatchObject({ displayName: fixture.member.displayName });
    expireLatest.run(now);
    await expect(recovery.readRecoveryLink(expired.token)).rejects.toMatchObject({ code: "recovery_unusable" });
  });
});


describe("A05/A06 recovery HTTP entry points", () => {
  const origin = "https://yoin.example";

  function request(operation: Parameters<typeof groupRequest>[0], options: {
    session?: RegistrationSession | null; id?: string; resourceId?: string; input?: unknown; cookie?: string; origin?: string;
  } = {}) {
    const headers = new Headers({ Origin: options.origin ?? origin });
    if (options.cookie) headers.set("Cookie", options.cookie);
    return groupRequest(operation, new Request(`${origin}/api/test`, {
      headers, ...(options.input === undefined ? {} : { method: "POST", body: JSON.stringify(options.input) }),
    }), {
      DB: db, SEND_LOG_DB: sendDb, BETTER_AUTH_SECRET: secrets.auth, INVITE_TOKEN_SECRET: secrets.invite,
      RECOVERY_TOKEN_SECRET: secrets.recovery, SETUP_PASSPHRASE: secrets.setup, MAINTENANCE: "0",
    }, options.session ?? null, options.id ?? "", options.resourceId ?? "");
  }

  function counts() {
    return {
      links: sqlite.prepare("SELECT COUNT(*) AS count FROM groups_recovery_links").get()?.count,
      attempts: sqlite.prepare("SELECT recovery_attempts AS attempts FROM groups_recovery_links").all()
        .map((row) => row.attempts).join("|"),
      passkeys: sqlite.prepare("SELECT COUNT(*) AS count FROM auth_passkey").get()?.count,
      sessions: sqlite.prepare("SELECT COUNT(*) AS count FROM auth_session").get()?.count,
      revocations: sendSqlite.prepare("SELECT COUNT(*) AS count FROM revocations").get()?.count,
    };
  }

  it("rejects issuance by a shared-group owner who is not the first owner", async () => {
    const ownerData = await createOwner();
    const target = createMember(ownerData.groupId, "auth-target", "Target");
    const outsider = createMember(ownerData.groupId, "auth-outsider", "Outsider");
    const otherGroupId = newUuid7(now);
    await registration.createGroup(outsider.authUserId, { id: otherGroupId, name: "Other band" });
    addMembership(otherGroupId, target.userId);
    const first = await recovery.issueRecoveryLink(ownerData.authUserId, ownerData.groupId, target.userId, { id: newUuid7(now) });
    expect(first.status).toBe(201);

    const response = await request("issueRecoveryLink", {
      id: otherGroupId, resourceId: target.userId, input: { id: newUuid7(now) }, session: session(outsider.authUserId),
    });
    expect(response.status).toBe(403);
    await expect(recovery.readRecoveryLink(first.token)).resolves.toMatchObject({ displayName: "Target" });
  });

  it("authorizes link issue, returns a host-only recovery ticket, and rereads completion without writes", async () => {
    const ownerData = await createOwner();
    const member = createMember(ownerData.groupId);
    const ownerSession = session(ownerData.authUserId);
    const input = { id: newUuid7(now) };
    expect((await request("issueRecoveryLink", {
      id: ownerData.groupId, resourceId: member.userId, input,
    })).status).toBe(401);
    expect((await request("issueRecoveryLink", {
      id: ownerData.groupId, resourceId: member.userId, input, session: session(member.authUserId),
    })).status).toBe(403);
    expect((await request("issueRecoveryLink", {
      id: ownerData.groupId, resourceId: ownerData.userId, input: { id: newUuid7(now) }, session: ownerSession,
    })).status).toBe(403);
    expect((await request("issueRecoveryLink", {
      id: ownerData.groupId, resourceId: member.userId, input, session: ownerSession, origin: "https://other.example",
    })).status).toBe(403);

    const issued = await request("issueRecoveryLink", {
      id: ownerData.groupId, resourceId: member.userId, input, session: ownerSession,
    });
    expect(issued.status).toBe(201);
    const body = await issued.json() as { url: string };
    const url = new URL(body.url);
    expect(url.origin).toBe(origin);
    const token = url.pathname.split("/").at(-1) ?? "";
    expect(token).toMatch(/^[0-9a-f]{64}$/u);

    const read = await request("readRecovery", { id: token });
    expect(read.status).toBe(200);
    expect(await read.json()).toEqual({ displayName: "Member" });
    const cookieHeader = read.headers.getSetCookie()[0] ?? "";
    expect(cookieHeader).toMatch(/^__Host-yoin\.registration=recovery\..+; Path=\/; Max-Age=600; Secure; HttpOnly; SameSite=Lax$/u);
    const cookie = cookieHeader.split(";")[0];
    const ticket = readRegistrationCookie(new Headers({ Cookie: cookie }));
    const proof = await verifyRegistrationTicket(secrets.auth, ticket, Date.now());
    if (proof?.entrance.kind !== "recovery") throw new Error("HTTP recovery ticket missing");

    expect((await request("completeRecovery", { id: token, input: { unexpected: true }, cookie })).status).toBe(422);
    const before = counts();
    const pendingResult = await request("completeRecovery", { id: token, input: {}, cookie });
    expect(pendingResult.status).toBe(200);
    expect(await pendingResult.json()).toEqual({ recovered: false });
    expect(counts()).toEqual(before);

    const registered = await registerRecoveryPasskey(member.authUserId, proof.entrance.recoveryId, "http-member");
    await recovery.finalizeRecovery(proof.entrance.recoveryId, registered.credentialId);
    const completed = await request("completeRecovery", { id: token, input: {}, cookie });
    expect(completed.status).toBe(200);
    expect(await completed.json()).toEqual({ recovered: true });
    expect((await request("readRecovery", { id: token })).status).toBe(409);
  });

  it("rereads owner recovery without writes and blocks API use while revocation is pending", async () => {
    const ownerData = await createOwner();
    const verify = await request("verifySetup", { input: { passphrase: secrets.setup } });
    expect(verify.status).toBe(200);
    expect(await verify.json()).toEqual({ ownerExists: true });
    const cookie = (verify.headers.getSetCookie()[0] ?? "").split(";")[0];
    const ticket = readRegistrationCookie(new Headers({ Cookie: cookie }));
    const proof = await verifyRegistrationTicket(secrets.auth, ticket, Date.now());
    if (proof?.entrance.kind !== "recovery") throw new Error("owner HTTP recovery ticket missing");

    expect((await request("readOwnerRecovery", { input: { unexpected: true }, cookie })).status).toBe(422);
    const before = counts();
    const pendingResult = await request("readOwnerRecovery", { input: {}, cookie });
    expect(pendingResult.status).toBe(200);
    expect(await pendingResult.json()).toEqual({ recovered: false });
    expect(counts()).toEqual(before);

    const registered = await registerRecoveryPasskey(ownerData.authUserId, proof.entrance.recoveryId, "http-owner");
    const linklessRecoveryId = proof.entrance.recoveryId;
    sendSqlite.prepare(`INSERT INTO revocations
      (id, auth_user_id, kept_passkey_id, session_id, recovery_link_id, status, created_at)
      VALUES (?, ?, ?, ?, NULL, 'pending', ?)`)
      .run(linklessRecoveryId, ownerData.authUserId, registered.passkeyId, registered.sessionId, now);
    expect((await request("me", { session: session(ownerData.authUserId) })).status).toBe(401);
    expect(await (await request("me", { session: session(ownerData.authUserId) })).json()).toMatchObject({ code: "recovery_pending" });

    sendSqlite.prepare("DELETE FROM revocations WHERE id = ?").run(linklessRecoveryId);
    await recovery.finalizeRecovery(linklessRecoveryId, registered.credentialId);
    const completed = await request("readOwnerRecovery", { input: {}, cookie });
    expect(completed.status).toBe(200);
    expect(await completed.json()).toEqual({ recovered: true });
    expect((await request("me", { session: session(ownerData.authUserId, registered.sessionId, linklessRecoveryId) })).status).toBe(200);
  });
});

describe("A06 recovery tickets and cleanup", () => {
  it("keeps the first ticket time when a recovery ticket is reissued and blocks pending credentials", async () => {
    const fixture = await memberRecovery();
    const auth = registrationAuth(db, sendDb);
    const firstTicketAt = JSON.parse(latestLink()?.recoveryAttempts ?? "{}")[fixture.recoveryId].ticket_issued_at as number;
    now += 5_000;
    const reissued = await recovery.readRecoveryLink(fixture.issued.token);
    const secondProof = await verifyRegistrationTicket(secrets.auth, reissued.ticket, now);
    if (secondProof?.entrance.kind !== "recovery") throw new Error("second recovery ticket missing");
    expect(secondProof.entrance.recoveryId).toBe(fixture.recoveryId);
    expect(JSON.parse(latestLink()?.recoveryAttempts ?? "{}")[fixture.recoveryId].ticket_issued_at).toBe(firstTicketAt);

    const registered = await registerRecoveryPasskey(fixture.member.authUserId, fixture.recoveryId, "pending-member");
    expect(await auth.canSignIn(registered.credentialId)).toBe(false);
    expect(await auth.signInBlock(registered.credentialId)).toBe("recovery_pending");
    expect(await auth.canUseSession(session(fixture.member.authUserId, registered.sessionId, fixture.recoveryId))).toBe(false);
    expect(await auth.canSignIn(`credential-old-${fixture.member.authUserId}`)).toBe(true);
    expect(await auth.canUseSession(session(fixture.member.authUserId))).toBe(true);

    const next = await recovery.readRecoveryLink(fixture.issued.token);
    const nextProof = await verifyRegistrationTicket(secrets.auth, next.ticket, now);
    if (nextProof?.entrance.kind !== "recovery") throw new Error("next recovery ticket missing");
    expect(nextProof.entrance.recoveryId).not.toBe(fixture.recoveryId);
  });

  it("cleans only expired attempts with no revocation record", async () => {
    const fixture = await memberRecovery();
    const registered = await registerRecoveryPasskey(fixture.member.authUserId, fixture.recoveryId, "expired-attempt");
    const link = latestLink();
    if (!link) throw new Error("link missing");
    setMemberTicketTime(link.id, fixture.recoveryId, sendTime() - recoveryRecordWindow);
    expect(await recovery.cleanupExpiredAttempts()).toBe(1);
    expect(passkeyIds(fixture.member.authUserId)).toEqual([`passkey-old-${fixture.member.authUserId}`]);
    expect(sessionIds(fixture.member.authUserId)).toEqual([`session-old-${fixture.member.authUserId}`]);
    expect(JSON.parse(latestLink()?.recoveryAttempts ?? "{}")).toEqual({});
    expect(registered.passkeyId).not.toBe(`passkey-old-${fixture.member.authUserId}`);
  });


  it("does not clean an attempt whose recovery credentials change during cleanup", async () => {
    const fixture = await memberRecovery();
    const link = latestLink();
    if (!link) throw new Error("link missing");
    setMemberTicketTime(link.id, fixture.recoveryId, sendTime() - recoveryRecordWindow);
    const racingDb: GroupDatabase = {
      prepare: (sql) => db.prepare(sql),
      batch: async <T>(statements: GroupStatement[]) => {
        await registerRecoveryPasskey(fixture.member.authUserId, fixture.recoveryId, "racing-cleanup");
        return db.batch<T>(statements);
      },
    };
    const racingRecovery = groupRecovery({ db: racingDb, sendLogDb: sendDb, secrets, now: () => now });

    expect(await racingRecovery.cleanupExpiredAttempts()).toBe(0);
    expect(JSON.parse(latestLink()?.recoveryAttempts ?? "{}")[fixture.recoveryId]).toBeDefined();
    expect(passkeyIds(fixture.member.authUserId)).toEqual([
      `passkey-old-${fixture.member.authUserId}`,
      "passkey-racing-cleanup",
    ]);
    expect(sessionIds(fixture.member.authUserId)).toEqual([
      `session-old-${fixture.member.authUserId}`,
      "session-racing-cleanup",
    ]);

    expect(await recovery.cleanupExpiredAttempts()).toBe(1);
    expect(JSON.parse(latestLink()?.recoveryAttempts ?? "{}")).toEqual({});
    expect(passkeyIds(fixture.member.authUserId)).toEqual([`passkey-old-${fixture.member.authUserId}`]);
    expect(sessionIds(fixture.member.authUserId)).toEqual([`session-old-${fixture.member.authUserId}`]);
  });

  it("deletes terminal recovery links at seven days while keeping pending attempts", async () => {
    const ownerData = await createOwner();
    const member = createMember(ownerData.groupId);
    const insertLink = (id: string, values: {
      usedAt?: number | null; revokedAt?: number | null; expiresAt: number; attempts?: string;
    }) => {
      sqlite.prepare(`INSERT INTO groups_recovery_links
        (id, user_id, group_id, created_by, token_hash, expires_at, used_at, revoked_at, recovery_attempts, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, member.userId, ownerData.groupId, ownerData.userId, `token-${id}`, values.expiresAt,
          values.usedAt ?? null, values.revokedAt ?? null, values.attempts ?? "{}", now - recoveryLinkRetention - 1);
    };
    const boundary = now - recoveryLinkRetention;
    insertLink("11111111-1111-7111-8111-111111111111", { usedAt: boundary, expiresAt: now + 1000 });
    insertLink("22222222-2222-7222-8222-222222222222", { revokedAt: boundary, expiresAt: now + 1000 });
    insertLink("33333333-3333-7333-8333-333333333333", { expiresAt: boundary });
    insertLink("44444444-4444-7444-8444-444444444444", { usedAt: boundary + 1, expiresAt: now + 1000 });
    insertLink("55555555-5555-7555-8555-555555555555", { expiresAt: boundary, attempts: `{"pending":{"ticket_issued_at":${sendTime()}}}` });
    insertLink("66666666-6666-7666-8666-666666666666", { expiresAt: now + 1000 });
    const linkIds = () => sqlite.prepare("SELECT id FROM groups_recovery_links ORDER BY id").all().map((row) => row.id);

    const maintenance = await recovery.runMaintenance();
    expect(maintenance.deletedLinks).toBe(3);
    expect(linkIds()).not.toContain("11111111-1111-7111-8111-111111111111");
    expect(linkIds()).not.toContain("22222222-2222-7222-8222-222222222222");
    expect(linkIds()).not.toContain("33333333-3333-7333-8333-333333333333");
    expect(linkIds()).toEqual(expect.arrayContaining([
      "44444444-4444-7444-8444-444444444444", "55555555-5555-7555-8555-555555555555", "66666666-6666-7666-8666-666666666666",
    ]));
    expect((await recovery.runMaintenance()).deletedLinks).toBe(0);

    now += 1;
    expect(await recovery.cleanupFinishedRecoveryLinks()).toBe(1);
    expect(linkIds()).not.toContain("44444444-4444-7444-8444-444444444444");
    expect(linkIds()).toEqual(expect.arrayContaining([
      "55555555-5555-7555-8555-555555555555", "66666666-6666-7666-8666-666666666666",
    ]));
  });

  it("keeps an expired recovery link while its revocation record is pending", async () => {
    const ownerData = await createOwner();
    const member = createMember(ownerData.groupId);
    const linkId = "88888888-8888-7888-8888-888888888888";
    sqlite.prepare(`INSERT INTO groups_recovery_links
      (id, user_id, group_id, created_by, token_hash, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(linkId, member.userId, ownerData.groupId, ownerData.userId, "pending-revocation-token", now - recoveryLinkRetention, now - recoveryLinkRetention - 1);
    sendSqlite.prepare(`INSERT INTO revocations (id, auth_user_id, kept_passkey_id, session_id, recovery_link_id, status, created_at)
      VALUES ('pending-link-cleanup', ?, 'kept-passkey', 'kept-session', ?, 'pending', ?)`)
      .run(member.authUserId, linkId, now);

    expect(await recovery.cleanupFinishedRecoveryLinks()).toBe(0);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM groups_recovery_links WHERE id = ?").get(linkId)?.count).toBe(1);

    sendSqlite.prepare("UPDATE revocations SET status = 'aborted' WHERE id = 'pending-link-cleanup'").run();
    expect(await recovery.cleanupFinishedRecoveryLinks()).toBe(1);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM groups_recovery_links WHERE id = ?").get(linkId)?.count).toBe(0);
  });

  it("caps each recovery-link cleanup run and repeats idempotently", async () => {
    const ownerData = await createOwner();
    const member = createMember(ownerData.groupId);
    const insertExpired = (index: number) => {
      const id = `77777777-7777-7777-8777-${String(index).padStart(12, "0")}`;
      sqlite.prepare(`INSERT INTO groups_recovery_links
        (id, user_id, group_id, created_by, token_hash, expires_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(id, member.userId, ownerData.groupId, ownerData.userId, `expired-token-${index}`, now - recoveryLinkRetention, now - recoveryLinkRetention - index);
    };
    for (let index = 0; index < 3; index++) insertExpired(index);

    expect(await recovery.cleanupFinishedRecoveryLinks(2)).toBe(2);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM groups_recovery_links").get()?.count).toBe(1);
    expect(await recovery.cleanupFinishedRecoveryLinks(2)).toBe(1);
    expect(await recovery.cleanupFinishedRecoveryLinks(2)).toBe(0);
  });

  it("deletes expired links behind a prefix of pending revocations", async () => {
    const ownerData = await createOwner();
    const member = createMember(ownerData.groupId);
    const base = now - recoveryLinkRetention - 100;
    const insertLink = (id: string, createdAt: number) => {
      sqlite.prepare(`INSERT INTO groups_recovery_links
        (id, user_id, group_id, created_by, token_hash, expires_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(id, member.userId, ownerData.groupId, ownerData.userId, `blocked-token-${id}`, now - recoveryLinkRetention, createdAt);
    };
    const pendingIds = ["pending-link-0", "pending-link-1", "pending-link-2", "pending-link-3"];
    const deletableIds = ["deletable-link-0", "deletable-link-1"];
    pendingIds.forEach((id, index) => {
      insertLink(id, base + index);
      sendSqlite.prepare(`INSERT INTO revocations (id, auth_user_id, kept_passkey_id, session_id, recovery_link_id, status, created_at)
        VALUES (?, ?, ?, ?, ?, 'pending', ?)`)
        .run(`pending-revocation-${index}`, `${member.authUserId}-${index}`, `kept-passkey-${index}`, `kept-session-${index}`, id, now);
    });
    deletableIds.forEach((id, index) => insertLink(id, base + 10 + index));
    const remainingIds = () => sqlite.prepare("SELECT id FROM groups_recovery_links ORDER BY created_at, id").all()
      .map((row) => row.id);

    expect(await recovery.cleanupFinishedRecoveryLinks(2)).toBe(2);
    expect(remainingIds()).toEqual(pendingIds);
    expect(await recovery.cleanupFinishedRecoveryLinks(2)).toBe(0);
    expect(remainingIds()).toEqual(pendingIds);
  });

  it("starts a new round instead of reissuing a ticket whose first issue time reached eleven minutes", async () => {
    const fixture = await memberRecovery();
    const link = latestLink();
    if (!link) throw new Error("link missing");
    setMemberTicketTime(link.id, fixture.recoveryId, sendTime() - recoveryRecordWindow);
    now = sendTime();
    const reissued = await recovery.readRecoveryLink(fixture.issued.token);
    const proof = await verifyRegistrationTicket(secrets.auth, reissued.ticket, now);
    if (proof?.entrance.kind !== "recovery") throw new Error("reissued recovery ticket missing");
    expect(proof.entrance.recoveryId).not.toBe(fixture.recoveryId);
    const attempts = JSON.parse(latestLink()?.recoveryAttempts ?? "{}");
    expect(attempts[fixture.recoveryId]).toBeDefined();
    expect(attempts[proof.entrance.recoveryId].ticket_issued_at).toBe(now);
  });


  it("writes a recovery passkey, session, and recovery-id association atomically", async () => {
    const fixture = await memberRecovery();
    const first = await registerRecoveryPasskey(fixture.member.authUserId, fixture.recoveryId, "atomic-first");
    expect(passkeyIds(fixture.member.authUserId)).toEqual([`passkey-old-${fixture.member.authUserId}`, first.passkeyId].sort());
    expect(sessionIds(fixture.member.authUserId)).toEqual([`session-old-${fixture.member.authUserId}`, first.sessionId].sort());

    const before = {
      passkeys: sqlite.prepare("SELECT COUNT(*) AS count FROM auth_passkey").get()?.count,
      sessions: sqlite.prepare("SELECT COUNT(*) AS count FROM auth_session").get()?.count,
      attempts: sqlite.prepare("SELECT recovery_attempts AS attempts FROM groups_recovery_links").get()?.attempts,
    };
    await expect(registerRecoveryPasskey(fixture.member.authUserId, fixture.recoveryId, "atomic-second")).rejects.toThrow();
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM auth_passkey").get()?.count).toBe(before.passkeys);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM auth_session").get()?.count).toBe(before.sessions);
    expect(sqlite.prepare("SELECT recovery_attempts AS attempts FROM groups_recovery_links").get()?.attempts).toBe(before.attempts);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM auth_passkey WHERE id = 'passkey-atomic-second'").get()?.count).toBe(0);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM auth_session WHERE id = 'session-atomic-second'").get()?.count).toBe(0);
  });

  it("keeps other owner recovery attempts when one owner recovery completes", async () => {
    await createOwner();
    const first = await registration.verifySetup({ passphrase: secrets.setup });
    const firstProof = await verifyRegistrationTicket(secrets.auth, first.ticket, now);
    if (firstProof?.entrance.kind !== "recovery") throw new Error("first owner recovery ticket missing");
    const firstRecovery = firstProof.entrance.recoveryId;
    const firstRegistered = await registerRecoveryPasskey("auth-owner", firstRecovery, "owner-first");
    const second = await registration.verifySetup({ passphrase: secrets.setup });
    const secondProof = await verifyRegistrationTicket(secrets.auth, second.ticket, now);
    if (secondProof?.entrance.kind !== "recovery") throw new Error("second owner recovery ticket missing");
    expect(secondProof.entrance.recoveryId).not.toBe(firstRecovery);
    const secondRegistered = await registerRecoveryPasskey("auth-owner", secondProof.entrance.recoveryId, "owner-second");

    await recovery.finalizeRecovery(firstRecovery, firstRegistered.credentialId);
    const attempts = JSON.parse(sqlite.prepare("SELECT recovery_attempts FROM groups_setup_state WHERE id = 1").get()?.recovery_attempts as string);
    expect(attempts[secondProof.entrance.recoveryId]).toBeDefined();
    expect(passkeyIds("auth-owner")).toEqual([firstRegistered.passkeyId, secondRegistered.passkeyId]);
    expect(sessionIds("auth-owner")).toEqual([firstRegistered.sessionId, secondRegistered.sessionId]);
    const auth = registrationAuth(db, sendDb);
    expect(await auth.canSignIn(firstRegistered.credentialId)).toBe(true);
    expect(await auth.canSignIn(secondRegistered.credentialId)).toBe(false);
    expect(await recovery.readOwnerResult(first.ticket)).toEqual({ recovered: true });
    expect(await recovery.readOwnerResult(second.ticket)).toEqual({ recovered: false });
  });
});


  it("lets an owner recover again after a completed owner recovery", async () => {
    await createOwner();
    const first = await registration.verifySetup({ passphrase: secrets.setup });
    const firstProof = await verifyRegistrationTicket(secrets.auth, first.ticket, now);
    if (firstProof?.entrance.kind !== "recovery") throw new Error("first owner recovery ticket missing");
    const firstRegistered = await registerRecoveryPasskey("auth-owner", firstProof.entrance.recoveryId, "owner-previous");
    await recovery.finalizeRecovery(firstProof.entrance.recoveryId, firstRegistered.credentialId);
    expect(passkeyIds("auth-owner")).toEqual([firstRegistered.passkeyId]);

    now += 1;
    const second = await registration.verifySetup({ passphrase: secrets.setup });
    const secondProof = await verifyRegistrationTicket(secrets.auth, second.ticket, now);
    if (secondProof?.entrance.kind !== "recovery") throw new Error("second owner recovery ticket missing");
    expect(secondProof.entrance.recoveryId).not.toBe(firstProof.entrance.recoveryId);
    const secondRegistered = await registerRecoveryPasskey("auth-owner", secondProof.entrance.recoveryId, "owner-next");
    await recovery.finalizeRecovery(secondProof.entrance.recoveryId, secondRegistered.credentialId);
    expect(passkeyIds("auth-owner")).toEqual([secondRegistered.passkeyId]);
    expect(sessionIds("auth-owner")).toEqual([secondRegistered.sessionId]);
    expect(revocation(secondProof.entrance.recoveryId)?.status).toBe("completed");
    expect(await recovery.readOwnerResult(second.ticket)).toEqual({ recovered: true });
    const auth = registrationAuth(db, sendDb);
    expect(await auth.canSignIn(secondRegistered.credentialId)).toBe(true);
    expect(await auth.canSignIn(firstRegistered.credentialId)).toBe(false);
  });

describe("A11 revocation processing", () => {
  it("blocks old and new credentials only while the revocation is pending", async () => {
    const fixture = await memberRecovery();
    const registered = await registerRecoveryPasskey(fixture.member.authUserId, fixture.recoveryId, "blocked-member");
    const link = latestLink();
    if (!link) throw new Error("link missing");
    sendSqlite.prepare(`INSERT INTO revocations
      (id, auth_user_id, kept_passkey_id, session_id, recovery_link_id, status, created_at)
      VALUES (?, ?, ?, ?, ?, 'pending', ?)`)
      .run(fixture.recoveryId, fixture.member.authUserId, registered.passkeyId, registered.sessionId, link.id, now);
    const auth = registrationAuth(db, sendDb);
    expect(await auth.canSignIn(`credential-old-${fixture.member.authUserId}`)).toBe(false);
    expect(await auth.canSignIn(registered.credentialId)).toBe(false);
    expect(await auth.canUseSession(session(fixture.member.authUserId))).toBe(false);
    expect(await auth.canSignIn(`credential-old-${fixture.owner.authUserId}`)).toBe(true);
    const brokenSendDb: GroupDatabase = { ...sendDb, prepare: () => { throw new Error("synthetic send-log failure"); } };
    const unreadableAuth = registrationAuth(db, brokenSendDb);
    expect(await unreadableAuth.canSignIn(`credential-old-${fixture.member.authUserId}`)).toBe(false);
    expect(await unreadableAuth.canUseSession(session(fixture.member.authUserId))).toBe(false);

    await recovery.runMaintenance();
    expect(revocation(fixture.recoveryId)?.status).toBe("completed");
    expect(await auth.canSignIn(registered.credentialId)).toBe(true);
    expect(await auth.signInBlock(registered.credentialId)).toBeNull();
    expect(await auth.canUseSession(session(fixture.member.authUserId, registered.sessionId, fixture.recoveryId))).toBe(true);
  });

  it("keeps revocation pending after an uncertain main write and does not widen retry deletion", async () => {
    const fixture = await memberRecovery();
    const firstRegistered = await registerRecoveryPasskey(fixture.member.authUserId, fixture.recoveryId, "uncertain-first");
    let failOnce = true;
    const uncertainDb: GroupDatabase = {
      prepare: (sql) => db.prepare(sql),
      batch: async <T>(statements: GroupStatement[]) => {
        if (failOnce) {
          failOnce = false;
          throw new Error("main outcome unknown");
        }
        return db.batch<T>(statements);
      },
    };
    const uncertainRecovery = groupRecovery({ db: uncertainDb, sendLogDb: sendDb, secrets, now: () => now });
    await expect(uncertainRecovery.finalizeRecovery(fixture.recoveryId, firstRegistered.credentialId))
      .rejects.toThrow("main outcome unknown");
    expect(revocation(fixture.recoveryId)).toMatchObject({
      status: "pending", keptPasskeyId: firstRegistered.passkeyId, sessionId: firstRegistered.sessionId,
    });
    expect(passkeyIds(fixture.member.authUserId)).toEqual([
      `passkey-old-${fixture.member.authUserId}`, firstRegistered.passkeyId,
    ].sort());
    expect(sessionIds(fixture.member.authUserId)).toEqual([
      `session-old-${fixture.member.authUserId}`, firstRegistered.sessionId,
    ].sort());

    const secondRead = await recovery.readRecoveryLink(fixture.issued.token);
    const secondProof = await verifyRegistrationTicket(secrets.auth, secondRead.ticket, now);
    if (secondProof?.entrance.kind !== "recovery") throw new Error("second recovery ticket missing");
    expect(secondProof.entrance.recoveryId).not.toBe(fixture.recoveryId);
    const secondRegistered = await registerRecoveryPasskey(fixture.member.authUserId, secondProof.entrance.recoveryId, "uncertain-second");

    await recovery.runMaintenance();
    expect(revocation(fixture.recoveryId)?.status).toBe("completed");
    expect(passkeyIds(fixture.member.authUserId)).toEqual([firstRegistered.passkeyId, secondRegistered.passkeyId].sort());
    expect(sessionIds(fixture.member.authUserId)).toEqual([firstRegistered.sessionId, secondRegistered.sessionId].sort());
    const auth = registrationAuth(db, sendDb);
    expect(await auth.canSignIn(firstRegistered.credentialId)).toBe(true);
    expect(await auth.canSignIn(secondRegistered.credentialId)).toBe(false);
  });

  it("does not let another round overwrite the pending revocation or kept credentials", async () => {
    const fixture = await memberRecovery();
    const firstRegistered = await registerRecoveryPasskey(fixture.member.authUserId, fixture.recoveryId, "pending-first");
    const link = latestLink();
    if (!link) throw new Error("link missing");
    sendSqlite.prepare(`INSERT INTO revocations
      (id, auth_user_id, kept_passkey_id, session_id, recovery_link_id, status, created_at)
      VALUES (?, ?, ?, ?, ?, 'pending', ?)`)
      .run(fixture.recoveryId, fixture.member.authUserId, firstRegistered.passkeyId, firstRegistered.sessionId, link.id, now);

    const secondRead = await recovery.readRecoveryLink(fixture.issued.token);
    const secondProof = await verifyRegistrationTicket(secrets.auth, secondRead.ticket, now);
    if (secondProof?.entrance.kind !== "recovery") throw new Error("second recovery ticket missing");
    const secondRegistered = await registerRecoveryPasskey(fixture.member.authUserId, secondProof.entrance.recoveryId, "pending-second");
    await expect(recovery.finalizeRecovery(secondProof.entrance.recoveryId, secondRegistered.credentialId))
      .rejects.toMatchObject({ code: "recovery_unusable" });

    expect(revocation(fixture.recoveryId)).toMatchObject({
      status: "pending", keptPasskeyId: firstRegistered.passkeyId, sessionId: firstRegistered.sessionId,
    });
    expect(revocation(secondProof.entrance.recoveryId)).toBeUndefined();
    const attempts = JSON.parse(latestLink()?.recoveryAttempts ?? "{}");
    expect(attempts[fixture.recoveryId]).toBeDefined();
    expect(attempts[secondProof.entrance.recoveryId]).toBeDefined();
    expect(passkeyIds(fixture.member.authUserId)).toEqual([
      `passkey-old-${fixture.member.authUserId}`, firstRegistered.passkeyId, secondRegistered.passkeyId,
    ].sort());
  });

  it("rereads an uncompleted revocation as pending until cron completes it", async () => {
    const fixture = await memberRecovery();
    const registered = await registerRecoveryPasskey(fixture.member.authUserId, fixture.recoveryId, "stopped-after-main");
    const stoppingSendDb: GroupDatabase = {
      prepare: (sql) => {
        if (sql.includes("UPDATE revocations SET status = 'completed'")) throw new Error("synthetic stop");
        return sendDb.prepare(sql);
      },
      batch: async <T>(statements: GroupStatement[]) => sendDb.batch<T>(statements),
    };
    const stoppingRecovery = groupRecovery({ db, sendLogDb: stoppingSendDb, secrets, now: () => now });
    await expect(stoppingRecovery.finalizeRecovery(fixture.recoveryId, registered.credentialId))
      .rejects.toThrow("synthetic stop");

    expect(latestLink()?.completedRecoveryId).toBe(fixture.recoveryId);
    expect(revocation(fixture.recoveryId)?.status).toBe("pending");
    expect(await recovery.readMemberResult(fixture.issued.token, fixture.ticket)).toEqual({ recovered: false });
    const auth = registrationAuth(db, sendDb);
    expect(await auth.canSignIn(registered.credentialId)).toBe(false);

    await recovery.runMaintenance();
    expect(revocation(fixture.recoveryId)?.status).toBe("completed");
    expect(await recovery.readMemberResult(fixture.issued.token, fixture.ticket)).toEqual({ recovered: true });
    expect(await auth.canSignIn(registered.credentialId)).toBe(true);
  });

  it("removes a session created after recovery confirmation wins the sign-in race", async () => {
    const fixture = await memberRecovery();
    const registered = await registerRecoveryPasskey(fixture.member.authUserId, fixture.recoveryId, "sign-in-race");
    const auth = registrationAuth(db, sendDb);
    const oldCredential = `credential-old-${fixture.member.authUserId}`;
    expect(await auth.signInBlock(oldCredential)).toBeNull();
    await recovery.finalizeRecovery(fixture.recoveryId, registered.credentialId);

    const racedSessionId = "session-racing-old-key";
    addSession(fixture.member.authUserId, racedSessionId);
    expect(await auth.confirmSignInSession(oldCredential, racedSessionId)).toBe("forbidden");
    expect(sessionIds(fixture.member.authUserId)).not.toContain(racedSessionId);
    const origin = "https://yoin.example";
    const response = await groupRequest("me", new Request(`${origin}/api/test`, {
      headers: new Headers({ Origin: origin }),
    }), {
      DB: db, SEND_LOG_DB: sendDb, BETTER_AUTH_SECRET: secrets.auth, INVITE_TOKEN_SECRET: secrets.invite,
      RECOVERY_TOKEN_SECRET: secrets.recovery, SETUP_PASSPHRASE: secrets.setup, MAINTENANCE: "0",
    }, session(fixture.member.authUserId, racedSessionId), "", "");
    expect(response.status).toBe(401);
  });

  it("denies a pre-completion session that remains after revocation completion", async () => {
    const fixture = await memberRecovery();
    const registered = await registerRecoveryPasskey(fixture.member.authUserId, fixture.recoveryId, "remaining-race");
    const remainingSessionId = "session-remaining-old-key";
    const createdBeforeCompletion = sendTime() - 1000;
    await recovery.finalizeRecovery(fixture.recoveryId, registered.credentialId);
    addSession(fixture.member.authUserId, remainingSessionId, null, createdBeforeCompletion);

    expect(sessionIds(fixture.member.authUserId)).toContain(remainingSessionId);
    const auth = registrationAuth(db, sendDb);
    expect(await auth.canUseSession(session(fixture.member.authUserId, remainingSessionId))).toBe(false);
    const origin = "https://yoin.example";
    const response = await groupRequest("me", new Request(`${origin}/api/test`, {
      headers: new Headers({ Origin: origin }),
    }), {
      DB: db, SEND_LOG_DB: sendDb, BETTER_AUTH_SECRET: secrets.auth, INVITE_TOKEN_SECRET: secrets.invite,
      RECOVERY_TOKEN_SECRET: secrets.recovery, SETUP_PASSPHRASE: secrets.setup, MAINTENANCE: "0",
    }, session(fixture.member.authUserId, remainingSessionId), "", "");
    expect(response.status).toBe(401);
  });

  it("does not confirm the main database when the revocation record cannot be written", async () => {
    const fixture = await memberRecovery();
    const registered = await registerRecoveryPasskey(fixture.member.authUserId, fixture.recoveryId, "send-failure");
    const brokenDb: GroupDatabase = { ...sendDb, prepare: () => { throw new Error("synthetic send-log failure"); } };
    await expect(makeRecovery(brokenDb).finalizeRecovery(fixture.recoveryId, registered.credentialId)).rejects.toThrow("synthetic send-log failure");
    expect(latestLink()?.usedAt).toBeNull();
    expect(revocation(fixture.recoveryId)).toBeUndefined();
  });

  it("aborts an expired recovery without touching old credentials", async () => {
    const fixture = await memberRecovery();
    const registered = await registerRecoveryPasskey(fixture.member.authUserId, fixture.recoveryId, "abort-member");
    sqlite.prepare("UPDATE groups_recovery_links SET expires_at = ? WHERE id = (SELECT id FROM groups_recovery_links ORDER BY created_at DESC LIMIT 1)")
      .run(now + 1);
    now += 2;
    await expect(recovery.finalizeRecovery(fixture.recoveryId, registered.credentialId))
      .rejects.toMatchObject({ code: "recovery_unusable" });
    expect(revocation(fixture.recoveryId)).toMatchObject({ status: "aborted", abortReason: "main_rejected", revokedAt: null });
    expect(passkeyIds(fixture.member.authUserId)).toEqual([`passkey-old-${fixture.member.authUserId}`]);
    expect(sessionIds(fixture.member.authUserId)).toEqual([`session-old-${fixture.member.authUserId}`]);
    const auth = registrationAuth(db, sendDb);
    expect(await auth.canSignIn(`credential-old-${fixture.member.authUserId}`)).toBe(true);
    expect(await auth.canUseSession(session(fixture.member.authUserId))).toBe(true);
  });


  it("aborts only a revoked link's round while another round stays pending and blocked", async () => {
    const first = await memberRecovery();
    const firstRegistered = await registerRecoveryPasskey(first.member.authUserId, first.recoveryId, "abort-first");
    now += 1;
    const replacement = await recovery.issueRecoveryLink(first.owner.authUserId, first.owner.groupId, first.member.userId, { id: newUuid7(now) });
    const replacementRead = await recovery.readRecoveryLink(replacement.token);
    const replacementProof = await verifyRegistrationTicket(secrets.auth, replacementRead.ticket, now);
    if (replacementProof?.entrance.kind !== "recovery") throw new Error("replacement recovery ticket missing");
    expect(replacementProof.entrance.recoveryId).not.toBe(first.recoveryId);
    const secondRegistered = await registerRecoveryPasskey(first.member.authUserId, replacementProof.entrance.recoveryId, "keep-second");

    await expect(recovery.finalizeRecovery(first.recoveryId, firstRegistered.credentialId))
      .rejects.toMatchObject({ code: "recovery_unusable" });
    expect(revocation(first.recoveryId)).toMatchObject({ status: "aborted", abortReason: "main_rejected" });
    expect(passkeyIds(first.member.authUserId)).toEqual([
      secondRegistered.passkeyId, `passkey-old-${first.member.authUserId}`,
    ]);
    expect(sessionIds(first.member.authUserId)).toEqual([
      secondRegistered.sessionId, `session-old-${first.member.authUserId}`,
    ]);
    const attempts = JSON.parse(latestLink()?.recoveryAttempts ?? "{}");
    expect(attempts[first.recoveryId]).toBeUndefined();
    expect(attempts[replacementProof.entrance.recoveryId]).toBeDefined();
    const auth = registrationAuth(db, sendDb);
    expect(await auth.canSignIn(`credential-old-${first.member.authUserId}`)).toBe(true);
    expect(await auth.canUseSession(session(first.member.authUserId))).toBe(true);
    expect(await auth.canSignIn(secondRegistered.credentialId)).toBe(false);
    expect(await auth.canUseSession(session(first.member.authUserId, secondRegistered.sessionId, replacementProof.entrance.recoveryId))).toBe(false);
    await expect(recovery.readRecoveryLink(first.issued.token)).rejects.toMatchObject({ code: "recovery_unusable" });
    await expect(recovery.readRecoveryLink(replacement.token)).resolves.toMatchObject({ displayName: first.member.displayName });
  });

  it("accepts a record inside the eleven-minute window and refuses one at the cutoff", async () => {
    const allowed = await memberRecovery();
    const allowedRegistered = await registerRecoveryPasskey(allowed.member.authUserId, allowed.recoveryId, "inside-window");
    const allowedLink = latestLink();
    if (!allowedLink) throw new Error("link missing");
    setMemberTicketTime(allowedLink.id, allowed.recoveryId, sendTime() - recoveryRecordWindow + 1_000);
    await recovery.finalizeRecovery(allowed.recoveryId, allowedRegistered.credentialId);
    expect(revocation(allowed.recoveryId)?.status).toBe("completed");

    const refusedLinkId = newUuid7(now);
    const issued = await recovery.issueRecoveryLink(allowed.owner.authUserId, allowed.owner.groupId, allowed.member.userId, { id: refusedLinkId });
    const read = await recovery.readRecoveryLink(issued.token);
    const proof = await verifyRegistrationTicket(secrets.auth, read.ticket, now);
    if (proof?.entrance.kind !== "recovery") throw new Error("refused recovery ticket missing");
    const refusedRegistered = await registerRecoveryPasskey(allowed.member.authUserId, proof.entrance.recoveryId, "outside-window");
    setMemberTicketTime(refusedLinkId, proof.entrance.recoveryId, sendTime() - recoveryRecordWindow);
    await expect(recovery.finalizeRecovery(proof.entrance.recoveryId, refusedRegistered.credentialId))
      .rejects.toMatchObject({ code: "recovery_unusable" });
    expect(revocation(proof.entrance.recoveryId)).toBeUndefined();
    expect(latestLink()?.completedRecoveryId).not.toBe(proof.entrance.recoveryId);
  });

  it("resumes after main confirmation and marks an already cleaned abort as aborted", async () => {
    const fixture = await memberRecovery();
    const registered = await registerRecoveryPasskey(fixture.member.authUserId, fixture.recoveryId, "resume-complete");
    const link = latestLink();
    if (!link) throw new Error("link missing");
    sendSqlite.prepare(`INSERT INTO revocations
      (id, auth_user_id, kept_passkey_id, session_id, recovery_link_id, status, created_at)
      VALUES (?, ?, ?, ?, ?, 'pending', ?)`)
      .run(fixture.recoveryId, fixture.member.authUserId, registered.passkeyId, registered.sessionId, link.id, now);
    await recovery.runMaintenance();
    expect(revocation(fixture.recoveryId)?.status).toBe("completed");
    expect(passkeyIds(fixture.member.authUserId)).toEqual([registered.passkeyId]);

    now += 1;
    const second = await recovery.issueRecoveryLink(fixture.owner.authUserId, fixture.owner.groupId, fixture.member.userId, { id: newUuid7(now) });
    const read = await recovery.readRecoveryLink(second.token);
    const proof = await verifyRegistrationTicket(secrets.auth, read.ticket, now);
    if (proof?.entrance.kind !== "recovery") throw new Error("second recovery ticket missing");
    const cleaned = await registerRecoveryPasskey(fixture.member.authUserId, proof.entrance.recoveryId, "resume-abort");
    const secondLink = latestLink();
    if (!secondLink) throw new Error("second link missing");
    sendSqlite.prepare(`INSERT INTO revocations
      (id, auth_user_id, kept_passkey_id, session_id, recovery_link_id, status, created_at)
      VALUES (?, ?, ?, ?, ?, 'pending', ?)`)
      .run(proof.entrance.recoveryId, fixture.member.authUserId, cleaned.passkeyId, cleaned.sessionId, secondLink.id, now);
    sqlite.prepare("DELETE FROM auth_passkey WHERE id = ?").run(cleaned.passkeyId);
    sqlite.prepare("DELETE FROM auth_session WHERE id = ?").run(cleaned.sessionId);
    sqlite.prepare("UPDATE groups_recovery_links SET recovery_attempts = json_remove(recovery_attempts, ?) WHERE id = ?")
      .run(`$.${proof.entrance.recoveryId}`, secondLink.id);
    await recovery.runMaintenance();
    expect(revocation(proof.entrance.recoveryId)).toMatchObject({ status: "aborted", abortReason: "main_rejected" });
  });
});

describe("C06 recovery schema", () => {
  it("enforces recovery-link and revocation constraints", async () => {
    const ownerData = await createOwner();
    const member = createMember(ownerData.groupId);
    expect(() => sqlite.prepare(`INSERT INTO groups_recovery_links
      (id, user_id, group_id, created_by, token_hash, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(newUuid7(now), ownerData.userId, ownerData.groupId, ownerData.userId, "x", now, now))
      .toThrow(/groups_recovery_different_user/u);
    expect(() => sqlite.prepare(`INSERT INTO groups_recovery_links
      (id, user_id, group_id, created_by, token_hash, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(newUuid7(now), "missing-user", ownerData.groupId, ownerData.userId, "missing-user-token", now, now))
      .toThrow(/FOREIGN KEY/u);
    const insertLink = sqlite.prepare(`INSERT INTO groups_recovery_links
      (id, user_id, group_id, created_by, token_hash, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`);
    insertLink.run(newUuid7(now), member.userId, ownerData.groupId, ownerData.userId, "x", now, now);
    expect(() => insertLink.run(newUuid7(now), member.userId, ownerData.groupId, ownerData.userId, "x", now, now))
      .toThrow(/UNIQUE constraint failed/u);
    expect(() => sendSqlite.prepare("INSERT INTO revocations (id, auth_user_id, kept_passkey_id, session_id, status, created_at) VALUES ('bad', 'u', 'p', 's', 'unknown', 1)")
      .run()).toThrow(/revocations_status_check/u);
    sendSqlite.prepare(`INSERT INTO revocations (id, auth_user_id, kept_passkey_id, session_id, status, created_at)
      VALUES ('one', 'u', 'p', 's', 'pending', 1)`).run();
    expect(() => sendSqlite.prepare(`INSERT INTO revocations (id, auth_user_id, kept_passkey_id, session_id, status, created_at)
      VALUES ('two', 'u', 'p2', 's2', 'pending', 1)`).run()).toThrow(/UNIQUE constraint failed/u);
    expect(sqlite.prepare("SELECT name FROM pragma_table_info('auth_session') WHERE name = 'recoveryId'").get()).toBeDefined();
    expect(member.userId).not.toBe(ownerData.userId);
  });
  it("deletes terminal revocation records after ninety days while keeping pending records", async () => {
    const day = 24 * 60 * 60_000;
    const cutoff = now - 91 * day;
    const recent = now - 89 * day;
    const rows = [
      ["old-complete", "completed", cutoff, cutoff],
      ["old-abort", "aborted", cutoff, null],
      ["old-pending", "pending", cutoff, null],
      ["new-complete", "completed", recent, recent],
      ["new-abort", "aborted", recent, null],
    ] as const;
    for (const [recordId, status, createdAt, revokedAt] of rows) {
      sendSqlite.prepare(`INSERT INTO revocations (id, auth_user_id, kept_passkey_id, session_id, recovery_link_id, status, created_at, revoked_at, abort_reason)
        VALUES (?, 'auth', 'passkey', 'session', NULL, ?, ?, ?, NULL)`).run(recordId, status, createdAt, revokedAt);
    }

    expect(await recovery.cleanupFinishedRevocations(now)).toBe(2);
    expect(sendSqlite.prepare("SELECT id FROM revocations ORDER BY id").all().map((row) => row.id)).toEqual([
      "new-abort", "new-complete", "old-pending",
    ]);
    expect(await recovery.cleanupFinishedRevocations(now)).toBe(0);
  });

});
