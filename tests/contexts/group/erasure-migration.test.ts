import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import {
  disbandErasureJobId,
  leaveErasureJobId,
  withdrawErasureJobId,
} from "../../../src/erasure-types.ts";
import type { ErasureStep } from "../../../src/erasure-types.ts";

const migrationDirectory = "db/migrations";
const files = readdirSync(migrationDirectory).filter((file) => file.endsWith(".sql")).sort();
const erasureMigration = files.find((file) =>
  readFileSync(join(migrationDirectory, file), "utf8").includes("groups_erasure_jobs"));
if (erasureMigration === undefined) throw new Error("Erasure migration missing");

const sendMigrationDirectory = join(migrationDirectory, "send-log");
const sendFiles = readdirSync(sendMigrationDirectory).filter((file) => file.endsWith(".sql")).sort();
const erasureLogMigration = sendFiles.find((file) =>
  readFileSync(join(sendMigrationDirectory, file), "utf8").includes("erasure_log"));
if (erasureLogMigration === undefined) throw new Error("Erasure log migration missing");

function database(through?: string) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const file of files) {
    if (through !== undefined && file > through) break;
    sqlite.exec(readFileSync(join(migrationDirectory, file), "utf8"));
  }
  return sqlite;
}

function sendDatabase(through?: string | null) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  if (through === null) return sqlite;
  for (const file of sendFiles) {
    if (through !== undefined && file > through) break;
    sqlite.exec(readFileSync(join(sendMigrationDirectory, file), "utf8"));
  }
  return sqlite;
}

function schemaRows(sqlite: DatabaseSync) {
  return sqlite.prepare(`SELECT type, name, tbl_name AS tableName, sql FROM sqlite_master
    WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name`).all();
}

