import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import authConfig from "../auth.ts";
import {
  groupRegistration, registrationAuth, registrationCookie, verifyRegistrationTicket,
} from "../src/contexts/group/index.ts";
import type { GroupDatabase, GroupStatement } from "../src/contexts/group/index.ts";

const site = "https://app.example.test";
const otherOrigin = "https://other.example.test";
// Fixed strings for the harness only. They are not Workers secrets.
const fixtureAuthSecret = "fixture-auth-not-a-production-secret";
const fixtureRecoverySecret = "fixture-recovery-not-a-production-secret";
const fixtureInviteSecret = "fixture-invite-not-a-production-secret";
const fixtureSetupSecret = "fixture-setup-not-a-production-secret";
const migrations = "db/migrations";

let sqlite: DatabaseSync | null = null;
let sendSqlite: DatabaseSync | null = null;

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

function openMigrated(directory: string): DatabaseSync {
  const opened = new DatabaseSync(":memory:");
  for (const file of readdirSync(directory).filter((name) => name.endsWith(".sql")).sort()) {
    opened.exec(readFileSync(join(directory, file), "utf8"));
  }
  return opened;
}

function codeOf(body: unknown): string | null {
  if (!body || typeof body !== "object" || !("code" in body)) return null;
  return typeof body.code === "string" ? body.code : null;
}

function requestFor(path: string, init?: { method?: string; origin?: string; cookie?: string; body?: string }): Request {
  const headers = new Headers();
  if (init?.origin !== undefined) headers.set("origin", init.origin);
  if (init?.cookie !== undefined) headers.set("cookie", init.cookie);
  if (init?.body !== undefined) headers.set("content-type", "application/json");
  return new Request(`${site}${path}`, { method: init?.method ?? "GET", headers, body: init?.body });
}

async function authResponse(
  request: Request,
  maintenance: string,
  databases?: { db: GroupDatabase; sendDb: GroupDatabase },
  privateValues: readonly string[] = [],
): Promise<{ status: number; body: unknown }> {
  // Void calls this function per request, then Better Auth runs the hooks in auth.ts.
  const options = authConfig({
    defaults: {
      baseURL: site,
      basePath: "/api/auth",
      secret: fixtureAuthSecret,
      database: memoryAdapter({ user: [], session: [], account: [], verification: [], passkey: [] }),
      trustedOrigins: [site],
    },
    env: {
      MAINTENANCE: maintenance,
      RECOVERY_TOKEN_SECRET: fixtureRecoverySecret,
      DB: databases?.db ?? null,
      SEND_LOG_DB: databases?.sendDb ?? null,
    },
    request,
    dialect: "sqlite",
  });
  const hidden = [fixtureAuthSecret, fixtureRecoverySecret, fixtureInviteSecret, fixtureSetupSecret, ...privateValues];
  let response: Response;
  try {
    response = await betterAuth(options).handler(request);
  } catch (error) {
    const detail = error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error);
    for (const value of hidden) expect(detail).not.toContain(value);
    throw error;
  }
  const text = await response.text();
  const headerText = [...response.headers.entries()].map(([name, value]) => `${name}: ${value}`).join("\n");
  for (const value of hidden) {
    expect(text).not.toContain(value);
    expect(headerText).not.toContain(value);
  }
  return { status: response.status, body: text.length === 0 ? null : JSON.parse(text) as unknown };
}

