import { execFile, execFileSync, spawn } from "node:child_process";
import { promisify } from "node:util";
import { mkdirSync, writeFileSync } from "node:fs";
import { devNull } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { worker } from "../void.config.ts";

const root = resolve(import.meta.dirname, "..");
const nodeModules = join(root, "node_modules");

export function localVoidEnv(): NodeJS.ProcessEnv {
  const cache = join(nodeModules, ".cache", "void-tmp");
  mkdirSync(cache, { recursive: true });
  return {
    TMPDIR: cache,
    CF_SEND_TELEMETRY: "false",
    WRANGLER_SEND_METRICS: "false",
    WRANGLER_SEND_ERROR_REPORTS: "false",
    CLOUDFLARE_CF_FETCH_ENABLED: "false",
    WRANGLER_HIDE_BANNER: "true",
    WRANGLER_LOG_PATH: join(cache, "wrangler.log"),
  };
}

function d1PersistRoot(project: string): string {
  if (project === root && process.env.YOIN_VOID_PERSIST_TO !== undefined)
    return process.env.YOIN_VOID_PERSIST_TO;
  return join(project, ".void");
}

function localD1(project: string, command: string[]): string {
  const config = join(project, ".yoin-wrangler-local.json");
  const env = localVoidEnv();
  writeFileSync(config, JSON.stringify(worker));
  return execFileSync(
    process.execPath,
    [
      join(nodeModules, "wrangler", "bin", "wrangler.js"),
      "d1",
      ...command,
      "--config",
      config,
      "--env-file",
      devNull,
      "--local",
      "--persist-to",
      d1PersistRoot(project),
    ],
    {
      cwd: project,
      env: { PATH: process.env.PATH, HOME: env.TMPDIR, ...env },
      encoding: "utf8",
      timeout: 30_000,
    },
  );
}

export function migrateSendLogDatabase(project = root): string {
  return localD1(project, ["migrations", "apply", "SEND_LOG_DB", "--force"]);
}

export function migrateLocalDatabases(project = root): string[] {
  const env = localVoidEnv();
  // The main binding shares Void dev's migration history; Void only migrates that binding.
  const main = execFileSync(
    process.execPath,
    [join(nodeModules, "void", "dist", "cli", "cli.mjs"), "db", "migrate"],
    {
      cwd: project,
      env: { PATH: process.env.PATH, HOME: env.TMPDIR, ...env },
      encoding: "utf8",
      timeout: 30_000,
    },
  );
  return [main, migrateSendLogDatabase(project)];
}

export function queryLocalDatabase(
  project: string,
  binding: string,
  sql: string,
): unknown {
  return JSON.parse(
    localD1(project, ["execute", binding, "--json", `--command=${sql}`]),
  );
}

const execFileAsync = promisify(execFile);

export async function queryLocalDatabaseAsync(
  project: string,
  binding: string,
  sql: string,
): Promise<unknown> {
  const config = join(project, ".yoin-wrangler-local.json");
  const env = localVoidEnv();
  writeFileSync(config, JSON.stringify(worker));
  const { stdout } = await execFileAsync(
    process.execPath,
    [
      join(nodeModules, "wrangler", "bin", "wrangler.js"),
      "d1",
      "execute",
      binding,
      "--json",
      `--command=${sql}`,
      "--config",
      config,
      "--env-file",
      devNull,
      "--local",
      "--persist-to",
      d1PersistRoot(project),
    ],
    {
      cwd: project,
      env: { PATH: process.env.PATH, HOME: env.TMPDIR, ...env },
      encoding: "utf8",
      timeout: 30_000,
    },
  );
  return JSON.parse(stdout);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  switch (process.argv[2]) {
    case "dev": {
      const dev = spawn(
        process.execPath,
        [
          join(nodeModules, "vite", "bin", "vite.js"),
          "--host",
          "127.0.0.1",
          "--strictPort",
        ],
        {
          cwd: root,
          env: { ...process.env, ...localVoidEnv(), VOID_REMOTE: "0" },
          stdio: "inherit",
        },
      );
      dev.on("exit", (code) => {
        process.exitCode = code ?? 1;
      });
      break;
    }
    case "migrate":
      for (const output of migrateLocalDatabases())
        process.stdout.write(output);
      break;
    default:
      throw new Error("Expected dev or migrate");
  }
}