function tableNames(sqlite: DatabaseSync) {
  return sqlite.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
    ORDER BY name`).all().map((row) => String(row.name));
}

function column(sqlite: DatabaseSync, table: string, name: string) {
  const row = sqlite.prepare(`PRAGMA table_info(${table})`).all()
    .find((columnRow) => String(columnRow.name) === name);
  if (row === undefined) throw new Error(`${table}.${name} missing`);
  return row;
}

function columns(sqlite: DatabaseSync, table: string) {
  return sqlite.prepare(`PRAGMA table_info(${table})`).all()
    .sort((left, right) => Number(left.cid) - Number(right.cid));
}

function indexColumns(sqlite: DatabaseSync, name: string) {
  return sqlite.prepare(`PRAGMA index_info(${name})`).all()
    .sort((left, right) => Number(left.seqno) - Number(right.seqno))
    .map((row) => String(row.name));
}

function insertJob(sqlite: DatabaseSync, values: {
  id: string;
  kind?: string;
  groupId?: string | null;
  userId?: string | null;
  step?: string;
  status?: string;
  attempts?: number;
  lastError?: string | null;
}) {
  sqlite.prepare(`INSERT INTO groups_erasure_jobs
    (id, kind, group_id, user_id, drafts_prefixes, step, status, attempts, last_error, created_at, updated_at, queued_at)
    VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, 0, 0, 0)`).run(
    values.id,
    values.kind ?? "disband",
    values.groupId === undefined ? "group" : values.groupId,
    values.userId ?? null,
    values.step ?? "attendance",
    values.status ?? "running",
    values.attempts ?? 0,
    values.lastError ?? null,
  );
}

type ErasureStageTables = Record<ErasureStep, string[]>;

const userReferenceStages: ErasureStageTables = {
  attendance: ["attendance_attendances", "attendance_companions"],
  ticket: ["ticket_distributions", "ticket_ticket_applications"],
  merch: ["merch_buyers", "merch_drafts", "merch_requests"],
  catalog: ["catalog_concert_change_notices", "catalog_drafts", "catalog_setlists"],
  notification: ["notification_push_subscriptions", "notification_reminders"],
  objects: [],
  group: ["groups_groups", "groups_members", "groups_recovery_links", "groups_setup_state"],
};

const groupReferenceStages: ErasureStageTables = {
  attendance: ["attendance_attendances"],
  ticket: ["ticket_ticket_applications"],
  merch: ["merch_drafts", "merch_items", "merch_lists"],
  catalog: [
    "catalog_artists",
    "catalog_concert_change_notices",
    "catalog_concerts",
    "catalog_drafts",
    "catalog_tours",
    "catalog_venues",
  ],
  notification: [],
  objects: [],
  group: ["groups_invite_links", "groups_members", "groups_recovery_links"],
};

function sortStages(stages: ErasureStageTables): ErasureStageTables {
  return Object.fromEntries(
    Object.entries(stages).map(([step, tables]) => [step, [...tables].sort()]),
  ) as ErasureStageTables;
}

function stageLookup(stages: ErasureStageTables) {
  const lookup = new Map<string, ErasureStep>();
  for (const [step, tables] of Object.entries(stages) as [ErasureStep, string[]][]) {
    for (const table of tables) lookup.set(table, step);
  }
  return lookup;
}

function collectedReferenceStages(sqlite: DatabaseSync, target: string, expected: ErasureStageTables) {
  const lookup = stageLookup(expected);
  const actual = Object.fromEntries(
    (Object.keys(expected) as ErasureStep[]).map((step) => [step, [] as string[]]),
  ) as ErasureStageTables;
  const unknownTables: string[] = [];
  for (const table of tableNames(sqlite)) {
    const references = sqlite.prepare(`PRAGMA foreign_key_list(${table})`).all()
      .filter((row) => String(row.table) === target);
    if (references.length === 0) continue;
    const step = lookup.get(table);
    if (step === undefined) {
      unknownTables.push(table);
    } else {
      actual[step].push(table);
    }
  }
  return { actual: sortStages(actual), unknownTables };
}

describe("GM01 erasure migration", () => {
  it("GMig-01 creates groups_erasure_jobs with the required checks, index and no target foreign keys", () => {
    const sqlite = database();
    const idColumn = column(sqlite, "groups_erasure_jobs", "id");
    expect(Number(idColumn.pk)).toBe(1);
    const tableSql = String(sqlite.prepare("SELECT sql FROM sqlite_master WHERE name = 'groups_erasure_jobs'").get()?.sql);
    expect(tableSql).toContain("groups_erasure_jobs_kind");
    expect(tableSql).toContain("'disband', 'leave', 'withdraw'");
    expect(tableSql).toContain("groups_erasure_jobs_step");
    expect(tableSql).toContain("'attendance', 'ticket', 'merch', 'catalog', 'notification', 'objects', 'group'");
    expect(tableSql).toContain("groups_erasure_jobs_status");
    expect(tableSql).toContain("'running', 'failed'");
    expect(tableSql).toContain("groups_erasure_jobs_attempts");
    expect(tableSql).toContain("BETWEEN 0 AND 5");
    expect(indexColumns(sqlite, "groups_erasure_jobs_status_queued_at")).toEqual(["status", "queued_at"]);
    expect(sqlite.prepare("PRAGMA foreign_key_list(groups_erasure_jobs)").all()).toEqual([]);
    for (const name of ["group_id", "user_id", "drafts_prefixes", "last_error"]) {
      expect(Number(column(sqlite, "groups_erasure_jobs", name).notnull)).toBe(0);
    }
    sqlite.close();
  });

  it("GMig-02 creates erasure_log with only identifiers and times, a composite key and no foreign keys", () => {
    const sqlite = sendDatabase();
    expect(columns(sqlite, "erasure_log").map((row) => String(row.name))).toEqual([
      "job_id",
      "accepted_at",
      "group_id",
      "user_id",
      "joined_at",
    ]);
    expect(Number(column(sqlite, "erasure_log", "job_id").pk)).toBe(1);
    expect(Number(column(sqlite, "erasure_log", "accepted_at").pk)).toBe(2);
    for (const name of ["group_id", "user_id", "joined_at"]) {
      expect(Number(column(sqlite, "erasure_log", name).notnull)).toBe(0);
    }
    expect(indexColumns(sqlite, "erasure_log_accepted_at")).toEqual(["accepted_at"]);
    expect(sqlite.prepare("PRAGMA foreign_key_list(erasure_log)").all()).toEqual([]);
    sqlite.close();
  });

  it("GMig-03 applies both migrations to empty and incremental local databases exactly once", () => {
    const empty = database();
    const erasureIndex = files.indexOf(erasureMigration);
    const incremental = database(files[erasureIndex - 1]);
    expect(() => incremental.exec(readFileSync(join(migrationDirectory, erasureMigration), "utf8"))).not.toThrow();
    for (const file of files.slice(erasureIndex + 1)) incremental.exec(readFileSync(join(migrationDirectory, file), "utf8"));
    expect(schemaRows(incremental)).toEqual(schemaRows(empty));
    expect(() => incremental.exec(readFileSync(join(migrationDirectory, erasureMigration), "utf8"))).toThrow();
    empty.close();
    incremental.close();

    const sendEmpty = sendDatabase();
    const sendIndex = sendFiles.indexOf(erasureLogMigration);
    const sendIncremental = sendDatabase(sendIndex === 0 ? null : sendFiles[sendIndex - 1]);
    expect(() => sendIncremental.exec(readFileSync(join(sendMigrationDirectory, erasureLogMigration), "utf8"))).not.toThrow();
    for (const file of sendFiles.slice(sendIndex + 1)) {
      sendIncremental.exec(readFileSync(join(sendMigrationDirectory, file), "utf8"));
    }
    expect(schemaRows(sendIncremental)).toEqual(schemaRows(sendEmpty));
    expect(() => sendIncremental.exec(readFileSync(join(sendMigrationDirectory, erasureLogMigration), "utf8"))).toThrow();
    sendEmpty.close();
    sendIncremental.close();
  });

  it("GMig-04 assigns every foreign key to groups_users or groups_groups to an erasure step", () => {
    const sqlite = database();
    const expectedUsers = sortStages(userReferenceStages);
    const expectedGroups = sortStages(groupReferenceStages);
    const users = collectedReferenceStages(sqlite, "groups_users", userReferenceStages);
    const groups = collectedReferenceStages(sqlite, "groups_groups", groupReferenceStages);
    expect(users.unknownTables).toEqual([]);
    expect(groups.unknownTables).toEqual([]);
    expect(users.actual).toEqual(expectedUsers);
    expect(groups.actual).toEqual(expectedGroups);
    sqlite.close();
  });

  it("GMig-05 rejects a duplicate job id and allows the same id after the finished row is deleted", () => {
    expect(disbandErasureJobId("G")).toBe("disband:G");
    expect(leaveErasureJobId("G", "U")).toBe("leave:G:U");
    expect(withdrawErasureJobId("U")).toBe("withdraw:U");
    const sqlite = database();
    insertJob(sqlite, { id: disbandErasureJobId("G") });
    expect(() => insertJob(sqlite, { id: disbandErasureJobId("G") })).toThrow(/UNIQUE/u);
    sqlite.prepare("DELETE FROM groups_erasure_jobs WHERE id = ?").run(disbandErasureJobId("G"));
    expect(() => insertJob(sqlite, { id: disbandErasureJobId("G") })).not.toThrow();
    insertJob(sqlite, { id: leaveErasureJobId("G", "U"), kind: "leave", userId: "U" });
    insertJob(sqlite, { id: withdrawErasureJobId("U"), kind: "withdraw", groupId: null, userId: "U" });
    expect(sqlite.prepare("SELECT count(*) AS n FROM groups_erasure_jobs").get()).toMatchObject({ n: 3 });
    sqlite.close();
  });

  it("GMig-06 rejects invalid kind, step, status and attempts values while allowing null last_error", () => {
    const sqlite = database();
    expect(() => insertJob(sqlite, { id: "valid-1", lastError: null })).not.toThrow();
    for (const [id, values] of [
      ["bad-kind", { kind: "delete" }],
      ["bad-step", { step: "users" }],
      ["bad-status", { status: "done" }],
      ["bad-attempts", { attempts: 6 }],
    ] as const) {
      expect(() => insertJob(sqlite, { id, ...values })).toThrow(/CHECK/u);
    }
    expect(sqlite.prepare("SELECT last_error AS lastError FROM groups_erasure_jobs WHERE id = 'valid-1'").get())
      .toMatchObject({ lastError: null });
    sqlite.close();
  });
});
