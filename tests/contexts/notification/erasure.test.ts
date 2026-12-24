import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { newUuid7 } from "../../../src/contexts/group/index.ts";
import type { GroupDatabase, GroupStatement } from "../../../src/contexts/group/index.ts";
import { base64UrlToBytes, bytesToBase64Url, notificationErasure, notificationSender } from "../../../src/contexts/notification/index.ts";
import type { ErasureTarget } from "../../../src/erasure-types.ts";

const migrations = "db/migrations";
const minute = 60_000;
const start = Date.UTC(2027, 0, 1, 0, 0, 0);
let sqlite: DatabaseSync;
let sendSqlite: DatabaseSync;
let db: GroupDatabase;
let sendDb: GroupDatabase;
let now: number;
let idClock: number;
let vapidPrivateKey = "";
let vapidPublicKey = "";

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
        const results = statements.map((stmt) => (stmt as Statement).execute<T>());
        sqliteDatabase.exec("COMMIT");
        return results;
      } catch (error) {
        sqliteDatabase.exec("ROLLBACK");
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

function id() {
  idClock += 1;
  return newUuid7(start + idClock);
}

function insertUser(userId: string) {
  sqlite.prepare("INSERT OR IGNORE INTO groups_users (id, auth_user_id, display_name, status, created_at) VALUES (?, ?, 'Ben', 'active', ?)")
    .run(userId, `auth-${userId}`, start);
}

function insertReminder(overrides: Record<string, unknown> = {}) {
  const reminder = {
    id: id(), userId: "user-b", dedupeKey: "ticket:application-a:result", sendAt: now + 30 * minute,
    attempts: 0, retryAt: null, recoverUntil: now + 90 * minute, title: "結果発表は1/5 12:00です",
    body: "Spring Live / FC先行", url: "/groups/group/ticket-applications/application-a", status: "scheduled",
    claimedAt: null, sentAt: null, ...overrides,
  };
  sqlite.prepare(`INSERT INTO notification_reminders
    (id, user_id, dedupe_key, send_at, attempts, retry_at, recover_until, title, body, url, status, claimed_at, sent_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(reminder.id, reminder.userId, reminder.dedupeKey, reminder.sendAt, reminder.attempts, reminder.retryAt,
      reminder.recoverUntil, reminder.title, reminder.body, reminder.url, reminder.status, reminder.claimedAt, reminder.sentAt);
  return reminder;
}

function reminderRow(reminderId: string) {
  return sqlite.prepare(`SELECT status, dedupe_key AS dedupeKey, claimed_at AS claimedAt, retry_at AS retryAt, sent_at AS sentAt
    FROM notification_reminders WHERE id = ?`).get(reminderId) as Record<string, unknown> | undefined;
}

async function insertSubscription(userId: string, endpoint: string) {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const subscription = {
    id: id(),
    endpoint,
    p256dh: bytesToBase64Url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))),
    auth: bytesToBase64Url(crypto.getRandomValues(new Uint8Array(16))),
  };
  sqlite.prepare(`INSERT INTO notification_push_subscriptions (id, user_id, endpoint, p256dh, auth, label, created_at, last_failed_at)
    VALUES (?, ?, ?, ?, ?, 'Device', ?, NULL)`).run(subscription.id, userId, endpoint, subscription.p256dh, subscription.auth, start);
  return subscription;
}

function insertDelivery(reminderId: string, pushSubscriptionId: string) {
  sqlite.prepare(`INSERT INTO notification_reminder_deliveries (reminder_id, push_subscription_id, attempt_no, status, attempted_at)
    VALUES (?, ?, 1, 'sent', ?)`).run(reminderId, pushSubscriptionId, start);
}

function countRows(table: "notification_reminders" | "notification_push_subscriptions" | "notification_reminder_deliveries", userId: string): number {
  if (table === "notification_reminder_deliveries") {
    const row = sqlite.prepare(`SELECT COUNT(*) AS count FROM notification_reminder_deliveries d
      JOIN notification_reminders r ON r.id = d.reminder_id WHERE r.user_id = ?`).get(userId) as { count: number };
    return row.count;
  }
  const row = sqlite.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE user_id = ?`).get(userId) as { count: number };
  return row.count;
}

function withdrawTarget(userId: string): ErasureTarget {
  return { kind: "withdraw", groupId: null, userId, joinedAt: null, acceptedAt: start };
}

beforeAll(async () => {
  const vapid = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
  const jwk = await crypto.subtle.exportKey("jwk", vapid.privateKey);
  if (jwk.d === undefined || jwk.x === undefined || jwk.y === undefined) throw new Error("Missing test VAPID key");
  vapidPrivateKey = jwk.d;
  vapidPublicKey = bytesToBase64Url(new Uint8Array([4, ...base64UrlToBytes(jwk.x), ...base64UrlToBytes(jwk.y)]));
});

beforeEach(() => {
  sqlite = new DatabaseSync(":memory:");
  applyMigrations(sqlite, migrations);
  sendSqlite = new DatabaseSync(":memory:");
  applyMigrations(sendSqlite, join(migrations, "send-log"));
  db = database(sqlite);
  sendDb = database(sendSqlite);
  now = start;
  idClock = 0;
  insertUser("user-b");
});

afterEach(() => {
  sqlite.close();
  sendSqlite.close();
});

describe("cancelTicketReminderStatements", () => {
  it("GN-01: scheduled・held・sendingだけをcanceledにし、sentと済みのcanceledは変えない", async () => {
    const erasure = notificationErasure({ db });
    const scheduled = insertReminder({ dedupeKey: "ticket:application-a:result", status: "scheduled" });
    const held = insertReminder({ dedupeKey: "ticket:application-a:payment:eve", status: "held" });
    const sending = insertReminder({
      dedupeKey: "ticket:application-a:payment:3h", status: "sending", attempts: 1, claimedAt: now, retryAt: null,
    });
    const sent = insertReminder({ dedupeKey: "ticket:application-a:pickup", status: "sent", sentAt: now - minute });
    const alreadyCanceled = insertReminder({ dedupeKey: "history:old-row", status: "canceled" });

    await db.batch(erasure.cancelTicketReminderStatements({ applicationIds: ["application-a"], mode: "cancel" }));

    for (const reminder of [scheduled, held, sending]) {
      const row = reminderRow(reminder.id);
      expect(row?.status).toBe("canceled");
      expect(row?.dedupeKey).toBe(`history:${reminder.id}`);
      expect(row?.claimedAt).toBeNull();
      expect(row?.retryAt).toBeNull();
    }
    const sentRow = reminderRow(sent.id);
    expect(sentRow?.status).toBe("sent");
    expect(sentRow?.dedupeKey).toBe("ticket:application-a:pickup");
    expect(sentRow?.sentAt).toBe(now - minute);
    const canceledRow = reminderRow(alreadyCanceled.id);
    expect(canceledRow?.status).toBe("canceled");
    expect(canceledRow?.dedupeKey).toBe("history:old-row");
  });

  it("GN-01補足: sendingのclaimed_atとretry_atを空にする", async () => {
    const erasure = notificationErasure({ db });
    const sending = insertReminder({
      dedupeKey: "ticket:application-a:result", status: "sending", attempts: 2, claimedAt: now, retryAt: now + 5 * minute,
    });
    await db.batch(erasure.cancelTicketReminderStatements({ applicationIds: ["application-a"], mode: "cancel" }));
    const row = reminderRow(sending.id);
    expect(row?.status).toBe("canceled");
    expect(row?.claimedAt).toBeNull();
    expect(row?.retryAt).toBeNull();
  });

  it("GN-02: 2回流しても一意制約にぶつからず状態が変わらない", async () => {
    const erasure = notificationErasure({ db });
    const first = insertReminder({ dedupeKey: "ticket:application-a:result" });
    const second = insertReminder({ dedupeKey: "ticket:application-a:payment:eve" });
    const scope = { applicationIds: ["application-a"], mode: "cancel" as const };

    await db.batch(erasure.cancelTicketReminderStatements(scope));
    expect(reminderRow(first.id)?.dedupeKey).toBe(`history:${first.id}`);
    expect(reminderRow(second.id)?.dedupeKey).toBe(`history:${second.id}`);

    await db.batch(erasure.cancelTicketReminderStatements(scope));
    expect(reminderRow(first.id)?.status).toBe("canceled");
    expect(reminderRow(first.id)?.dedupeKey).toBe(`history:${first.id}`);
    expect(reminderRow(second.id)?.status).toBe("canceled");
    expect(reminderRow(second.id)?.dedupeKey).toBe(`history:${second.id}`);
  });

  it("対象外の申込の予約は変わらない", async () => {
    const erasure = notificationErasure({ db });
    const other = insertReminder({ dedupeKey: "ticket:application-b:result" });
    await db.batch(erasure.cancelTicketReminderStatements({ applicationIds: ["application-a"], mode: "cancel" }));
    expect(reminderRow(other.id)?.status).toBe("scheduled");
    expect(reminderRow(other.id)?.dedupeKey).toBe("ticket:application-b:result");
  });

  it("deleteでは予約と送信結果を行ごと消す", async () => {
    const erasure = notificationErasure({ db });
    const subscription = await insertSubscription("user-b", "https://push.example/d1");
    const reminder = insertReminder({ dedupeKey: "ticket:application-a:result", status: "sent", sentAt: now });
    insertDelivery(reminder.id, subscription.id);
    const other = insertReminder({ dedupeKey: "ticket:application-b:result" });

    await db.batch(erasure.cancelTicketReminderStatements({ applicationIds: ["application-a"], mode: "delete" }));

    expect(reminderRow(reminder.id)).toBeUndefined();
    expect(countRows("notification_reminder_deliveries", "user-b")).toBe(0);
    expect(reminderRow(other.id)?.status).toBe("scheduled");
    expect(countRows("notification_push_subscriptions", "user-b")).toBe(1);
  });

  it("申込が空なら文を返さない", () => {
    const erasure = notificationErasure({ db });
    expect(erasure.cancelTicketReminderStatements({ applicationIds: [], mode: "cancel" })).toEqual([]);
    expect(erasure.cancelTicketReminderStatements({ applicationIds: [], mode: "delete" })).toEqual([]);
  });

  it("申込が26件以上でも1文に結ぶ値が100個以下で全部片づく", async () => {
    const erasure = notificationErasure({ db });
    const applicationIds = Array.from({ length: 26 }, (_, index) => `application-${index}`);
    for (const applicationId of applicationIds) {
      insertReminder({ dedupeKey: `ticket:${applicationId}:result` });
    }

    const cancelStatements = erasure.cancelTicketReminderStatements({ applicationIds, mode: "cancel" });
    for (const statement of cancelStatements) {
      const bound = (statement as unknown as { values: (string | number | null)[] }).values;
      expect(bound.length).toBeLessThanOrEqual(100);
    }
    await db.batch(cancelStatements);
    const canceled = sqlite.prepare("SELECT COUNT(*) AS count FROM notification_reminders WHERE status = 'canceled'").get() as { count: number };
    expect(canceled.count).toBe(26);

    for (const applicationId of applicationIds) {
      insertReminder({ dedupeKey: `ticket:${applicationId}:payment:eve` });
    }
    const deleteStatements = erasure.cancelTicketReminderStatements({ applicationIds, mode: "delete" });
    for (const statement of deleteStatements) {
      const bound = (statement as unknown as { values: (string | number | null)[] }).values;
      expect(bound.length).toBeLessThanOrEqual(100);
    }
    await db.batch(deleteStatements);
    const remaining = sqlite.prepare(`SELECT COUNT(*) AS count FROM notification_reminders
      WHERE dedupe_key LIKE 'ticket:application-%'`).get() as { count: number };
    expect(remaining.count).toBe(0);
  });
});

describe("statements", () => {
  it("GN-03: 退会で予約・送信結果・通知先を全部消し、ほかの人の行は変わらない", async () => {
    insertUser("user-v");
    const erasure = notificationErasure({ db });
    const first = await insertSubscription("user-b", "https://push.example/d1");
    await insertSubscription("user-b", "https://push.example/d2");
    const reminder = insertReminder({ userId: "user-b" });
    insertDelivery(reminder.id, first.id);
    const otherSubscription = await insertSubscription("user-v", "https://push.example/d3");
    const otherReminder = insertReminder({ userId: "user-v", dedupeKey: "ticket:application-v:result" });
    insertDelivery(otherReminder.id, otherSubscription.id);

    await db.batch(erasure.statements(withdrawTarget("user-b")));

    expect(countRows("notification_reminders", "user-b")).toBe(0);
    expect(countRows("notification_reminder_deliveries", "user-b")).toBe(0);
    expect(countRows("notification_push_subscriptions", "user-b")).toBe(0);
    expect(countRows("notification_reminders", "user-v")).toBe(1);
    expect(countRows("notification_reminder_deliveries", "user-v")).toBe(1);
    expect(countRows("notification_push_subscriptions", "user-v")).toBe(1);
  });

  it("GN-03補足: 2回流しても結果は同じ", async () => {
    const erasure = notificationErasure({ db });
    await insertSubscription("user-b", "https://push.example/d1");
    insertReminder({ userId: "user-b" });
    const target = withdrawTarget("user-b");
    await db.batch(erasure.statements(target));
    await db.batch(erasure.statements(target));
    expect(countRows("notification_reminders", "user-b")).toBe(0);
    expect(countRows("notification_push_subscriptions", "user-b")).toBe(0);
  });

  it("GN-04: 解散とleaveでは文を返さない", async () => {
    const erasure = notificationErasure({ db });
    insertReminder({ userId: "user-b" });
    const disband: ErasureTarget = { kind: "disband", groupId: "group-a", userId: null, joinedAt: null, acceptedAt: start };
    const leave: ErasureTarget = { kind: "leave", groupId: "group-a", userId: "user-b", joinedAt: start, acceptedAt: start };
    expect(erasure.statements(disband)).toEqual([]);
    expect(erasure.statements(leave)).toEqual([]);
    expect(countRows("notification_reminders", "user-b")).toBe(1);
  });
});

describe("preview", () => {
  it("GN-06: 退会で消える予約と通知先の件数を返す", async () => {
    const erasure = notificationErasure({ db });
    await insertSubscription("user-b", "https://push.example/d1");
    await insertSubscription("user-b", "https://push.example/d2");
    insertReminder({ dedupeKey: "ticket:application-a:result" });
    insertReminder({ dedupeKey: "ticket:application-a:payment:eve" });
    insertReminder({ dedupeKey: "ticket:application-c:result" });

    const result = await erasure.preview(withdrawTarget("user-b"));
    expect(result.reminders).toBe(3);
    expect(result.pushSubscriptions).toBe(2);
  });

  it("解散とleaveでは0件を返す", async () => {
    const erasure = notificationErasure({ db });
    await insertSubscription("user-b", "https://push.example/d1");
    insertReminder({ userId: "user-b" });
    const disband: ErasureTarget = { kind: "disband", groupId: "group-a", userId: null, joinedAt: null, acceptedAt: start };
    const leave: ErasureTarget = { kind: "leave", groupId: "group-a", userId: "user-b", joinedAt: start, acceptedAt: start };
    expect(await erasure.preview(disband)).toEqual({ reminders: 0, pushSubscriptions: 0 });
    expect(await erasure.preview(leave)).toEqual({ reminders: 0, pushSubscriptions: 0 });
  });
});

describe("senderとの組み立て", () => {
  async function twoDeviceReminder() {
    await insertSubscription("user-b", "https://push.example/d1");
    await insertSubscription("user-b", "https://push.example/d2");
    return insertReminder({
      dedupeKey: "ticket:application-a:result", sendAt: now - 1, recoverUntil: now + 60 * minute,
    });
  }

  function vapidCredentials() {
    return { privateKey: vapidPrivateKey, publicKey: vapidPublicKey, subject: "mailto:push-test@example.invalid" };
  }

  async function expectNoFurtherSend(sender: ReturnType<typeof notificationSender>, pushes: string[], reminderId: string) {
    now += 10 * minute;
    const second = await sender.sendDueReminders({ cleanup: false });
    expect(pushes).toHaveLength(1);
    expect(second.claimed).toBe(0);
    expect(reminderRow(reminderId)?.status).toBe("canceled");
  }

  it("GN-05: 送信の最中に取消しが入ると、残りの端末へ送らず再送も起きない（記録の守りで止まる場合）", async () => {
    const erasure = notificationErasure({ db });
    const reminder = await twoDeviceReminder();

    const pushes: string[] = [];
    let canceled = false;
    const fetchImplementation = (async (input: RequestInfo | URL) => {
      const url = String(input);
      pushes.push(url);
      if (!canceled) {
        canceled = true;
        await db.batch(erasure.cancelTicketReminderStatements({ applicationIds: ["application-a"], mode: "cancel" }));
      }
      return new Response(null, { status: 201 });
    }) as typeof fetch;

    const sender = notificationSender({
      db, sendLogDb: sendDb, vapid: vapidCredentials(), now: () => now, fetchImplementation,
    });

    const first = await sender.sendDueReminders({ cleanup: false });
    expect(pushes).toHaveLength(1);
    expect(first.lostClaims).toBeGreaterThanOrEqual(1);
    const row = reminderRow(reminder.id);
    expect(row?.status).toBe("canceled");
    expect(row?.claimedAt).toBeNull();

    await expectNoFurtherSend(sender, pushes, reminder.id);
  });

  it("GN-05: 1台目の記録のあとに取消しが入ると、stillOwnedで止まり残りの端末へ送らない", async () => {
    const erasure = notificationErasure({ db });
    const reminder = await twoDeviceReminder();

    const pushes: string[] = [];
    const fetchImplementation = (async (input: RequestInfo | URL) => {
      pushes.push(String(input));
      return new Response(null, { status: 201 });
    }) as typeof fetch;

    let cancelPending = true;
    const wrappedDb: GroupDatabase = {
      prepare: (sql) => db.prepare(sql),
      async batch<T>(statements: GroupStatement[]) {
        const result = await db.batch<T>(statements);
        if (cancelPending) {
          cancelPending = false;
          await db.batch(erasure.cancelTicketReminderStatements({ applicationIds: ["application-a"], mode: "cancel" }));
        }
        return result;
      },
    };

    const sender = notificationSender({
      db: wrappedDb, sendLogDb: sendDb, vapid: vapidCredentials(), now: () => now, fetchImplementation,
    });

    const first = await sender.sendDueReminders({ cleanup: false });
    expect(pushes).toHaveLength(1);
    expect(first.lostClaims).toBeGreaterThanOrEqual(1);
    const row = reminderRow(reminder.id);
    expect(row?.status).toBe("canceled");
    expect(row?.claimedAt).toBeNull();
    const delivered = sqlite.prepare(`SELECT COUNT(*) AS count FROM notification_reminder_deliveries
      WHERE reminder_id = ? AND status = 'sent'`).get(reminder.id) as { count: number };
    expect(delivered.count).toBe(1);

    await expectNoFurtherSend(sender, pushes, reminder.id);
  });
});
