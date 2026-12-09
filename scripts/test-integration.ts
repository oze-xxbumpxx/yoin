import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  localVoidEnv,
  migrateLocalDatabases,
  migrateSendLogDatabase,
} from "./local-void.ts";

const root = resolve(import.meta.dirname, "..");
const viteBin = join(root, "node_modules", "vite", "bin", "vite.js");
const vitestBin = join(root, "node_modules", "vitest", "vitest.mjs");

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

async function waitForServer(
  origin: string,
  child: ChildProcess,
): Promise<void> {
  const deadline = Date.now() + 60_000;
  let lastError = "not started";
  while (Date.now() < deadline) {
    if (child.exitCode !== null)
      throw new Error(`Void dev server exited with ${child.exitCode}`);
    try {
      const response = await fetch(`${origin}/api/me`, {
        signal: AbortSignal.timeout(1000),
      });
      if (response.status === 200 || response.status === 401) return;
      lastError = `HTTP ${response.status}`;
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
      // Fall back to the direct child when the process group is already gone.
    }
  }
  try {
    child.kill(signal);
  } catch {
    // The process is already gone.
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
  return {
    PATH: process.env.PATH,
    HOME: environment.TMPDIR,
    ...environment,
  };
}

function runVitest(environment: NodeJS.ProcessEnv): Promise<number> {
  return new Promise((resolvePromise, reject) => {
    const tests = spawn(
      process.execPath,
      [vitestBin, "run", "--config", "vitest.integration.config.ts"],
      {
        cwd: root,
        env: environment,
        stdio: "inherit",
      },
    );
    tests.on("error", reject);
    tests.on("exit", (code) => resolvePromise(code ?? 1));
  });
}

async function main() {
  const cache = join(root, "node_modules", ".cache");
  mkdirSync(cache, { recursive: true });
  const persistRoot = mkdtempSync(join(cache, "void-integration-d1-"));
  const persistState = join(root, ".void", "local-d1.json");
  const previousPersistState = existsSync(persistState)
    ? readFileSync(persistState, "utf8")
    : null;
  process.env.YOIN_VOID_PERSIST_TO = persistRoot;
  try {
    await runIntegration(persistRoot);
  } finally {
    rmSync(persistRoot, { recursive: true, force: true });
    delete process.env.YOIN_VOID_PERSIST_TO;
    if (previousPersistState === null) rmSync(persistState, { force: true });
    else writeFileSync(persistState, previousPersistState);
  }
}

async function runIntegration(persistRoot: string) {
  const vapid = await generateVapidCredentials();
  const authSecret = randomUUID() + randomUUID();
  const testSecret = (name: string) => `integration-${name}-${randomUUID()}`;
  const secrets = {
    BETTER_AUTH_SECRET: authSecret,
    INVITE_TOKEN_SECRET: testSecret("invite"),
    RECOVERY_TOKEN_SECRET: testSecret("recovery"),
    SETUP_PASSPHRASE: testSecret("setup"),
    VAPID_PRIVATE_KEY: vapid.privateKey,
    VAPID_PUBLIC_KEY: vapid.publicKey,
    VAPID_SUBJECT: "mailto:integration@example.invalid",
    MAINTENANCE: "0",
  };

  const port = await unusedPort();
  const origin = `http://127.0.0.1:${port}`;
  process.stdout.write(
    "Applying send-log local D1 migrations before server startup\n",
  );
  process.stdout.write(migrateSendLogDatabase(root));
  const vite = spawn(
    process.execPath,
    [viteBin, "--host", "127.0.0.1", "--strictPort", "--port", String(port)],
    {
      cwd: root,
      env: {
        ...childEnvironment(),
        YOIN_VOID_PERSIST_TO: persistRoot,
        ...secrets,
        VOID_REMOTE: "0",
      },
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    },
  );
  let viteOutput = "";
  const captureViteOutput = (chunk: Buffer) => {
    viteOutput = `${viteOutput}${chunk.toString("utf8")}`.slice(-200_000);
  };
  vite.stdout?.on("data", captureViteOutput);
  vite.stderr?.on("data", captureViteOutput);

  let testExit = 1;
  try {
    await waitForServer(origin, vite);
    process.stdout.write(
      "Applying local D1 migrations for integration tests\n",
    );
    for (const output of migrateLocalDatabases(root))
      process.stdout.write(output);
    const devTriggerToken = readFileSync(
      join(root, ".void", "dev-trigger-token"),
      "utf8",
    ).trim();
    if (devTriggerToken === "")
      throw new Error("Void dev trigger token is empty");
    testExit = await runVitest({
      ...childEnvironment(),
      YOIN_VOID_PERSIST_TO: persistRoot,
      YOIN_INTEGRATION_ORIGIN: origin,
      YOIN_INTEGRATION_AUTH_SECRET: authSecret,
      YOIN_INTEGRATION_DEV_TRIGGER_TOKEN: devTriggerToken,
    });
  } catch (error) {
    if (viteOutput !== "")
      process.stderr.write(redactDevTriggerTokens(viteOutput));
    throw error;
  } finally {
    await stopProcess(vite);
  }
  if (testExit !== 0 && viteOutput !== "")
    process.stderr.write(redactDevTriggerTokens(viteOutput));
  process.exitCode = testExit;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
