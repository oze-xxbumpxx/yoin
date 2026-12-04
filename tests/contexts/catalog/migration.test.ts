import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";

const migrationDirectory = "db/migrations";
const files = readdirSync(migrationDirectory).filter((file) => file.endsWith(".sql")).sort();
const catalogMigration = files.find((file) => readFileSync(join(migrationDirectory, file), "utf8").includes("catalog_artists"));
if (catalogMigration === undefined) throw new Error("Catalog migration missing");

function database(through?: string) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const file of files) {
    if (through !== undefined && file > through) break;
    sqlite.exec(readFileSync(join(migrationDirectory, file), "utf8"));
  }
  return sqlite;
}

function schemaRows(sqlite: DatabaseSync) {
  return sqlite.prepare(`SELECT type, name, tbl_name AS tableName, sql FROM sqlite_master
    WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name`).all();
}

describe("C06 catalog migration", () => {
  it("applies to an empty local database and to one migrated up to the previous migration", () => {
    const empty = database();
    const previous = files[files.indexOf(catalogMigration) - 1];
    expect(previous).toBeDefined();
    const incremental = database(previous);
    expect(() => incremental.exec(readFileSync(join(migrationDirectory, catalogMigration), "utf8"))).not.toThrow();
    for (const file of files.slice(files.indexOf(catalogMigration) + 1)) {
      incremental.exec(readFileSync(join(migrationDirectory, file), "utf8"));
    }
    expect(schemaRows(incremental)).toEqual(schemaRows(empty));
    expect(() => incremental.exec(readFileSync(join(migrationDirectory, catalogMigration), "utf8"))).toThrow();
    empty.close();
    incremental.close();
  });

  it("creates the catalog keys, indexes and checks required by the data model", () => {
    const sqlite = database();
    const tables = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'catalog_%' ORDER BY name")
      .all().map((row) => String(row.name));
    expect(tables).toEqual([
      "catalog_artists", "catalog_concert_artists", "catalog_concerts", "catalog_drafts", "catalog_tours", "catalog_venues",
    ]);
    const indexes = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'catalog_artists' ORDER BY name")
      .all().map((row) => String(row.name));
    expect(indexes).toEqual(expect.arrayContaining(["catalog_artists_group_id_id", "catalog_artists_group_name_key"]));
    expect(String(sqlite.prepare("SELECT sql FROM sqlite_master WHERE name = 'catalog_artists'").get()?.sql))
      .toContain("#C2185B");
    expect(String(sqlite.prepare("SELECT sql FROM sqlite_master WHERE name = 'catalog_artists'").get()?.sql)).toContain("#00695C");
    expect(String(sqlite.prepare("SELECT sql FROM sqlite_master WHERE name = 'catalog_concerts'").get()?.sql))
      .toContain("catalog_concerts_title_or_tour");
    const foreignKeys = sqlite.prepare("PRAGMA foreign_key_list(catalog_concerts)").all();
    expect(foreignKeys.filter((row) => row.table === "catalog_venues").map((row) => [row.from, row.to]))
      .toEqual([["group_id", "group_id"], ["venue_id", "id"]]);
    sqlite.close();
  });

  it("enforces group-scoped venue references, unique artist names and artist colors", () => {
    const sqlite = database();
    const user = "00000000-0000-7000-8000-000000000001";
    const groupA = "00000000-0000-7000-8000-000000000002";
    const groupB = "00000000-0000-7000-8000-000000000003";
    const venueA = "00000000-0000-7000-8000-000000000004";
    const concert = "00000000-0000-7000-8000-000000000005";
    sqlite.prepare("INSERT INTO groups_users (id, auth_user_id, display_name, status, created_at) VALUES (?, ?, 'User', 'active', 0)")
      .run(user, user);
    for (const group of [groupA, groupB]) {
      sqlite.prepare("INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at) VALUES (?, 'Group', ?, 'shared', 'active', 0)")
        .run(group, user);
    }
    sqlite.prepare("INSERT INTO catalog_venues (id, group_id, name) VALUES (?, ?, 'Venue')").run(venueA, groupA);
    expect(() => sqlite.prepare("INSERT INTO catalog_concerts (id, group_id, venue_id, title, date) VALUES (?, ?, ?, 'Concert', '2027-01-01')")
      .run(concert, groupB, venueA)).toThrow(/FOREIGN KEY/u);
    expect(() => sqlite.prepare("INSERT INTO catalog_concerts (id, group_id, venue_id, title, date) VALUES (?, ?, ?, 'Concert', '2027-01-01')")
      .run(concert, groupA, venueA)).not.toThrow();
    sqlite.prepare("INSERT INTO catalog_artists (id, group_id, name, name_key, color) VALUES (?, ?, 'Artist', 'artist', '#C2185B')")
      .run("00000000-0000-7000-8000-000000000006", groupA);
    expect(() => sqlite.prepare("INSERT INTO catalog_artists (id, group_id, name, name_key, color) VALUES (?, ?, 'Artist', 'artist', '#C2185B')")
      .run("00000000-0000-7000-8000-000000000007", groupA)).toThrow(/UNIQUE/u);
    expect(() => sqlite.prepare("INSERT INTO catalog_artists (id, group_id, name, name_key, color) VALUES (?, ?, 'Artist', 'other', '#FFFFFF')")
      .run("00000000-0000-7000-8000-000000000008", groupA)).toThrow(/CHECK/u);
    sqlite.close();
  });
});
