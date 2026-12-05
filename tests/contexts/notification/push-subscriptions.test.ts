import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { groupRequest } from "../../../routes/api/_group.ts";
import { newUuid7 } from "../../../src/contexts/group/index.ts";
import type { GroupDatabase, GroupStatement, RegistrationSession } from "../../../src/contexts/group/index.ts";
import { bytesToBase64Url } from "../../../src/contexts/notification/index.ts";

const migrations = "db/migrations";
const start = Date.UTC(2027, 0, 1);
const origin = "https://yoin.test";
let sqlite: DatabaseSync;
let sendSqlite: DatabaseSync;
let db: GroupDatabase;
let sendDb: GroupDatabase;
let idClock: number;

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

const users = {
  a: { auth: "auth-a", user: "", name: "Aya" },
  b: { auth: "auth-b", user: "", name: "Ben" },
  u: { auth: "auth-u", user: "", name: "Unregistered" },
};

function insertFixtures() {
  idClock = 0;
  for (const key of ["a", "b", "u"] as const) {
    sqlite.prepare("INSERT INTO auth_user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 0, ?, ?)")
      .run(users[key].auth, users[key].name, `${key}@example.invalid`, start, start);
    sqlite.prepare("INSERT INTO auth_session (id, userId, token, expiresAt, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)")
      .run(`session-${key}`, users[key].auth, `token-${key}`, start + 60_000, start, start);
  }
  for (const key of ["a", "b"] as const) {
    users[key].user = id();
    sqlite.prepare("INSERT INTO groups_users (id, auth_user_id, display_name, status, created_at) VALUES (?, ?, ?, 'active', ?)")
      .run(users[key].user, users[key].auth, users[key].name, start);
  }
}

function session(name: "a" | "b" | "u"): RegistrationSession {
  return { authSessionId: `session-${name}`, authUserId: users[name].auth, registrationTicketId: null, recoveryId: null };
}

async function api(operation: "pushSubscriptions" | "registerPushSubscription" | "deletePushSubscription", options: {
  as?: "a" | "b" | "u" | null; input?: unknown; method?: "GET" | "POST" | "DELETE"; subscriptionId?: string; userAgent?: string;
} = {}) {
  const method = options.method ?? (options.input === undefined ? "GET" : "POST");
  const response = await groupRequest(operation, new Request(`${origin}/api/me/push-subscriptions`, {
    method,
    headers: {
      Origin: origin,
      ...(options.input === undefined ? {} : { "Content-Type": "application/json" }),
      ...(options.userAgent === undefined ? {} : { "User-Agent": options.userAgent }),
    },
    ...(options.input === undefined ? {} : { body: JSON.stringify(options.input) }),
  }), {
    DB: db,
    SEND_LOG_DB: sendDb,
    BETTER_AUTH_SECRET: "fixture-auth",
    INVITE_TOKEN_SECRET: "fixture-invite",
    RECOVERY_TOKEN_SECRET: "fixture-recovery",
    SETUP_PASSPHRASE: "fixture-passphrase",
    MAINTENANCE: "0",
  }, options.as == null ? null : session(options.as), "", options.subscriptionId ?? "");
  return { status: response.status, body: response.status === 204 ? null : await response.json() as Record<string, unknown> };
}

async function pushKeys() {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  return {
    p256dh: bytesToBase64Url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))),
    auth: bytesToBase64Url(crypto.getRandomValues(new Uint8Array(16))),
  };
}

function inputFor(endpoint: string, keys: { p256dh: string; auth: string }) {
  return { endpoint, expirationTime: null, keys };
}

function subscriptionRows() {
  return sqlite.prepare(`SELECT id, user_id AS userId, endpoint, p256dh, auth, label, created_at AS createdAt, last_failed_at AS lastFailedAt
    FROM notification_push_subscriptions ORDER BY created_at, id`).all() as Record<string, unknown>[];
}

beforeEach(() => {
  sqlite = new DatabaseSync(":memory:");
  applyMigrations(sqlite, migrations);
  db = database(sqlite);
  sendSqlite = new DatabaseSync(":memory:");
  applyMigrations(sendSqlite, join(migrations, "send-log"));
  sendDb = database(sendSqlite);
  insertFixtures();
});

afterEach(() => {
  sqlite.close();
  sendSqlite.close();
});

