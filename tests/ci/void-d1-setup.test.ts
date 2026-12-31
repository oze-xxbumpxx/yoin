import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import { cron } from "../../crons/first-slice.ts";
import { secretSchema } from "../../env.ts";
import { migrateLocalDatabases } from "../../scripts/local-void.ts";
import config, { worker } from "../../void.config.ts";

const fixtures = [
  { binding: "DB", ledger: "_void_migrations", directory: "main", file: "0001_main_fixture.sql", value: "main fixture" },
  { binding: "SEND_LOG_DB", ledger: "d1_migrations", directory: "send-log",
    file: "0001_send_log_fixture.sql", value: "send log fixture" },
];

const voidPackagePath = join("node_modules", "void", "package.json");
const voidCliPath = join("node_modules", "void", "dist", "cli", "cli.mjs");

type Version = readonly [number, number, number];

type MigrateDecision =
  | { readonly action: "run" }
  | { readonly action: "skip" | "fail"; readonly reason: string };

type MigrateInput = {
  readonly ci: boolean;
  readonly nodeVersion: string;
  readonly engines: string | null;
  readonly cliExists: boolean;
};

function readVoidNodeEngines(): string | null {
  if (!existsSync(voidPackagePath)) return null;
  const parsed: unknown = JSON.parse(readFileSync(voidPackagePath, "utf8"));
  if (typeof parsed !== "object" || parsed === null || !("engines" in parsed)) return null;
  const engines: unknown = parsed.engines;
  if (typeof engines !== "object" || engines === null || !("node" in engines)) return null;
  const node: unknown = engines.node;
  return typeof node === "string" && node.length > 0 ? node : null;
}

function parseVersion(raw: string): Version | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:$|[^\d])/u.exec(raw.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function compareVersion(left: Version, right: Version): number {
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) return left[index] - right[index];
  }
  return 0;
}

function satisfiesComparator(version: Version, comparator: string): boolean | null {
  const caret = /^\^(\d+)\.(\d+)\.(\d+)$/u.exec(comparator);
  if (caret) {
    const major = Number(caret[1]);
    const minor = Number(caret[2]);
    const patch = Number(caret[3]);
    if (compareVersion(version, [major, minor, patch]) < 0) return false;
    if (major > 0) return version[0] === major;
    if (minor > 0) return version[0] === 0 && version[1] === minor;
    return version[0] === 0 && version[1] === 0 && version[2] === patch;
  }
  const atLeast = /^>=(\d+)\.(\d+)\.(\d+)$/u.exec(comparator);
  if (!atLeast) return null;
  return compareVersion(version, [Number(atLeast[1]), Number(atLeast[2]), Number(atLeast[3])]) >= 0;
}

function nodeSatisfiesEngines(nodeVersion: string, engines: string): boolean | null {
  const version = parseVersion(nodeVersion);
  if (!version) return null;
  const parts = engines.split("||").map((part) => part.trim()).filter((part) => part.length > 0);
  if (parts.length === 0) return null;
  let matched = false;
  for (const part of parts) {
    const result = satisfiesComparator(version, part);
    if (result === null) return null;
    if (result) matched = true;
  }
  return matched;
}

function decideC04Migrate(input: MigrateInput): MigrateDecision {
  const blocks: string[] = [];
  if (!input.cliExists) blocks.push(`voidのCLI（${voidCliPath}）が無い`);
  if (input.engines === null) {
    blocks.push("voidのpackage.jsonにengines.nodeが無い");
  } else {
    const satisfied = nodeSatisfiesEngines(input.nodeVersion, input.engines);
    if (satisfied === null) {
      return { action: "fail", reason: `voidのengines.node（${input.engines}）を解釈できない` };
    }
    if (!satisfied) {
      blocks.push(`いまのNode（${input.nodeVersion}）はvoidのengines.node（${input.engines}）を満たさない`);
    }
  }
  if (blocks.length === 0) return { action: "run" };
  const detail = blocks.join("。");
  if (input.ci) return { action: "fail", reason: `CIでは前提が欠けていても飛ばさない。${detail}` };
  return { action: "skip", reason: `${detail}。void db migrateを飛ばす` };
}

