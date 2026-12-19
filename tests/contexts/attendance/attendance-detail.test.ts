import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getMyAttendance } from "../../../src/contexts/attendance/attendance-detail.ts";
import { attendanceAttendancesModule } from "../../../src/contexts/attendance/attendances.ts";
import {
  deleteAttendanceRecord,
  saveAttendanceRecord,
} from "../../../src/contexts/attendance/records.ts";
import { GroupError } from "../../../src/contexts/group/index.ts";
import {
  createAttendanceFixture,
  insertAttendance,
  insertAttendanceRecord,
  insertCompanion,
  insertConcert,
  insertConcertSnapshot,
} from "./write-test-utils.ts";
import type { AttendanceFixture, UserKey } from "./write-test-utils.ts";

let fixture: AttendanceFixture;

beforeEach(() => {
  fixture = createAttendanceFixture();
});

afterEach(() => {
  fixture.close();
});

function options() {
  return { db: fixture.db, now: () => fixture.now };
}

function auth(user: UserKey) {
  return fixture.users[user].auth;
}

function read(attendanceId: string, user: UserKey = "a") {
  return getMyAttendance(options(), auth(user), attendanceId);
}

async function expectNotFoundWithoutDetails(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(GroupError);
  expect(error).toMatchObject({ code: "not_found", details: {} });
}

function insertTour(id: string, name: string) {
  fixture.sqlite
    .prepare(
      `INSERT INTO catalog_tours (id, group_id, name, merch_sales_info, official_url)
    VALUES (?, ?, ?, NULL, NULL)`,
    )
    .run(id, fixture.groupId, name);
}

describe("AP-11 normal attendance detail", () => {
  it("returns concert, venue, group, ordered artist names and the owner's record", async () => {
    fixture.sqlite
      .prepare(
        "INSERT INTO catalog_concert_artists (concert_id, artist_id, position) VALUES (?, ?, 2)",
      )
      .run(fixture.concertId, fixture.secondArtistId);
    const attendanceId = fixture.insertNormalAttendance();
    insertAttendanceRecord(fixture.sqlite, {
      attendanceId,
      seat: "アリーナA1",
      comment: "最高の夜だった",
      hiddenCompanionCount: 2,
      recordedAt: fixture.now,
    });
    insertCompanion(fixture.sqlite, {
      id: fixture.id(),
      attendanceId,
      userId: fixture.users.b.user,
    });
    insertCompanion(fixture.sqlite, {
      id: fixture.id(),
      attendanceId,
      name: "母",
    });

    const detail = await read(attendanceId);

    expect(detail).toEqual({
      attendanceId,
      title: "Spring Live",
      date: "2027-01-10",
      venueName: "Hall",
      artistColor: "#C2185B",
      concertId: fixture.concertId,
      groupId: fixture.groupId,
      groupName: "G",
      hasRecord: true,
      snapshot: false,
      artistNames: ["First Act", "Second Act"],
      setlist: null,
      record: {
        seat: "アリーナA1",
        comment: "最高の夜だった",
        hiddenCompanionCount: 2,
        companions: [
          { userId: fixture.users.b.user, displayName: fixture.users.b.name },
          { name: "母" },
        ],
      },
    });
  });

  it("uses the tour name when the concert title is null and returns record null before recording", async () => {
    const tourId = fixture.id();
    insertTour(tourId, "Winter Tour");
    const concertId = fixture.id();
    insertConcert(fixture.sqlite, {
      id: concertId,
      groupId: fixture.groupId,
      venueId: fixture.venueId,
      title: null,
      tourId,
      date: "2027-02-01",
    });
    const attendanceId = fixture.insertNormalAttendance(
      fixture.id(),
      "a",
      concertId,
    );

    const detail = await read(attendanceId);

    expect(detail).toMatchObject({
      attendanceId,
      title: "Winter Tour",
      date: "2027-02-01",
      venueName: "Hall",
      artistColor: null,
      concertId,
      groupId: fixture.groupId,
      groupName: "G",
      hasRecord: false,
      snapshot: false,
      artistNames: [],
      setlist: null,
      record: null,
    });
  });
});

