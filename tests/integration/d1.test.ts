import { createHmac, randomUUID } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  migrateLocalDatabases,
  queryLocalDatabase,
} from "../../scripts/local-void.ts";
import { worker } from "../../void.config.ts";

const root = resolve(import.meta.dirname, "../..");
const origin = process.env.YOIN_INTEGRATION_ORIGIN;
const authSecret = process.env.YOIN_INTEGRATION_AUTH_SECRET;
const devTriggerToken = process.env.YOIN_INTEGRATION_DEV_TRIGGER_TOKEN;
if (
  origin === undefined ||
  authSecret === undefined ||
  devTriggerToken === undefined
) {
  throw new Error("integration server environment is missing");
}

type D1Output = { results: Record<string, unknown>[]; success?: boolean }[];

type Account = {
  authUserId: string;
  userId: string;
  cookie: string;
};

type Device = {
  p256dh: string;
  auth: string;
  privateKey: CryptoKey;
};

type ReceivedPush = {
  path: string;
  authorization: string;
  encoding: string | null;
  ttl: string | null;
  body: Uint8Array;
};

function executeD1(binding: "DB" | "SEND_LOG_DB", sql: string): D1Output {
  const output = queryLocalDatabase(root, binding, sql) as D1Output;
  for (const result of output) {
    if (result.success === false)
      throw new Error(`local D1 query failed for ${binding}`);
  }
  return output;
}

function rows<T extends Record<string, unknown>>(
  output: D1Output,
  index = 0,
): T[] {
  return (output[index]?.results ?? []) as T[];
}

function sqlText(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

function base64UrlToBytes(value: string): Uint8Array {
  return new Uint8Array(Buffer.from(value, "base64url"));
}

function signedCookie(token: string): string {
  const signature = createHmac("sha256", authSecret)
    .update(token)
    .digest("base64");
  return `__Host-yoin.session_token=${encodeURIComponent(`${token}.${signature}`)}`;
}

function seedUser(label: string): Account {
  const suffix = randomUUID();
  const authUserId = `auth-${label}-${suffix}`;
  const userId = `user-${label}-${suffix}`;
  const sessionId = `session-${label}-${suffix}`;
  const token = `token-${label}-${suffix}`;
  const now = Date.now();
  executeD1(
    "DB",
    `INSERT INTO auth_user (id, name, email, emailVerified, createdAt, updatedAt)
    VALUES (${sqlText(authUserId)}, 'Integration', ${sqlText(`${suffix}@example.invalid`)}, 0, ${now}, ${now});
INSERT INTO auth_session (id, userId, token, expiresAt, createdAt, updatedAt)
    VALUES (${sqlText(sessionId)}, ${sqlText(authUserId)}, ${sqlText(token)}, ${now + 3_600_000}, ${now}, ${now});
INSERT INTO groups_users (id, auth_user_id, display_name, status, created_at)
    VALUES (${sqlText(userId)}, ${sqlText(authUserId)}, 'Integration', 'active', ${now});`,
  );
  return { authUserId, userId, cookie: signedCookie(token) };
}

async function api(
  path: string,
  options: {
    method?: "GET" | "POST";
    cookie: string;
    input?: unknown;
    userAgent?: string;
  },
) {
  const response = await fetch(`${origin}${path}`, {
    method: options.method ?? "GET",
    headers: {
      Cookie: options.cookie,
      Origin: origin,
      ...(options.input === undefined
        ? {}
        : { "Content-Type": "application/json" }),
      ...(options.userAgent === undefined
        ? {}
        : { "User-Agent": options.userAgent }),
    },
    ...(options.input === undefined
      ? {}
      : { body: JSON.stringify(options.input) }),
  });
  return { status: response.status, body: (await response.json()) as unknown };
}

async function pushKeys(): Promise<Device> {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  return {
    p256dh: bytesToBase64Url(
      new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)),
    ),
    auth: bytesToBase64Url(crypto.getRandomValues(new Uint8Array(16))),
    privateKey: pair.privateKey,
  };
}

