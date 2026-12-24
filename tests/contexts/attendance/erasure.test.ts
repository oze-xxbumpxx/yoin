import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ErasureTarget } from "../../../src/erasure-types.ts";
import type { GroupStatement } from "../../../src/contexts/group/index.ts";
import { getArtistSummary } from "../../../src/contexts/attendance/artist-summary.ts";
import { attendanceErasure } from "../../../src/contexts/attendance/erasure.ts";
import type { SnapshotSetlistItem } from "../../../src/contexts/attendance/shared.ts";
import {
  createAttendanceFixture,
  insertAttendance,
  insertAttendanceRecord,
  insertCompanion,
  insertConcert,
  insertConcertSnapshot,
} from "./write-test-utils.ts";
import type { AttendanceFixture, UserKey } from "./write-test-utils.ts";

type SqlValue = string | number | null;
type AttendanceRow = {
  id: string;
  userId: string;
  groupId: string | null;
  concertId: string | null;
};
type SnapshotRow = {
  attendanceId: string;
  title: string;
  date: string;
  venueName: string;
  artistNames: string;
  artistNameKeys: string;
  setlist: string;
  takenAt: number;
};
type RecordRow = { hiddenCompanionCount: number };
type CompanionRow = { id: string; userId: string | null; name: string | null };
type SetlistInput = {
  title: string;
  position: number;
  artistId?: string | null;
  note?: string | null;
};

let fixture: AttendanceFixture;

beforeEach(() => {
  fixture = createAttendanceFixture();
});

afterEach(() => {
  fixture.close();
});

function auth(user: UserKey) {
  return fixture.users[user].auth;
}

function erasure() {
  return attendanceErasure({ db: fixture.db });
}

function leaveTarget(user: UserKey = "a", acceptedAt = fixture.now): ErasureTarget {
  return {
    kind: "leave",
    groupId: fixture.groupId,
    userId: fixture.users[user].user,
    joinedAt: fixture.now,
    acceptedAt,
  };
}

function disbandTarget(acceptedAt = fixture.now): ErasureTarget {
  return {
    kind: "disband",
    groupId: fixture.groupId,
    userId: null,
    joinedAt: null,
    acceptedAt,
  };
}

function withdrawTarget(user: UserKey = "a", acceptedAt = fixture.now): ErasureTarget {
  return {
    kind: "withdraw",
    groupId: null,
    userId: fixture.users[user].user,
    joinedAt: null,
    acceptedAt,
  };
}

async function runStatements(target: ErasureTarget, times = 1) {
  const statements = erasure().statements(target);
  for (let index = 0; index < times; index += 1) {
    await fixture.db.batch<unknown>(statements);
  }
}

function insertTour(id: string, groupId: string, name: string) {
  fixture.sqlite.prepare(
    "INSERT INTO catalog_tours (id, group_id, name, merch_sales_info, official_url) VALUES (?, ?, ?, NULL, NULL)",
  ).run(id, groupId, name);
}

function linkArtists(concertId: string, artistIds: readonly string[]) {
  const statement = fixture.sqlite.prepare(
    "INSERT INTO catalog_concert_artists (concert_id, artist_id, position) VALUES (?, ?, ?)",
  );
  artistIds.forEach((artistId, index) => {
    statement.run(concertId, artistId, index + 1);
  });
}

function insertSetlist(concertId: string, items: readonly SetlistInput[]) {
  if (items.length === 0) return;
  fixture.sqlite.prepare(
    "INSERT INTO catalog_setlists (concert_id, version, updated_by, updated_at) VALUES (?, 1, NULL, 0)",
  ).run(concertId);
  const statement = fixture.sqlite.prepare(
    `INSERT INTO catalog_setlist_items (id, concert_id, position, title, artist_id, note)
    VALUES (?, ?, ?, ?, ?, ?)`,
  );
  for (const item of items) {
    statement.run(
      fixture.id(),
      concertId,
      item.position,
      item.title,
      item.artistId ?? null,
      item.note ?? null,
    );
  }
}

