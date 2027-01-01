import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { groupRecovery, groupRegistration, newUuid7, registrationAuth, verifyRegistrationTicket } from "../../../src/contexts/group/index.ts";
import type { GroupDatabase, GroupStatement } from "../../../src/contexts/group/index.ts";

const migrations = "db/migrations";
const hour = 60 * 60_000;
// 送信記録のSQLは実際の時刻を使うので、固定の日付にすると、その日を過ぎたときに落ちる。
const start = Date.now() - hour;
let sqlite: DatabaseSync;
let sendSqlite: DatabaseSync;
let db: GroupDatabase;
let sendDb: GroupDatabase;
let now: number;

function database(source: DatabaseSync): GroupDatabase {
  class Statement implements GroupStatement {
    constructor(readonly sql: string, readonly values: (string | number | null)[] = []) {}
    bind(...values: (string | number | null)[]): Statement { return new Statement(this.sql, values); }
    async first<T>(): Promise<T | null> {
      return (source.prepare(this.sql).get(...this.values) as T | undefined) ?? null;
    }
    async all<T>(): Promise<{ results: T[] }> { return this.execute<T>(); }
    execute<T>(): { results: T[] } {
      return { results: source.prepare(this.sql).all(...this.values) as T[] };
    }
  }
  return {
    prepare: (sql) => new Statement(sql),
    async batch<T>(statements: GroupStatement[]) {
      source.exec("BEGIN");
      try {
        const results = statements.map((stmt) => (stmt as Statement).execute<T>());
        source.exec("COMMIT");
        return results;
      } catch (error) {
        source.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

function applyMigrations(target: DatabaseSync, directory: string) {
  target.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync(directory).filter((name) => name.endsWith(".sql")).sort()) {
    target.exec(readFileSync(join(directory, file), "utf8"));
  }
}

function makeRecovery() {
  return groupRecovery({
    db,
    sendLogDb: sendDb,
    secrets: { auth: "fixture-auth", recovery: "fixture-recovery" },
    now: () => now,
  });
}

function addPasskey(id: string, authUserId: string, credentialId = `cred-${id}`) {
  sqlite.prepare(`INSERT INTO auth_passkey (id, userId, publicKey, credentialID, counter, deviceType, backedUp)
    VALUES (?, ?, 'public', ?, 0, 'singleDevice', 0)`).run(id, authUserId, credentialId);
}

function addSession(id: string, authUserId: string, recoveryId: string | null = null, createdAt = start) {
  sqlite.prepare(`INSERT INTO auth_session (id, userId, token, expiresAt, createdAt, updatedAt, recoveryId)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, authUserId, `token-${id}`, createdAt + 30 * 24 * hour, createdAt, createdAt, recoveryId);
}

function addUser(kind: "owner" | "member") {
  const auth = `auth-${kind}`;
  const user = `user-${kind}`;
  sqlite.prepare("INSERT INTO auth_user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 0, ?, ?)")
    .run(auth, kind, `${kind}@example.invalid`, start, start);
  sqlite.prepare("INSERT INTO groups_users (id, auth_user_id, display_name, status, created_at) VALUES (?, ?, ?, 'active', ?)")
    .run(user, auth, kind, start);
  return { auth, user };
}

function insertBase() {
  const owner = addUser("owner");
  const member = addUser("member");
  sqlite.prepare("INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at) VALUES ('group-1', 'Group', ?, 'shared', 'active', ?)")
    .run(owner.user, start);
  for (const user of [owner.user, member.user]) {
    sqlite.prepare("INSERT INTO groups_members (group_id, user_id, joined_at, status) VALUES ('group-1', ?, ?, 'active')")
      .run(user, start);
  }
  sqlite.prepare(`INSERT INTO groups_setup_state (id, owner_user_id, recovery_attempts, completed_recovery_id)
    VALUES (1, ?, '{}', NULL) ON CONFLICT(id) DO UPDATE SET owner_user_id = excluded.owner_user_id`).run(owner.user);
  return { owner, member };
}

function insertLink(attempts: Record<string, unknown>, id = "link-1") {
  sqlite.prepare(`INSERT INTO groups_recovery_links
    (id, user_id, group_id, created_by, token_hash, expires_at, used_at, revoked_at, recovery_attempts, completed_recovery_id, created_at)
    VALUES (?, 'user-member', 'group-1', 'user-owner', ?, ?, NULL, NULL, ?, NULL, ?)`)
    .run(id, `hash-${id}`, now + hour, JSON.stringify(attempts), start);
  return id;
}

function insertRevocation(id: string, options: {
  authUserId?: string;
  passkey?: string;
  session?: string;
  link?: string | null;
  status?: "pending" | "completed" | "aborted";
  createdAt?: number;
  revokedAt?: number | null;
} = {}) {
  sendSqlite.prepare(`INSERT INTO revocations
    (id, auth_user_id, kept_passkey_id, session_id, recovery_link_id, status, created_at, revoked_at, abort_reason)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, options.authUserId ?? "auth-member", options.passkey ?? `passkey-${id}`, options.session ?? `session-${id}`,
      options.link === undefined ? "link-1" : options.link, options.status ?? "completed",
      options.createdAt ?? now - 20 * 60_000, options.revokedAt ?? now - 10 * 60_000,
      options.status === "aborted" ? "main_rejected" : null);
}

function passkeyIds(authUserId: string) {
  return sqlite.prepare("SELECT id FROM auth_passkey WHERE userId = ? ORDER BY id").all(authUserId).map((row) => String(row.id));
}

function sessionIds(authUserId: string) {
  return sqlite.prepare("SELECT id FROM auth_session WHERE userId = ? ORDER BY id").all(authUserId).map((row) => String(row.id));
}

function attemptObject(ticketIssuedAt: number, passkeyId: string, sessionId: string, previousCompletedRecoveryId: string | null = null) {
  return {
    ticket_issued_at: ticketIssuedAt,
    passkey_id: passkeyId,
    session_id: sessionId,
    ...(previousCompletedRecoveryId === null ? {} : { previous_completed_recovery_id: previousCompletedRecoveryId }),
  };
}

beforeEach(() => {
  sqlite = new DatabaseSync(":memory:");
  applyMigrations(sqlite, migrations);
  db = database(sqlite);
  sendSqlite = new DatabaseSync(":memory:");
  applyMigrations(sendSqlite, join(migrations, "send-log"));
  sendDb = database(sendSqlite);
  now = start + hour;
  vi.spyOn(Date, "now").mockReturnValue(now);
  insertBase();
});

afterEach(() => {
  vi.restoreAllMocks();
  sqlite.close();
  sendSqlite.close();
});

describe("D03 revocation reconciliation after a main D1 rollback", () => {
  it("reapplies a completed member revocation without revoking the kept passkey", async () => {
    const recoveryId = "recovery-complete-member";
    addPasskey("passkey-old-member", "auth-member", "cred-old-member");
    addPasskey("passkey-complete", "auth-member", "cred-complete");
    addSession("session-old-member", "auth-member");
    addSession("session-complete", "auth-member", recoveryId, now - 5 * 60_000);
    const linkId = insertLink({ [recoveryId]: attemptObject(now - 15 * 60_000, "passkey-complete", "session-complete") });
    insertRevocation(recoveryId, { passkey: "passkey-complete", session: "session-complete" });

    const result = await makeRecovery().reconcileRevocationsAfterRollback();
    expect(result).toMatchObject({ processed: 1, completed: 1, remaining: 0 });
    expect(passkeyIds("auth-member")).toEqual(["passkey-complete"]);
    expect(sessionIds("auth-member")).toEqual(["session-complete"]);
    const link = sqlite.prepare(`SELECT used_at AS usedAt, completed_recovery_id AS completedRecoveryId,
      recovery_attempts AS attempts FROM groups_recovery_links WHERE id = ?`).get(linkId) as Record<string, unknown>;
    expect(link).toMatchObject({ usedAt: now - 10 * 60_000, completedRecoveryId: recoveryId, attempts: "{}" });
  });

  it("reapplies a completed owner revocation and keeps the latest completion marker", async () => {
    const recoveryId = "recovery-complete-owner";
    addPasskey("passkey-old-owner", "auth-owner", "cred-old-owner");
    addPasskey("passkey-owner-new", "auth-owner", "cred-owner-new");
    addSession("session-old-owner", "auth-owner");
    addSession("session-owner-new", "auth-owner", recoveryId, now - 5 * 60_000);
    sqlite.prepare("UPDATE groups_setup_state SET recovery_attempts = ?, completed_recovery_id = NULL WHERE id = 1")
      .run(JSON.stringify({ [recoveryId]: attemptObject(now - 15 * 60_000, "passkey-owner-new", "session-owner-new") }));
    insertRevocation(recoveryId, {
      authUserId: "auth-owner", passkey: "passkey-owner-new", session: "session-owner-new", link: null,
    });

    const result = await makeRecovery().reconcileRevocationsAfterRollback();
    expect(result).toMatchObject({ processed: 1, completed: 1, remaining: 0 });
    expect(passkeyIds("auth-owner")).toEqual(["passkey-owner-new"]);
    expect(sessionIds("auth-owner")).toEqual(["session-owner-new"]);
    const state = sqlite.prepare(`SELECT completed_recovery_id AS completedRecoveryId, recovery_attempts AS attempts
      FROM groups_setup_state WHERE id = 1`).get() as Record<string, unknown>;
    expect(state).toMatchObject({ completedRecoveryId: recoveryId, attempts: "{}" });
  });

  it("continues a safe pending member recovery to completion", async () => {
    const recoveryId = "recovery-pending-member";
    addPasskey("passkey-old-member", "auth-member", "cred-old-member");
    addPasskey("passkey-pending", "auth-member", "cred-pending");
    addSession("session-old-member", "auth-member");
    addSession("session-pending", "auth-member", recoveryId, now - 5 * 60_000);
    const linkId = insertLink({ [recoveryId]: attemptObject(now - 5 * 60_000, "passkey-pending", "session-pending") });
    insertRevocation(recoveryId, { passkey: "passkey-pending", session: "session-pending", status: "pending", revokedAt: null });

    const result = await makeRecovery().reconcileRevocationsAfterRollback();
    expect(result).toMatchObject({ completed: 1, attention: 0 });
    expect(sendSqlite.prepare("SELECT status FROM revocations WHERE id = ?").get(recoveryId)?.status).toBe("completed");
    expect(passkeyIds("auth-member")).toEqual(["passkey-pending"]);
    const link = sqlite.prepare(`SELECT used_at AS usedAt, completed_recovery_id AS completedRecoveryId,
      recovery_attempts AS attempts FROM groups_recovery_links WHERE id = ?`).get(linkId) as Record<string, unknown>;
    expect(link).toMatchObject({ usedAt: now, completedRecoveryId: recoveryId, attempts: "{}" });
  });

  it("cleans only the aborted round and leaves another unconfirmed round locked out", async () => {
    const abortedId = "recovery-aborted";
    const otherId = "recovery-other";
    addPasskey("passkey-old-member", "auth-member", "cred-old-member");
    addPasskey("passkey-aborted", "auth-member", "cred-aborted");
    addPasskey("passkey-other", "auth-member", "cred-other");
    addSession("session-old-member", "auth-member");
    addSession("session-aborted", "auth-member", abortedId, now - 8 * 60_000);
    addSession("session-other", "auth-member", otherId, now - 7 * 60_000);
    insertLink({
      [abortedId]: attemptObject(now - 9 * 60_000, "passkey-aborted", "session-aborted"),
      [otherId]: attemptObject(now - 7 * 60_000, "passkey-other", "session-other"),
    });
    insertRevocation(abortedId, { passkey: "passkey-aborted", session: "session-aborted", status: "aborted" });

    const result = await makeRecovery().reconcileRevocationsAfterRollback();
    expect(result).toMatchObject({ processed: 1, aborted: 1, remaining: 0 });
    expect(passkeyIds("auth-member")).toEqual(["passkey-old-member", "passkey-other"]);
    expect(sessionIds("auth-member")).toEqual(["session-old-member", "session-other"]);
    const attempts = JSON.parse(String(sqlite.prepare("SELECT recovery_attempts AS attempts FROM groups_recovery_links WHERE id = 'link-1'")
      .get()?.attempts)) as Record<string, unknown>;
    expect(Object.keys(attempts)).toEqual([otherId]);
    const auth = registrationAuth(db, sendDb);
    expect(await auth.signInBlock("cred-old-member")).toBeNull();
    expect(await auth.signInBlock("cred-other")).toBe("recovery_pending");
    expect(await auth.canUseSession({
      authSessionId: "session-old-member", authUserId: "auth-member", registrationTicketId: null, recoveryId: null,
    })).toBe(true);
    expect(await auth.canUseSession({
      authSessionId: "session-other", authUserId: "auth-member", registrationTicketId: null, recoveryId: otherId,
    })).toBe(false);
  });

  it("keeps an unsafe pending revocation pending and locked after the global restart", async () => {
    const recoveryId = "recovery-unsafe";
    addPasskey("passkey-old-member", "auth-member", "cred-old-member");
    addSession("session-old-member", "auth-member");
    insertRevocation(recoveryId, { passkey: "passkey-missing", session: "session-missing", status: "pending", revokedAt: null });
    const errors: unknown[][] = [];
    const errorLog = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => { errors.push(args); });

    const result = await makeRecovery().reconcileRevocationsAfterRollback();
    expect(result).toMatchObject({ processed: 0, attention: 1 });
    expect(sendSqlite.prepare("SELECT status, reconciled_pause_at AS reconciledPauseAt FROM revocations WHERE id = ?").get(recoveryId))
      .toMatchObject({ status: "pending", reconciledPauseAt: 0 });
    expect(errors).toEqual([["recovery_reconciliation_attention", { count: 1 }]]);
    expect(await registrationAuth(db, sendDb).signInBlock("cred-old-member")).toBe("recovery_pending");

    errorLog.mockClear();
    errors.length = 0;
    const skipped = await makeRecovery().reconcileRevocationsAfterRollback();
    expect(skipped).toMatchObject({ processed: 0, attention: 0, remaining: 0 });
    expect(errors).toEqual([]);

    sendSqlite.prepare("INSERT INTO control (id, paused_at, reconciled_at) VALUES (1, ?, ?)").run(now - 5 * 60_000, now);
    await makeRecovery().runMaintenance({ cleanup: false });
    expect(sendSqlite.prepare("SELECT status FROM revocations WHERE id = ?").get(recoveryId)?.status).toBe("pending");
    expect(errors).toEqual([]);
    await makeRecovery().runMaintenance({ cleanup: true });
    expect(errors).toEqual([["recovery_reconciliation_attention", { count: 1 }]]);
    expect(await registrationAuth(db, sendDb).signInBlock("cred-old-member")).toBe("recovery_pending");
  });


  it("restarts the owner recovery clock from a new ticket after reapplying the completed round", async () => {
    const recoveryId = "recovery-owner-expired-ticket";
    const originalTicketAt = now - 12 * 60_000;
    sqlite.prepare("UPDATE groups_setup_state SET recovery_attempts = ?, completed_recovery_id = NULL WHERE id = 1")
      .run(JSON.stringify({ [recoveryId]: { ticket_issued_at: originalTicketAt } }));
    insertRevocation(recoveryId, {
      authUserId: "auth-owner", passkey: "passkey-owner-missing", session: "session-owner-missing", link: null,
    });

    await makeRecovery().reconcileRevocationsAfterRollback();
    const cleared = sqlite.prepare("SELECT recovery_attempts AS attempts, completed_recovery_id AS completed FROM groups_setup_state WHERE id = 1")
      .get() as { attempts: string; completed: string };
    expect(JSON.parse(cleared.attempts)).toEqual({});
    expect(cleared.completed).toBe(recoveryId);

    const registration = groupRegistration({
      db,
      secrets: { auth: "fixture-auth", invite: "fixture-invite", setup: "fixture-setup" },
      now: () => now,
      discardRegistration: async () => {},
    });
    const result = await registration.verifySetup({ passphrase: "fixture-setup" });
    expect(result.ownerExists).toBe(true);
    const proof = await verifyRegistrationTicket("fixture-auth", result.ticket, now);
    if (proof?.entrance.kind !== "recovery") throw new Error("owner recovery ticket missing");
    expect(proof.entrance.recoveryId).not.toBe(recoveryId);
    const attempts = JSON.parse(String(sqlite.prepare("SELECT recovery_attempts FROM groups_setup_state WHERE id = 1").get()?.recovery_attempts)) as Record<string, Record<string, unknown>>;
    expect(attempts).toEqual({
      [proof.entrance.recoveryId]: {
        ticket_issued_at: now,
        previous_completed_recovery_id: recoveryId,
      },
    });
  });

  it("removes old credentials even when the completed round's new passkey is missing", async () => {
    const recoveryId = "recovery-missing-new-key";
    addPasskey("passkey-old-member", "auth-member", "cred-old-member");
    addSession("session-old-member", "auth-member");
    insertLink({ [recoveryId]: attemptObject(now - 15 * 60_000, "passkey-missing", "session-missing") });
    insertRevocation(recoveryId, { passkey: "passkey-missing", session: "session-missing" });

    const result = await makeRecovery().reconcileRevocationsAfterRollback();
    expect(result).toMatchObject({ processed: 1, completed: 1 });
    expect(passkeyIds("auth-member")).toEqual([]);
    expect(sessionIds("auth-member")).toEqual([]);
    expect(await registrationAuth(db, sendDb).signInBlock("cred-old-member")).toBe("forbidden");
  });

  async function registerRecoveryPasskey(authUserId: string, recoveryId: string, label: string) {
    const credentialId = `credential-${label}`;
    const passkeyId = `passkey-${label}`;
    const sessionId = `session-${label}`;
    await makeRecovery().writeRegisteredCredentials({
      id: passkeyId, name: null, publicKey: "public", userId: authUserId, credentialID: credentialId,
      counter: 0, deviceType: "singleDevice", backedUp: false, transports: "", createdAt: now, aaguid: null,
    }, {
      id: sessionId, expiresAt: now + 30 * 24 * hour, token: `token-${sessionId}`, createdAt: now, updatedAt: now,
      ipAddress: "", userAgent: "", userId: authUserId, registrationTicketId: `ticket-${label}`, recoveryId,
    });
    return { credentialId, passkeyId, sessionId };
  }

  it("lets a member register a replacement passkey after the completed round is reapplied without its new key", async () => {
    const recoveryId = "recovery-member-needs-new-key";
    insertLink({ [recoveryId]: attemptObject(now - 15 * 60_000, "passkey-missing", "session-missing") });
    insertRevocation(recoveryId, { passkey: "passkey-missing", session: "session-missing" });
    await makeRecovery().reconcileRevocationsAfterRollback();
    expect(passkeyIds("auth-member")).toEqual([]);

    const recovery = makeRecovery();
    const issued = await recovery.issueRecoveryLink("auth-owner", "group-1", "user-member", { id: newUuid7(now) });
    expect(issued.status).toBe(201);
    const read = await recovery.readRecoveryLink(issued.token);
    const proof = await verifyRegistrationTicket("fixture-auth", read.ticket, now);
    if (proof?.entrance.kind !== "recovery") throw new Error("member recovery ticket missing");
    const registered = await registerRecoveryPasskey("auth-member", proof.entrance.recoveryId, "member-replacement");
    await recovery.finalizeRecovery(proof.entrance.recoveryId, registered.credentialId);

    expect(await registrationAuth(db, sendDb).signInBlock(registered.credentialId)).toBeNull();
    expect(passkeyIds("auth-member")).toEqual([registered.passkeyId]);
    expect(sqlite.prepare("SELECT id FROM groups_users WHERE auth_user_id = 'auth-member'").get()?.id).toBe("user-member");
  });

  it("lets the owner register a replacement passkey after the completed round is reapplied without its new key", async () => {
    const recoveryId = "recovery-owner-needs-new-key";
    sqlite.prepare("UPDATE groups_setup_state SET recovery_attempts = ?, completed_recovery_id = NULL WHERE id = 1")
      .run(JSON.stringify({ [recoveryId]: attemptObject(now - 15 * 60_000, "passkey-missing", "session-missing") }));
    insertRevocation(recoveryId, {
      authUserId: "auth-owner", passkey: "passkey-missing", session: "session-missing", link: null,
    });
    await makeRecovery().reconcileRevocationsAfterRollback();
    expect(passkeyIds("auth-owner")).toEqual([]);

    const registration = groupRegistration({
      db,
      secrets: { auth: "fixture-auth", invite: "fixture-invite", setup: "fixture-setup" },
      now: () => now,
      discardRegistration: async () => {},
    });
    const result = await registration.verifySetup({ passphrase: "fixture-setup" });
    const proof = await verifyRegistrationTicket("fixture-auth", result.ticket, now);
    if (proof?.entrance.kind !== "recovery") throw new Error("owner recovery ticket missing");
    const registered = await registerRecoveryPasskey("auth-owner", proof.entrance.recoveryId, "owner-replacement");
    await makeRecovery().finalizeRecovery(proof.entrance.recoveryId, registered.credentialId);

    expect(await registrationAuth(db, sendDb).signInBlock(registered.credentialId)).toBeNull();
    expect(passkeyIds("auth-owner")).toEqual([registered.passkeyId]);
    expect(sqlite.prepare("SELECT id FROM groups_users WHERE auth_user_id = 'auth-owner'").get()?.id).toBe("user-owner");
  });

});
