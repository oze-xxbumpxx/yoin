import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { groupRequest } from "../../../routes/api/_group.ts";
import { newUuid7 } from "../../../src/contexts/group/index.ts";
import type { GroupDatabase, GroupStatement, RegistrationSession } from "../../../src/contexts/group/index.ts";
import { base64UrlToBytes, bytesToBase64Url, notificationReminderService, notificationSender } from "../../../src/contexts/notification/index.ts";

const migrations = "db/migrations";
const start = Date.UTC(2027, 0, 1);
const origin = "https://yoin.test";
const hour = 60 * 60_000;
let sqlite: DatabaseSync;
let sendSqlite: DatabaseSync;
let db: GroupDatabase;
let sendDb: GroupDatabase;
let now: number;
let idClock: number;
let vapidPrivateKey = "";
let vapidPublicKey = "";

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

function id() {
  idClock += 1;
  return newUuid7(start + idClock);
}

const users = {
  owner: { auth: "auth-owner", user: "", name: "Aya" },
  member: { auth: "auth-member", user: "", name: "Ben" },
  outsider: { auth: "auth-outsider", user: "", name: "Coco" },
};
let groupId: string;
let concertId: string;
let applicationId: string;

function insertUser(key: keyof typeof users) {
  const user = users[key];
  user.user = id();
  sqlite.prepare("INSERT INTO auth_user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 0, ?, ?)")
    .run(user.auth, user.name, `${key}@example.invalid`, now, now);
  sqlite.prepare("INSERT INTO auth_session (id, userId, token, expiresAt, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)")
    .run(`session-${key}`, user.auth, `token-${key}`, now + hour, now, now);
  sqlite.prepare("INSERT INTO groups_users (id, auth_user_id, display_name, status, created_at) VALUES (?, ?, ?, 'active', ?)")
    .run(user.user, user.auth, user.name, now);
}

function insertFixtures() {
  for (const key of ["owner", "member", "outsider"] as const) insertUser(key);
  groupId = id();
  sqlite.prepare("INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at) VALUES (?, 'Group', ?, 'shared', 'active', ?)")
    .run(groupId, users.owner.user, now);
  for (const key of ["owner", "member"] as const) {
    sqlite.prepare("INSERT INTO groups_members (group_id, user_id, joined_at, status) VALUES (?, ?, ?, 'active')")
      .run(groupId, users[key].user, now);
  }
  const venue = id();
  concertId = id();
  applicationId = id();
  sqlite.prepare("INSERT INTO catalog_venues (id, group_id, name) VALUES (?, ?, 'Hall')").run(venue, groupId);
  sqlite.prepare("INSERT INTO catalog_concerts (id, group_id, venue_id, title, date) VALUES (?, ?, ?, 'Spring Live', '2027-01-18')")
    .run(concertId, groupId, venue);
  sqlite.prepare(`INSERT INTO ticket_ticket_applications
    (id, group_id, concert_id, applicant_user_id, sale_name, quantity, pickup_method, status,
      result_announced_at, payment_deadline, pickup_starts_at, seat_or_entry_number, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'FC先行', 1, 'convenience', 'won', NULL, ?, NULL, NULL, ?, ?)`)
    .run(applicationId, groupId, concertId, users.member.user, now + 3 * hour, now, now);
}

function session(key: keyof typeof users): RegistrationSession {
  return { authSessionId: `session-${key}`, authUserId: users[key].auth, registrationTicketId: null, recoveryId: null };
}

