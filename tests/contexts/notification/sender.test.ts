import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import fc from "fast-check";
import type { AsyncCommand } from "fast-check";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { newUuid7 } from "../../../src/contexts/group/index.ts";
import type { GroupDatabase, GroupStatement } from "../../../src/contexts/group/index.ts";
import { base64UrlToBytes, bytesToBase64Url, notificationSender, pushPayload, pushSubscriptionService } from "../../../src/contexts/notification/index.ts";

const migrations = "db/migrations";
const minute = 60_000;
const start = Date.UTC(2027, 0, 1, 0, 0, 0);
let sqlite: DatabaseSync;
let sendSqlite: DatabaseSync;
let db: GroupDatabase;
let sendDb: GroupDatabase;
let now: number;
let idClock: number;
let writes: string[];
let vapidPrivateKey = "";
let vapidPublicKey = "";

function database(sqliteDatabase: DatabaseSync, label: string): GroupDatabase {
  class Statement implements GroupStatement {
    constructor(readonly sql: string, readonly values: (string | number | null)[] = []) {}
    bind(...values: (string | number | null)[]): Statement { return new Statement(this.sql, values); }
    async first<T>(): Promise<T | null> {
      writes.push(`${label}:${this.sql}`);
      return (sqliteDatabase.prepare(this.sql).get(...this.values) as T | undefined) ?? null;
    }
    async all<T>(): Promise<{ results: T[] }> { return this.execute<T>(); }
    execute<T>(): { results: T[] } {
      writes.push(`${label}:${this.sql}`);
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

function insertUser(userId = "user-b") {
  sqlite.prepare("INSERT OR IGNORE INTO groups_users (id, auth_user_id, display_name, status, created_at) VALUES (?, ?, 'Ben', 'active', ?)")
    .run(userId, `auth-${userId}`, start);
}

type Device = {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  privateKey: CryptoKey;
};

async function makeDevice(endpoint: string, userId = "user-b", insert = true): Promise<Device> {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const device: Device = {
    id: id(),
    endpoint,
    p256dh: bytesToBase64Url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))),
    auth: bytesToBase64Url(crypto.getRandomValues(new Uint8Array(16))),
    privateKey: pair.privateKey,
  };
  if (insert) {
    sqlite.prepare(`INSERT INTO notification_push_subscriptions (id, user_id, endpoint, p256dh, auth, label, created_at, last_failed_at)
      VALUES (?, ?, ?, ?, ?, 'Device', ?, NULL)`).run(device.id, userId, endpoint, device.p256dh, device.auth, start);
  }
  return device;
}

function insertReminder(overrides: Record<string, unknown> = {}) {
  const reminder = {
    id: id(), userId: "user-b", dedupeKey: `ticket:application-${idClock}:result`, sendAt: now - 1,
    attempts: 0, retryAt: null, recoverUntil: now + 60 * minute, title: "結果発表は1/5 12:00です",
    body: "Spring Live / FC先行", url: "/groups/group/ticket-applications/application", status: "scheduled",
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
  return sqlite.prepare(`SELECT status, attempts, retry_at AS retryAt, claimed_at AS claimedAt, sent_at AS sentAt
    FROM notification_reminders WHERE id = ?`).get(reminderId) as Record<string, unknown>;
}

function sender(fetchImplementation: typeof fetch, appOrigin?: string) {
  return notificationSender({
    db,
    sendLogDb: sendDb,
    vapid: { privateKey: vapidPrivateKey, publicKey: vapidPublicKey, subject: "mailto:push-test@example.invalid" },
    now: () => now,
    fetchImplementation,
    appOrigin,
  });
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const bytes = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

async function hkdf(salt: Uint8Array, inputKeyMaterial: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", inputKeyMaterial as BufferSource, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({
    name: "HKDF", hash: "SHA-256", salt: salt as BufferSource, info: info as BufferSource,
  }, key, length * 8);
  return new Uint8Array(bits);
}

async function decryptPush(body: Uint8Array, device: Device): Promise<string> {
  const salt = body.slice(0, 16);
  const keyLength = body[20];
  const serverPublicKey = body.slice(21, 21 + keyLength);
  const ciphertext = body.slice(21 + keyLength);
  const userPublicKey = base64UrlToBytes(device.p256dh);
  const serverKey = await crypto.subtle.importKey("raw", serverPublicKey as BufferSource, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const sharedSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: serverKey }, device.privateKey, 256));
  const authInfo = concatBytes(new TextEncoder().encode("WebPush: info"), new Uint8Array([0]), userPublicKey, serverPublicKey);
  const inputKeyMaterial = await hkdf(base64UrlToBytes(device.auth), sharedSecret, authInfo, 32);
  const contentKey = await hkdf(salt, inputKeyMaterial, new TextEncoder().encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, inputKeyMaterial, new TextEncoder().encode("Content-Encoding: nonce\0"), 12);
  const aesKey = await crypto.subtle.importKey("raw", contentKey as BufferSource, { name: "AES-GCM" }, false, ["decrypt"]);
  const plaintext = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce as BufferSource }, aesKey, ciphertext as BufferSource));
  expect(plaintext.at(-1)).toBe(2);
  return new TextDecoder().decode(plaintext.slice(0, -1));
}

type ReceivedPush = {
  path: string;
  authorization: string;
  encoding: string | undefined;
  ttl: string | undefined;
  body: Uint8Array;
};

async function pushReceiver(statuses: Record<string, number> = {}, onRequest: (path: string) => void = () => undefined) {
  const received: ReceivedPush[] = [];
  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const path = request.url ?? "/";
      received.push({
        path,
        authorization: String(request.headers.authorization ?? ""),
        encoding: request.headers["content-encoding"] === undefined ? undefined : String(request.headers["content-encoding"]),
        ttl: request.headers.ttl === undefined ? undefined : String(request.headers.ttl),
        body: new Uint8Array(Buffer.concat(chunks)),
      });
      onRequest(path);
      response.writeHead(statuses[path] ?? 201).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  return {
    received,
    endpoint: (path: string) => `http://127.0.0.1:${address.port}${path}`,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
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
  writes = [];
  db = database(sqlite, "main");
  sendDb = database(sendSqlite, "send-log");
  now = start;
  idClock = 0;
  insertUser();
});

afterEach(() => {
  sqlite.close();
  sendSqlite.close();
});


type CommandModel = { unused: boolean };

type PropertyReal = {
  reminderId: string;
  recoverUntil: number;
  runners: Record<"first" | "second", ReturnType<typeof notificationSender>>;
  calls: { endpoint: string; at: number }[];
  violations: string[];
  terminalEndpoints: Set<string>;
  cancelCallCount: number | null;
  completionTransitions: number;
  wasSent: boolean;
  originalBatch: GroupDatabase["batch"];
};

