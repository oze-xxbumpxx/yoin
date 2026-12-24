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
