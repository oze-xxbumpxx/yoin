import { describe, expect, it } from "vitest";
import { groupRequest } from "../../routes/api/_group.ts";
import type { GroupDatabase } from "../../src/contexts/group/index.ts";
import { isCrossOriginPost } from "../../src/http/cross-origin-post.ts";

const site = "https://yoin.example";
const other = "https://other.example";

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

function call(method: string, originHeader: string | null, maintenance = "0") {
  const headers = new Headers();
  if (originHeader !== null) headers.set("Origin", originHeader);
  return groupRequest("me", new Request(`${site}/api/me`, { method, headers }), {
    DB: database,
    SEND_LOG_DB: sendLogDatabase,
    BETTER_AUTH_SECRET: "fixture-auth",
    INVITE_TOKEN_SECRET: "fixture-invite",
    RECOVERY_TOKEN_SECRET: "fixture-recovery",
    SETUP_PASSPHRASE: "fixture-setup",
    MAINTENANCE: maintenance,
  }, null, "");
}

async function codeOf(response: Response): Promise<string> {
  const body: unknown = await response.json();
  if (!body || typeof body !== "object" || !("code" in body) || typeof body.code !== "string") {
    throw new Error("problem code missing");
  }
  return body.code;
}

describe("isCrossOriginPost", () => {
  it("is true only when POST comes from a different origin", () => {
    expect(isCrossOriginPost("POST", other, site)).toBe(true);
    expect(isCrossOriginPost("POST", null, site)).toBe(true);
    expect(isCrossOriginPost("POST", site, site)).toBe(false);
    expect(isCrossOriginPost("GET", other, site)).toBe(false);
    expect(isCrossOriginPost("PUT", other, site)).toBe(false);
  });
});

describe("group API origin check", () => {
  it("rejects a POST from a different origin with forbidden", async () => {
    const response = await call("POST", other);
    expect(response.status).toBe(403);
    expect(await codeOf(response)).toBe("forbidden");
  });

  it("does not reject a same-origin POST at the origin check", async () => {
    const response = await call("POST", site);
    expect(response.status).toBe(401);
    expect(await codeOf(response)).toBe("unauthenticated");
  });

  it("does not reject a GET from a different origin at the origin check", async () => {
    const response = await call("GET", other);
    expect(response.status).toBe(401);
    expect(await codeOf(response)).toBe("unauthenticated");
  });

  it("rejects a POST with no Origin header", async () => {
    const response = await call("POST", null);
    expect(response.status).toBe(403);
    expect(await codeOf(response)).toBe("forbidden");
  });

  it("rejects a PATCH, DELETE or PUT from a different origin with forbidden", async () => {
    for (const method of ["PATCH", "DELETE", "PUT"]) {
      const response = await call(method, other);
      expect(response.status).toBe(403);
      expect(await codeOf(response)).toBe("forbidden");
    }
  });

  it("does not reject a same-origin PATCH at the origin check", async () => {
    const response = await call("PATCH", site);
    expect(response.status).toBe(401);
    expect(await codeOf(response)).toBe("unauthenticated");
  });

  it("keeps maintenance ahead of the origin check", async () => {
    const response = await call("POST", other, "1");
    expect(response.status).toBe(503);
    expect(await codeOf(response)).toBe("maintenance");
  });
});
