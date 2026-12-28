import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import {
  localVoidEnv,
  migrateLocalDatabases,
  queryLocalDatabase,
} from "../../scripts/local-void.ts";
import { newUuid7 } from "../../src/contexts/group/index.ts";

const root = resolve(import.meta.dirname, "../..");
const viteBin = join(root, "node_modules", "vite", "bin", "vite.js");

type D1Output = { results: Record<string, unknown>[]; success?: boolean }[];

type ErrorLogServer = {
  origin: string;
  authSecret: string;
  executeD1: (sql: string) => D1Output;
  outputLength: () => number;
  outputSince: (offset: number) => string;
  stop: () => Promise<void>;
};

type ErrorLogSetupTarget = Pick<ErrorLogServer, "authSecret" | "executeD1">;

function bytesToBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

async function generateVapidCredentials() {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign"],
  );
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  if (jwk.d === undefined || jwk.x === undefined || jwk.y === undefined)
    throw new Error("missing integration VAPID key");
  const publicKey = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(jwk.x, "base64url"),
    Buffer.from(jwk.y, "base64url"),
  ]);
  return {
    privateKey: jwk.d,
    publicKey: bytesToBase64Url(new Uint8Array(publicKey)),
  };
}

function unusedPort(): Promise<number> {
  return new Promise((resolvePromise, reject) => {
    const server = createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        server.close(() => reject(new Error("no local port")));
        return;
      }
      server.close((error) =>
        error ? reject(error) : resolvePromise(address.port),
      );
    });
  });
}

async function waitForServer(origin: string, child: ChildProcess): Promise<void> {
  const deadline = Date.now() + 60_000;
  let lastError = "not started";
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Void dev server exited with ${child.exitCode}`);
    try {
      const response = await fetch(`${origin}/@vite/client`, {
        headers: { Connection: "close" },
        signal: AbortSignal.timeout(1000),
      });
      const body = await response.text();
      if (response.status === 200) return;
      lastError = `HTTP ${response.status} ${body.slice(0, 500)}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await delay(250);
  }
  throw new Error(`Void dev server did not start: ${lastError}`);
}

function terminate(child: ChildProcess, signal: NodeJS.Signals) {
  if (child.pid !== undefined) {
    try {
      process.kill(-child.pid, signal);
      return;
    } catch {
    }
  }
  try {
    child.kill(signal);
  } catch {
  }
}

async function stopProcess(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  terminate(child, "SIGTERM");
  const force = setTimeout(() => terminate(child, "SIGKILL"), 5000);
  try {
    await once(child, "exit");
  } finally {
    clearTimeout(force);
  }
}