async function api(operation: "heldReminders" | "decideHeldReminder", options: {
  as?: keyof typeof users | null;
  reminderId?: string;
  input?: unknown;
  method?: "GET" | "PUT";
  group?: string;
} = {}) {
  const response = await groupRequest(operation, new Request(`${origin}/api/test`, {
    method: options.method ?? (options.input === undefined ? "GET" : "PUT"),
    headers: { Origin: origin, ...(options.input === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(options.input === undefined ? {} : { body: JSON.stringify(options.input) }),
  }), {
    DB: db,
    SEND_LOG_DB: sendDb,
    BETTER_AUTH_SECRET: "fixture-auth",
    INVITE_TOKEN_SECRET: "fixture-invite",
    RECOVERY_TOKEN_SECRET: "fixture-recovery",
    SETUP_PASSPHRASE: "fixture-setup",
    MAINTENANCE: "0",
  }, options.as == null ? null : session(options.as), options.group ?? groupId, options.reminderId ?? "");
  return { status: response.status, body: await response.json() as unknown };
}

function insertReminder(overrides: Record<string, string | number | null> = {}) {
  const reminderId = id();
  const reminder = {
    id: reminderId,
    userId: users.member.user,
    dedupeKey: `ticket:${applicationId}:payment:3h`,
    sendAt: now - 10_000,
    attempts: 0,
    retryAt: null,
    recoverUntil: now - 1_000,
    title: "入金期限は1/1 12:00です",
    body: "Spring Live / FC先行",
    url: `/groups/${groupId}/ticket-applications/${applicationId}`,
    status: "held",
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

function reminderRow(reminderId: string) {
  return sqlite.prepare(`SELECT status, attempts, retry_at AS retryAt, recover_until AS recoverUntil,
    claimed_at AS claimedAt, sent_at AS sentAt FROM notification_reminders WHERE id = ?`).get(reminderId) as Record<string, unknown>;
}

async function insertSubscription(label: string) {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const subscription = {
    id: id(),
    endpoint: `https://push.example.invalid/${label}`,
    p256dh: bytesToBase64Url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))),
    auth: bytesToBase64Url(crypto.getRandomValues(new Uint8Array(16))),
  };
  sqlite.prepare(`INSERT INTO notification_push_subscriptions (id, user_id, endpoint, p256dh, auth, label, created_at, last_failed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`).run(subscription.id, users.member.user, subscription.endpoint, subscription.p256dh,
      subscription.auth, label, now);
  return subscription;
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
  db = database(sqlite);
  sendSqlite = new DatabaseSync(":memory:");
  applyMigrations(sendSqlite, join(migrations, "send-log"));
  sendDb = database(sendSqlite);
  now = start;
  idClock = 0;
  vi.spyOn(Date, "now").mockReturnValue(now);
  insertFixtures();
});

afterEach(() => {
  vi.restoreAllMocks();
  sqlite.close();
  sendSqlite.close();
});

describe("A10 held reminder API", () => {
  it("lets only the group owner list held reminders and keeps an empty list empty", async () => {
    const empty = await api("heldReminders", { as: "owner" });
    expect(empty.status).toBe(200);
    expect(empty.body).toEqual([]);

    const reminder = insertReminder();
    const listed = await api("heldReminders", { as: "owner" });
    expect(listed.status).toBe(200);
    expect(listed.body).toEqual([{
      id: reminder.id,
      applicantDisplayName: "Ben",
      kind: "payment:3h",
      sendAt: new Date(reminder.sendAt + 9 * hour).toISOString().replace(/Z$/u, "+09:00"),
      concertTitle: "Spring Live",
    }]);

    for (const [as, status] of [["member", 403], ["outsider", 404], [null, 401]] as const) {
      const denied = await api("heldReminders", { as });
      expect(denied.status).toBe(status);
    }
    const missingGroup = await api("heldReminders", { as: "owner", group: id() });
    expect(missingGroup.status).toBe(404);
  });

  it("validates decisions, reschedules send once, and sends only devices without a send record", async () => {
    const reminder = insertReminder();
    const invalid = await api("decideHeldReminder", { as: "owner", reminderId: reminder.id, input: { decision: "other" } });
    expect(invalid.status).toBe(422);
    const forbidden = await api("decideHeldReminder", { as: "member", reminderId: reminder.id, input: { decision: "send" } });
    expect(forbidden.status).toBe(403);
    const missing = await api("decideHeldReminder", { as: "owner", reminderId: id(), input: { decision: "send" } });
    expect(missing.status).toBe(404);

    const sentDevice = await insertSubscription("sent-device");
    const unsentDevice = await insertSubscription("unsent-device");
    sendSqlite.prepare(`INSERT INTO send_log (reminder_id, push_subscription_id, attempt_no, sent_at, send_at)
      VALUES (?, ?, 1, ?, ?)`).run(reminder.id, sentDevice.id, reminder.sendAt, reminder.sendAt);

    const first = await api("decideHeldReminder", { as: "owner", reminderId: reminder.id, input: { decision: "send" } });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ id: reminder.id, status: "scheduled" });
    expect(reminderRow(reminder.id)).toMatchObject({
      status: "scheduled", retryAt: null, claimedAt: null, recoverUntil: now + hour,
    });
    const second = await api("decideHeldReminder", { as: "owner", reminderId: reminder.id, input: { decision: "send" } });
    expect(second.status).toBe(200);
    expect(reminderRow(reminder.id).recoverUntil).toBe(now + hour);

    const calls: string[] = [];
    await notificationSender({
      db,
      sendLogDb: sendDb,
      vapid: { privateKey: vapidPrivateKey, publicKey: vapidPublicKey, subject: "mailto:push-test@example.invalid" },
      now: () => now,
      fetchImplementation: async (input) => {
        calls.push(String(input));
        return new Response(null, { status: 201 });
      },
    }).sendDueReminders({ cleanup: false });
    expect(calls).toEqual([unsentDevice.endpoint]);
    expect(reminderRow(reminder.id).status).toBe("sent");
  });

  it("cancels history reminders even when send is chosen and treats cancel idempotently", async () => {
    const reminderId = id();
    const reminder = insertReminder({ id: reminderId, dedupeKey: `history:${reminderId}` });
    const decided = await api("decideHeldReminder", { as: "owner", reminderId: reminder.id, input: { decision: "send" } });
    expect(decided.status).toBe(200);
    expect(decided.body).toMatchObject({ id: reminder.id, status: "canceled" });
    expect(reminderRow(reminder.id)).toMatchObject({ status: "canceled", retryAt: null, claimedAt: null });
    const repeat = await api("decideHeldReminder", { as: "owner", reminderId: reminder.id, input: { decision: "cancel" } });
    expect(repeat.status).toBe(200);
    expect(reminderRow(reminder.id).status).toBe("canceled");
  });
});

