import { describe, expect, it } from "vitest";
import { groupRequest } from "../routes/api/_group.ts";
import type { GroupDatabase } from "../src/contexts/group/index.ts";

const origin = "https://yoin.example";

const database: GroupDatabase = {
  prepare() {
    throw new Error("database should stay unused");
  },
  async batch() {
    return [];
  },
};

const sendLogDatabase: GroupDatabase = {
  prepare(sql: string) {
    if (!sql.includes("FROM control")) throw new Error("database should stay unused");
    return {
      bind() { return this; },
      async first() { return null; },
      async all() { return { results: [] }; },
    };
  },
  async batch() {
    return [];
  },
};

function call(operatorName?: string) {
  return groupRequest("legalOperator", new Request(`${origin}/api/legal/operator`, {
    method: "GET",
    headers: { Origin: origin },
  }), {
    DB: database,
    SEND_LOG_DB: sendLogDatabase,
    BETTER_AUTH_SECRET: "fixture-auth",
    INVITE_TOKEN_SECRET: "fixture-invite",
    RECOVERY_TOKEN_SECRET: "fixture-recovery",
    SETUP_PASSPHRASE: "fixture-setup",
    MAINTENANCE: "0",
    ...(operatorName === undefined ? {} : { OPERATOR_NAME: operatorName }),
  }, null, "");
}

describe("GET /api/legal/operator", () => {
  it("returns only the configured operator name without a session", async () => {
    const response = await call("テスト運営者");
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ name: "テスト運営者" });
  });

  it("returns null without a session when the secret is absent or empty", async () => {
    for (const response of [await call(), await call("")]) {
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ name: null });
    }
  });

  it("returns the name even when the browser still has an unusable session", async () => {
    const response = await groupRequest("legalOperator", new Request(`${origin}/api/legal/operator`, {
      method: "GET",
      headers: { Origin: origin },
    }), {
      DB: database,
      SEND_LOG_DB: sendLogDatabase,
      BETTER_AUTH_SECRET: "fixture-auth",
      INVITE_TOKEN_SECRET: "fixture-invite",
      RECOVERY_TOKEN_SECRET: "fixture-recovery",
      SETUP_PASSPHRASE: "fixture-setup",
      MAINTENANCE: "0",
      OPERATOR_NAME: "テスト運営者",
    }, {
      authSessionId: "stale-session",
      authUserId: "stale-user",
      registrationTicketId: null,
      recoveryId: null,
    }, "");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ name: "テスト運営者" });
  });
});