function addConcert(options: {
  date: string;
  title?: string | null;
  groupId?: string;
  venueId?: string;
  tourId?: string | null;
  artistIds?: readonly string[];
  setlist?: readonly SetlistInput[];
}) {
  const concertId = fixture.id();
  const groupId = options.groupId ?? fixture.groupId;
  insertConcert(fixture.sqlite, {
    id: concertId,
    groupId,
    venueId: options.venueId ?? fixture.venueId,
    title: options.title === undefined ? "Live" : options.title,
    date: options.date,
    tourId: options.tourId ?? null,
  });
  linkArtists(concertId, options.artistIds ?? [fixture.artistId]);
  insertSetlist(concertId, options.setlist ?? []);
  return concertId;
}

function addAttendance(
  user: UserKey,
  concertId: string,
  groupId = fixture.groupId,
) {
  const attendanceId = fixture.id();
  insertAttendance(fixture.sqlite, {
    id: attendanceId,
    userId: fixture.users[user].user,
    groupId,
    concertId,
    createdAt: fixture.now,
  });
  return attendanceId;
}

function addRecord(attendanceId: string, hiddenCompanionCount = 0) {
  insertAttendanceRecord(fixture.sqlite, { attendanceId, hiddenCompanionCount });
}

function addCompanion(id: string, attendanceId: string, userId: string | null, name: string | null) {
  insertCompanion(fixture.sqlite, { id, attendanceId, userId, name });
}

function queryCount(sql: string, ...values: SqlValue[]) {
  const row = fixture.sqlite.prepare(sql).get(...values) as { count: number } | undefined;
  return Number(row?.count ?? 0);
}

function attendanceRow(attendanceId: string): AttendanceRow | null {
  const row = fixture.sqlite.prepare(
    `SELECT id, user_id AS userId, group_id AS groupId, concert_id AS concertId
    FROM attendance_attendances WHERE id = ?`,
  ).get(attendanceId) as AttendanceRow | undefined;
  return row ?? null;
}

function attendancesForUser(user: UserKey) {
  return queryCount(
    "SELECT count(*) AS count FROM attendance_attendances WHERE user_id = ?",
    fixture.users[user].user,
  );
}

function snapshotRow(attendanceId: string): SnapshotRow | null {
  const row = fixture.sqlite.prepare(
    `SELECT attendance_id AS attendanceId, title, date, venue_name AS venueName,
      artist_names AS artistNames, artist_name_keys AS artistNameKeys, setlist, taken_at AS takenAt
    FROM attendance_concert_snapshots WHERE attendance_id = ?`,
  ).get(attendanceId) as SnapshotRow | undefined;
  return row ?? null;
}

function recordRow(attendanceId: string): RecordRow | null {
  const row = fixture.sqlite.prepare(
    `SELECT hidden_companion_count AS hiddenCompanionCount
    FROM attendance_attendance_records WHERE attendance_id = ?`,
  ).get(attendanceId) as RecordRow | undefined;
  return row ?? null;
}

function companionRows(attendanceId: string): CompanionRow[] {
  return fixture.sqlite.prepare(
    `SELECT id, user_id AS userId, name
    FROM attendance_companions WHERE attendance_id = ? ORDER BY id`,
  ).all(attendanceId) as CompanionRow[];
}

function parseJson<T>(value: string): T {
  return JSON.parse(value) as T;
}

async function expectNotFound(promise: Promise<unknown>) {
  await expect(promise).rejects.toMatchObject({ code: "not_found" });
}