describe("AP-12 snapshot attendance detail", () => {
  it("returns the snapshot setlist and the owner's record with companions only as a count", async () => {
    const attendanceId = fixture.id();
    insertAttendance(fixture.sqlite, {
      id: attendanceId,
      userId: fixture.users.a.user,
      groupId: null,
      concertId: null,
      createdAt: fixture.now,
    });
    insertConcertSnapshot(fixture.sqlite, {
      attendanceId,
      title: "解散前のライブ",
      date: "2024-05-01",
      venueName: "Old Hall",
      artistNames: ["First Act", "Second Act"],
      artistNameKeys: ["firstact", "secondact"],
      setlist: [
        {
          title: "Opening",
          position: 1,
          artistName: "First Act",
          note: "short version",
        },
        { title: "Encore", position: 2, artistName: null, note: null },
      ],
      takenAt: fixture.now,
    });
    insertAttendanceRecord(fixture.sqlite, {
      attendanceId,
      seat: "2階B列",
      comment: "また行きたい",
      hiddenCompanionCount: 2,
      recordedAt: fixture.now,
    });
    insertCompanion(fixture.sqlite, {
      id: fixture.id(),
      attendanceId,
      userId: fixture.users.b.user,
    });
    insertCompanion(fixture.sqlite, {
      id: fixture.id(),
      attendanceId,
      name: "母",
    });

    const detail = await read(attendanceId);

    expect(detail).toEqual({
      attendanceId,
      title: "解散前のライブ",
      date: "2024-05-01",
      venueName: "Old Hall",
      artistColor: null,
      concertId: null,
      groupId: null,
      groupName: null,
      hasRecord: true,
      snapshot: true,
      artistNames: ["First Act", "Second Act"],
      setlist: [
        {
          title: "Opening",
          position: 1,
          artistName: "First Act",
          note: "short version",
        },
        { title: "Encore", position: 2, artistName: null, note: null },
      ],
      record: {
        seat: "2階B列",
        comment: "また行きたい",
        hiddenCompanionCount: 2,
        companions: [],
        companionCount: 4,
      },
    });
  });

  it("returns a snapshot without a record as record null", async () => {
    const attendanceId = fixture.insertSnapshotAttendance();

    const detail = await read(attendanceId);

    expect(detail).toMatchObject({
      attendanceId,
      title: "Snapshot Live",
      concertId: null,
      groupId: null,
      groupName: null,
      hasRecord: false,
      snapshot: true,
      artistColor: null,
      artistNames: ["First Act"],
      setlist: [
        { title: "Song", position: 1, artistName: "First Act", note: null },
      ],
      record: null,
    });
  });
});

describe("AE-07 hidden attendance detail rejections", () => {
  it("returns the same not_found for a deleted attendance and another member's attendance", async () => {
    const deletedAttendanceId = fixture.insertNormalAttendance();
    fixture.sqlite
      .prepare("DELETE FROM attendance_attendances WHERE id = ?")
      .run(deletedAttendanceId);
    const otherAttendanceId = fixture.insertNormalAttendance(
      fixture.id(),
      "b",
    );

    await expectNotFoundWithoutDetails(read(deletedAttendanceId));
    await expectNotFoundWithoutDetails(read(otherAttendanceId));
    await expectNotFoundWithoutDetails(read(fixture.id()));
  });

  it("authenticates before reading and rejects a malformed attendance ID", async () => {
    const attendanceId = fixture.insertNormalAttendance();

    await expect(
      getMyAttendance(options(), null, attendanceId),
    ).rejects.toMatchObject({ code: "unauthenticated" });
    await expect(read("not-a-uuid-v7")).rejects.toMatchObject({
      code: "invalid_input",
      details: { errors: [{ path: "attendanceId", code: "invalid" }] },
    });
  });
});

describe("AE-08 snapshot read authorization", () => {
  it("hides another member's snapshot and keeps group-scoped writes unavailable for both members", async () => {
    const attendanceId = fixture.insertSnapshotAttendance();
    insertAttendanceRecord(fixture.sqlite, {
      attendanceId,
      seat: "Aの座席",
      comment: "Aのひとこと",
      recordedAt: fixture.now,
    });
    insertCompanion(fixture.sqlite, {
      id: fixture.id(),
      attendanceId,
      name: "Aの同行者",
    });

    await expectNotFoundWithoutDetails(read(attendanceId, "b"));

    const writeInput = { seat: null, comment: null, companions: [] };
    for (const user of ["a", "b"] as const) {
      await expect(
        attendanceAttendancesModule(options()).cancelAttendance(
          auth(user),
          fixture.groupId,
          attendanceId,
        ),
      ).rejects.toMatchObject({ code: "not_found" });
      await expect(
        saveAttendanceRecord(
          options(),
          auth(user),
          fixture.groupId,
          attendanceId,
          writeInput,
        ),
      ).rejects.toMatchObject({ code: "not_found" });
      await expect(
        deleteAttendanceRecord(
          options(),
          auth(user),
          fixture.groupId,
          attendanceId,
        ),
      ).rejects.toMatchObject({ code: "not_found" });
    }

    expect(
      fixture.sqlite
        .prepare(
          `SELECT count(*) AS n FROM attendance_concert_snapshots
        WHERE attendance_id = ?`,
        )
        .get(attendanceId),
    ).toMatchObject({ n: 1 });
    expect(
      fixture.sqlite
        .prepare(
          `SELECT seat, comment FROM attendance_attendance_records
        WHERE attendance_id = ?`,
        )
        .get(attendanceId),
    ).toEqual({ seat: "Aの座席", comment: "Aのひとこと" });
    expect(
      fixture.sqlite
        .prepare(
          "SELECT count(*) AS n FROM attendance_companions WHERE attendance_id = ?",
        )
        .get(attendanceId),
    ).toMatchObject({ n: 1 });
  });

  it("returns not_found when a snapshot row is missing", async () => {
    const attendanceId = fixture.id();
    insertAttendance(fixture.sqlite, {
      id: attendanceId,
      userId: fixture.users.a.user,
      groupId: null,
      concertId: null,
      createdAt: fixture.now,
    });

    await expectNotFoundWithoutDetails(read(attendanceId));
  });
});