function assertSenderPropertyInvariant(real: PropertyReal) {
  const duplicates = sendSqlite.prepare(`SELECT reminder_id, push_subscription_id, send_at, COUNT(*) AS count
    FROM send_log GROUP BY reminder_id, push_subscription_id, send_at HAVING COUNT(*) > 1`).all();
  expect(duplicates).toEqual([]);
  const reminder = reminderRow(real.reminderId);
  if (real.cancelCallCount !== null) expect(reminder.status).toBe("canceled");
  if (reminder.status === "canceled") {
    expect(reminder.claimedAt).toBeNull();
    if (real.cancelCallCount !== null) expect(real.calls).toHaveLength(real.cancelCallCount);
  }
  if (reminder.status === "sent" && !real.wasSent) {
    real.completionTransitions += 1;
    real.wasSent = true;
  }
  if (reminder.status !== "sent") real.wasSent = false;
  expect(real.completionTransitions).toBeLessThanOrEqual(1);
  if (real.completionTransitions === 1) expect(reminder.status).toBe("sent");
  expect(real.violations).toEqual([]);
}

class CronCommand implements AsyncCommand<CommandModel, PropertyReal> {
  constructor(readonly name: "first" | "second") {}
  check(): boolean { return true; }
  async run(_model: CommandModel, real: PropertyReal): Promise<void> {
    try {
      await real.runners[this.name].sendDueReminders({ cleanup: false });
    } catch (error) {
      if (!(error instanceof Error) || error.message !== "fixture batch interruption") throw error;
    }
    assertSenderPropertyInvariant(real);
  }
  toString(): string { return `cron:${this.name}`; }
}

class CancelReminderCommand implements AsyncCommand<CommandModel, PropertyReal> {
  check(): boolean { return true; }
  async run(_model: CommandModel, real: PropertyReal): Promise<void> {
    const changed = sqlite.prepare(`UPDATE notification_reminders SET status = 'canceled', claimed_at = NULL, retry_at = NULL
      WHERE id = ? AND status IN ('scheduled', 'sending')`).run(real.reminderId).changes;
    if (changed > 0 && real.cancelCallCount === null) real.cancelCallCount = real.calls.length;
    assertSenderPropertyInvariant(real);
  }
  toString(): string { return "cancel-reminder"; }
}

class AdvanceClockCommand implements AsyncCommand<CommandModel, PropertyReal> {
  constructor(readonly minutes: number) {}
  check(): boolean { return true; }
  async run(_model: CommandModel, real: PropertyReal): Promise<void> {
    now += this.minutes * minute;
    assertSenderPropertyInvariant(real);
  }
  toString(): string { return `advance-clock:${this.minutes}`; }
}

class BatchInterruptionCommand implements AsyncCommand<CommandModel, PropertyReal> {
  constructor(readonly phase: "before" | "after") {}
  check(): boolean { return true; }
  async run(_model: CommandModel, real: PropertyReal): Promise<void> {
    const original = real.originalBatch;
    let armed = true;
    db.batch = async <T,>(statements: GroupStatement[]) => {
      if (!armed) return original<T>(statements);
      armed = false;
      db.batch = original;
      if (this.phase === "before") throw new Error("fixture batch interruption");
      const result = await original<T>(statements);
      throw new Error("fixture batch interruption");
    };
    assertSenderPropertyInvariant(real);
  }
  toString(): string { return `batch-interruption:${this.phase}`; }
}

