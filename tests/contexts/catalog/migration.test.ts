import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";

const migrationDirectory = "db/migrations";
const files = readdirSync(migrationDirectory).filter((file) => file.endsWith(".sql")).sort();
const catalogMigration = files.find((file) => readFileSync(join(migrationDirectory, file), "utf8").includes("catalog_setlists"));
if (catalogMigration === undefined) throw new Error("Catalog setlist migration missing");
const sourceDraftMigration = files.find((file) => readFileSync(join(migrationDirectory, file), "utf8").includes("source_draft_id"));
if (sourceDraftMigration === undefined) throw new Error("Source draft migration missing");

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

function column(sqlite: DatabaseSync, table: string, name: string) {
  const row = sqlite.prepare(`PRAGMA table_info(${table})`).all()
    .find((columnRow) => String(columnRow.name) === name);
  if (row === undefined) throw new Error(`${table}.${name} missing`);
  return row;
}

function foreignKey(sqlite: DatabaseSync, table: string, from: string) {
  const row = sqlite.prepare(`PRAGMA foreign_key_list(${table})`).all()
    .find((keyRow) => String(keyRow.from) === from);
  if (row === undefined) throw new Error(`${table}.${from} foreign key missing`);
  return row;
}

function insertCatalogFixture(sqlite: DatabaseSync) {
  const user = "00000000-0000-7000-8000-000000000001";
  const secondUser = "00000000-0000-7000-8000-000000000011";
  const group = "00000000-0000-7000-8000-000000000002";
  const venue = "00000000-0000-7000-8000-000000000004";
  const concert = "00000000-0000-7000-8000-000000000005";
  const artist = "00000000-0000-7000-8000-000000000006";
  for (const id of [user, secondUser]) {
    sqlite.prepare("INSERT INTO groups_users (id, auth_user_id, display_name, status, created_at) VALUES (?, ?, 'User', 'active', 0)")
      .run(id, id);
  }
  sqlite.prepare("INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at) VALUES (?, 'Group', ?, 'shared', 'active', 0)")
    .run(group, user);
  sqlite.prepare("INSERT INTO catalog_venues (id, group_id, name) VALUES (?, ?, 'Venue')").run(venue, group);
  sqlite.prepare("INSERT INTO catalog_concerts (id, group_id, venue_id, title, date) VALUES (?, ?, ?, 'Concert', '2027-01-01')")
    .run(concert, group, venue);
  sqlite.prepare("INSERT INTO catalog_artists (id, group_id, name, name_key, color) VALUES (?, ?, 'Artist', 'artist', '#C2185B')")
    .run(artist, group);
  sqlite.prepare("INSERT INTO catalog_setlists (concert_id, version, updated_by, updated_at) VALUES (?, 1, ?, 0)")
    .run(concert, user);
  return { user, secondUser, group, venue, concert, artist };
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

  it("adds nullable source draft IDs without filling existing concerts and merch items", () => {
    const index = files.indexOf(sourceDraftMigration);
    const previous = files[index - 1];
    expect(previous).toBeDefined();
    const sqlite = database(previous);
    const fixture = insertCatalogFixture(sqlite);
    const item = "00000000-0000-7000-8000-000000000031";
    sqlite.prepare(`INSERT INTO merch_items (id, group_id, concert_id, name, position)
      VALUES (?, ?, ?, 'Existing item', 1)`).run(item, fixture.group, fixture.concert);

    sqlite.exec(readFileSync(join(migrationDirectory, sourceDraftMigration), "utf8"));

    for (const table of ["catalog_concerts", "merch_items"]) {
      expect(Number(column(sqlite, table, "source_draft_id").notnull)).toBe(0);
      const foreignKeys = sqlite.prepare(`PRAGMA foreign_key_list(${table})`).all();
      expect(foreignKeys.some((row) => String(row.from) === "source_draft_id")).toBe(false);
      const indexedColumns = sqlite.prepare(`PRAGMA index_list(${table})`).all()
        .flatMap((indexRow) => sqlite.prepare(`PRAGMA index_info(${String(indexRow.name)})`).all());
      expect(indexedColumns.some((row) => String(row.name) === "source_draft_id")).toBe(false);
    }
    expect(sqlite.prepare("SELECT source_draft_id AS sourceDraftId FROM catalog_concerts WHERE id = ?")
      .get(fixture.concert)).toMatchObject({ sourceDraftId: null });
    expect(sqlite.prepare("SELECT source_draft_id AS sourceDraftId FROM merch_items WHERE id = ?")
      .get(item)).toMatchObject({ sourceDraftId: null });
    expect(sqlite.prepare("SELECT count(*) AS n FROM catalog_concerts WHERE id = ?").get(fixture.concert)).toMatchObject({ n: 1 });
    expect(sqlite.prepare("SELECT count(*) AS n FROM merch_items WHERE id = ?").get(item)).toMatchObject({ n: 1 });
    sqlite.close();
  });

  it("creates the catalog keys, indexes, required columns and delete actions required by the data model", () => {
    const sqlite = database();
    const tables = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'catalog_%' ORDER BY name")
      .all().map((row) => String(row.name));
    expect(tables).toEqual([
      "catalog_artists", "catalog_concert_artists", "catalog_concert_change_notices", "catalog_concerts", "catalog_drafts",
      "catalog_setlist_items", "catalog_setlists", "catalog_tours", "catalog_venues",
    ]);

    expect(Number(column(sqlite, "catalog_setlists", "version").notnull)).toBe(1);
    expect(Number(column(sqlite, "catalog_setlists", "updated_at").notnull)).toBe(1);
    expect(Number(column(sqlite, "catalog_setlists", "updated_by").notnull)).toBe(0);
    expect(Number(column(sqlite, "catalog_setlist_items", "title").notnull)).toBe(1);
    expect(Number(column(sqlite, "catalog_setlist_items", "note").notnull)).toBe(0);
    expect(Number(column(sqlite, "catalog_setlist_items", "artist_id").notnull)).toBe(0);

    expect(foreignKey(sqlite, "catalog_setlists", "concert_id")).toMatchObject({ table: "catalog_concerts", on_delete: "CASCADE" });
    expect(foreignKey(sqlite, "catalog_setlists", "updated_by")).toMatchObject({ table: "groups_users", on_delete: "RESTRICT" });
    expect(foreignKey(sqlite, "catalog_setlist_items", "concert_id")).toMatchObject({ table: "catalog_setlists", on_delete: "CASCADE" });
    expect(foreignKey(sqlite, "catalog_setlist_items", "artist_id")).toMatchObject({ table: "catalog_artists", on_delete: "SET NULL" });
    expect(foreignKey(sqlite, "catalog_concert_change_notices", "concert_id"))
      .toMatchObject({ table: "catalog_concerts", on_delete: "CASCADE" });
    expect(foreignKey(sqlite, "catalog_concert_change_notices", "user_id"))
      .toMatchObject({ table: "groups_users", on_delete: "RESTRICT" });
    expect(foreignKey(sqlite, "catalog_concert_change_notices", "group_id"))
      .toMatchObject({ table: "groups_groups", on_delete: "RESTRICT" });

    const itemIndexes = sqlite.prepare("PRAGMA index_list(catalog_setlist_items)").all()
      .filter((row) => String(row.name) === "catalog_setlist_items_concert_position");
    expect(itemIndexes).toHaveLength(1);
    expect(Number(itemIndexes[0]?.unique)).toBe(1);
    const noticeIndexes = sqlite.prepare("PRAGMA index_list(catalog_concert_change_notices)").all().map((row) => String(row.name));
    expect(noticeIndexes).toEqual(expect.arrayContaining([
      "catalog_concert_change_notices_user_id", "catalog_concert_change_notices_group_id",
    ]));
    expect(Number(column(sqlite, "catalog_concert_change_notices", "concert_id").pk)).toBe(1);
    expect(Number(column(sqlite, "catalog_concert_change_notices", "user_id").pk)).toBe(2);

    const artistIndexes = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'catalog_artists' ORDER BY name")
      .all().map((row) => String(row.name));
    expect(artistIndexes).toEqual(expect.arrayContaining(["catalog_artists_group_id_id", "catalog_artists_group_name_key"]));
    expect(String(sqlite.prepare("SELECT sql FROM sqlite_master WHERE name = 'catalog_artists'").get()?.sql))
      .toContain("#C2185B");
    expect(String(sqlite.prepare("SELECT sql FROM sqlite_master WHERE name = 'catalog_artists'").get()?.sql)).toContain("#00695C");
    expect(String(sqlite.prepare("SELECT sql FROM sqlite_master WHERE name = 'catalog_concerts'").get()?.sql))
      .toContain("catalog_concerts_title_or_tour");
    const concertForeignKeys = sqlite.prepare("PRAGMA foreign_key_list(catalog_concerts)").all();
    expect(concertForeignKeys.filter((row) => row.table === "catalog_venues").map((row) => [row.from, row.to]))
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

  it("enforces the setlist and change-notice checks, uniqueness and foreign keys", () => {
    const sqlite = database();
    const fixture = insertCatalogFixture(sqlite);
    const anotherConcert = "00000000-0000-7000-8000-000000000021";
    const insertItem = sqlite.prepare(`INSERT INTO catalog_setlist_items (id, concert_id, position, title, artist_id, note)
      VALUES (?, ?, ?, 'Song', ?, NULL)`);
    insertItem.run("00000000-0000-7000-8000-000000000022", fixture.concert, 1, fixture.artist);
    expect(() => insertItem.run("00000000-0000-7000-8000-000000000023", fixture.concert, 0, fixture.artist)).toThrow(/CHECK/u);
    expect(() => insertItem.run("00000000-0000-7000-8000-000000000024", fixture.concert, 1, fixture.artist)).toThrow(/UNIQUE/u);
    expect(() => insertItem.run("00000000-0000-7000-8000-000000000025", anotherConcert, 2, fixture.artist)).toThrow(/FOREIGN KEY/u);

    const insertNotice = sqlite.prepare(`INSERT INTO catalog_concert_change_notices (concert_id, user_id, group_id, changed, changed_at)
      VALUES (?, ?, ?, ?, 0)`);
    expect(() => insertNotice.run(fixture.concert, fixture.secondUser, fixture.group, 0)).toThrow(/CHECK/u);
    expect(() => insertNotice.run(fixture.concert, fixture.secondUser, fixture.group, 8)).toThrow(/CHECK/u);
    expect(() => insertNotice.run(fixture.concert, fixture.secondUser, fixture.group, 7)).not.toThrow();
    expect(() => insertNotice.run(fixture.concert, fixture.secondUser, fixture.group, 1)).toThrow(/UNIQUE/u);
    sqlite.close();
  });
});