async function pushReceiver() {
  const received: ReceivedPush[] = [];
  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      received.push({
        path: request.url ?? "/",
        authorization: String(request.headers.authorization ?? ""),
        encoding:
          request.headers["content-encoding"] === undefined
            ? null
            : String(request.headers["content-encoding"]),
        ttl:
          request.headers.ttl === undefined
            ? null
            : String(request.headers.ttl),
        body: new Uint8Array(Buffer.concat(chunks)),
      });
      response.writeHead(201).end();
    });
  });
  await new Promise<void>((resolvePromise) =>
    server.listen(0, "127.0.0.1", resolvePromise),
  );
  const address = server.address() as AddressInfo;
  return {
    received,
    endpoint: (path: string) => `http://127.0.0.1:${address.port}${path}`,
    close: () =>
      new Promise<void>((resolvePromise, reject) =>
        server.close((error) => (error ? reject(error) : resolvePromise())),
      ),
  };
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const bytes = new Uint8Array(
    parts.reduce((length, part) => length + part.length, 0),
  );
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

async function hkdf(
  salt: Uint8Array,
  inputKeyMaterial: Uint8Array,
  info: Uint8Array,
  length: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    inputKeyMaterial as BufferSource,
    "HKDF",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: salt as BufferSource,
      info: info as BufferSource,
    },
    key,
    length * 8,
  );
  return new Uint8Array(bits);
}

async function decryptPush(body: Uint8Array, device: Device): Promise<string> {
  const salt = body.slice(0, 16);
  const keyLength = body[20];
  const serverPublicKey = body.slice(21, 21 + keyLength);
  const ciphertext = body.slice(21 + keyLength);
  const userPublicKey = base64UrlToBytes(device.p256dh);
  const serverKey = await crypto.subtle.importKey(
    "raw",
    serverPublicKey as BufferSource,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const sharedSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: serverKey },
      device.privateKey,
      256,
    ),
  );
  const authInfo = concatBytes(
    new TextEncoder().encode("WebPush: info"),
    new Uint8Array([0]),
    userPublicKey,
    serverPublicKey,
  );
  const inputKeyMaterial = await hkdf(
    base64UrlToBytes(device.auth),
    sharedSecret,
    authInfo,
    32,
  );
  const contentKey = await hkdf(
    salt,
    inputKeyMaterial,
    new TextEncoder().encode("Content-Encoding: aes128gcm\0"),
    16,
  );
  const nonce = await hkdf(
    salt,
    inputKeyMaterial,
    new TextEncoder().encode("Content-Encoding: nonce\0"),
    12,
  );
  const aesKey = await crypto.subtle.importKey(
    "raw",
    contentKey as BufferSource,
    { name: "AES-GCM" },
    false,
    ["decrypt"],
  );
  const plaintext = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: nonce as BufferSource },
      aesKey,
      ciphertext as BufferSource,
    ),
  );
  expect(plaintext.at(-1)).toBe(2);
  return new TextDecoder().decode(plaintext.slice(0, -1));
}

async function triggerCron() {
  const response = await fetch(`${origin}/__void/scheduled`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-void-dev-trigger": devTriggerToken,
    },
    body: JSON.stringify({ cron: "* * * * *", scheduledTime: Date.now() }),
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ ok: true });
}

function migrationLedger(
  project: string,
  binding: "DB" | "SEND_LOG_DB",
  ledger: string,
) {
  const output = queryLocalDatabase(
    project,
    binding,
    `SELECT name FROM ${ledger} ORDER BY name`,
  ) as D1Output;
  return rows<{ name: string }>(output).map((row) => row.name);
}