describe("A09 push subscriptions", () => {
  it("registers the same endpoint idempotently for its owner and lists only the owner's rows", async () => {
    const keys = await pushKeys();
    const endpoint = "https://fcm.googleapis.com/fcm/send/device-b1";
    const first = await api("registerPushSubscription", {
      as: "b", input: inputFor(endpoint, keys),
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Safari/604.1",
    });
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ endpoint, label: "iPhone Safari" });
    expect(String(first.body?.id)).toMatch(/^[0-9a-f-]{36}$/u);
    const repeat = await api("registerPushSubscription", { as: "b", input: inputFor(endpoint, keys) });
    expect(repeat.status).toBe(200);
    expect(repeat.body?.id).toBe(first.body?.id);

    const secondKeys = await pushKeys();
    const second = await api("registerPushSubscription", {
      as: "b", input: inputFor("https://web.push.apple.com/device-b2", secondKeys), userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X) Firefox/146.0",
    });
    expect(second.status).toBe(201);
    expect(second.body?.label).toBe("Mac Firefox");

    const mine = await api("pushSubscriptions", { as: "b" });
    expect(mine.status).toBe(200);
    expect(Array.isArray(mine.body)).toBe(true);
    expect((mine.body as unknown as { endpoint: string }[]).map((row) => row.endpoint)).toEqual([endpoint, "https://web.push.apple.com/device-b2"]);
    const other = await api("pushSubscriptions", { as: "a" });
    expect((other.body as unknown as unknown[]).length).toBe(0);
  });

  it("keeps one row when the same owner registers one endpoint concurrently", async () => {
    const keys = await pushKeys();
    const endpoint = "https://web.push.apple.com/concurrent-device";
    const input = inputFor(endpoint, keys);
    const pair = await Promise.all([
      api("registerPushSubscription", { as: "b", input }),
      api("registerPushSubscription", { as: "b", input }),
    ]);
    expect(pair.map((response) => response.status).sort()).toEqual([200, 201]);
    expect(pair[0]?.body?.id).toBe(pair[1]?.body?.id);
    expect(subscriptionRows()).toHaveLength(1);
  });

  it("rejects an endpoint owned by someone else without leaking or changing that row", async () => {
    const keys = await pushKeys();
    const endpoint = "https://updates.push.services.mozilla.com/wpush/v2/device";
    const first = await api("registerPushSubscription", { as: "b", input: inputFor(endpoint, keys) });
    expect(first.status).toBe(201);
    const before = subscriptionRows();
    const conflict = await api("registerPushSubscription", { as: "a", input: inputFor(endpoint, keys) });
    expect(conflict.status).toBe(409);
    expect(conflict.body).toMatchObject({ code: "already_exists" });
    expect(conflict.body).not.toHaveProperty("existingId");
    expect(JSON.stringify(conflict.body)).not.toContain(String(first.body?.id));
    expect(subscriptionRows()).toEqual(before);
  });

  it("accepts only HTTPS endpoints on known push-service hosts", async () => {
    const keys = await pushKeys();
    for (const endpoint of [
      "http://fcm.googleapis.com/insecure",
      "https://push.example.com/device",
      "https://localhost/device",
      "https://evilnotify.windows.com/device",
      "https://user@fcm.googleapis.com/device",
      "https://fcm.googleapis.com/device#fragment",
      " https://fcm.googleapis.com/padded",
    ]) {
      const before = subscriptionRows();
      const response = await api("registerPushSubscription", { as: "b", input: inputFor(endpoint, keys) });
      expect(response.status).toBe(422);
      expect(response.body).toMatchObject({ code: "invalid_input" });
      expect(subscriptionRows()).toEqual(before);
    }
    const microsoft = await api("registerPushSubscription", { as: "b", input: inputFor("https://wns2-par02pn.notify.windows.com/device", keys) });
    expect(microsoft.status).toBe(201);
  });

  it("deletes only the owner's subscription and treats other IDs as absent", async () => {
    const keys = await pushKeys();
    const owned = await api("registerPushSubscription", { as: "b", input: inputFor("https://web.push.apple.com/owned", keys) });
    const otherKeys = await pushKeys();
    const other = await api("registerPushSubscription", { as: "a", input: inputFor("https://web.push.apple.com/other", otherKeys) });
    expect(owned.status).toBe(201);
    expect(other.status).toBe(201);

    const removeOther = await api("deletePushSubscription", { as: "b", method: "DELETE", subscriptionId: String(other.body?.id), input: {} });
    expect(removeOther.status).toBe(204);
    expect(subscriptionRows().some((row) => row.id === other.body?.id)).toBe(true);
    const missing = await api("deletePushSubscription", { as: "b", method: "DELETE", subscriptionId: newUuid7(start + 1000), input: {} });
    expect(missing.status).toBe(204);
    const removeOwned = await api("deletePushSubscription", { as: "b", method: "DELETE", subscriptionId: String(owned.body?.id), input: {} });
    expect(removeOwned.status).toBe(204);
    expect(subscriptionRows().some((row) => row.id === owned.body?.id)).toBe(false);
  });

  it("requires an active signed-in user before reading or writing", async () => {
    const keys = await pushKeys();
    const endpoint = "https://web.push.apple.com/auth-check";
    const input = inputFor(endpoint, keys);
    for (const [operation, options] of [
      ["pushSubscriptions", {}],
      ["registerPushSubscription", { input }],
    ] as const) {
      const anonymous = await api(operation, { ...options, as: null });
      expect(anonymous.status).toBe(401);
      const unregistered = await api(operation, { ...options, as: "u" });
      expect(unregistered.status).toBe(403);
      expect(unregistered.body).toMatchObject({ code: "not_registered" });
    }
    sqlite.prepare("UPDATE groups_users SET status = 'withdrawing' WHERE id = ?").run(users.b.user);
    const closing = await api("registerPushSubscription", { as: "b", input });
    expect(closing.status).toBe(403);
    expect(closing.body).toMatchObject({ code: "account_closing" });
    expect(subscriptionRows()).toEqual([]);
  });

  it("rejects malformed keys, unknown fields and overlong endpoints without writes", async () => {
    const keys = await pushKeys();
    const endpoint = "https://web.push.apple.com/valid";
    const cases = [
      { endpoint, keys: { ...keys, extra: "x" } },
      { endpoint, keys: { p256dh: keys.auth, auth: keys.auth } },
      { endpoint, keys: { ...keys, p256dh: bytesToBase64Url(new Uint8Array([4, ...new Uint8Array(64).fill(1)])) } },
      { endpoint, keys: { p256dh: keys.p256dh, auth: keys.p256dh } },
      { endpoint, keys, extra: "x" },
      { endpoint: `https://web.push.apple.com/${"x".repeat(2048)}`, keys },
      null,
      [],
    ];
    for (const input of cases) {
      const response = await api("registerPushSubscription", { as: "b", input });
      expect(response.status).toBe(422);
    }
    expect(subscriptionRows()).toEqual([]);
  });
});
