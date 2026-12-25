import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import runFirstSlice from "../crons/first-slice.ts";
import { groupRequest } from "../routes/api/_group.ts";
import { d1Reconciliation } from "../src/d1-reconciliation.ts";
import { groupRecovery, newUuid7, revocationReconciliationQueryCosts } from "../src/contexts/group/index.ts";
import { notificationSender } from "../src/contexts/notification/index.ts";
import { D1QueryBudget, meteredDatabase } from "../src/d1-query-budget.ts";
import type { GroupDatabase, GroupStatement, RegistrationSession } from "../src/contexts/group/index.ts";
import type { ErasureJobId } from "../src/erasure-types.ts";

const migrations = "db/migrations";
const start = Date.UTC(2027, 0, 1);
const minute = 60_000;
const hour = 60 * minute;
const origin = "https://yoin.test";
let sqlite: DatabaseSync;
let sendSqlite: DatabaseSync;
let db: GroupDatabase;
let sendDb: GroupDatabase;
let now: number;
let idClock: number;
let queryCount: { count: number };

function database(source: DatabaseSync, counter: { count: number }): GroupDatabase {
  class Statement implements GroupStatement {
    constructor(readonly sql: string, readonly values: (string | number | null)[] = []) {}
    bind(...values: (string | number | null)[]): Statement { return new Statement(this.sql, values); }
    async first<T>(): Promise<T | null> {
      counter.count += 1;
      return (source.prepare(this.sql).get(...this.values) as T | undefined) ?? null;
    }
    async all<T>(): Promise<{ results: T[] }> {
      counter.count += 1;
      return this.execute<T>();
    }
    execute<T>(): { results: T[] } {
      return { results: source.prepare(this.sql).all(...this.values) as T[] };
    }
  }
  return {
    prepare: (sql) => new Statement(sql),
    async batch<T>(statements: GroupStatement[]) {
      counter.count += 1;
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

function objectlessStorage() {
  const deletes: string[] = [];
  return {
    deletes,
    storage: {
      async put() {},
      async get() { return null; },
      async delete(keys: string | string[]) {
        deletes.push(...(Array.isArray(keys) ? keys : [keys]));
      },
      async list() { return { objects: [], truncated: false }; },
    },
  };
}

function id() {
  idClock += 1;
  return newUuid7(start + idClock);
}

const userId = "00000000-0000-7000-8000-000000000101";
const authUserId = "auth-user";
const deviceA = "00000000-0000-7000-8000-000000000201";
const deviceB = "00000000-0000-7000-8000-000000000202";

function insertUserAndDevices() {
  sqlite.prepare("INSERT INTO auth_user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, 'User', 'u@example.invalid', 0, ?, ?)")
    .run(authUserId, start, start);
  sqlite.prepare("INSERT INTO auth_session (id, userId, token, expiresAt, createdAt, updatedAt) VALUES ('session-user', ?, 'token-user', ?, ?, ?)")
    .run(authUserId, start + hour, start, start);
  sqlite.prepare("INSERT INTO groups_users (id, auth_user_id, display_name, status, created_at) VALUES (?, ?, 'User', 'active', ?)")
    .run(userId, authUserId, start);
  for (const device of [deviceA, deviceB]) {
    sqlite.prepare(`INSERT INTO notification_push_subscriptions (id, user_id, endpoint, p256dh, auth, label, created_at, last_failed_at)
      VALUES (?, ?, ?, 'key', 'auth', 'Device', ?, NULL)`).run(device, userId, `https://push.example.invalid/${device}`, start);
  }
}

function insertReminder(overrides: Record<string, string | number | null> = {}) {
  const reminderId = id();
  const reminder = {
    id: reminderId,
    userId,
    dedupeKey: `ticket:application-${reminderId}:result`,
    sendAt: now - minute,
    attempts: 0,
    retryAt: null,
    recoverUntil: now + hour,
    title: "結果発表は1/5 12:00です",
    body: "Spring Live",
    url: null,
    status: "scheduled",
    claimedAt: null,
    sentAt: null,
    ...overrides,
  };
  sqlite.prepare(`INSERT INTO notification_reminders
    (id, user_id, dedupe_key, send_at, attempts, retry_at, recover_until, title, body, url, status, claimed_at, sent_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(reminder.id, reminder.userId, reminder.dedupeKey, reminder.sendAt, reminder.attempts, reminder.retryAt,
      reminder.recoverUntil, reminder.title, reminder.body, reminder.url, reminder.status, reminder.claimedAt, reminder.sentAt);
  return reminder;
}

function insertSendLog(reminderId: string, subscriptionId: string, sendAt: number, attemptNo = 1) {
  sendSqlite.prepare(`INSERT INTO send_log (reminder_id, push_subscription_id, attempt_no, sent_at, send_at)
    VALUES (?, ?, ?, ?, ?)`).run(reminderId, subscriptionId, attemptNo, sendAt, sendAt);
}

function reminderStatus(reminderId: string) {
  return sqlite.prepare(`SELECT status, retry_at AS retryAt, claimed_at AS claimedAt, sent_at AS sentAt
    FROM notification_reminders WHERE id = ?`).get(reminderId) as Record<string, unknown>;
}

function control() {
  return sendSqlite.prepare("SELECT paused_at AS pausedAt, reconciled_at AS reconciledAt FROM control WHERE id = 1")
    .get() as { pausedAt: number | null; reconciledAt: number | null } | undefined;
}

function resetQueryCount() {
  queryCount.count = 0;
}

function reconcile() {
  return d1Reconciliation({
    db,
    sendLogDb: sendDb,
    secrets: { auth: "fixture-auth", recovery: "fixture-recovery" },
    now: () => now,
  });
}

async function apiMe(maintenance: string) {
  const session: RegistrationSession = { authSessionId: "session-user", authUserId, registrationTicketId: null, recoveryId: null };
  const response = await groupRequest("me", new Request(`${origin}/api/me`, { headers: { Origin: origin } }), {
    DB: db,
    SEND_LOG_DB: sendDb,
    BETTER_AUTH_SECRET: "fixture-auth",
    INVITE_TOKEN_SECRET: "fixture-invite",
    RECOVERY_TOKEN_SECRET: "fixture-recovery",
    SETUP_PASSPHRASE: "fixture-setup",
    MAINTENANCE: maintenance,
  }, session, "");
  return { status: response.status, body: await response.json() as Record<string, unknown> };
}

beforeEach(() => {
  sqlite = new DatabaseSync(":memory:");
  applyMigrations(sqlite, migrations);
  queryCount = { count: 0 };
  db = database(sqlite, queryCount);
  sendSqlite = new DatabaseSync(":memory:");
  applyMigrations(sendSqlite, join(migrations, "send-log"));
  sendDb = database(sendSqlite, queryCount);
  now = start + hour;
  idClock = 0;
  vi.spyOn(Date, "now").mockReturnValue(now);
  insertUserAndDevices();
});

afterEach(() => {
  vi.restoreAllMocks();
  sqlite.close();
  sendSqlite.close();
});

describe("D01 and D02 reminder reconciliation", () => {
  it("stays within the query budget while marking logged reminders sent and uncertain reminders held", async () => {
    const pausedAt = now - 10 * minute;
    sendSqlite.prepare("INSERT INTO control (id, paused_at, reconciled_at) VALUES (1, ?, NULL)").run(pausedAt);
    const reminders = Array.from({ length: 20 }, () => insertReminder({ sendAt: pausedAt - minute }));
    const future = insertReminder({ sendAt: pausedAt + minute });
    const retimed = insertReminder({ sendAt: pausedAt - minute });
    for (const device of [deviceA, deviceB]) insertSendLog(reminders[0].id, device, reminders[0].sendAt);
    insertSendLog(reminders[1].id, deviceA, reminders[1].sendAt);
    insertSendLog(retimed.id, deviceA, pausedAt - 2 * minute);
    sqlite.prepare("UPDATE notification_reminders SET retry_at = ?, claimed_at = ?, status = 'sending', attempts = 1 WHERE id = ?")
      .run(pausedAt - 30_000, pausedAt - 40_000, reminders[2].id);

    resetQueryCount();
    const first = await reconcile().advance("0");
    expect(first).toMatchObject({
      state: "reconciling",
      recovery: { processed: 0, remaining: 0 },
      reminders: { processed: 11, sent: 1, held: 10, remaining: 10 },
    });
    expect(queryCount.count).toBeLessThanOrEqual(40);
    expect(reminderStatus(reminders[0].id)).toMatchObject({ status: "sent", sentAt: reminders[0].sendAt });
    expect(reminderStatus(reminders[1].id).status).toBe("held");
    expect(reminderStatus(reminders[2].id)).toMatchObject({ status: "held", retryAt: null, claimedAt: null });
    expect(reminderStatus(retimed.id).status).toBe("scheduled");
    expect(reminderStatus(future.id).status).toBe("scheduled");
    expect(control()).toMatchObject({ pausedAt, reconciledAt: null });
    expect(sqlite.prepare(`SELECT count(*) AS count FROM notification_reminder_deliveries
      WHERE reminder_id = ? AND status = 'sent'`).get(reminders[0].id)?.count).toBe(2);
    expect(sqlite.prepare(`SELECT count(*) AS count FROM notification_reminder_deliveries
      WHERE reminder_id = ? AND status = 'sent'`).get(retimed.id)?.count).toBe(0);

    resetQueryCount();
    const second = await reconcile().advance("0");
    expect(second).toMatchObject({ state: "reconciled", reminders: { processed: 10, held: 10, remaining: 0 } });
    expect(queryCount.count).toBeLessThanOrEqual(40);
    expect(reminderStatus(retimed.id).status).toBe("held");
    expect(control()).toMatchObject({ pausedAt, reconciledAt: now });
    expect(reminderStatus(future.id).status).toBe("scheduled");
    const logCount = Number(sendSqlite.prepare("SELECT count(*) AS count FROM send_log").get()?.count);
    resetQueryCount();
    await reconcile().advance("0");
    expect(Number(sendSqlite.prepare("SELECT count(*) AS count FROM send_log").get()?.count)).toBe(logCount);
  });

  it("requires reconciliation again on a second stop", async () => {
    const firstPause = now - 30 * minute;
    sendSqlite.prepare("INSERT INTO control (id, paused_at, reconciled_at) VALUES (1, ?, NULL)").run(firstPause);
    resetQueryCount();
    expect((await reconcile().advance("0")).state).toBe("reconciled");
    expect(control()).toMatchObject({ pausedAt: firstPause, reconciledAt: now });

    const secondPause = now + minute;
    now = secondPause;
    resetQueryCount();
    const stopped = await reconcile().advance("1");
    expect(stopped.state).toBe("maintenance");
    expect(control()).toMatchObject({ pausedAt: secondPause, reconciledAt: null });
    now = secondPause + minute;
    resetQueryCount();
    await reconcile().advance("1");
    expect(control()).toMatchObject({ pausedAt: secondPause, reconciledAt: null });

    insertReminder({ sendAt: secondPause - minute });
    now = secondPause + 2 * minute;
    resetQueryCount();
    const result = await reconcile().advance("0");
    expect(result).toMatchObject({ state: "reconciled", reminders: { processed: 1, held: 1 } });
    expect(control()).toMatchObject({ pausedAt: secondPause, reconciledAt: now });
  });

  it("keeps API closed while control is unreconciled and Cron does not send while maintenance is 1", async () => {
    const due = insertReminder({ sendAt: now - minute });
    sendSqlite.prepare("INSERT INTO control (id, paused_at, reconciled_at) VALUES (1, ?, NULL)").run(now - 2 * minute);
    const closed = await apiMe("0");
    expect(closed.status).toBe(503);
    expect(closed.body).toMatchObject({ code: "maintenance" });
    expect(reminderStatus(due.id).status).toBe("scheduled");
    await notificationSender({
      db,
      sendLogDb: sendDb,
      vapid: { privateKey: "broken-vapid-fixture", publicKey: "", subject: "mailto:fixture@example.invalid" },
      now: () => now,
    }).sendDueReminders({ cleanup: false });
    expect(reminderStatus(due.id).status).toBe("scheduled");

    sendSqlite.prepare("DELETE FROM control").run();
    const env = {
      DB: db,
      SEND_LOG_DB: sendDb,
      BETTER_AUTH_SECRET: "fixture-auth",
      RECOVERY_TOKEN_SECRET: "fixture-recovery",
      VAPID_PRIVATE_KEY: "broken-vapid-fixture",
      VAPID_PUBLIC_KEY: "",
      VAPID_SUBJECT: "mailto:fixture@example.invalid",
      MAINTENANCE: "1",
      STORAGE: objectlessStorage().storage,
    };
    await runFirstSlice(
      {} as Parameters<typeof runFirstSlice>[0],
      env as unknown as Parameters<typeof runFirstSlice>[1],
      {} as Parameters<typeof runFirstSlice>[2],
    );
    expect(control()).toMatchObject({ pausedAt: now, reconciledAt: null });
    expect(reminderStatus(due.id).status).toBe("scheduled");
  });

  it("does not delete merch images while rollback reconciliation remains", async () => {
    const pausedAt = now - 2 * minute;
    sendSqlite.prepare("INSERT INTO control (id, paused_at, reconciled_at) VALUES (1, ?, NULL)").run(pausedAt);
    for (let index = 0; index < 20; index += 1) {
      insertReminder({ sendAt: pausedAt - minute - index });
    }
    const key = "groups/group/items/rollback-waiting";
    sqlite.prepare("INSERT INTO merch_object_deletions (object_key, requested_at, attempts) VALUES (?, ?, 0)")
      .run(key, now - minute);
    const storage = objectlessStorage();
    const env = {
      DB: db,
      SEND_LOG_DB: sendDb,
      BETTER_AUTH_SECRET: "fixture-auth",
      RECOVERY_TOKEN_SECRET: "fixture-recovery",
      VAPID_PRIVATE_KEY: "broken-vapid-fixture",
      VAPID_PUBLIC_KEY: "",
      VAPID_SUBJECT: "mailto:fixture@example.invalid",
      MAINTENANCE: "0",
      STORAGE: storage.storage,
    };

    await runFirstSlice(
      {} as Parameters<typeof runFirstSlice>[0],
      env as unknown as Parameters<typeof runFirstSlice>[1],
      {} as Parameters<typeof runFirstSlice>[2],
    );

    expect(control()).toMatchObject({ pausedAt, reconciledAt: null });
    expect(storage.deletes).toEqual([]);
    expect(sqlite.prepare("SELECT count(*) AS count FROM merch_object_deletions WHERE object_key = ?").get(key)?.count).toBe(1);
  });

  it("does not run normal sending in the cron that finishes reconciliation", async () => {
    const pausedAt = now - 2 * minute;
    const dueAfterPause = insertReminder({ sendAt: now - minute });
    sendSqlite.prepare("INSERT INTO control (id, paused_at, reconciled_at) VALUES (1, ?, NULL)").run(pausedAt);
    const env = {
      DB: db,
      SEND_LOG_DB: sendDb,
      BETTER_AUTH_SECRET: "fixture-auth",
      RECOVERY_TOKEN_SECRET: "fixture-recovery",
      VAPID_PRIVATE_KEY: "broken-vapid-fixture",
      VAPID_PUBLIC_KEY: "",
      VAPID_SUBJECT: "mailto:fixture@example.invalid",
      MAINTENANCE: "0",
      STORAGE: objectlessStorage().storage,
    };

    await runFirstSlice(
      {} as Parameters<typeof runFirstSlice>[0],
      env as unknown as Parameters<typeof runFirstSlice>[1],
      {} as Parameters<typeof runFirstSlice>[2],
    );
    expect(control()?.pausedAt).toBe(pausedAt);
    expect(control()?.reconciledAt).not.toBeNull();
    expect(reminderStatus(dueAfterPause.id).status).toBe("scheduled");
  });

  it("treats a reminder due exactly at the pause time as reconciliation work", async () => {
    const pausedAt = now - minute;
    sendSqlite.prepare("INSERT INTO control (id, paused_at, reconciled_at) VALUES (1, ?, NULL)").run(pausedAt);
    const exact = insertReminder({ sendAt: pausedAt });
    resetQueryCount();
    const result = await reconcile().advance("0");
    expect(result).toMatchObject({ state: "reconciled", reminders: { processed: 1, held: 1, remaining: 0 } });
    expect(reminderStatus(exact.id).status).toBe("held");
  });

  it("finishes revocation work before reminder work within the cron query budget", async () => {
    const pausedAt = now - minute;
    sendSqlite.prepare("INSERT INTO control (id, paused_at, reconciled_at) VALUES (1, ?, NULL)").run(pausedAt);
    sqlite.prepare("INSERT INTO groups_setup_state (id, owner_user_id, recovery_attempts, completed_recovery_id) VALUES (1, ?, '{}', NULL)")
      .run(userId);
    sqlite.prepare(`INSERT INTO auth_passkey (id, userId, publicKey, credentialID, counter, deviceType, backedUp)
      VALUES ('passkey-old', ?, 'public', 'cred-old', 0, 'singleDevice', 0)`).run(authUserId);
    sqlite.prepare(`INSERT INTO auth_passkey (id, userId, publicKey, credentialID, counter, deviceType, backedUp)
      VALUES ('passkey-new', ?, 'public', 'cred-new', 0, 'singleDevice', 0)`).run(authUserId);
    sendSqlite.prepare(`INSERT INTO revocations
      (id, auth_user_id, kept_passkey_id, session_id, recovery_link_id, status, created_at, revoked_at)
      VALUES ('recovery-completed', ?, 'passkey-new', 'session-user', NULL, 'completed', ?, ?)`)
      .run(authUserId, pausedAt - 2 * minute, pausedAt - minute);
    const reminder = insertReminder({ sendAt: pausedAt });
    const limited = d1Reconciliation({
      db,
      sendLogDb: sendDb,
      secrets: { auth: "fixture-auth", recovery: "fixture-recovery" },
      now: () => now,
      queryLimit: 15,
    });

    resetQueryCount();
    const first = await limited.advance("0");
    expect(first).toMatchObject({
      state: "reconciling",
      recovery: { processed: 1, completed: 1, remaining: 0 },
      reminders: { processed: 0, remaining: 1 },
    });
    expect(queryCount.count).toBeLessThanOrEqual(15);
    expect(reminderStatus(reminder.id).status).toBe("scheduled");
    expect(sqlite.prepare("SELECT 1 FROM auth_passkey WHERE id = 'passkey-old'").get()).toBeUndefined();

    resetQueryCount();
    const second = await limited.advance("0");
    expect(second).toMatchObject({ state: "reconciled", reminders: { processed: 1, held: 1, remaining: 0 } });
    expect(queryCount.count).toBeLessThanOrEqual(15);
    expect(reminderStatus(reminder.id).status).toBe("held");
  });

  it("does not let an attention-only revocation block reminder reconciliation", async () => {
    const pausedAt = now - minute;
    sendSqlite.prepare("INSERT INTO control (id, paused_at, reconciled_at) VALUES (1, ?, NULL)").run(pausedAt);
    sendSqlite.prepare(`INSERT INTO revocations
      (id, auth_user_id, kept_passkey_id, session_id, recovery_link_id, status, created_at, revoked_at)
      VALUES ('recovery-attention', ?, 'passkey-missing', 'session-missing', 'link-missing', 'pending', ?, NULL)`)
      .run(authUserId, pausedAt - 2 * minute);
    const reminder = insertReminder({ sendAt: pausedAt });
    const errors: unknown[][] = [];
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => { errors.push(args); });

    resetQueryCount();
    const result = await reconcile().advance("0");
    expect(result).toMatchObject({
      state: "reconciled",
      recovery: { processed: 0, attention: 1, remaining: 0 },
      reminders: { processed: 1, held: 1, remaining: 0 },
    });
    expect(queryCount.count).toBeLessThanOrEqual(40);
    expect(reminderStatus(reminder.id).status).toBe("held");
    expect(errors).toEqual([["recovery_reconciliation_attention", { count: 1 }]]);
  });

  it("measures the worst revocation paths inside their query cost estimates", async () => {
    async function reconcileRevocations() {
      const queryBudget = new D1QueryBudget(100);
      return await groupRecovery({
        db: meteredDatabase(db, queryBudget),
        sendLogDb: meteredDatabase(sendDb, queryBudget),
        secrets: { auth: "fixture-auth", recovery: "fixture-recovery" },
        now: () => now,
      }).reconcileRevocationsAfterRollback({ pausedAt: 0, queryBudget });
    }

    resetQueryCount();
    await reconcileRevocations();
    const emptyQueries = queryCount.count;
    const recoveryId = "recovery-aborted-cost";
    sendSqlite.prepare(`INSERT INTO revocations
      (id, auth_user_id, kept_passkey_id, session_id, recovery_link_id, status, created_at, revoked_at)
      VALUES (?, ?, 'passkey-aborted-cost', 'session-aborted-cost', NULL, 'aborted', 0, 1)`)
      .run(recoveryId, authUserId);
    sqlite.prepare(`INSERT INTO auth_session (id, userId, token, expiresAt, createdAt, updatedAt, recoveryId)
      VALUES ('session-aborted-cost', ?, 'token-aborted-cost', ?, ?, ?, ?)`)
      .run(authUserId, now + hour, now, now, recoveryId);

    resetQueryCount();
    const result = await reconcileRevocations();
    expect(result).toMatchObject({ processed: 1, aborted: 1, remaining: 0 });
    expect(queryCount.count - emptyQueries).toBe(7);
    expect(queryCount.count - emptyQueries).toBeLessThanOrEqual(revocationReconciliationQueryCosts.aborted);

    const completedId = "recovery-completed-cost";
    sqlite.prepare("INSERT INTO groups_setup_state (id, owner_user_id, recovery_attempts, completed_recovery_id) VALUES (1, ?, '{}', ?)")
      .run(userId, completedId);
    sendSqlite.prepare(`INSERT INTO revocations
      (id, auth_user_id, kept_passkey_id, session_id, recovery_link_id, status, created_at, revoked_at)
      VALUES (?, ?, 'passkey-completed-cost', 'session-completed-cost', NULL, 'completed', 0, 1)`)
      .run(completedId, authUserId);
    resetQueryCount();
    const completed = await reconcileRevocations();
    expect(completed).toMatchObject({ processed: 1, completed: 1, remaining: 0 });
    expect(queryCount.count - emptyQueries).toBe(10);
    expect(queryCount.count - emptyQueries).toBeLessThanOrEqual(revocationReconciliationQueryCosts.completed);

    const pendingId = "recovery-pending-cost";
    sqlite.prepare("UPDATE groups_setup_state SET recovery_attempts = ? WHERE id = 1")
      .run(JSON.stringify({
        [pendingId]: {
          ticket_issued_at: now - minute,
          passkey_id: "passkey-pending-cost",
          session_id: "session-pending-cost",
        },
      }));
    sqlite.prepare(`INSERT INTO auth_passkey (id, userId, publicKey, credentialID, counter, deviceType, backedUp)
      VALUES ('passkey-pending-cost', ?, 'public', 'cred-pending-cost', 0, 'singleDevice', 0)`).run(authUserId);
    sqlite.prepare(`INSERT INTO auth_session (id, userId, token, expiresAt, createdAt, updatedAt, recoveryId)
      VALUES ('session-pending-cost', ?, 'token-pending-cost', ?, ?, ?, ?)`)
      .run(authUserId, now + hour, now, now, pendingId);
    sendSqlite.prepare(`INSERT INTO revocations
      (id, auth_user_id, kept_passkey_id, session_id, recovery_link_id, status, created_at, revoked_at)
      VALUES (?, ?, 'passkey-pending-cost', 'session-pending-cost', NULL, 'pending', 0, NULL)`)
      .run(pendingId, authUserId);
    resetQueryCount();
    const pending = await reconcileRevocations();
    expect(pending).toMatchObject({ processed: 1, aborted: 1, remaining: 0 });
    expect(queryCount.count - emptyQueries).toBe(15);
    expect(queryCount.count - emptyQueries).toBeLessThanOrEqual(revocationReconciliationQueryCosts.pending);

    const pendingSuccessId = "recovery-pending-success-cost";
    sqlite.prepare("UPDATE groups_setup_state SET recovery_attempts = ? WHERE id = 1")
      .run(JSON.stringify({
        [pendingSuccessId]: {
          ticket_issued_at: now - minute,
          passkey_id: "passkey-pending-success-cost",
          session_id: "session-pending-success-cost",
          previous_completed_recovery_id: completedId,
        },
      }));
    sqlite.prepare(`INSERT INTO auth_passkey (id, userId, publicKey, credentialID, counter, deviceType, backedUp)
      VALUES ('passkey-pending-success-cost', ?, 'public', 'cred-pending-success-cost', 0, 'singleDevice', 0)`).run(authUserId);
    sqlite.prepare(`INSERT INTO auth_session (id, userId, token, expiresAt, createdAt, updatedAt, recoveryId)
      VALUES ('session-pending-success-cost', ?, 'token-pending-success-cost', ?, ?, ?, ?)`)
      .run(authUserId, now + hour, now, now, pendingSuccessId);
    sendSqlite.prepare(`INSERT INTO revocations
      (id, auth_user_id, kept_passkey_id, session_id, recovery_link_id, status, created_at, revoked_at)
      VALUES (?, ?, 'passkey-pending-success-cost', 'session-pending-success-cost', NULL, 'pending', 0, NULL)`)
      .run(pendingSuccessId, authUserId);
    resetQueryCount();
    const pendingSuccess = await reconcileRevocations();
    expect(pendingSuccess).toMatchObject({ processed: 1, completed: 1, remaining: 0 });
    expect(queryCount.count - emptyQueries).toBe(14);
    expect(queryCount.count - emptyQueries).toBeLessThanOrEqual(revocationReconciliationQueryCosts.pending);
  });


  it("GE-22: shares the 40-query budget and resumes erasure restore without duplicating work", async () => {
    const pausedAt = now - minute;
    sendSqlite.prepare("INSERT INTO control (id, paused_at, reconciled_at) VALUES (1, ?, NULL)").run(pausedAt);
    const jobIds: string[] = [];
    for (let index = 0; index < 50; index += 1) {
      const groupId = id();
      sqlite.prepare("INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at) VALUES (?, ?, ?, 'shared', 'active', ?)")
        .run(groupId, `Restorable ${index}`, userId, start);
      sqlite.prepare("INSERT INTO groups_members (group_id, user_id, joined_at, status) VALUES (?, ?, ?, 'active')")
        .run(groupId, userId, start);
      const jobId = `disband:${groupId}`;
      jobIds.push(jobId);
      sendSqlite.prepare("INSERT INTO erasure_log (job_id, accepted_at, group_id, user_id, joined_at) VALUES (?, ?, ?, NULL, NULL)")
        .run(jobId, pausedAt - (50 - index), groupId);
    }
    const sent: ErasureJobId[] = [];
    const limited = d1Reconciliation({
      db,
      sendLogDb: sendDb,
      queue: { async send(message: { jobId: ErasureJobId }) { sent.push(message.jobId); } },
      secrets: { auth: "fixture-auth", recovery: "fixture-recovery" },
      now: () => now,
    });

    resetQueryCount();
    let result = await limited.advance("0");
    expect(result.state).toBe("reconciling");
    expect(result.erasure?.scanned).toBe(50);
    expect(result.erasure?.recreated).toBeGreaterThan(0);
    expect(result.erasure?.recreated).toBeLessThan(50);
    expect(result.erasure?.remaining).toBe(50 - (result.erasure?.recreated ?? 0));
    expect(queryCount.count).toBeLessThanOrEqual(40);
    expect(control()).toMatchObject({ pausedAt, reconciledAt: null });
    const afterFirst = Number(sqlite.prepare("SELECT count(*) AS count FROM groups_erasure_jobs").get()?.count);
    expect(afterFirst).toBe(result.erasure?.recreated);

    let runs = 1;
    while (result.state === "reconciling" && runs < 6) {
      resetQueryCount();
      result = await limited.advance("0");
      runs += 1;
      expect(queryCount.count).toBeLessThanOrEqual(40);
    }
    expect(result.state).toBe("reconciled");
    expect(result.erasure?.remaining).toBe(0);
    expect(Number(sqlite.prepare("SELECT count(*) AS count FROM groups_erasure_jobs").get()?.count)).toBe(50);
    expect(new Set(sent)).toEqual(new Set(jobIds));
    expect(control()).toMatchObject({ pausedAt, reconciledAt: now });

    resetQueryCount();
    const rerun = await limited.advance("0");
    expect(rerun.state).toBe("inactive");
    expect(sent).toHaveLength(50);
    expect(Number(sqlite.prepare("SELECT count(*) AS count FROM groups_erasure_jobs").get()?.count)).toBe(50);
  });

  it("does not replay erasure jobs when no rollback is being reconciled", async () => {
    const groupId = id();
    sqlite.prepare("INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at) VALUES (?, 'No rollback', ?, 'shared', 'active', ?)")
      .run(groupId, userId, start);
    sqlite.prepare("INSERT INTO groups_members (group_id, user_id, joined_at, status) VALUES (?, ?, ?, 'active')")
      .run(groupId, userId, start);
    sendSqlite.prepare("INSERT INTO erasure_log (job_id, accepted_at, group_id, user_id, joined_at) VALUES (?, ?, ?, NULL, NULL)")
      .run(`disband:${groupId}`, start + minute, groupId);
    const sent: ErasureJobId[] = [];
    const result = await d1Reconciliation({
      db,
      sendLogDb: sendDb,
      queue: { async send(message: { jobId: ErasureJobId }) { sent.push(message.jobId); } },
      secrets: { auth: "fixture-auth", recovery: "fixture-recovery" },
      now: () => now,
    }).advance("0");

    expect(result).toMatchObject({ state: "inactive", erasure: null });
    expect(sent).toEqual([]);
    expect(Number(sqlite.prepare("SELECT count(*) AS count FROM groups_erasure_jobs").get()?.count)).toBe(0);
    expect(sqlite.prepare("SELECT status FROM groups_groups WHERE id = ?").get(groupId)?.status).toBe("active");
  });

  it("passes the erasure Queue producer from the first-slice cron into reconciliation", async () => {
    const pausedAt = now - minute;
    sendSqlite.prepare("INSERT INTO control (id, paused_at, reconciled_at) VALUES (1, ?, NULL)").run(pausedAt);
    const groupId = id();
    sqlite.prepare("INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at) VALUES (?, 'Queued restore', ?, 'shared', 'active', ?)")
      .run(groupId, userId, start);
    sqlite.prepare("INSERT INTO groups_members (group_id, user_id, joined_at, status) VALUES (?, ?, ?, 'active')")
      .run(groupId, userId, start);
    sendSqlite.prepare("INSERT INTO erasure_log (job_id, accepted_at, group_id, user_id, joined_at) VALUES (?, ?, ?, NULL, NULL)")
      .run(`disband:${groupId}`, pausedAt - 1, groupId);
    const sent: ErasureJobId[] = [];
    const env = {
      DB: db,
      SEND_LOG_DB: sendDb,
      BETTER_AUTH_SECRET: "fixture-auth",
      RECOVERY_TOKEN_SECRET: "fixture-recovery",
      VAPID_PRIVATE_KEY: "broken-vapid-fixture",
      VAPID_PUBLIC_KEY: "",
      VAPID_SUBJECT: "mailto:fixture@example.invalid",
      MAINTENANCE: "0",
      STORAGE: objectlessStorage().storage,
      QUEUE_ERASURE: { async send(message: { jobId: ErasureJobId }) { sent.push(message.jobId); } },
    };

    await runFirstSlice(
      {} as Parameters<typeof runFirstSlice>[0],
      env as unknown as Parameters<typeof runFirstSlice>[1],
      {} as Parameters<typeof runFirstSlice>[2],
    );

    expect(sent).toEqual([`disband:${groupId}`]);
    expect(Number(sqlite.prepare("SELECT count(*) AS count FROM groups_erasure_jobs WHERE id = ?").get(`disband:${groupId}`)?.count)).toBe(1);
  });

  it("marks checked completed revocations and keeps every rerun within the query budget", async () => {
    const pausedAt = now - minute;
    sendSqlite.prepare("INSERT INTO control (id, paused_at, reconciled_at) VALUES (1, ?, NULL)").run(pausedAt);
    sqlite.prepare("INSERT INTO groups_setup_state (id, owner_user_id, recovery_attempts, completed_recovery_id) VALUES (1, ?, '{}', NULL)")
      .run(userId);
    for (const index of Array.from({ length: 9 }, (_, i) => i)) {
      sendSqlite.prepare(`INSERT INTO revocations
        (id, auth_user_id, kept_passkey_id, session_id, recovery_link_id, status, created_at, revoked_at)
        VALUES (?, ?, ?, ?, NULL, 'completed', ?, ?)`)
        .run(`recovery-completed-${index}`, authUserId, `passkey-new-${index}`, `session-new-${index}`,
          pausedAt - (20 - index) * minute, pausedAt - (10 - index) * minute);
    }

    let result = await reconcile().advance("0");
    let runs = 1;
    expect(queryCount.count).toBeLessThanOrEqual(40);
    while (result.state === "reconciling" && runs < 8) {
      resetQueryCount();
      result = await reconcile().advance("0");
      runs += 1;
      expect(queryCount.count).toBeLessThanOrEqual(40);
    }
    expect(result).toMatchObject({ state: "reconciled", recovery: { remaining: 0 }, reminders: { remaining: 0 } });
    const marks = sendSqlite.prepare("SELECT reconciled_pause_at AS mark FROM revocations").all() as { mark: number | null }[];
    expect(marks).toHaveLength(9);
    expect(marks.every((row) => row.mark === pausedAt)).toBe(true);
  });

});
