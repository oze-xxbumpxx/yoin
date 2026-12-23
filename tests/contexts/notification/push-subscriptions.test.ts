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

async function api(operation: "pushSubscriptions" | "registerPushSubscription", options: {
  as?: "a" | "b" | "u" | null; input?: unknown; method?: "GET" | "POST"; subscriptionId?: string; userAgent?: string;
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

function inputFor(endpoint: string, keys: { p256dh: string; auth: string }, expirationTime: number | null = null) {
  return { endpoint, expirationTime, keys };
}

function subscriptionRows() {
  return sqlite.prepare(`SELECT id, user_id AS userId, endpoint, p256dh, auth, label, created_at AS createdAt,
    last_failed_at AS lastFailedAt, expires_at AS expiresAt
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
      "https://fcm.googleapis.com:443/device",
      "https://web.push.apple.com:444/device",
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

  it("stores the normalized endpoint and treats spellings of one endpoint as the same row", async () => {
    const keys = await pushKeys();
    const canonical = "https://fcm.googleapis.com/fcm/send/device-normalized";
    const first = await api("registerPushSubscription", {
      as: "b", input: inputFor("HTTPS://FCM.GOOGLEAPIS.COM/fcm/send/device-normalized", keys),
    });
    expect(first.status).toBe(201);
    expect(first.body?.endpoint).toBe(canonical);
    expect(subscriptionRows().map((row) => row.endpoint)).toEqual([canonical]);

    const fullWidth = await api("registerPushSubscription", {
      as: "b", input: inputFor("https://ｆｃｍ.googleapis.com/fcm/send/device-normalized", keys),
    });
    expect(fullWidth.status).toBe(200);
    expect(fullWidth.body?.id).toBe(first.body?.id);
    expect(subscriptionRows()).toHaveLength(1);

    const conflict = await api("registerPushSubscription", {
      as: "a", input: inputFor("https://ＦＣＭ.googleapis.com/fcm/send/device-normalized", keys),
    });
    expect(conflict.status).toBe(409);
    expect(conflict.body).toMatchObject({ code: "already_exists" });
    expect(subscriptionRows()).toHaveLength(1);
  });

  it("accepts ten devices, rejects an eleventh without writes, and still accepts re-registration", async () => {
    for (let index = 0; index < 10; index += 1) {
      const keys = await pushKeys();
      const response = await api("registerPushSubscription", {
        as: "b", input: inputFor(`https://fcm.googleapis.com/fcm/send/limit-${index}`, keys),
      });
      expect(response.status).toBe(201);
    }
    expect(subscriptionRows()).toHaveLength(10);
    const keys = await pushKeys();
    const before = subscriptionRows();
    const eleventh = await api("registerPushSubscription", {
      as: "b", input: inputFor("https://fcm.googleapis.com/fcm/send/limit-11", keys),
    });
    expect(eleventh.status).toBe(422);
    expect(eleventh.body).toMatchObject({ code: "invalid_input" });
    expect(subscriptionRows()).toEqual(before);

    const repeat = await api("registerPushSubscription", {
      as: "b", input: inputFor("https://fcm.googleapis.com/fcm/send/limit-0", keys),
    });
    expect(repeat.status).toBe(200);
    expect(subscriptionRows()).toHaveLength(10);
  });

  it("does not exceed ten devices when two registrations race at nine devices", async () => {
    for (let index = 0; index < 9; index += 1) {
      const keys = await pushKeys();
      const response = await api("registerPushSubscription", {
        as: "b", input: inputFor(`https://fcm.googleapis.com/fcm/send/race-limit-${index}`, keys),
      });
      expect(response.status).toBe(201);
    }
    const keys = await pushKeys();
    const pair = await Promise.all([
      api("registerPushSubscription", { as: "b", input: inputFor("https://fcm.googleapis.com/fcm/send/race-new-a", keys) }),
      api("registerPushSubscription", { as: "b", input: inputFor("https://fcm.googleapis.com/fcm/send/race-new-b", keys) }),
    ]);
    expect(pair.map((response) => response.status).sort()).toEqual([201, 422]);
    expect(subscriptionRows()).toHaveLength(10);
  });

  it("stores expirationTime and does not list an expired subscription", async () => {
    const keys = await pushKeys();
    const current = Date.now();
    const active = await api("registerPushSubscription", {
      as: "b", input: inputFor("https://fcm.googleapis.com/fcm/send/expiration-active", keys, current + 60_000),
    });
    const expired = await api("registerPushSubscription", {
      as: "b", input: inputFor("https://fcm.googleapis.com/fcm/send/expiration-expired", keys, current - 1),
    });
    const withoutExpiration = await api("registerPushSubscription", {
      as: "b", input: inputFor("https://fcm.googleapis.com/fcm/send/expiration-none", keys),
    });
    expect([active.status, expired.status, withoutExpiration.status]).toEqual([201, 201, 201]);
    const expirations = new Map(subscriptionRows().map((row) => [row.endpoint, row.expiresAt]));
    expect(expirations).toEqual(new Map([
      ["https://fcm.googleapis.com/fcm/send/expiration-active", current + 60_000],
      ["https://fcm.googleapis.com/fcm/send/expiration-expired", current - 1],
      ["https://fcm.googleapis.com/fcm/send/expiration-none", null],
    ]));
    const mine = await api("pushSubscriptions", { as: "b" });
    const endpoints = (mine.body as unknown as { endpoint: string }[]).map((row) => row.endpoint);
    expect(endpoints.slice().sort()).toEqual([
      "https://fcm.googleapis.com/fcm/send/expiration-active",
      "https://fcm.googleapis.com/fcm/send/expiration-none",
    ].sort());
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
      { endpoint, keys, expirationTime: -1 },
      { endpoint, keys, expirationTime: "soon" },
      null,
      [],
    ];
    for (const input of cases) {
      const response = await api("registerPushSubscription", { as: "b", input });
      expect(response.status, JSON.stringify(input)).toBe(422);
    }
    expect(subscriptionRows()).toEqual([]);
  });
});
async function removeApi(options: {
  as?: "a" | "b" | "u" | null;
  subscriptionId: string;
  body?: string;
}) {
  const response = await groupRequest(
    "removePushSubscription",
    new Request(
      `${origin}/api/me/push-subscriptions/${encodeURIComponent(options.subscriptionId)}`,
      {
        method: "DELETE",
        headers: {
          Origin: origin,
          ...(options.body === undefined
            ? {}
            : { "Content-Type": "application/json" }),
        },
        ...(options.body === undefined ? {} : { body: options.body }),
      },
    ),
    {
      DB: db,
      SEND_LOG_DB: sendDb,
      BETTER_AUTH_SECRET: "fixture-auth",
      INVITE_TOKEN_SECRET: "fixture-invite",
      RECOVERY_TOKEN_SECRET: "fixture-recovery",
      SETUP_PASSPHRASE: "fixture-passphrase",
      MAINTENANCE: "0",
    },
    options.as == null ? null : session(options.as),
    "",
    options.subscriptionId,
  );
  const text = await response.text();
  return {
    status: response.status,
    text,
    body: text === "" ? null : (JSON.parse(text) as Record<string, unknown>),
  };
}

