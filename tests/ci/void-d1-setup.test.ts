import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, it, vi } from "vitest";
import { cron } from "../../crons/first-slice.ts";
import { secretSchema } from "../../env.ts";
import { migrateLocalDatabases, queryLocalDatabase } from "../../scripts/local-void.ts";
import config, { worker } from "../../void.config.ts";

const fixtures = [
  { binding: "DB", ledger: "_void_migrations", directory: "main", file: "0001_main_fixture.sql", value: "main fixture" },
  { binding: "SEND_LOG_DB", ledger: "d1_migrations", directory: "send-log",
    file: "0001_send_log_fixture.sql", value: "send log fixture" },
];

it("C04 configures one Worker, two D1 bindings, one scheduled job and secret names only", async () => {
  expect(config.target).toBe("cloudflare");
  expect(config.remote).toBe(false);
  expect(config.cloudflare).toBe(worker);
  expect(worker).toHaveProperty("name", "yoin");
  expect(worker).not.toHaveProperty("env");
  expect(Object.keys(worker.vars)).toEqual(["VAPID_PUBLIC_KEY"]);
  expect(worker.d1_databases).toEqual([
    { binding: "DB", database_name: "yoin", preview_database_id: "DB-yoin", migrations_dir: "db/migrations" },
    {
      binding: "SEND_LOG_DB", database_name: "yoin-send-log", preview_database_id: "SEND_LOG_DB-yoin",
      migrations_dir: "db/migrations/send-log",
    },
  ]);
  expect(readdirSync("crons", { recursive: true, encoding: "utf8" }).filter((path) => /\.[cm]?[jt]s$/u.test(path)))
    .toEqual(["first-slice.ts"]);
  expect(cron).toBe("* * * * *");
  expect(Object.keys(secretSchema).sort()).toEqual([
    "BETTER_AUTH_SECRET", "INVITE_TOKEN_SECRET", "MAINTENANCE", "RECOVERY_TOKEN_SECRET",
    "SETUP_PASSPHRASE", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT",
  ]);
  for (const schema of Object.values(secretSchema)) {
    expect(await schema["~standard"].validate(undefined)).toHaveProperty("issues");
  }
});

it("C04 applies fixture SQL to two separate local D1s exactly once", () => {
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
      expect(queryLocalDatabase(project, fixture.binding,
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'c04_fixture'"))
        .toMatchObject([{ results: [] }]);
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      migrateLocalDatabases(project);
      for (const fixture of fixtures) {
        expect(queryLocalDatabase(project, fixture.binding,
          `SELECT value FROM c04_fixture; SELECT name FROM ${fixture.ledger}`))
          .toMatchObject([{ results: [{ value: fixture.value }] }, { results: [{ name: fixture.file }] }]);
      }
    }
    expect(existsSync(output)).toBe(false);
  } finally {
    vi.unstubAllEnvs();
    rmSync(project, { recursive: true, force: true });
  }
}, 60_000);