describe("D1 integration", () => {
  it("registers and lists a push subscription through the Void handler and session", async () => {
    const account = seedUser("subscriptions");
    const keys = await pushKeys();
    const endpoint = `https://fcm.googleapis.com/fcm/send/${randomUUID()}`;
    const input = {
      endpoint,
      expirationTime: null,
      keys: { p256dh: keys.p256dh, auth: keys.auth },
    };
    const created = await api("/api/me/push-subscriptions", {
      method: "POST",
      cookie: account.cookie,
      input,
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Safari/604.1",
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ endpoint, label: "iPhone Safari" });
    const id = (created.body as { id?: unknown }).id;
    expect(typeof id).toBe("string");

    const listed = await api("/api/me/push-subscriptions", {
      cookie: account.cookie,
    });
    expect(listed.status).toBe(200);
    expect(listed.body).toEqual([
      expect.objectContaining({ id, endpoint, label: "iPhone Safari" }),
    ]);
  });

  it("sends a due reminder exactly once through crons/first-slice.ts to a local push receiver", async () => {
    const receiver = await pushReceiver();
    try {
      const account = seedUser("cron");
      const device = await pushKeys();
      const suffix = randomUUID();
      const subscriptionId = `subscription-${suffix}`;
      const reminderId = `reminder-${suffix}`;
      const now = Date.now();
      const title = "結合試験の結果発表";
      const body = "手元のD1から届く本文";
      const url = "/groups/group/ticket-applications/application";
      executeD1(
        "DB",
        `INSERT INTO notification_push_subscriptions
        (id, user_id, endpoint, p256dh, auth, label, created_at, last_failed_at, expires_at)
        VALUES (${sqlText(subscriptionId)}, ${sqlText(account.userId)}, ${sqlText(receiver.endpoint(`/push/${suffix}`))},
          ${sqlText(device.p256dh)}, ${sqlText(device.auth)}, 'Integration device', ${now}, NULL, NULL);
INSERT INTO notification_reminders
        (id, user_id, dedupe_key, send_at, attempts, retry_at, recover_until, title, body, url, status, claimed_at, sent_at)
        VALUES (${sqlText(reminderId)}, ${sqlText(account.userId)}, ${sqlText(`dedupe-${suffix}`)}, ${now - 1000}, 0, NULL,
          ${now + 15 * 60_000}, ${sqlText(title)}, ${sqlText(body)}, ${sqlText(url)}, 'scheduled', NULL, NULL);`,
      );

      await triggerCron();
      expect(receiver.received).toHaveLength(1);
      const request = receiver.received[0];
      expect(request.path).toBe(`/push/${suffix}`);
      expect(request.encoding).toBe("aes128gcm");
      expect(request.authorization).toMatch(/^vapid t=/u);
      expect(Number(request.ttl)).toBeGreaterThan(0);
      expect(JSON.parse(await decryptPush(request.body, device))).toEqual({
        web_push: 8030,
        notification: { title, body, navigate: url },
      });

      const reminder = rows<{
        status: string;
        attempts: number;
        sentAt: number | null;
      }>(
        executeD1(
          "DB",
          `SELECT status, attempts, sent_at AS sentAt FROM notification_reminders WHERE id = ${sqlText(reminderId)}`,
        ),
      );
      expect(reminder).toHaveLength(1);
      expect(reminder[0].status).toBe("sent");
      expect(reminder[0].attempts).toBe(1);
      expect(typeof reminder[0].sentAt).toBe("number");
      const sendLog = rows<{ count: number }>(
        executeD1(
          "SEND_LOG_DB",
          `SELECT COUNT(*) AS count FROM send_log WHERE reminder_id = ${sqlText(reminderId)}`,
        ),
      );
      expect(sendLog[0].count).toBe(1);

      await triggerCron();
      expect(receiver.received).toHaveLength(1);
    } finally {
      await receiver.close();
    }
  });

  it("applies a new migration to local D1s that already have the previous migration", () => {
    const cache = join(root, "node_modules", ".cache");
    mkdirSync(cache, { recursive: true });
    const project = mkdtempSync(join(cache, "d1-integration-"));
    const fixtures = [
      {
        binding: "DB" as const,
        ledger: "_void_migrations",
        directory: "db/migrations",
      },
      {
        binding: "SEND_LOG_DB" as const,
        ledger: "d1_migrations",
        directory: "db/migrations/send-log",
      },
    ];
    try {
      writeFileSync(join(project, "wrangler.json"), JSON.stringify(worker));
      const migrations = fixtures.map((fixture) => {
        const source = join(root, fixture.directory);
        const target = join(project, fixture.directory);
        const files = readdirSync(source)
          .filter((file) => file.endsWith(".sql"))
          .sort();
        expect(files.length).toBeGreaterThan(1);
        const latest = files[files.length - 1];
        if (latest === undefined)
          throw new Error("migration files are missing");
        mkdirSync(target, { recursive: true });
        for (const file of files.slice(0, -1))
          copyFileSync(join(source, file), join(target, file));
        return { fixture, source, target, files, latest };
      });
      migrateLocalDatabases(project);
      for (const { fixture, files } of migrations) {
        expect(
          migrationLedger(project, fixture.binding, fixture.ledger),
        ).toEqual(files.slice(0, -1));
      }

      for (const { source, target, latest } of migrations)
        copyFileSync(join(source, latest), join(target, latest));
      migrateLocalDatabases(project);
      migrateLocalDatabases(project);
      for (const { fixture, files } of migrations) {
        expect(
          migrationLedger(project, fixture.binding, fixture.ledger),
        ).toEqual(files);
      }
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  }, 60_000);
});