function currentMigrateInput(): MigrateInput {
  return {
    ci: process.env.CI !== undefined,
    nodeVersion: process.version,
    engines: readVoidNodeEngines(),
    cliExists: existsSync(voidCliPath),
  };
}

const migrateDecision = decideC04Migrate(currentMigrateInput());
const migrateCase = "C04 applies fixture SQL to two separate local D1s exactly once";
const migrateTitle = migrateDecision.action === "skip"
  ? `${migrateCase}（${migrateDecision.reason}）`
  : migrateCase;
if (migrateDecision.action === "skip") {
  // Vitestの既定の表示は、成功したファイルでは飛ばした試験の名前を出さない。pnpm testの出力に理由を残す。
  process.stdout.write(`${migrateDecision.reason}\n`);
}

// 手元のD1はMiniflareのmetadata.sqliteを共有する。wranglerを同時に起動するとSQLITE_BUSYになる。
function localD1Files(project: string): string[] {
  const directory = join(project, ".void", "v3", "d1", "miniflare-D1DatabaseObject");
  if (!existsSync(directory)) return [];
  return readdirSync(directory)
    .filter((name) => name.endsWith(".sqlite") && name !== "metadata.sqlite")
    .map((name) => join(directory, name));
}

function withLocalD1<T>(path: string, read: (sqlite: DatabaseSync) => T): T {
  const sqlite = new DatabaseSync(path, { readOnly: true });
  try {
    return read(sqlite);
  } finally {
    sqlite.close();
  }
}

function localD1HasTable(path: string, table: string): boolean {
  return withLocalD1(path, (sqlite) => sqlite.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
  ).get(table) !== undefined);
}

function localD1Rows(path: string, sql: string): unknown[] {
  return withLocalD1(path, (sqlite) => sqlite.prepare(sql).all());
}

function localD1WithLedger(project: string, ledger: string): string {
  const path = localD1Files(project).find((file) => localD1HasTable(file, ledger));
  if (!path) throw new Error(`Missing local D1 ledger: ${ledger}`);
  return path;
}

it("C04 configures one Worker, two D1 bindings, one R2 binding, one scheduled job and secret names only", async () => {
  expect(config.target).toBe("cloudflare");
  expect(config.remote).toBe(false);
  expect(config.cloudflare).toBe(worker);
  expect(worker).toHaveProperty("name", "yoin");
  expect(worker).toHaveProperty("workers_dev", true);
  expect(worker).toHaveProperty("preview_urls", true);
  expect(worker).toHaveProperty("routes", []);
  expect(worker).not.toHaveProperty("env");
  expect(Object.keys(worker.vars)).toEqual(["VAPID_PUBLIC_KEY", "APP_ORIGIN"]);
  expect(worker.d1_databases).toEqual([
    { binding: "DB", database_name: "yoin", preview_database_id: "DB-yoin", migrations_dir: "db/migrations" },
    {
      binding: "SEND_LOG_DB", database_name: "yoin-send-log", preview_database_id: "SEND_LOG_DB-yoin",
      migrations_dir: "db/migrations/send-log",
    },
  ]);
  expect(worker.r2_buckets).toEqual([{ binding: "STORAGE", bucket_name: "yoin-storage" }]);
  expect(readdirSync("crons", { recursive: true, encoding: "utf8" }).filter((path) => /\.[cm]?[jt]s$/u.test(path)))
    .toEqual(["first-slice.ts"]);
  expect(cron).toBe("* * * * *");
  expect(Object.keys(secretSchema).sort()).toEqual([
    "BETTER_AUTH_SECRET", "INVITE_TOKEN_SECRET", "MAINTENANCE", "OPERATOR_NAME", "RECOVERY_TOKEN_SECRET",
    "SETUP_PASSPHRASE", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT",
  ]);
  for (const [name, schema] of Object.entries(secretSchema)) {
    const result = await schema["~standard"].validate(undefined);
    if (name === "OPERATOR_NAME") expect(result).not.toHaveProperty("issues");
    else expect(result).toHaveProperty("issues");
  }
});