async function registerDevice(as: "a" | "b", endpoint: string) {
  const response = await api("registerPushSubscription", {
    as,
    input: inputFor(endpoint, await pushKeys()),
  });
  expect(response.status).toBe(201);
  return { id: String(response.body?.id), endpoint };
}

function insertReminder(userId: string) {
  const reminderId = id();
  sqlite
    .prepare(
      `INSERT INTO notification_reminders
    (id, user_id, dedupe_key, send_at, attempts, retry_at, recover_until, title, body, url, status, claimed_at, sent_at)
    VALUES (?, ?, ?, ?, 0, NULL, ?, 'title', 'body', '/groups/group', 'scheduled', NULL, NULL)`,
    )
    .run(
      reminderId,
      userId,
      `remove-test-${reminderId}`,
      start,
      start + 60_000,
    );
  return reminderId;
}

function deliveryRows() {
  return sqlite
    .prepare(
      `SELECT reminder_id AS reminderId, push_subscription_id AS pushSubscriptionId, status
    FROM notification_reminder_deliveries ORDER BY push_subscription_id`,
    )
    .all() as Record<string, unknown>[];
}

describe("TR03 push subscription removal", () => {
  it("NP-01 deletes only the owner's chosen subscription and cascades its reminder deliveries", async () => {
    const keep = await registerDevice(
      "b",
      "https://fcm.googleapis.com/fcm/send/remove-keep",
    );
    const remove = await registerDevice(
      "b",
      "https://fcm.googleapis.com/fcm/send/remove-target",
    );
    const other = await registerDevice(
      "a",
      "https://fcm.googleapis.com/fcm/send/remove-other-user",
    );
    const reminderId = insertReminder(users.b.user);
    sqlite
      .prepare(
        "INSERT INTO notification_reminder_deliveries (reminder_id, push_subscription_id, attempt_no, status, attempted_at) VALUES (?, ?, 1, 'sent', ?)",
      )
      .run(reminderId, remove.id, start);
    sqlite
      .prepare(
        "INSERT INTO notification_reminder_deliveries (reminder_id, push_subscription_id, attempt_no, status, attempted_at) VALUES (?, ?, 1, 'failed', ?)",
      )
      .run(reminderId, keep.id, start);

    const response = await removeApi({ as: "b", subscriptionId: remove.id });

    expect(response.status).toBe(204);
    expect(response.text).toBe("");
    expect(subscriptionRows().map((row) => row.id)).toEqual([
      keep.id,
      other.id,
    ]);
    expect(deliveryRows()).toEqual([
      { reminderId, pushSubscriptionId: keep.id, status: "failed" },
    ]);
  });

  it("NP-02 returns 204 for a repeated delete without changing other rows", async () => {
    const keep = await registerDevice(
      "b",
      "https://fcm.googleapis.com/fcm/send/repeat-keep",
    );
    const remove = await registerDevice(
      "b",
      "https://fcm.googleapis.com/fcm/send/repeat-target",
    );
    expect(
      (await removeApi({ as: "b", subscriptionId: remove.id })).status,
    ).toBe(204);
    const before = subscriptionRows();

    const repeated = await removeApi({ as: "b", subscriptionId: remove.id });

    expect(repeated.status).toBe(204);
    expect(repeated.text).toBe("");
    expect(subscriptionRows()).toEqual(before);
    expect(before.map((row) => row.id)).toEqual([keep.id]);
  });

  it("NP-03 returns 204 for a nonexistent UUID without changing rows", async () => {
    const keep = await registerDevice(
      "b",
      "https://fcm.googleapis.com/fcm/send/nonexistent-keep",
    );
    const before = subscriptionRows();

    const response = await removeApi({
      as: "b",
      subscriptionId: "01936a5c-7c00-7000-8000-00000000ffff",
    });

    expect(response.status).toBe(204);
    expect(subscriptionRows()).toEqual(before);
    expect(before.map((row) => row.id)).toEqual([keep.id]);
  });

  it("NP-04 returns 204 for a malformed subscription id without changing rows", async () => {
    await registerDevice(
      "b",
      "https://fcm.googleapis.com/fcm/send/malformed-keep",
    );
    const before = subscriptionRows();

    const response = await removeApi({
      as: "b",
      subscriptionId: "not-a-subscription-id",
    });

    expect(response.status).toBe(204);
    expect(subscriptionRows()).toEqual(before);
  });

  it("NP-05 returns 204 for another user's subscription without deleting it", async () => {
    const mine = await registerDevice(
      "b",
      "https://fcm.googleapis.com/fcm/send/other-mine",
    );
    const other = await registerDevice(
      "a",
      "https://fcm.googleapis.com/fcm/send/other-target",
    );
    const before = subscriptionRows();

    const response = await removeApi({ as: "b", subscriptionId: other.id });

    expect(response.status).toBe(204);
    expect(subscriptionRows()).toEqual(before);
    expect(
      subscriptionRows()
        .map((row) => row.id)
        .sort(),
    ).toEqual([mine.id, other.id].sort());
  });

  it("NP-06 requires authentication and leaves rows unchanged", async () => {
    const target = await registerDevice(
      "b",
      "https://fcm.googleapis.com/fcm/send/anonymous-target",
    );
    const before = subscriptionRows();

    const response = await removeApi({ as: null, subscriptionId: target.id });

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: "unauthenticated" });
    expect(subscriptionRows()).toEqual(before);
  });

  it("NP-07 requires a registered active user and leaves rows unchanged", async () => {
    const target = await registerDevice(
      "b",
      "https://fcm.googleapis.com/fcm/send/inactive-target",
    );
    const before = subscriptionRows();

    const unregistered = await removeApi({
      as: "u",
      subscriptionId: target.id,
    });
    expect(unregistered.status).toBe(403);
    expect(unregistered.body).toMatchObject({ code: "not_registered" });

    sqlite
      .prepare("UPDATE groups_users SET status = 'withdrawing' WHERE id = ?")
      .run(users.b.user);
    const closing = await removeApi({ as: "b", subscriptionId: target.id });
    expect(closing.status).toBe(403);
    expect(closing.body).toMatchObject({ code: "account_closing" });
    expect(subscriptionRows()).toEqual(before);
  });

  it("NP-08 rejects a non-empty request body without deleting and accepts an empty object", async () => {
    const target = await registerDevice(
      "b",
      "https://fcm.googleapis.com/fcm/send/body-target",
    );
    for (const body of [
      "null",
      "[]",
      JSON.stringify({ unexpected: true }),
      "not-json",
    ]) {
      const before = subscriptionRows();
      const response = await removeApi({
        as: "b",
        subscriptionId: target.id,
        body,
      });
      expect(response.status, body).toBe(422);
      expect(response.body).toMatchObject({ code: "invalid_input" });
      expect(subscriptionRows()).toEqual(before);
    }

    const accepted = await removeApi({
      as: "b",
      subscriptionId: target.id,
      body: "{}",
    });
    expect(accepted.status).toBe(204);
    expect(subscriptionRows()).toEqual([]);
  });
});