function redactDevTriggerTokens(output: string): string {
  return output
    .replace(/(x-void-dev-trigger["']?\s*:\s*["']?)[^\s"']+/giu, "$1<redacted>")
    .replace(/([?&]dev-trigger=)[^\s&"']+/giu, "$1<redacted>");
}

function childEnvironment(): NodeJS.ProcessEnv {
  const environment = localVoidEnv();
  return { PATH: process.env.PATH, HOME: environment.TMPDIR, ...environment };
}

function copyErrorLogProject(): string {
  mkdirSync(join(root, "test-results"), { recursive: true });
  const project = mkdtempSync(join(root, "test-results", "void-error-log-project-"));
  for (const directory of ["apps", "crons", "db", "middleware", "pages", "queues", "routes", "scripts", "src"]) {
    cpSync(join(root, directory), join(project, directory), { recursive: true });
  }
  for (const file of [
    "auth-registration-capture.ts",
    "auth.ts",
    "env.ts",
    "package.json",
    "tsconfig.json",
    "vite.config.ts",
    "void.config.ts",
  ]) {
    copyFileSync(join(root, file), join(project, file));
  }
  return project;
}

async function startErrorLogServer(
  setup?: (target: ErrorLogSetupTarget) => void,
): Promise<ErrorLogServer> {
  const project = copyErrorLogProject();
  const vapid = await generateVapidCredentials();
  const authSecret = randomUUID() + randomUUID();
  const testSecret = (name: string) => `error-log-${name}-${randomUUID()}`;
  let vite: ChildProcess | null = null;
  let rawOutput = "";
  let devTriggerToken = "";

  const cleanupFiles = () => {
    rmSync(project, { recursive: true, force: true });
  };

  const executeD1 = (sql: string) => {
    const output = queryLocalDatabase(project, "DB", sql) as D1Output;
    for (const result of output) {
      if (result.success === false) throw new Error("local D1 query failed");
    }
    return output;
  };

  try {
    migrateLocalDatabases(project);
    setup?.({ authSecret, executeD1 });
    const port = await unusedPort();
    const origin = `http://127.0.0.1:${port}`;
    vite = spawn(
      process.execPath,
      [viteBin, "--host", "127.0.0.1", "--strictPort", "--port", String(port)],
      {
        cwd: project,
        env: {
          ...childEnvironment(),
          BETTER_AUTH_SECRET: authSecret,
          INVITE_TOKEN_SECRET: testSecret("invite"),
          RECOVERY_TOKEN_SECRET: testSecret("recovery"),
          SETUP_PASSPHRASE: testSecret("setup"),
          VAPID_PRIVATE_KEY: vapid.privateKey,
          VAPID_PUBLIC_KEY: vapid.publicKey,
          VAPID_SUBJECT: "mailto:error-log@example.invalid",
          MAINTENANCE: "0",
          VOID_REMOTE: "0",
        },
        stdio: ["ignore", "pipe", "pipe"],
        detached: true,
      },
    );
    const capture = (chunk: Buffer) => {
      rawOutput += chunk.toString("utf8");
    };
    vite.stdout?.on("data", capture);
    vite.stderr?.on("data", capture);
    await waitForServer(origin, vite);
    devTriggerToken = readFileSync(join(project, ".void", "dev-trigger-token"), "utf8").trim();

    const redactedOutput = (value: string) => {
      let output = redactDevTriggerTokens(value);
      if (devTriggerToken !== "") output = output.replaceAll(devTriggerToken, "<redacted>");
      return output;
    };
    let stopped = false;
    return {
      origin,
      authSecret,
      executeD1,
      outputLength: () => rawOutput.length,
      outputSince: (offset) => redactedOutput(rawOutput.slice(offset)),
      stop: async () => {
        if (stopped) return;
        stopped = true;
        if (vite !== null) await stopProcess(vite);
        cleanupFiles();
      },
    };
  } catch (error) {
    if (vite !== null) await stopProcess(vite);
    cleanupFiles();
    if (rawOutput !== "") process.stderr.write(redactDevTriggerTokens(rawOutput));
    throw error;
  }
}

function sqlText(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function signedCookie(authSecret: string, token: string): string {
  const signature = createHmac("sha256", authSecret).update(token).digest("base64");
  return `__Host-yoin.session_token=${encodeURIComponent(`${token}.${signature}`)}`;
}

function seedUuid7User(server: ErrorLogSetupTarget, label: string): { cookie: string } {
  const now = Date.now();
  const authUserId = newUuid7(now);
  const userId = newUuid7(now + 1);
  const sessionId = newUuid7(now + 2);
  const token = `token-${label}-${randomUUID()}`;
  server.executeD1(
    `INSERT INTO auth_user (id, name, email, emailVerified, createdAt, updatedAt)
    VALUES (${sqlText(authUserId)}, 'Integration', ${sqlText(`${authUserId}@example.invalid`)}, 0, ${now}, ${now});
INSERT INTO auth_session (id, userId, token, expiresAt, createdAt, updatedAt)
    VALUES (${sqlText(sessionId)}, ${sqlText(authUserId)}, ${sqlText(token)}, ${now + 3_600_000}, ${now}, ${now});
INSERT INTO groups_users (id, auth_user_id, display_name, status, created_at)
    VALUES (${sqlText(userId)}, ${sqlText(authUserId)}, 'Integration', 'active', ${now});`,
  );
  return { cookie: signedCookie(server.authSecret, token) };
}

function marker(): string {
  return `missing_${randomUUID().replaceAll("-", "_")}`;
}

function moveTableAside(server: Pick<ErrorLogServer, "executeD1">, table: "auth_session" | "groups_groups", missingTable: string) {
  server.executeD1(
    `ALTER TABLE ${table} RENAME TO backup_${missingTable};
CREATE VIEW ${table} AS SELECT * FROM ${missingTable};`,
  );
}

async function waitForOutput(
  server: ErrorLogServer,
  offset: number,
  expected: string,
  secretMarker: string,
): Promise<string> {
  const deadline = Date.now() + 5_000;
  let output = "";
  while (Date.now() < deadline) {
    output = server.outputSince(offset);
    if (output.includes(expected) || output.includes(secretMarker)) return output;
    await delay(100);
  }
  return output;
}

describe("unexpected error log redaction", () => {
  it("does not write values from an error thrown while acquiring the session", async () => {
    const secretMarker = marker();
    let server: ErrorLogServer | null = null;
    try {
      server = await startErrorLogServer((target) => {
        moveTableAside(target, "auth_session", secretMarker);
      });
      const offset = server.outputLength();
      const response = await fetch(`${server.origin}/api/me`, {
        headers: {
          Connection: "close",
          Cookie: signedCookie(server.authSecret, `session-probe-${randomUUID()}`),
          Origin: server.origin,
        },
      });
      expect(response.status).toBe(500);
      await response.text();
      const output = await waitForOutput(server, offset, "unhandled_error", secretMarker);
      expect(output).not.toContain(secretMarker);
      expect(output).toMatch(/^unhandled_error:[A-Za-z][A-Za-z0-9]*$/mu);
    } finally {
      await server?.stop();
    }
  });

  it("writes only the classification for an unexpected error in API processing", async () => {
    const secretMarker = marker();
    let server: ErrorLogServer | null = null;
    try {
      let cookie = "";
      server = await startErrorLogServer((target) => {
        cookie = seedUuid7User(target, "error-log-api").cookie;
        moveTableAside(target, "groups_groups", secretMarker);
      });
      const offset = server.outputLength();
      const response = await fetch(`${server.origin}/api/me`, {
        headers: {
          Connection: "close",
          Cookie: cookie,
          Origin: server.origin,
        },
      });
      expect(response.status).toBe(500);
      const body = await response.json() as { code?: unknown };
      expect(body.code).toBe("internal");
      const output = await waitForOutput(server, offset, "api_unhandled_error", secretMarker);
      expect(output).not.toContain(secretMarker);
      expect(output).toMatch(/^api_unhandled_error\s+me\s+[A-Za-z][A-Za-z0-9]*$/mu);
    } finally {
      await server?.stop();
    }
  });
});