describe("attendanceErasure statements", () => {
  it("GA-01 copies a past concert with artists and setlist into a snapshot", async () => {
    const concertId = addConcert({
      date: "2026-12-31",
      title: "Year-end Live",
      artistIds: [fixture.secondArtistId, fixture.artistId],
      setlist: [
        { title: "Opening", position: 1, artistId: fixture.secondArtistId, note: null },
        { title: "Finale", position: 2, artistId: fixture.artistId, note: "Encore" },
      ],
    });
    const attendanceId = addAttendance("a", concertId);

    await runStatements(leaveTarget());

    expect(attendanceRow(attendanceId)).toEqual({
      id: attendanceId,
      userId: fixture.users.a.user,
      groupId: null,
      concertId: null,
    });
    const snapshot = snapshotRow(attendanceId);
    expect(snapshot).not.toBeNull();
    expect(snapshot).toMatchObject({
      attendanceId,
      title: "Year-end Live",
      date: "2026-12-31",
      venueName: "Hall",
      takenAt: fixture.now,
    });
    expect(parseJson<string[]>(snapshot?.artistNames ?? "")).toEqual(["Second Act", "First Act"]);
    expect(parseJson<string[]>(snapshot?.artistNameKeys ?? "")).toEqual(["secondact", "firstact"]);
    expect(parseJson<SnapshotSetlistItem[]>(snapshot?.setlist ?? "")).toEqual([
      { title: "Opening", position: 1, artistName: "Second Act", note: null },
      { title: "Finale", position: 2, artistName: "First Act", note: "Encore" },
    ]);
  });

  it("GA-02 deletes a future attendance with its record and companions", async () => {
    const concertId = addConcert({ date: "2027-01-02" });
    const attendanceId = addAttendance("a", concertId);
    addRecord(attendanceId);
    addCompanion(fixture.id(), attendanceId, fixture.users.b.user, null);

    await runStatements(leaveTarget());

    expect(fixture.count("attendance_attendances")).toBe(0);
    expect(fixture.count("attendance_attendance_records")).toBe(0);
    expect(fixture.count("attendance_companions")).toBe(0);
    expect(fixture.count("attendance_concert_snapshots")).toBe(0);
  });

  it("GA-03 keeps a concert on the boundary day as a snapshot", async () => {
    const concertId = addConcert({ date: "2027-01-01", title: "Boundary Live" });
    const attendanceId = addAttendance("a", concertId);

    await runStatements(leaveTarget());

    expect(attendanceRow(attendanceId)).toMatchObject({ groupId: null, concertId: null });
    expect(snapshotRow(attendanceId)).toMatchObject({ title: "Boundary Live", date: "2027-01-01" });
  });

  it("GA-04 fixes the boundary from acceptedAt even when execution is later", async () => {
    const acceptedAt = Date.UTC(2027, 0, 1, 15, 0);
    const keptConcertId = addConcert({ date: "2027-01-02", title: "Boundary Day" });
    const futureConcertId = addConcert({ date: "2027-01-03", title: "Next Day" });
    const keptAttendanceId = addAttendance("a", keptConcertId);
    const futureAttendanceId = addAttendance("a", futureConcertId);
    fixture.setNow(Date.UTC(2027, 0, 4));

    await runStatements(leaveTarget("a", acceptedAt));

    expect(attendanceRow(keptAttendanceId)).toMatchObject({ groupId: null, concertId: null });
    expect(snapshotRow(keptAttendanceId)).toMatchObject({ title: "Boundary Day", date: "2027-01-02" });
    expect(attendanceRow(futureAttendanceId)).toBeNull();
    expect(snapshotRow(futureAttendanceId)).toBeNull();
  });

  it("GA-05 keeps a past attendance even when it has no record", async () => {
    const concertId = addConcert({ date: "2026-12-31", title: "No Record Live" });
    const attendanceId = addAttendance("a", concertId);

    await runStatements(leaveTarget());

    expect(attendanceRow(attendanceId)).toMatchObject({ groupId: null, concertId: null });
    expect(snapshotRow(attendanceId)).toMatchObject({ title: "No Record Live" });
    expect(recordRow(attendanceId)).toBeNull();
  });

  it("GA-06 writes an empty setlist when the concert has none", async () => {
    const concertId = addConcert({ date: "2026-12-31", title: "No Setlist Live" });
    const attendanceId = addAttendance("a", concertId);

    await runStatements(leaveTarget());

    const snapshot = snapshotRow(attendanceId);
    expect(snapshot).not.toBeNull();
    expect(parseJson<SnapshotSetlistItem[]>(snapshot?.setlist ?? "")).toEqual([]);
    expect(attendanceRow(attendanceId)).toMatchObject({ groupId: null, concertId: null });
  });

  it("GA-07 uses the tour name and allows empty artists", async () => {
    const tourId = fixture.id();
    insertTour(tourId, fixture.groupId, "Winter Tour");
    const concertId = addConcert({
      date: "2026-12-31",
      title: null,
      tourId,
      artistIds: [],
    });
    const attendanceId = addAttendance("a", concertId);

    await runStatements(leaveTarget());

    const snapshot = snapshotRow(attendanceId);
    expect(snapshot).toMatchObject({ title: "Winter Tour", date: "2026-12-31" });
    expect(parseJson<string[]>(snapshot?.artistNames ?? "")).toEqual([]);
    expect(parseJson<string[]>(snapshot?.artistNameKeys ?? "")).toEqual([]);
  });

  it("GA-08 converts every companion on a snapshotted attendance to a count once", async () => {
    const concertId = addConcert({ date: "2026-12-31" });
    const attendanceId = addAttendance("a", concertId);
    addRecord(attendanceId, 2);
    addCompanion(fixture.id(), attendanceId, fixture.users.b.user, null);
    addCompanion(fixture.id(), attendanceId, null, "家族");
    addCompanion(fixture.id(), attendanceId, fixture.users.c.user, null);

    await runStatements(leaveTarget(), 2);

    expect(recordRow(attendanceId)?.hiddenCompanionCount).toBe(5);
    expect(companionRows(attendanceId)).toEqual([]);
    expect(fixture.count("attendance_concert_snapshots")).toBe(1);
    expect(fixture.count("attendance_attendances")).toBe(1);
  });

  it("GA-09 converts only the target user in another member's record", async () => {
    const concertId = addConcert({ date: "2027-01-02" });
    const ownerAttendanceId = addAttendance("b", concertId);
    addRecord(ownerAttendanceId, 3);
    addCompanion(fixture.id(), ownerAttendanceId, fixture.users.a.user, null);
    addCompanion(fixture.id(), ownerAttendanceId, null, "名前だけ");

    await runStatements(leaveTarget("a"));

    expect(recordRow(ownerAttendanceId)?.hiddenCompanionCount).toBe(4);
    expect(companionRows(ownerAttendanceId)).toEqual([
      expect.objectContaining({ userId: null, name: "名前だけ" }),
    ]);
    expect(attendanceRow(ownerAttendanceId)).toMatchObject({
      userId: fixture.users.b.user,
      groupId: fixture.groupId,
      concertId,
    });
  });

  it("GA-10 deletes all attendances on withdrawal and converts companions elsewhere", async () => {
    fixture.addMember("a", fixture.otherGroupId);
    const firstConcertId = addConcert({ date: "2026-12-31" });
    const otherConcertId = addConcert({
      date: "2027-01-02",
      groupId: fixture.otherGroupId,
      venueId: fixture.otherVenueId,
    });
    addAttendance("a", firstConcertId, fixture.groupId);
    addAttendance("a", otherConcertId, fixture.otherGroupId);
    fixture.insertSnapshotAttendance(fixture.id(), "a");
    const ownerAttendanceId = addAttendance("b", firstConcertId);
    addRecord(ownerAttendanceId, 2);
    addCompanion(fixture.id(), ownerAttendanceId, fixture.users.a.user, null);
    addCompanion(fixture.id(), ownerAttendanceId, null, "残る名前");

    await runStatements(withdrawTarget("a"));

    expect(attendancesForUser("a")).toBe(0);
    expect(fixture.count("attendance_concert_snapshots")).toBe(0);
    expect(recordRow(ownerAttendanceId)?.hiddenCompanionCount).toBe(3);
    expect(companionRows(ownerAttendanceId)).toEqual([
      expect.objectContaining({ userId: null, name: "残る名前" }),
    ]);
    expect(attendanceRow(ownerAttendanceId)).not.toBeNull();
  });

  it("GA-11 leaves other groups and other people unchanged", async () => {
    fixture.addMember("a", fixture.otherGroupId);
    const groupConcertId = addConcert({ date: "2026-12-31" });
    const otherConcertId = addConcert({
      date: "2026-12-31",
      groupId: fixture.otherGroupId,
      venueId: fixture.otherVenueId,
    });
    const targetOtherAttendanceId = addAttendance("a", otherConcertId, fixture.otherGroupId);
    const otherUserAttendanceId = addAttendance("c", otherConcertId, fixture.otherGroupId);
    addRecord(otherUserAttendanceId, 1);
    addCompanion(fixture.id(), otherUserAttendanceId, fixture.users.a.user, null);
    addAttendance("a", groupConcertId, fixture.groupId);

    await runStatements(leaveTarget("a"));

    expect(attendanceRow(targetOtherAttendanceId)).toMatchObject({
      groupId: fixture.otherGroupId,
      concertId: otherConcertId,
    });
    expect(snapshotRow(targetOtherAttendanceId)).toBeNull();
    expect(attendanceRow(otherUserAttendanceId)).toMatchObject({
      userId: fixture.users.c.user,
      groupId: fixture.otherGroupId,
      concertId: otherConcertId,
    });
    expect(recordRow(otherUserAttendanceId)?.hiddenCompanionCount).toBe(1);
    expect(companionRows(otherUserAttendanceId)).toHaveLength(1);
  });

  it("GA-12 previews the same rows that the statements change", async () => {
    const firstKeptConcertId = addConcert({ date: "2026-12-31", title: "Kept One" });
    const secondKeptConcertId = addConcert({ date: "2027-01-01", title: "Kept Two" });
    const futureConcertId = addConcert({ date: "2027-01-02", title: "Future" });
    const firstKeptAttendanceId = addAttendance("a", firstKeptConcertId);
    const secondKeptAttendanceId = addAttendance("a", secondKeptConcertId);
    const futureAttendanceId = addAttendance("a", futureConcertId);
    const ownerAttendanceId = addAttendance("b", futureConcertId);
    addRecord(ownerAttendanceId);
    addCompanion(fixture.id(), ownerAttendanceId, fixture.users.a.user, null);
    const target = leaveTarget("a");

    const preview = await erasure().preview(target);

    expect(preview.kept.attendances).toBe(2);
    expect(preview.lost.attendances).toBe(1);
    expect(preview.lost.companions).toBe(1);
    await runStatements(target);
    expect(snapshotRow(firstKeptAttendanceId)).not.toBeNull();
    expect(snapshotRow(secondKeptAttendanceId)).not.toBeNull();
    expect(attendanceRow(futureAttendanceId)).toBeNull();
    expect(recordRow(ownerAttendanceId)?.hiddenCompanionCount).toBe(1);
    expect(companionRows(ownerAttendanceId)).toEqual([]);
  });

  it("GA-16 keeps snapshots, counts and rows unchanged when the same statements run twice", async () => {
    const concertId = addConcert({ date: "2026-12-31" });
    const attendanceId = addAttendance("a", concertId);
    addRecord(attendanceId, 1);
    addCompanion(fixture.id(), attendanceId, fixture.users.b.user, null);

    await runStatements(leaveTarget(), 2);

    expect(fixture.count("attendance_concert_snapshots")).toBe(1);
    expect(fixture.count("attendance_attendances")).toBe(1);
    expect(recordRow(attendanceId)?.hiddenCompanionCount).toBe(2);
    expect(companionRows(attendanceId)).toEqual([]);
  });

  it("GA-17 snapshots every member's attendance on disband and deletes only future rows", async () => {
    const pastConcertId = addConcert({ date: "2026-12-31", title: "Past" });
    const boundaryConcertId = addConcert({ date: "2027-01-01", title: "Boundary" });
    const futureConcertId = addConcert({ date: "2027-01-02", title: "Future" });
    const firstKeptId = addAttendance("a", pastConcertId);
    const secondKeptId = addAttendance("b", boundaryConcertId);
    const firstFutureId = addAttendance("a", futureConcertId);
    const secondFutureId = addAttendance("b", futureConcertId);

    await runStatements(disbandTarget(), 2);

    expect(fixture.count("attendance_concert_snapshots")).toBe(2);
    expect(snapshotRow(firstKeptId)).toMatchObject({ title: "Past" });
    expect(snapshotRow(secondKeptId)).toMatchObject({ title: "Boundary" });
    expect(attendanceRow(firstKeptId)).toMatchObject({ groupId: null, concertId: null });
    expect(attendanceRow(secondKeptId)).toMatchObject({ groupId: null, concertId: null });
    expect(attendanceRow(firstFutureId)).toBeNull();
    expect(attendanceRow(secondFutureId)).toBeNull();
    expect(fixture.count("attendance_attendances")).toBe(2);
  });
});