describe("D04 held reminder decisions", () => {
  it("returns a retried reminder to the same sending round and sends only the missing device", async () => {
    const reminder = insertReminder({ attempts: 2, status: "held" });
    const sentDevice = await insertSubscription("retry-sent-device");
    const unsentDevice = await insertSubscription("retry-unsent-device");
    sendSqlite.prepare(`INSERT INTO send_log (reminder_id, push_subscription_id, attempt_no, sent_at, send_at)
      VALUES (?, ?, 2, ?, ?)`).run(reminder.id, sentDevice.id, reminder.sendAt, reminder.sendAt);
    const decided = await api("decideHeldReminder", { as: "owner", reminderId: reminder.id, input: { decision: "send" } });
    expect(decided.status).toBe(200);
    expect(decided.body).toMatchObject({ status: "sending" });
    expect(reminderRow(reminder.id)).toMatchObject({ status: "sending", retryAt: null, claimedAt: null, recoverUntil: now + hour });

    const calls: string[] = [];
    await notificationSender({
      db,
      sendLogDb: sendDb,
      vapid: { privateKey: vapidPrivateKey, publicKey: vapidPublicKey, subject: "mailto:push-test@example.invalid" },
      now: () => now,
      fetchImplementation: async (input) => {
        calls.push(String(input));
        return new Response(null, { status: 201 });
      },
    }).sendDueReminders({ cleanup: false });
    expect(calls).toEqual([unsentDevice.endpoint]);
    expect(reminderRow(reminder.id)).toMatchObject({ status: "sent", retryAt: null, claimedAt: null });
  });

  it("cancels a held payment reminder when the application has moved past that deadline", async () => {
    const reminder = insertReminder();
    const service = notificationReminderService({ db, now: () => now });
    const alignment = await service.alignForApplication(applicationId, users.member.user, []);
    expect(alignment.statements.length).toBeGreaterThan(0);
    await db.batch(alignment.statements);
    const row = sqlite.prepare("SELECT dedupe_key AS dedupeKey, status FROM notification_reminders WHERE id = ?").get(reminder.id) as Record<string, unknown>;
    expect(row).toEqual({ dedupeKey: `history:${reminder.id}`, status: "canceled" });

    const decided = await api("decideHeldReminder", { as: "owner", reminderId: reminder.id, input: { decision: "send" } });
    expect(decided.status).toBe(200);
    expect(sqlite.prepare("SELECT status FROM notification_reminders WHERE id = ?").get(reminder.id)?.status).toBe("canceled");
  });
});