describe("N04-N07 reminder sender", () => {
  it("sends an encrypted declarative notification once and writes the send log before the main result", async () => {
    const receiver = await pushReceiver();
    try {
      const device = await makeDevice(receiver.endpoint("/b1"));
      const reminder = insertReminder({ recoverUntil: now + 60 * minute + 999 });
      const summary = await sender(fetch).sendDueReminders();
      expect(summary).toMatchObject({ claimed: 1, attemptedDevices: 1, completed: 1 });
      expect(receiver.received).toHaveLength(1);
      const request = receiver.received[0];
      expect(request.path).toBe("/b1");
      expect(request.encoding).toBe("aes128gcm");
      expect(request.ttl).toBe(String(Math.ceil((reminder.recoverUntil - now) / 1000)));
      expect(request.authorization).toMatch(/^vapid t=.+, k=/u);
      expect(request.authorization).toContain(`k=${vapidPublicKey}`);
      expect(request.authorization).not.toContain(vapidPrivateKey);
      const token = request.authorization.match(/^vapid t=([^,]+),/u)?.[1];
      expect(token === undefined ? 0 : base64UrlToBytes(token.split(".")[2] ?? "")).toHaveLength(64);
      expect(token).toBeDefined();
      const [header, claims, signature] = token?.split(".") ?? [];
      const vapidKey = await crypto.subtle.importKey("raw", base64UrlToBytes(vapidPublicKey) as BufferSource,
        { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
      expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, vapidKey,
        base64UrlToBytes(signature ?? "") as BufferSource, new TextEncoder().encode(`${header}.${claims}`) as BufferSource)).toBe(true);
      const jwtClaims = JSON.parse(new TextDecoder().decode(base64UrlToBytes(claims ?? ""))) as { aud: string; exp: number; sub: string };
      expect(jwtClaims).toMatchObject({ aud: new URL(device.endpoint).origin, sub: "mailto:push-test@example.invalid" });
      expect(jwtClaims.exp).toBeGreaterThan(Math.floor(now / 1000));
      expect(jwtClaims.exp).toBeLessThanOrEqual(Math.floor(now / 1000) + 12 * 60 * 60);
      expect(request.body.slice(16, 20)).toEqual(new Uint8Array([0, 0, 16, 0]));
      expect(request.body[20]).toBe(65);
      const payload = JSON.parse(await decryptPush(request.body, device)) as {
        web_push: number; notification: { title: string; body: string; navigate: string };
      };
      expect(payload).toEqual({
        web_push: 8030,
        notification: {
          title: reminder.title,
          body: reminder.body,
          navigate: `https://yoin.yoin-live.workers.dev${reminder.url ?? "/"}`,
        },
      });
      expect(reminderRow(reminder.id)).toMatchObject({ status: "sent", attempts: 1, retryAt: null, claimedAt: null, sentAt: now });
      expect(sqlite.prepare("SELECT url FROM notification_reminders WHERE id = ?").get(reminder.id))
        .toEqual({ url: "/groups/group/ticket-applications/application" });
      expect(sendSqlite.prepare("SELECT reminder_id AS reminderId, push_subscription_id AS subscriptionId, attempt_no AS attemptNo, sent_at AS sentAt, send_at AS sendAt FROM send_log").all())
        .toEqual([{ reminderId: reminder.id, subscriptionId: device.id, attemptNo: 1, sentAt: now, sendAt: reminder.sendAt }]);
      expect(sqlite.prepare("SELECT status, attempt_no AS attemptNo FROM notification_reminder_deliveries").all())
        .toEqual([{ status: "sent", attemptNo: 1 }]);
      const sendLogWrite = writes.findIndex((sql) => sql.includes("send-log:INSERT OR IGNORE INTO send_log"));
      const deliveryWrite = writes.findIndex((sql) => sql.includes("main:INSERT INTO notification_reminder_deliveries"));
      expect(sendLogWrite).toBeGreaterThanOrEqual(0);
      expect(deliveryWrite).toBeGreaterThan(sendLogWrite);

      const again = await sender(fetch).sendDueReminders();
      expect(again.claimed).toBe(0);
      expect(receiver.received).toHaveLength(1);
    } finally {
      await receiver.close();
    }
  });

  it("uses the production origin and keeps sending when the configured origin is invalid", async () => {
    const receiver = await pushReceiver();
    try {
      const device = await makeDevice(receiver.endpoint("/invalid-origin"));
      insertReminder();
      const summary = await sender(fetch, "not a url").sendDueReminders();
      expect(summary).toMatchObject({ claimed: 1, attemptedDevices: 1, completed: 1 });
      expect(receiver.received).toHaveLength(1);
      const payload = JSON.parse(await decryptPush(receiver.received[0].body, device)) as {
        notification: { navigate: string };
      };
      expect(payload.notification.navigate).toBe("https://yoin.yoin-live.workers.dev/groups/group/ticket-applications/application");
    } finally {
      await receiver.close();
    }
  });

  it("does not claim canceled reminders or reminders exactly at the recovery deadline", async () => {
    const calls: string[] = [];
    const fetcher = (input: RequestInfo | URL) => {
      calls.push(String(input));
      return Promise.resolve(new Response(null, { status: 201 }));
    };
    insertReminder({ status: "canceled" });
    const expired = insertReminder({ dedupeKey: "ticket:expired:result", sendAt: now - minute, recoverUntil: now });
    const summary = await sender(fetcher as typeof fetch).sendDueReminders();
    expect(summary.claimed).toBe(0);
    expect(calls).toEqual([]);
    expect(reminderRow(expired.id)).toMatchObject({ status: "scheduled", attempts: 0 });
  });

  it("checks the deadline again before each device and stops inside a round", async () => {
    const receiver = await pushReceiver();
    const originalBatch = db.batch.bind(db);
    db.batch = async <T,>(statements: GroupStatement[]) => {
      const result = await originalBatch<T>(statements);
      if (statements.some((statement) => (statement as unknown as { sql: string }).sql.includes("INSERT INTO notification_reminder_deliveries"))) {
        now = start + 60 * minute;
      }
      return result;
    };
    try {
      await makeDevice(receiver.endpoint("/b1"));
      await makeDevice(receiver.endpoint("/b2"));
      const reminder = insertReminder({ recoverUntil: start + 60 * minute });
      now = start + 60 * minute - 1;
      const summary = await sender(fetch).sendDueReminders();
      expect(summary).toMatchObject({ expiredWhileSending: 1, completed: 1 });
      expect(receiver.received.map((request) => request.path)).toEqual(["/b1"]);
      expect(reminderRow(reminder.id)).toMatchObject({ status: "sent", claimedAt: null });
    } finally {
      await receiver.close();
    }
  });

  it("records and completes a push that was already in flight when the deadline passes", async () => {
    await makeDevice("https://push.invalid/in-flight-deadline");
    const reminder = insertReminder({ recoverUntil: now + minute });
    const fetcher = (() => {
      now += minute + 1;
      return Promise.resolve(new Response(null, { status: 201 }));
    }) as typeof fetch;
    const summary = await sender(fetcher).sendDueReminders();
    expect(summary).toMatchObject({ claimed: 1, attemptedDevices: 1, completed: 1, expiredWhileSending: 0 });
    expect(reminderRow(reminder.id)).toMatchObject({ status: "sent", sentAt: now, claimedAt: null });
    expect(sqlite.prepare("SELECT status FROM notification_reminder_deliveries WHERE reminder_id = ?").get(reminder.id)).toMatchObject({ status: "sent" });
  });

  it("schedules a five-minute retry only when it is before the deadline and retries only failed devices", async () => {
    const calls: string[] = [];
    let failFirst = true;
    const fetcher = (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (failFirst && url.endsWith("/failed")) {
        failFirst = false;
        return Promise.resolve(new Response(null, { status: 500 }));
      }
      return Promise.resolve(new Response(null, { status: 201 }));
    };
    await makeDevice("https://push.invalid/failed", "user-b", true);
    await makeDevice("https://push.invalid/success", "user-b", true);
    const reminder = insertReminder({ recoverUntil: now + 30 * minute });
    const first = await sender(fetcher as typeof fetch).sendDueReminders();
    expect(first).toMatchObject({ claimed: 1, attemptedDevices: 2, retryScheduled: 1, completed: 0 });
    expect(reminderRow(reminder.id)).toMatchObject({ status: "sending", attempts: 1, retryAt: now + 5 * minute, claimedAt: null });
    expect(calls.sort()).toEqual(["https://push.invalid/failed", "https://push.invalid/success"].sort());

    now += 5 * minute;
    const second = await sender(fetcher as typeof fetch).sendDueReminders();
    expect(second).toMatchObject({ claimed: 1, attemptedDevices: 1, completed: 1 });
    expect(calls.at(-1)).toBe("https://push.invalid/failed");
    expect(reminderRow(reminder.id)).toMatchObject({ status: "sent", attempts: 2, retryAt: null, claimedAt: null, sentAt: now - 5 * minute });
    expect(sendSqlite.prepare("SELECT push_subscription_id AS id, attempt_no AS attempt FROM send_log ORDER BY attempt").all()).toHaveLength(2);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM notification_reminder_deliveries WHERE status = 'sent'").get()?.count).toBe(2);
  });

  it("completes without another retry when the next retry would be exactly at the deadline and marks only failed devices", async () => {
    const fetcher = (input: RequestInfo | URL) => Promise.resolve(
      new Response(null, { status: String(input).endsWith("/failed") ? 500 : 201 }),
    );
    await makeDevice("https://push.invalid/failed");
    await makeDevice("https://push.invalid/success");
    const reminder = insertReminder({ recoverUntil: now + 5 * minute });
    const summary = await sender(fetcher as typeof fetch).sendDueReminders();
    expect(summary).toMatchObject({ completed: 1, retryScheduled: 0 });
    expect(reminderRow(reminder.id)).toMatchObject({ status: "sent", attempts: 1, sentAt: now });
    const rows = sqlite.prepare(`SELECT ps.endpoint, ps.last_failed_at AS lastFailedAt FROM notification_push_subscriptions ps ORDER BY ps.endpoint`).all() as {
      endpoint: string; lastFailedAt: number | null;
    }[];
    expect(rows).toEqual([
      { endpoint: "https://push.invalid/failed", lastFailedAt: now },
      { endpoint: "https://push.invalid/success", lastFailedAt: null },
    ]);
  });

  it("deletes a gone subscription and its delivery rows and never retries it", async () => {
    const calls: string[] = [];
    const fetcher = (input: RequestInfo | URL) => {
      calls.push(String(input));
      return Promise.resolve(new Response(null, { status: 410 }));
    };
    const device = await makeDevice("https://push.invalid/gone");
    const reminder = insertReminder();
    const summary = await sender(fetcher as typeof fetch).sendDueReminders();
    expect(summary.completed).toBe(1);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM notification_push_subscriptions WHERE id = ?").get(device.id)?.count).toBe(0);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM notification_reminder_deliveries WHERE push_subscription_id = ?").get(device.id)?.count).toBe(0);
    now += 10 * minute;
    await sender(fetcher as typeof fetch).sendDueReminders();
    expect(calls).toHaveLength(1);
  });

  it("continues cleanly when the subscription is deleted while its push is in flight", async () => {
    const device = await makeDevice("https://push.invalid/deleted-while-sending");
    const reminder = insertReminder();
    const fetcher = (() => {
      sqlite.prepare("DELETE FROM notification_push_subscriptions WHERE id = ?").run(device.id);
      return Promise.resolve(new Response(null, { status: 201 }));
    }) as typeof fetch;
    const summary = await sender(fetcher).sendDueReminders();
    expect(summary).toMatchObject({ claimed: 1, attemptedDevices: 1, completed: 1 });
    expect(reminderRow(reminder.id)).toMatchObject({ status: "sent", sentAt: now });
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM notification_push_subscriptions WHERE id = ?").get(device.id)?.count).toBe(0);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM notification_reminder_deliveries WHERE reminder_id = ?").get(reminder.id)?.count).toBe(0);
  });

  it("completes a reminder with no subscriptions as sent without an acceptance time", async () => {
    const reminder = insertReminder();
    const summary = await sender((() => Promise.resolve(new Response(null, { status: 201 }))) as typeof fetch).sendDueReminders();
    expect(summary).toMatchObject({ claimed: 1, attemptedDevices: 0, completed: 1 });
    expect(reminderRow(reminder.id)).toMatchObject({ status: "sent", sentAt: null });
    await makeDevice("https://push.invalid/registered-after-completion");
    now += minute;
    const calls: string[] = [];
    const second = await sender(((input: RequestInfo | URL) => {
      calls.push(String(input));
      return Promise.resolve(new Response(null, { status: 201 }));
    }) as typeof fetch).sendDueReminders();
    expect(second.claimed).toBe(0);
    expect(calls).toEqual([]);
  });

  it("uses a send-log row left by a crash to avoid a duplicate push and completes the missing main record", async () => {
    const device = await makeDevice("https://push.invalid/crashed");
    const reminder = insertReminder({ attempts: 0 });
    sendSqlite.prepare("INSERT INTO send_log (reminder_id, push_subscription_id, attempt_no, sent_at, send_at) VALUES (?, ?, 1, ?, ?)")
      .run(reminder.id, device.id, now - 100, reminder.sendAt);
    sqlite.prepare("UPDATE notification_reminders SET status = 'sending', attempts = 1, claimed_at = NULL WHERE id = ?").run(reminder.id);
    const calls: string[] = [];
    const fetcher = (input: RequestInfo | URL) => {
      calls.push(String(input));
      return Promise.resolve(new Response(null, { status: 201 }));
    };
    const summary = await sender(fetcher as typeof fetch).sendDueReminders();
    expect(summary.completed).toBe(1);
    expect(calls).toEqual([]);
    expect(sqlite.prepare("SELECT status, attempted_at AS attemptedAt FROM notification_reminder_deliveries").all())
      .toEqual([{ status: "sent", attemptedAt: now - 100 }]);
    expect(reminderRow(reminder.id)).toMatchObject({ status: "sent", sentAt: now - 100 });
  });

  it("does not write the main result when the send-log database rejects the first record", async () => {
    const device = await makeDevice("https://push.invalid/send-log-failure");
    const reminder = insertReminder();
    const originalPrepare = sendDb.prepare.bind(sendDb);
    sendDb.prepare = (sql: string) => {
      if (sql.includes("INSERT OR IGNORE INTO send_log")) {
        return {
          bind: () => ({
            first: async () => null,
            all: async () => { throw new Error("fixture failure"); },
          }),
        } as unknown as GroupStatement;
      }
      return originalPrepare(sql);
    };
    const summary = await sender((() => Promise.resolve(new Response(null, { status: 201 }))) as typeof fetch).sendDueReminders();
    expect(summary.sendLogFailures).toBe(1);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM notification_reminder_deliveries WHERE reminder_id = ?").get(reminder.id)?.count).toBe(0);
    expect(reminderRow(reminder.id)).toMatchObject({ status: "sending", claimedAt: now, sentAt: null });
    expect(device.id).not.toBe("");
  });

  it("does not claim the same row in two concurrent cron invocations", async () => {
    await makeDevice("https://push.invalid/concurrent");
    insertReminder();
    const calls: string[] = [];
    const fetcher = async (input: RequestInfo | URL) => {
      calls.push(String(input));
      await new Promise((resolve) => setTimeout(resolve, 5));
      return new Response(null, { status: 201 });
    };
    const runner = sender(fetcher as typeof fetch);
    const [first, second] = await Promise.all([runner.sendDueReminders(), runner.sendDueReminders()]);
    expect(first.claimed + second.claimed).toBe(1);
    expect(calls).toHaveLength(1);
    expect(sendSqlite.prepare("SELECT COUNT(*) AS count FROM send_log").get()?.count).toBe(1);
  });

  it("does not send to a subscription that was removed while an earlier push was in flight", async () => {
    const first = await makeDevice("https://push.invalid/remove-first");
    const removed = await makeDevice("https://push.invalid/remove-second");
    insertReminder();
    const calls: string[] = [];
    const fetcher = (input: RequestInfo | URL) => {
      calls.push(String(input));
      if (String(input) === first.endpoint) {
        sqlite.prepare("DELETE FROM notification_push_subscriptions WHERE id = ?").run(removed.id);
      }
      return Promise.resolve(new Response(null, { status: 201 }));
    };
    const summary = await sender(fetcher as typeof fetch).sendDueReminders();
    expect(summary).toMatchObject({ claimed: 1, attemptedDevices: 1, completed: 1 });
    expect(calls).toEqual([first.endpoint]);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM notification_push_subscriptions WHERE id = ?").get(removed.id)?.count).toBe(0);
  });

  it("NP-09 does not send the next reminder to a subscription removed through the service", async () => {
    const removed = await makeDevice("https://push.invalid/remove-before-send");
    const kept = await makeDevice("https://push.invalid/keep-before-send");
    insertReminder();
    await pushSubscriptionService({ db }).removePushSubscription(
      "auth-user-b",
      removed.id,
    );
    const calls: string[] = [];
    const fetcher = (input: RequestInfo | URL) => {
      calls.push(String(input));
      return Promise.resolve(new Response(null, { status: 201 }));
    };

    const summary = await sender(fetcher as typeof fetch).sendDueReminders();

    expect(summary).toMatchObject({
      claimed: 1,
      attemptedDevices: 1,
      completed: 1,
    });
    expect(calls).toEqual([kept.endpoint]);
  });

  it("reclaims a sending reminder only after its claim is more than ten minutes old without increasing attempts", async () => {
    await makeDevice("https://push.invalid/stale-claim");
    const stale = insertReminder({ status: "sending", attempts: 1, claimedAt: now - 10 * minute - 1 });
    const exact = insertReminder({ dedupeKey: "ticket:exact-claim:result", status: "sending", attempts: 1, claimedAt: now - 10 * minute });
    const calls: string[] = [];
    const fetcher = (input: RequestInfo | URL) => {
      calls.push(String(input));
      return Promise.resolve(new Response(null, { status: 201 }));
    };
    const summary = await sender(fetcher as typeof fetch).sendDueReminders();
    expect(summary.claimed).toBe(1);
    expect(calls).toEqual(["https://push.invalid/stale-claim"]);
    expect(reminderRow(stale.id)).toMatchObject({ status: "sent", attempts: 1 });
    expect(reminderRow(exact.id)).toMatchObject({ status: "sending", attempts: 1, claimedAt: now - 10 * minute });
  });

  it("stops an older reclaimed execution and lets the newer execution complete from the send log without resending", async () => {
    const device = await makeDevice("https://push.invalid/reclaimed");
    const reminder = insertReminder();
    const calls: string[] = [];
    const fetcher = (input: RequestInfo | URL) => {
      calls.push(String(input));
      sqlite.prepare("UPDATE notification_reminders SET claimed_at = ? WHERE id = ?").run(now + 1, reminder.id);
      return Promise.resolve(new Response(null, { status: 201 }));
    };
    const first = await sender(fetcher as typeof fetch).sendDueReminders();
    expect(first).toMatchObject({ claimed: 1, attemptedDevices: 1, completed: 0, lostClaims: 1 });
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM notification_reminder_deliveries WHERE reminder_id = ?").get(reminder.id)?.count).toBe(0);
    expect(sendSqlite.prepare("SELECT COUNT(*) AS count FROM send_log WHERE reminder_id = ?").get(reminder.id)?.count).toBe(1);
    expect(reminderRow(reminder.id)).toMatchObject({ status: "sending", claimedAt: now + 1 });

    now += 10 * minute + 2;
    const second = await sender((() => Promise.resolve(new Response(null, { status: 201 }))) as typeof fetch).sendDueReminders();
    expect(second).toMatchObject({ claimed: 1, attemptedDevices: 0, completed: 1 });
    expect(calls).toHaveLength(1);
    expect(sqlite.prepare("SELECT status FROM notification_reminder_deliveries WHERE reminder_id = ? AND push_subscription_id = ?").get(reminder.id, device.id))
      .toMatchObject({ status: "sent" });
    expect(reminderRow(reminder.id)).toMatchObject({ status: "sent", attempts: 1, claimedAt: null });
  });

  it("does not send to expired subscriptions and removes them during cleanup", async () => {
    const active = await makeDevice("https://push.invalid/expiration-active");
    const expired = await makeDevice("https://push.invalid/expiration-expired");
    const boundary = await makeDevice("https://push.invalid/expiration-boundary");
    sqlite.prepare("UPDATE notification_push_subscriptions SET expires_at = ? WHERE id = ?").run(now - 1, expired.id);
    sqlite.prepare("UPDATE notification_push_subscriptions SET expires_at = ? WHERE id = ?").run(now, boundary.id);
    insertReminder();
    const calls: string[] = [];
    const fetcher = (input: RequestInfo | URL) => {
      calls.push(String(input));
      return Promise.resolve(new Response(null, { status: 201 }));
    };
    const summary = await sender(fetcher as typeof fetch).sendDueReminders();
    expect(summary).toMatchObject({ attemptedDevices: 1, completed: 1, deletedExpiredSubscriptions: 2 });
    expect(calls).toEqual([active.endpoint]);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM notification_push_subscriptions WHERE id IN (?, ?)")
      .get(expired.id, boundary.id)?.count).toBe(0);
  });

  it("completes a partially sent round after its deadline without another push", async () => {
    const endpoints: string[] = [];
    for (let index = 0; index < 6; index += 1) {
      endpoints.push(`https://push.invalid/overdue-${index}`);
      await makeDevice(endpoints[index]);
    }
    const reminder = insertReminder({ recoverUntil: now + minute });
    const calls: string[] = [];
    const fetcher = (input: RequestInfo | URL) => {
      calls.push(String(input));
      return Promise.resolve(new Response(null, { status: 201 }));
    };
    const first = await sender(fetcher as typeof fetch).sendDueReminders({ cleanup: false });
    expect(first).toMatchObject({ attemptedDevices: 5, continued: 1 });
    expect(calls).toHaveLength(5);
    const firstSentAt = now;

    now = reminder.recoverUntil + 1;
    const second = await sender(fetcher as typeof fetch).sendDueReminders({ cleanup: false });
    expect(second).toMatchObject({ claimed: 1, attemptedDevices: 0, completed: 1 });
    expect(calls).toHaveLength(5);
    expect(reminderRow(reminder.id)).toMatchObject({ status: "sent", sentAt: firstSentAt, claimedAt: null, retryAt: null });
  });

  it("completes an overdue retry round and keeps the failure mark without another push", async () => {
    const failed = await makeDevice("https://push.invalid/overdue-failed");
    const succeeded = await makeDevice("https://push.invalid/overdue-succeeded");
    const reminder = insertReminder({ recoverUntil: now + 10 * minute });
    const calls: string[] = [];
    const fetcher = (input: RequestInfo | URL) => {
      calls.push(String(input));
      return Promise.resolve(new Response(null, { status: String(input) === failed.endpoint ? 500 : 201 }));
    };
    const first = await sender(fetcher as typeof fetch).sendDueReminders({ cleanup: false });
    expect(first).toMatchObject({ attemptedDevices: 2, retryScheduled: 1 });
    expect(reminderRow(reminder.id)).toMatchObject({ status: "sending", retryAt: now + 5 * minute });

    now = reminder.recoverUntil + 1;
    const callCount = calls.length;
    const second = await sender(fetcher as typeof fetch).sendDueReminders({ cleanup: false });
    expect(second).toMatchObject({ claimed: 1, attemptedDevices: 0, completed: 1 });
    expect(calls).toHaveLength(callCount);
    expect(reminderRow(reminder.id)).toMatchObject({ status: "sent", retryAt: null, claimedAt: null });
    expect(sqlite.prepare("SELECT last_failed_at AS lastFailedAt FROM notification_push_subscriptions WHERE id = ?").get(failed.id))
      .toMatchObject({ lastFailedAt: reminder.recoverUntil - 10 * minute });
    expect(sqlite.prepare("SELECT last_failed_at AS lastFailedAt FROM notification_push_subscriptions WHERE id = ?").get(succeeded.id))
      .toMatchObject({ lastFailedAt: null });
  });

  it("does not claim a due reminder when the VAPID pair cannot be read", async () => {
    await makeDevice("https://push.invalid/bad-vapid");
    const reminder = insertReminder();
    const other = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
    const jwk = await crypto.subtle.exportKey("jwk", other.privateKey);
    if (jwk.x === undefined || jwk.y === undefined) throw new Error("Missing mismatched test key");
    const mismatchedPublicKey = bytesToBase64Url(new Uint8Array([4, ...base64UrlToBytes(jwk.x), ...base64UrlToBytes(jwk.y)]));
    const calls: string[] = [];
    const fetcher = (input: RequestInfo | URL) => {
      calls.push(String(input));
      return Promise.resolve(new Response(null, { status: 201 }));
    };
    const runner = notificationSender({
      db,
      sendLogDb: sendDb,
      vapid: { privateKey: vapidPrivateKey, publicKey: mismatchedPublicKey, subject: "mailto:push-test@example.invalid" },
      now: () => now,
      fetchImplementation: fetcher as typeof fetch,
    });
    await expect(runner.sendDueReminders()).rejects.toThrow("invalid VAPID configuration");
    expect(calls).toEqual([]);
    expect(reminderRow(reminder.id)).toMatchObject({ status: "scheduled", attempts: 0, claimedAt: null, retryAt: null });
  });

  it("continues after the five-device cap without resending successful devices", async () => {
    const endpoints: string[] = [];
    for (let index = 0; index < 6; index += 1) {
      endpoints.push(`https://push.invalid/device-${index}`);
      await makeDevice(endpoints[index]);
    }
    const reminder = insertReminder();
    const calls: string[] = [];
    const fetcher = (input: RequestInfo | URL) => {
      calls.push(String(input));
      return Promise.resolve(new Response(null, { status: 201 }));
    };
    const first = await sender(fetcher as typeof fetch).sendDueReminders();
    expect(first).toMatchObject({ attemptedDevices: 5, continued: 1, completed: 0 });
    expect(reminderRow(reminder.id)).toMatchObject({ status: "sending", claimedAt: null, retryAt: null, attempts: 1 });
    const firstCalls = [...calls];
    now += minute;
    const second = await sender(fetcher as typeof fetch).sendDueReminders();
    expect(second).toMatchObject({ attemptedDevices: 1, completed: 1 });
    expect(calls).toHaveLength(6);
    expect(new Set(calls).size).toBe(6);
    expect(calls.slice(0, 5)).toEqual(firstCalls);
    expect(reminderRow(reminder.id)).toMatchObject({ status: "sent", attempts: 1, sentAt: now - minute });
  });

  it("claims at most three reminders in one cron round", async () => {
    for (let index = 0; index < 4; index += 1) insertReminder({ dedupeKey: `ticket:claim-limit-${index}:result`, sendAt: now - 1 - index });
    const summary = await sender((() => Promise.resolve(new Response(null, { status: 201 }))) as typeof fetch).sendDueReminders();
    expect(summary).toMatchObject({ claimed: 3, completed: 3 });
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM notification_reminders WHERE status = 'sent'").get()?.count).toBe(3);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM notification_reminders WHERE status = 'scheduled'").get()?.count).toBe(1);
  });

  it("measures reads and writes while ten users' due reminders complete within the cron limits", async () => {
    const userCount = 10;
    for (let index = 0; index < userCount; index += 1) {
      const userId = `user-${index}`;
      insertUser(userId);
      await makeDevice(`https://push.invalid/measure-${index}`, userId);
      insertReminder({ userId, dedupeKey: `ticket:measure-${index}:result` });
    }
    writes = [];
    const calls: string[] = [];
    const fetcher = (input: RequestInfo | URL) => {
      calls.push(String(input));
      return Promise.resolve(new Response(null, { status: 201 }));
    };
    const totals = { claimed: 0, attemptedDevices: 0, completed: 0 };
    for (let round = 0; round < 4; round += 1) {
      const summary = await sender(fetcher as typeof fetch).sendDueReminders({ cleanup: false });
      totals.claimed += summary.claimed;
      totals.attemptedDevices += summary.attemptedDevices;
      totals.completed += summary.completed;
      now += minute;
    }
    expect(totals).toEqual({ claimed: userCount, attemptedDevices: userCount, completed: userCount });
    expect(calls).toHaveLength(userCount);
    const operationCount = (operation: string, label: "main" | "send-log") =>
      writes.filter((sql) => sql.startsWith(`${label}:${operation}`)).length;
    const measured = {
      mainSelects: operationCount("SELECT", "main"),
      mainWrites: operationCount("INSERT", "main") + operationCount("UPDATE", "main") + operationCount("DELETE", "main"),
      sendLogSelects: operationCount("SELECT", "send-log"),
      sendLogWrites: operationCount("INSERT", "send-log") + operationCount("UPDATE", "send-log") + operationCount("DELETE", "send-log"),
    };
    console.info("N07 measured database operations", measured);
    expect(measured.mainWrites).toBeLessThanOrEqual(userCount * 6);
    expect(measured.sendLogWrites).toBe(userCount);
    expect(measured.mainSelects).toBeLessThanOrEqual(userCount * 10);
    expect(measured.sendLogSelects).toBeLessThanOrEqual(userCount * 5);
  });

  it("uses a five-second timeout and does not follow push endpoint redirects", async () => {
    const device = await makeDevice("https://push.invalid/redirect");
    insertReminder();
    let signal: AbortSignal | null = null;
    let redirect: RequestRedirect | undefined;
    const fetcher = (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(device.endpoint);
      signal = init?.signal ?? null;
      redirect = init?.redirect;
      return Promise.resolve(new Response(null, { status: 302 }));
    };
    const summary = await sender(fetcher as typeof fetch).sendDueReminders();
    expect(summary).toMatchObject({ completed: 0, retryScheduled: 1, attemptedDevices: 1 });
    expect(redirect).toBe("manual");
    expect(signal).not.toBeNull();
    expect(reminderRow(sqlite.prepare("SELECT id FROM notification_reminders").get()?.id as string)).toMatchObject({ status: "sending", attempts: 1 });
  });

  it("satisfies claim, retry and completion invariants for generated device counts", async () => {
    const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const keys = {
      p256dh: bytesToBase64Url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))),
      auth: bytesToBase64Url(crypto.getRandomValues(new Uint8Array(16))),
    };
    await fc.assert(fc.asyncProperty(fc.integer({ min: 0, max: 9 }), async (deviceCount) => {
      sqlite.exec("DELETE FROM notification_reminder_deliveries; DELETE FROM notification_push_subscriptions; DELETE FROM notification_reminders");
      sendSqlite.exec("DELETE FROM send_log");
      now = start;
      for (let index = 0; index < deviceCount; index += 1) {
        sqlite.prepare(`INSERT INTO notification_push_subscriptions (id, user_id, endpoint, p256dh, auth, label, created_at, last_failed_at)
          VALUES (?, 'user-b', ?, ?, ?, 'Device', ?, NULL)`).run(id(), `https://push.invalid/property-${deviceCount}-${index}`, keys.p256dh, keys.auth, start);
      }
      const reminder = insertReminder({ dedupeKey: `ticket:property-${deviceCount}:result` });
      const calls: string[] = [];
      const fetcher = (input: RequestInfo | URL) => {
        calls.push(String(input));
        return Promise.resolve(new Response(null, { status: 201 }));
      };
      for (let round = 0; round < 4; round += 1) {
        await sender(fetcher as typeof fetch).sendDueReminders();
        now += minute;
      }
      expect(new Set(calls).size).toBe(calls.length);
      expect(calls).toHaveLength(deviceCount);
      expect(reminderRow(reminder.id)).toMatchObject({ status: "sent", claimedAt: null, retryAt: null });
      expect(sqlite.prepare("SELECT COUNT(*) AS count FROM notification_reminder_deliveries WHERE reminder_id = ? AND status = 'sent'").get(reminder.id)?.count)
        .toBe(deviceCount);
      expect(sendSqlite.prepare("SELECT COUNT(*) AS count FROM send_log WHERE reminder_id = ?").get(reminder.id)?.count).toBe(deviceCount);
    }), { numRuns: 20 });
  });

  it("never resends successful or gone devices for generated push outcomes", async () => {
    const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const keys = {
      p256dh: bytesToBase64Url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))),
      auth: bytesToBase64Url(crypto.getRandomValues(new Uint8Array(16))),
    };
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 1, max: 7 }),
      fc.array(fc.constantFrom(201, 302, 404, 410, 429, 500, "network"), { minLength: 7, maxLength: 7 }),
      async (deviceCount, outcomeList) => {
        sqlite.exec("DELETE FROM notification_reminder_deliveries; DELETE FROM notification_push_subscriptions; DELETE FROM notification_reminders");
        sendSqlite.exec("DELETE FROM send_log");
        now = start;
        const outcomes = outcomeList.slice(0, deviceCount);
        const endpoints = outcomes.map((_, index) => `https://push.invalid/outcome-${deviceCount}-${index}`);
        for (const endpoint of endpoints) {
          sqlite.prepare(`INSERT INTO notification_push_subscriptions (id, user_id, endpoint, p256dh, auth, label, created_at, last_failed_at)
            VALUES (?, 'user-b', ?, ?, ?, 'Device', ?, NULL)`).run(id(), endpoint, keys.p256dh, keys.auth, start);
        }
        const reminder = insertReminder({ dedupeKey: `ticket:outcome-${deviceCount}-${outcomes.join("-")}:result` });
        const terminal = new Set<string>();
        const calls: string[] = [];
        const fetcher = (input: RequestInfo | URL) => {
          const endpoint = String(input);
          if (terminal.has(endpoint)) throw new Error(`terminal endpoint was sent again: ${endpoint}`);
          calls.push(endpoint);
          const outcome = outcomes[endpoints.indexOf(endpoint)];
          if (outcome === 201 || outcome === 404 || outcome === 410) terminal.add(endpoint);
          if (outcome === "network") return Promise.reject(new Error("network fixture"));
          return Promise.resolve(new Response(null, { status: Number(outcome) }));
        };
        for (let round = 0; round < 30 && reminderRow(reminder.id).status !== "sent"; round += 1) {
          await sender(fetcher as typeof fetch).sendDueReminders();
          now += minute;
        }
        expect(reminderRow(reminder.id).status).toBe("sent");
        for (const [index, outcome] of outcomes.entries()) {
          const endpointCalls = calls.filter((endpoint) => endpoint === endpoints[index]).length;
          if (outcome === 201 || outcome === 404 || outcome === 410) expect(endpointCalls).toBe(1);
          if (outcome !== 201 && outcome !== 404 && outcome !== 410) expect(endpointCalls).toBe(4);
        }
        expect(sendSqlite.prepare("SELECT COUNT(*) AS count FROM send_log WHERE reminder_id = ?").get(reminder.id)?.count)
          .toBe(outcomes.filter((outcome) => outcome === 201).length);
      },
    ), { numRuns: 12 });
  });

  it("does not send or clean while the send-log control row is paused", async () => {
    await makeDevice("https://push.invalid/paused");
    insertReminder();
    sendSqlite.prepare("INSERT INTO control (id, paused_at, reconciled_at) VALUES (1, ?, NULL)").run(now);
    sendSqlite.prepare("INSERT INTO send_log (reminder_id, push_subscription_id, attempt_no, sent_at, send_at) VALUES ('old', 'device', 1, ?, ?)")
      .run(now - 91 * 24 * 60 * minute, now - 91 * 24 * 60 * minute);
    const calls: string[] = [];
    const fetcher = (input: RequestInfo | URL) => {
      calls.push(String(input));
      return Promise.resolve(new Response(null, { status: 201 }));
    };
    const summary = await sender(fetcher as typeof fetch).sendDueReminders();
    expect(summary).toEqual({ claimed: 0, attemptedDevices: 0, completed: 0, continued: 0, retryScheduled: 0, expiredWhileSending: 0, lostClaims: 0, sendLogFailures: 0, deletedSendLogs: 0, deletedExpiredSubscriptions: 0 });
    expect(calls).toEqual([]);
    expect(sendSqlite.prepare("SELECT COUNT(*) AS count FROM send_log").get()?.count).toBe(1);
  });

  it("resumes sending when the pause has already been reconciled", async () => {
    await makeDevice("https://push.invalid/reconciled-control");
    insertReminder();
    sendSqlite.prepare("INSERT INTO control (id, paused_at, reconciled_at) VALUES (1, ?, ?)").run(now - 60 * minute, now - minute);
    const calls: string[] = [];
    const fetcher = (input: RequestInfo | URL) => {
      calls.push(String(input));
      return Promise.resolve(new Response(null, { status: 201 }));
    };
    const summary = await sender(fetcher as typeof fetch).sendDueReminders();
    expect(summary.claimed).toBe(1);
    expect(calls).toEqual(["https://push.invalid/reconciled-control"]);
  });

  it("cleans send records and expired subscriptions without touching revocation records", async () => {
    const cutoff = now - 91 * 24 * 60 * minute;
    sendSqlite.prepare("INSERT INTO send_log (reminder_id, push_subscription_id, attempt_no, sent_at, send_at) VALUES ('old', 'device', 1, ?, ?)")
      .run(cutoff, cutoff);
    sendSqlite.prepare("INSERT INTO send_log (reminder_id, push_subscription_id, attempt_no, sent_at, send_at) VALUES ('new', 'device', 1, ?, ?)")
      .run(now, now);
    await makeDevice("https://push.invalid/expired-subscription");
    await makeDevice("https://push.current.test/expired-boundary");
    sqlite.prepare("UPDATE notification_push_subscriptions SET expires_at = ? WHERE endpoint = ?").run(now - 1, "https://push.invalid/expired-subscription");
    sqlite.prepare("UPDATE notification_push_subscriptions SET expires_at = ? WHERE endpoint = ?").run(now, "https://push.current.test/expired-boundary");
    sendSqlite.prepare(`INSERT INTO revocations (id, auth_user_id, kept_passkey_id, session_id, recovery_link_id, status, created_at, revoked_at, abort_reason)
      VALUES ('old-complete', 'auth', 'passkey', 'session', NULL, 'completed', ?, ?, NULL)`).run(cutoff, cutoff);
    const summary = await sender((() => Promise.resolve(new Response(null, { status: 201 }))) as typeof fetch).sendDueReminders();
    expect(summary).toMatchObject({ deletedSendLogs: 1, deletedExpiredSubscriptions: 2 });
    expect(sendSqlite.prepare("SELECT reminder_id AS id FROM send_log ORDER BY reminder_id").all()).toEqual([{ id: "new" }]);
    expect(sendSqlite.prepare("SELECT id FROM revocations").all()).toEqual([{ id: "old-complete" }]);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM notification_push_subscriptions").get()?.count).toBe(0);
  });
  it("satisfies send invariants for generated cron, cancellation, clock and interruption sequences", async () => {
    const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const keys = {
      p256dh: bytesToBase64Url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))),
      auth: bytesToBase64Url(crypto.getRandomValues(new Uint8Array(16))),
    };
    const commandArbitraries = [
      fc.constant(new CronCommand("first")),
      fc.constant(new CronCommand("second")),
      fc.constant(new CancelReminderCommand()),
      fc.constantFrom(1, 5, 10, 11).map((minutes) => new AdvanceClockCommand(minutes)),
      fc.constant(new BatchInterruptionCommand("before")),
      fc.constant(new BatchInterruptionCommand("after")),
    ];
    await fc.assert(fc.asyncProperty(fc.commands(commandArbitraries, { maxCommands: 11 })
      .map((generated) => [new CronCommand("first"), new AdvanceClockCommand(1), new CronCommand("second"), ...generated]), async (commands) => {
      sqlite.exec("DELETE FROM notification_reminder_deliveries; DELETE FROM notification_push_subscriptions; DELETE FROM notification_reminders");
      sendSqlite.exec("DELETE FROM send_log");
      now = start;
      db.batch = database(sqlite, "main").batch;
      const endpoints = ["success", "gone", "failed"].map((name) => `https://push.invalid/commands-${name}`);
      endpoints.forEach((endpoint, index) => {
        sqlite.prepare(`INSERT INTO notification_push_subscriptions (id, user_id, endpoint, p256dh, auth, label, created_at, last_failed_at)
          VALUES (?, 'user-b', ?, ?, ?, 'Device', ?, NULL)`).run(newUuid7(start + 1000 + index), endpoint, keys.p256dh, keys.auth, start);
      });
      const reminder = insertReminder({ recoverUntil: start + 15 * minute, dedupeKey: `ticket:commands-${idClock}:result` });
      const calls: PropertyReal["calls"] = [];
      const violations: string[] = [];
      const terminalEndpoints = new Set<string>();
      const fetcher = (input: RequestInfo | URL) => {
        const endpoint = String(input);
        calls.push({ endpoint, at: now });
        if (now >= reminder.recoverUntil) violations.push("send-after-deadline");
        if (terminalEndpoints.has(endpoint)) violations.push("send-to-terminal-device");
        if (endpoint.endsWith("/commands-success")) {
          terminalEndpoints.add(endpoint);
          return Promise.resolve(new Response(null, { status: 201 }));
        }
        if (endpoint.endsWith("/commands-gone")) {
          terminalEndpoints.add(endpoint);
          return Promise.resolve(new Response(null, { status: 410 }));
        }
        return Promise.resolve(new Response(null, { status: 500 }));
      };
      const makeRunner = () => notificationSender({
        db,
        sendLogDb: sendDb,
        vapid: { privateKey: vapidPrivateKey, publicKey: vapidPublicKey, subject: "mailto:push-test@example.invalid" },
        now: () => now,
        fetchImplementation: fetcher as typeof fetch,
        claimLimit: 1,
        deviceLimit: 2,
      });
      const real: PropertyReal = {
        reminderId: reminder.id,
        recoverUntil: reminder.recoverUntil,
        runners: { first: makeRunner(), second: makeRunner() },
        calls,
        violations,
        terminalEndpoints,
        cancelCallCount: null,
        completionTransitions: 0,
        wasSent: false,
        originalBatch: db.batch,
      };
      await fc.asyncModelRun(() => ({ model: { unused: true }, real }), commands);
      assertSenderPropertyInvariant(real);
    }), { numRuns: 8 });
  });

  it("keeps send-log cleanup retention invariants and is idempotent for generated records", async () => {
    await fc.assert(fc.asyncProperty(
      fc.array(fc.integer({ min: 85, max: 95 }), { minLength: 0, maxLength: 10 }),
      async (ages) => {
        sendSqlite.exec("DELETE FROM send_log");
        now = start;
        ages.forEach((ageDays, index) => {
          const timestamp = now - ageDays * 24 * 60 * minute;
          sendSqlite.prepare("INSERT INTO send_log (reminder_id, push_subscription_id, attempt_no, sent_at, send_at) VALUES (?, ?, 1, ?, ?)")
            .run(`generated-log-${index}`, `device-${index}`, timestamp, timestamp);
        });
        const runner = sender((() => Promise.resolve(new Response(null, { status: 201 }))) as typeof fetch);
        await runner.sendDueReminders();
        const firstLogs = sendSqlite.prepare("SELECT * FROM send_log ORDER BY reminder_id").all();
        expect(firstLogs).toHaveLength(ages.filter((ageDays) => ageDays <= 90).length);
        await runner.sendDueReminders();
        expect(sendSqlite.prepare("SELECT * FROM send_log ORDER BY reminder_id").all()).toEqual(firstLogs);
      },
    ), { numRuns: 20 });
  });
});

