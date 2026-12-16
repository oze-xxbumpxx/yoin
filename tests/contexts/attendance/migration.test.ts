import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import {
  insertArtist,
  insertAttendance,
  insertAttendanceRecord,
  insertCompanion,
  insertConcert,
  insertConcertSnapshot,
  insertGroup,
  insertMember,
  insertUser,
  insertVenue,
} from "./write-test-utils.ts";

const migrationDirectory = "db/migrations";
const files = readdirSync(migrationDirectory).filter((file) => file.endsWith(".sql")).sort();
const attendanceMigration = files.find((file) =>
  readFileSync(join(migrationDirectory, file), "utf8").includes("attendance_attendances"));
if (attendanceMigration === undefined) throw new Error("Attendance migration missing");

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

function indexColumns(sqlite: DatabaseSync, name: string) {
  return sqlite.prepare(`PRAGMA index_info(${name})`).all()
    .sort((left, right) => Number(left.seqno) - Number(right.seqno))
    .map((row) => String(row.name));
}

function fixture(sqlite: DatabaseSync) {
  const user = "00000000-0000-7000-8000-000000000001";
  const companionUser = "00000000-0000-7000-8000-000000000011";
  const group = "00000000-0000-7000-8000-000000000002";
  const venue = "00000000-0000-7000-8000-000000000003";
  const artist = "00000000-0000-7000-8000-000000000004";
  const concert = "00000000-0000-7000-8000-000000000005";
  for (const id of [user, companionUser]) {
    insertUser(sqlite, { id, authUserId: `auth-${id}`, displayName: "User" });
  }
  insertGroup(sqlite, { id: group, name: "Group", ownerUserId: user });
  insertMember(sqlite, { groupId: group, userId: user });
  insertMember(sqlite, { groupId: group, userId: companionUser, joinedAt: 1 });
  insertVenue(sqlite, { id: venue, groupId: group, name: "Venue" });
  insertArtist(sqlite, { id: artist, groupId: group, name: "Artist", nameKey: "artist" });
  insertConcert(sqlite, { id: concert, groupId: group, venueId: venue, date: "2027-01-01" });
  return { user, companionUser, group, venue, artist, concert };
}