it("C04 fails instead of skipping when CI is set and Void's Node engines are not met", () => {
  const engines = readVoidNodeEngines();
  expect(typeof engines).toBe("string");
  if (typeof engines !== "string") return;
  expect(decideC04Migrate({
    ci: false, nodeVersion: "v22.24.0", engines, cliExists: true,
  })).toEqual({
    action: "skip",
    reason: `いまのNode（v22.24.0）はvoidのengines.node（${engines}）を満たさない。void db migrateを飛ばす`,
  });
  expect(decideC04Migrate({
    ci: true, nodeVersion: "v22.24.0", engines, cliExists: true,
  })).toEqual({
    action: "fail",
    reason: `CIでは前提が欠けていても飛ばさない。いまのNode（v22.24.0）はvoidのengines.node（${engines}）を満たさない`,
  });
  expect(decideC04Migrate({
    ci: true, nodeVersion: "v24.22.0", engines, cliExists: true,
  })).toEqual({ action: "run" });
  expect(decideC04Migrate({
    ci: false, nodeVersion: "v26.12.0", engines, cliExists: true,
  })).toEqual({ action: "run" });
  expect(decideC04Migrate({
    ci: true, nodeVersion: "v24.21.9", engines, cliExists: true,
  }).action).toBe("fail");
  expect(decideC04Migrate({
    ci: false, nodeVersion: "v25.0.0", engines, cliExists: true,
  }).action).toBe("skip");
  expect(decideC04Migrate({
    ci: false, nodeVersion: "v24.22.0", engines: "latest", cliExists: true,
  }).action).toBe("fail");
  expect(decideC04Migrate({
    ci: true, nodeVersion: "v24.22.0", engines, cliExists: false,
  }).action).toBe("fail");
  expect(existsSync(voidCliPath)).toBe(true);
  expect(migrateDecision.action === "skip" && process.env.CI !== undefined).toBe(false);
});

it.skipIf(migrateDecision.action === "skip")(migrateTitle, () => {
  if (migrateDecision.action === "fail") throw new Error(migrateDecision.reason);
  const project = mkdtempSync(resolve("node_modules", "c04-"));
  const output = join(project, "wrangler-output.json");
  vi.stubEnv("WRANGLER_OUTPUT_FILE_PATH", output);
  try {
    writeFileSync(join(project, "wrangler.json"), JSON.stringify(worker));
    writeFileSync(join(project, ".env"), "\0");
    for (const fixture of fixtures) {
      const database = worker.d1_databases.find(({ binding }) => binding === fixture.binding);
      if (!database) throw new Error(`Missing D1 binding: ${fixture.binding}`);
      const directory = database.migrations_dir;
      expect(readdirSync(directory, { recursive: true })).not.toContain(fixture.file);
      mkdirSync(join(project, directory), { recursive: true });
      copyFileSync(join("tests", "fixtures", "c04", fixture.directory, fixture.file),
        join(project, directory, fixture.file));
    }
    expect(localD1Files(project).some((path) => localD1HasTable(path, "c04_fixture"))).toBe(false);
    for (let attempt = 0; attempt < 2; attempt++) {
      migrateLocalDatabases(project);
      for (const fixture of fixtures) {
        const path = localD1WithLedger(project, fixture.ledger);
        expect(localD1Rows(path, "SELECT value FROM c04_fixture")).toEqual([{ value: fixture.value }]);
        expect(localD1Rows(path, `SELECT name FROM ${fixture.ledger}`)).toEqual([{ name: fixture.file }]);
      }
    }
    expect(existsSync(output)).toBe(false);
  } finally {
    vi.unstubAllEnvs();
    rmSync(project, { recursive: true, force: true });
  }
}, 60_000);