describe("deleteSnapshotAttendance", () => {
  it("GA-13 deletes the owner's snapshot attendance with its record and snapshot", async () => {
    const attendanceId = fixture.insertSnapshotAttendance(fixture.id(), "a");
    addRecord(attendanceId, 2);

    await erasure().deleteSnapshotAttendance(auth("a"), attendanceId);

    expect(fixture.count("attendance_attendances")).toBe(0);
    expect(fixture.count("attendance_attendance_records")).toBe(0);
    expect(fixture.count("attendance_concert_snapshots")).toBe(0);
  });

  it("GA-14 returns the same not_found for normal, another user's and missing attendances", async () => {
    const normalConcertId = addConcert({ date: "2026-12-31" });
    const normalAttendanceId = addAttendance("a", normalConcertId);
    const otherSnapshotId = fixture.insertSnapshotAttendance(fixture.id(), "b");
    const missingId = fixture.id();
    const counts = [
      fixture.count("attendance_attendances"),
      fixture.count("attendance_attendance_records"),
      fixture.count("attendance_concert_snapshots"),
    ];

    await expectNotFound(erasure().deleteSnapshotAttendance(auth("a"), normalAttendanceId));
    await expectNotFound(erasure().deleteSnapshotAttendance(auth("a"), otherSnapshotId));
    await expectNotFound(erasure().deleteSnapshotAttendance(auth("a"), missingId));

    expect([
      fixture.count("attendance_attendances"),
      fixture.count("attendance_attendance_records"),
      fixture.count("attendance_concert_snapshots"),
    ]).toEqual(counts);
  });

  it("rejects deletion when withdrawal starts before the write batch", async () => {
    const attendanceId = fixture.insertSnapshotAttendance(fixture.id(), "a");
    const service = erasure();
    const originalBatch = fixture.db.batch.bind(fixture.db);
    fixture.db.batch = async <T>(statements: GroupStatement[]) => {
      fixture.sqlite.prepare("UPDATE groups_users SET status = 'withdrawing' WHERE id = ?")
        .run(fixture.users.a.user);
      return originalBatch<T>(statements);
    };

    try {
      await expect(service.deleteSnapshotAttendance(auth("a"), attendanceId))
        .rejects.toMatchObject({ code: "account_closing" });
    } finally {
      fixture.db.batch = originalBatch;
    }

    expect(attendanceRow(attendanceId)).not.toBeNull();
    expect(snapshotRow(attendanceId)).not.toBeNull();
  });

  it("GA-15 keeps the new attendance and restores the artist count after deleting the snapshot", async () => {
    const concertId = addConcert({
      date: "2026-12-31",
      title: "Repeated Live",
      artistIds: [fixture.artistId],
    });
    const normalAttendanceId = addAttendance("a", concertId);
    const snapshotAttendanceId = fixture.insertSnapshotAttendance(fixture.id(), "a");

    const before = await getArtistSummary({ db: fixture.db, now: () => fixture.now }, auth("a"));
    expect(before.find((item) => item.nameKey === "firstact")?.count).toBe(2);

    await erasure().deleteSnapshotAttendance(auth("a"), snapshotAttendanceId);

    expect(attendanceRow(normalAttendanceId)).not.toBeNull();
    expect(attendanceRow(snapshotAttendanceId)).toBeNull();
    const after = await getArtistSummary({ db: fixture.db, now: () => fixture.now }, auth("a"));
    expect(after.find((item) => item.nameKey === "firstact")?.count).toBe(1);
  });
});