describe("auth entry hooks", () => {
  it("rejects a path outside the enabled set with not_found", async () => {
    const result = await authResponse(requestFor("/api/auth/ok"), "0");
    expect(result.status).toBe(404);
    expect(codeOf(result.body)).toBe("not_found");
  });

  it("does not reject an enabled path at the path check", async () => {
    const result = await authResponse(requestFor("/api/auth/get-session"), "0");
    expect(result.status).toBe(200);
    expect(codeOf(result.body)).toBeNull();
    expect(result.body).toBeNull();
  });

  it("rejects while maintenance is 1 with maintenance", async () => {
    const result = await authResponse(requestFor("/api/auth/get-session"), "1");
    expect(result.status).toBe(503);
    expect(codeOf(result.body)).toBe("maintenance");
  });

  it("does not reject when the maintenance value is not 1", async () => {
    const result = await authResponse(requestFor("/api/auth/get-session"), "0");
    expect(result.status).toBe(200);
    expect(codeOf(result.body)).not.toBe("maintenance");
  });

  it("rejects while control is paused and unreconciled, then opens after reconciliation", async () => {
    sqlite = openMigrated(migrations);
    sendSqlite = openMigrated(join(migrations, "send-log"));
    const db = database(sqlite);
    const sendDb = database(sendSqlite);
    sendSqlite.prepare("INSERT INTO control (id, paused_at, reconciled_at) VALUES (1, 1000, NULL)").run();
    const closed = await authResponse(requestFor("/api/auth/get-session"), "0", { db, sendDb });
    expect(closed.status).toBe(503);
    expect(codeOf(closed.body)).toBe("maintenance");
    sendSqlite.prepare("UPDATE control SET reconciled_at = 2000 WHERE id = 1").run();
    const open = await authResponse(requestFor("/api/auth/get-session"), "0", { db, sendDb });
    expect(open.status).toBe(200);
    sqlite.close();
    sendSqlite.close();
    sqlite = null;
    sendSqlite = null;
  });

  it("rejects a POST from a different origin with forbidden", async () => {
    const result = await authResponse(requestFor("/api/auth/sign-out", {
      method: "POST", origin: otherOrigin, body: "{}",
    }), "0");
    expect(result.status).toBe(403);
    expect(codeOf(result.body)).toBe("forbidden");
  });

  it("does not reject a same-origin POST at the origin check", async () => {
    const result = await authResponse(requestFor("/api/auth/sign-out", {
      method: "POST", origin: site, body: "{}",
    }), "0");
    expect(result.status).toBe(200);
    expect(codeOf(result.body)).not.toBe("forbidden");
    expect(result.body).toMatchObject({ success: true });
  });
});

describe("auth registration ticket hook", () => {
  let db: GroupDatabase;
  let sendDb: GroupDatabase;

  beforeEach(() => {
    sqlite = openMigrated(migrations);
    sendSqlite = openMigrated(join(migrations, "send-log"));
    db = database(sqlite);
    sendDb = database(sendSqlite);
  });

  afterEach(() => {
    sqlite?.close();
    sendSqlite?.close();
    sqlite = null;
    sendSqlite = null;
  });

  async function registrationOptions(used: boolean) {
    const registration = groupRegistration({
      db,
      secrets: { auth: fixtureAuthSecret, invite: fixtureInviteSecret, setup: fixtureSetupSecret },
      discardRegistration: async () => {},
    });
    const { ticket } = await registration.verifySetup({ passphrase: fixtureSetupSecret });
    if (used) {
      const proof = await verifyRegistrationTicket(fixtureAuthSecret, ticket, Date.now());
      if (proof === null) throw new Error("fixture ticket missing");
      const claimed = await registrationAuth(db, sendDb).claim(proof.ticketId, proof.expiresAt, Date.now());
      expect(claimed).toBe(true);
    }
    const cookie = registrationCookie(ticket, 600).split(";", 1)[0];
    if (cookie === undefined || !cookie.includes("=")) throw new Error("fixture cookie missing");
    return authResponse(requestFor("/api/auth/passkey/generate-register-options", {
      origin: site,
      cookie,
    }), "0", { db, sendDb }, [ticket, cookie]);
  }

  it("rejects registration when the ticket is already used", async () => {
    const result = await registrationOptions(true);
    expect(result.status).toBe(403);
    expect(codeOf(result.body)).toBe("forbidden");
  });

  it("does not reject an unused ticket at the used-ticket check", async () => {
    const result = await registrationOptions(false);
    expect(result.status).toBe(200);
    expect(codeOf(result.body)).not.toBe("forbidden");
    expect(result.body).toMatchObject({ challenge: expect.any(String) });
  });
});