describe("AM attendance migration", () => {
  it("AM-01 applies to an empty local database and to one migrated up to the previous migration", () => {
    const empty = database();
    const index = files.indexOf(attendanceMigration);
    const previous = files[index - 1];
    expect(previous).toBeDefined();
    const incremental = database(previous);
    expect(() => incremental.exec(readFileSync(join(migrationDirectory, attendanceMigration), "utf8"))).not.toThrow();
    for (const file of files.slice(index + 1)) {
      incremental.exec(readFileSync(join(migrationDirectory, file), "utf8"));
    }
    expect(schemaRows(incremental)).toEqual(schemaRows(empty));
    expect(() => incremental.exec(readFileSync(join(migrationDirectory, attendanceMigration), "utf8"))).toThrow();
    empty.close();
    incremental.close();
  });

  it("AM-02 creates the four tables, indexes, foreign keys and checks required by the design", () => {
    const sqlite = database();
    const tables = sqlite.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'
      AND name LIKE 'attendance_%' ORDER BY name`).all().map((row) => String(row.name));
    expect(tables).toEqual([
      "attendance_attendance_records",
      "attendance_attendances",
      "attendance_companions",
      "attendance_concert_snapshots",
    ]);

    expect(Number(column(sqlite, "attendance_attendances", "user_id").notnull)).toBe(1);
    expect(Number(column(sqlite, "attendance_attendances", "group_id").notnull)).toBe(0);
    expect(Number(column(sqlite, "attendance_attendances", "concert_id").notnull)).toBe(0);
    expect(Number(column(sqlite, "attendance_attendances", "created_at").notnull)).toBe(1);
    expect(Number(column(sqlite, "attendance_attendance_records", "hidden_companion_count").notnull)).toBe(1);
    expect(String(column(sqlite, "attendance_attendance_records", "hidden_companion_count").dflt_value)).toBe("0");
    expect(Number(column(sqlite, "attendance_attendance_records", "recorded_at").notnull)).toBe(1);
    expect(Number(column(sqlite, "attendance_concert_snapshots", "artist_names").notnull)).toBe(1);
    expect(Number(column(sqlite, "attendance_concert_snapshots", "artist_name_keys").notnull)).toBe(1);
    expect(Number(column(sqlite, "attendance_concert_snapshots", "setlist").notnull)).toBe(1);

    expect(foreignKey(sqlite, "attendance_attendances", "user_id"))
      .toMatchObject({ table: "groups_users", on_delete: "RESTRICT" });
    expect(foreignKey(sqlite, "attendance_attendances", "group_id"))
      .toMatchObject({ table: "groups_groups", on_delete: "RESTRICT" });
    expect(foreignKey(sqlite, "attendance_attendances", "concert_id"))
      .toMatchObject({ table: "catalog_concerts", on_delete: "RESTRICT" });
    expect(foreignKey(sqlite, "attendance_attendance_records", "attendance_id"))
      .toMatchObject({ table: "attendance_attendances", on_delete: "CASCADE" });
    expect(foreignKey(sqlite, "attendance_companions", "attendance_id"))
      .toMatchObject({ table: "attendance_attendance_records", on_delete: "CASCADE" });
    expect(foreignKey(sqlite, "attendance_companions", "user_id"))
      .toMatchObject({ table: "groups_users", on_delete: "RESTRICT" });
    expect(foreignKey(sqlite, "attendance_concert_snapshots", "attendance_id"))
      .toMatchObject({ table: "attendance_attendances", on_delete: "CASCADE" });

    const attendanceIndexes = sqlite.prepare("PRAGMA index_list(attendance_attendances)").all();
    const userConcert = attendanceIndexes.find((row) => String(row.name) === "attendance_attendances_user_concert");
    const groupConcert = attendanceIndexes.find((row) => String(row.name) === "attendance_attendances_group_concert");
    expect(Number(userConcert?.unique)).toBe(1);
    expect(Number(groupConcert?.unique)).toBe(0);
    expect(indexColumns(sqlite, "attendance_attendances_user_concert")).toEqual(["user_id", "concert_id"]);
    expect(indexColumns(sqlite, "attendance_attendances_group_concert")).toEqual(["group_id", "concert_id"]);
    const companionIndexes = sqlite.prepare("PRAGMA index_list(attendance_companions)").all().map((row) => String(row.name));
    expect(companionIndexes).toContain("attendance_companions_user_id");
    expect(indexColumns(sqlite, "attendance_companions_user_id")).toEqual(["user_id"]);

    const recordSql = String(sqlite.prepare("SELECT sql FROM sqlite_master WHERE name = 'attendance_attendance_records'").get()?.sql);
    expect(recordSql).toContain("attendance_attendance_records_hidden_companion_count");
    expect(recordSql).toContain(">= 0");
    const companionSql = String(sqlite.prepare("SELECT sql FROM sqlite_master WHERE name = 'attendance_companions'").get()?.sql);
    expect(companionSql).toContain("attendance_companions_user_or_name");
    expect(companionSql).toContain("IS NOT NULL");
    const migrationSql = readFileSync(join(migrationDirectory, attendanceMigration), "utf8");
    expect(migrationSql).toContain("ON DELETE restrict");
    expect(migrationSql).toContain("REFERENCES `catalog_concerts`(`id`)");
    sqlite.close();
  });

  it("AM-03 enforces companion and hidden-count checks while allowing multiple snapshot attendances", () => {
    const sqlite = database();
    const { user, companionUser, group, concert } = fixture(sqlite);
    const attendance = "00000000-0000-7000-8000-000000000021";
    insertAttendance(sqlite, { id: attendance, userId: user, groupId: group, concertId: concert });
    insertAttendanceRecord(sqlite, { attendanceId: attendance });
    insertCompanion(sqlite, {
      id: "00000000-0000-7000-8000-000000000022",
      attendanceId: attendance,
      userId: companionUser,
    });
    expect(() => insertCompanion(sqlite, {
      id: "00000000-0000-7000-8000-000000000023",
      attendanceId: attendance,
      userId: companionUser,
      name: "Mother",
    })).toThrow(/CHECK/u);
    expect(() => insertCompanion(sqlite, {
      id: "00000000-0000-7000-8000-000000000024",
      attendanceId: attendance,
    })).toThrow(/CHECK/u);

    const negativeRecordAttendance = "00000000-0000-7000-8000-000000000025";
    insertAttendance(sqlite, { id: negativeRecordAttendance, userId: companionUser, groupId: group, concertId: concert });
    expect(() => insertAttendanceRecord(sqlite, {
      attendanceId: negativeRecordAttendance,
      hiddenCompanionCount: -1,
    })).toThrow(/CHECK/u);

    const firstSnapshot = "00000000-0000-7000-8000-000000000026";
    const secondSnapshot = "00000000-0000-7000-8000-000000000027";
    for (const attendanceId of [firstSnapshot, secondSnapshot]) {
      insertAttendance(sqlite, { id: attendanceId, userId: user, groupId: null, concertId: null });
      insertConcertSnapshot(sqlite, {
        attendanceId,
        title: "Snapshot Live",
        date: "2024-05-01",
        venueName: "Old Hall",
        artistNames: ["Artist"],
        artistNameKeys: ["artist"],
        setlist: [],
      });
    }
    expect(sqlite.prepare(`SELECT count(*) AS n FROM attendance_attendances
      WHERE user_id = ? AND concert_id IS NULL AND id IN (?, ?)`).get(user, firstSnapshot, secondSnapshot))
      .toMatchObject({ n: 2 });
    expect(() => insertAttendance(sqlite, {
      id: "00000000-0000-7000-8000-000000000028",
      userId: user,
      groupId: group,
      concertId: concert,
    })).toThrow(/UNIQUE/u);
    sqlite.close();
  });

  it("keeps concert deletion restricted and cascades records, companions and snapshots", () => {
    const sqlite = database();
    const { user, companionUser, group, concert } = fixture(sqlite);
    const attendance = "00000000-0000-7000-8000-000000000031";
    insertAttendance(sqlite, { id: attendance, userId: user, groupId: group, concertId: concert });
    insertAttendanceRecord(sqlite, { attendanceId: attendance });
    insertCompanion(sqlite, {
      id: "00000000-0000-7000-8000-000000000032",
      attendanceId: attendance,
      userId: companionUser,
    });
    expect(() => sqlite.prepare("DELETE FROM catalog_concerts WHERE id = ?").run(concert)).toThrow(/FOREIGN KEY/u);

    const snapshotAttendance = "00000000-0000-7000-8000-000000000033";
    insertAttendance(sqlite, { id: snapshotAttendance, userId: user, groupId: null, concertId: null });
    insertAttendanceRecord(sqlite, { attendanceId: snapshotAttendance });
    insertCompanion(sqlite, {
      id: "00000000-0000-7000-8000-000000000034",
      attendanceId: snapshotAttendance,
      name: "Mother",
    });
    insertConcertSnapshot(sqlite, {
      attendanceId: snapshotAttendance,
      title: "Snapshot Live",
      date: "2024-05-01",
      venueName: "Old Hall",
      artistNames: [],
      artistNameKeys: [],
      setlist: [],
    });
    sqlite.prepare("DELETE FROM attendance_attendances WHERE id = ?").run(snapshotAttendance);
    expect(sqlite.prepare("SELECT count(*) AS n FROM attendance_attendance_records WHERE attendance_id = ?")
      .get(snapshotAttendance)).toMatchObject({ n: 0 });
    expect(sqlite.prepare("SELECT count(*) AS n FROM attendance_companions WHERE attendance_id = ?")
      .get(snapshotAttendance)).toMatchObject({ n: 0 });
    expect(sqlite.prepare("SELECT count(*) AS n FROM attendance_concert_snapshots WHERE attendance_id = ?")
      .get(snapshotAttendance)).toMatchObject({ n: 0 });
    sqlite.close();
  });
});