describe("N07 payload construction", () => {
  it("uses the application origin for a relative destination", () => {
    const payload = JSON.parse(pushPayload({
      title: "結果発表は1/5 12:00です", body: "Spring Live", url: "/groups/g/ticket-applications/application",
    }, "https://yoin.example")) as { web_push: number; notification: Record<string, string> };
    expect(payload.web_push).toBe(8030);
    expect(payload.notification).toEqual({
      title: "結果発表は1/5 12:00です",
      body: "Spring Live",
      navigate: "https://yoin.example/groups/g/ticket-applications/application",
    });
  });

  it("uses the origin root when the reminder has no destination", () => {
    const payload = JSON.parse(pushPayload({ title: "入金期限は1/10 12:00です", body: "Spring Live", url: null }, "https://yoin.example")) as {
      notification: Record<string, string>;
    };
    expect(payload.notification.navigate).toBe("https://yoin.example/");
  });

  it.each([undefined, "not a url", "javascript:alert(1)", "https://yoin.example/not-origin"])("uses the production origin when the configured origin is missing or invalid", (origin) => {
    const payload = JSON.parse(pushPayload({
      title: "入金期限は1/10 12:00です", body: "Spring Live", url: "/groups/g/ticket-applications/application",
    }, origin)) as { notification: Record<string, string> };
    expect(payload.notification.navigate).toBe("https://yoin.yoin-live.workers.dev/groups/g/ticket-applications/application");
  });
});
