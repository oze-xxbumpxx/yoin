import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { localVoidEnv, migrateLocalDatabases, migrateSendLogDatabase } from "../../../scripts/local-void.ts";

const root = resolve(import.meta.dirname, "../../..");
const viteBin = join(root, "node_modules", "vite", "bin", "vite.js");
const cache = join(root, "node_modules", ".cache");
const infoPath = join(cache, "void-e2e-server.json");

function bytesToBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

async function generateVapidCredentials() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  if (jwk.d === undefined || jwk.x === undefined || jwk.y === undefined) throw new Error("missing E2E VAPID key");
  const publicKey = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]);
  return { privateKey: jwk.d, publicKey: bytesToBase64Url(new Uint8Array(publicKey)) };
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
      server.close((error) => error ? reject(error) : resolvePromise(address.port));
    });
  });
}

async function waitForServer(origin: string, child: ChildProcess): Promise<void> {
  const deadline = Date.now() + 60_000;
  let lastError = "not started";
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Void dev server exited with ${child.exitCode}`);
    try {
      const response = await fetch(`${origin}/api/me`, { signal: AbortSignal.timeout(1000) });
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

type ServerInfo = {
  ready: boolean;
  pid: number;
  port: number;
  origin: string;
  persistRoot: string;
  setupPassphrase: string;
  authSecret: string;
};

function writeInfo(info: ServerInfo) {
  writeFileSync(infoPath, `${JSON.stringify(info)}\n`, { mode: 0o600 });
}

async function main() {
  mkdirSync(cache, { recursive: true });
  const persistRoot = mkdtempSync(join(cache, "void-e2e-d1-"));
  const persistState = join(root, ".void", "local-d1.json");
  const previousPersistState = existsSync(persistState) ? readFileSync(persistState, "utf8") : null;
  process.env.YOIN_VOID_PERSIST_TO = persistRoot;

  const vapid = await generateVapidCredentials();
  const testSecret = (name: string) => `e2e-${name}-${randomUUID()}`;
  const authSecret = randomUUID() + randomUUID();
  const setupPassphrase = testSecret("setup");
  const port = await unusedPort();
  const origin = `http://localhost:${port}`;
  writeInfo({ ready: false, pid: process.pid, port, origin, persistRoot, setupPassphrase, authSecret });

  process.stdout.write(migrateSendLogDatabase(root));

  const vite = spawn(
    process.execPath,
    [viteBin, "--host", "127.0.0.1", "--strictPort", "--port", String(port)],
    {
      cwd: root,
      env: {
        ...childEnvironment(),
        YOIN_VOID_PERSIST_TO: persistRoot,
        BETTER_AUTH_SECRET: authSecret,
        INVITE_TOKEN_SECRET: testSecret("invite"),
        RECOVERY_TOKEN_SECRET: testSecret("recovery"),
        SETUP_PASSPHRASE: setupPassphrase,
        VAPID_PRIVATE_KEY: vapid.privateKey,
        VAPID_PUBLIC_KEY: vapid.publicKey,
        VAPID_SUBJECT: "mailto:e2e@example.invalid",
        MAINTENANCE: "0",
        OPERATOR_NAME: "E2E運営者",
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

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    rmSync(persistRoot, { recursive: true, force: true });
    rmSync(infoPath, { force: true });
    delete process.env.YOIN_VOID_PERSIST_TO;
    if (previousPersistState === null) rmSync(persistState, { force: true });
    else writeFileSync(persistState, previousPersistState);
  };
  let stopping = false;
  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    void stopProcess(vite).finally(() => {
      cleanup();
      process.exit(0);
    });
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);

  try {
    await waitForServer(origin, vite);
    for (const output of migrateLocalDatabases(root)) process.stdout.write(output);
    const devTriggerToken = readFileSync(join(root, ".void", "dev-trigger-token"), "utf8").trim();
    if (devTriggerToken === "") throw new Error("Void dev trigger token is empty");
    writeInfo({ ready: true, pid: process.pid, port, origin, persistRoot, setupPassphrase, authSecret });
    process.stdout.write(`YOIN_E2E_LISTENING_ON_PORT=${port}\n`);
  } catch (error) {
    if (viteOutput !== "") process.stderr.write(redactDevTriggerTokens(viteOutput));
    await stopProcess(vite);
    cleanup();
    throw error;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
