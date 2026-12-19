import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  listAttendanceYears,
  listMyAttendances,
} from "../../../src/contexts/attendance/my-attendances.ts";
import type { MyAttendanceListQuery } from "../../../src/contexts/attendance/my-attendances.ts";
import {
  createAttendanceFixture,
  insertAttendance,
  insertAttendanceRecord,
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

function auth(user: UserKey) {
  return fixture.users[user].auth;
}

function options() {
  return { db: fixture.db, now: () => fixture.now };
}

function list(
  input: MyAttendanceListQuery = {},
  authUserId: string | null = auth("a"),
) {
  return listMyAttendances(options(), authUserId, input);
}

function years(authUserId: string | null = auth("a")) {
  return listAttendanceYears(options(), authUserId);
}

function addConcert({
  date,
  title = "Concert",
  groupId = fixture.groupId,
  venueId = fixture.secondVenueId,
  tourId = null,
}: {
  date: string;
  title?: string | null;
  groupId?: string;
  venueId?: string;
  tourId?: string | null;
}) {
  const concertId = fixture.id();
  insertConcert(fixture.sqlite, {
    id: concertId,
    groupId,
    venueId,
    title,
    date,
    tourId,
  });
  return concertId;
}

function addTour(name: string, groupId = fixture.groupId) {
  const tourId = fixture.id();
  fixture.sqlite
    .prepare(
      `INSERT INTO catalog_tours (id, group_id, name, merch_sales_info, official_url)
      VALUES (?, ?, ?, NULL, NULL)`,
    )
    .run(tourId, groupId, name);
  return tourId;
}

function addSnapshot({
  attendanceId = fixture.id(),
  title = "Snapshot Live",
  date,
  venueName = "Old Hall",
}: {
  attendanceId?: string;
  title?: string;
  date: string;
  venueName?: string;
}) {
  insertAttendance(fixture.sqlite, {
    id: attendanceId,
    userId: fixture.users.a.user,
    groupId: null,
    concertId: null,
    createdAt: fixture.now,
  });
  insertConcertSnapshot(fixture.sqlite, {
    attendanceId,
    title,
    date,
    venueName,
    artistNames: ["First Act"],
    artistNameKeys: ["firstact"],
    setlist: [],
    takenAt: fixture.now,
  });
  return attendanceId;
}

function addAttendance(concertId: string, attendanceId = fixture.id(), groupId = fixture.groupId) {
  insertAttendance(fixture.sqlite, {
    id: attendanceId,
    userId: fixture.users.a.user,
    groupId,
    concertId,
    createdAt: fixture.now,
  });
  return attendanceId;
}

function setupCrossGroupAttendances() {
  fixture.addMember("a", fixture.otherGroupId);

  const firstSameDayAttendanceId = fixture.id();
  const secondSameDayAttendanceId = fixture.id();
  const sameDayConcertId = addConcert({
    title: "Same Day Live",
    date: "2027-01-10",
  });
  addAttendance(sameDayConcertId, secondSameDayAttendanceId);
  addAttendance(fixture.concertId, firstSameDayAttendanceId);

  const otherConcertId = addConcert({
    title: "Other Live",
    date: "2027-01-11",
    groupId: fixture.otherGroupId,
    venueId: fixture.otherVenueId,
  });
  const otherAttendanceId = addAttendance(
    otherConcertId,
    fixture.id(),
    fixture.otherGroupId,
  );

  const tourId = addTour("Winter Tour");
  const tourConcertId = addConcert({
    title: null,
    date: "2027-01-12",
    tourId,
  });
  const tourAttendanceId = addAttendance(tourConcertId);

  const pastConcertId = addConcert({
    title: "Autumn Live",
    date: "2026-12-20",
  });
  const pastAttendanceId = addAttendance(pastConcertId);
  insertAttendanceRecord(fixture.sqlite, {
    attendanceId: pastAttendanceId,
    seat: "A-1",
    recordedAt: fixture.now,
  });

  const snapshotAttendanceId = addSnapshot({
    title: "Old Snapshot",
    date: "2026-12-15",
    venueName: "Old Venue",
  });
  insertAttendanceRecord(fixture.sqlite, {
    attendanceId: snapshotAttendanceId,
    seat: "B-2",
    recordedAt: fixture.now,
  });

  return {
    firstSameDayAttendanceId,
    secondSameDayAttendanceId,
    sameDayConcertId,
    otherConcertId,
    otherAttendanceId,
    tourConcertId,
    tourAttendanceId,
    pastConcertId,
    pastAttendanceId,
    snapshotAttendanceId,
  };
}

describe("listMyAttendances", () => {
  it("AP-09 lists attendances across groups with fallback titles, record flags and deterministic order", async () => {
    const ids = setupCrossGroupAttendances();

    const upcoming = await list({ when: "upcoming" });

    expect(upcoming).toEqual([
      {
        attendanceId: ids.firstSameDayAttendanceId,
        title: "Spring Live",
        date: "2027-01-10",
        venueName: "Hall",
        artistColor: "#C2185B",
        concertId: fixture.concertId,
        groupId: fixture.groupId,
        groupName: "G",
        hasRecord: false,
        snapshot: false,
      },
      {
        attendanceId: ids.secondSameDayAttendanceId,
        title: "Same Day Live",
        date: "2027-01-10",
        venueName: "Arena",
        artistColor: null,
        concertId: ids.sameDayConcertId,
        groupId: fixture.groupId,
        groupName: "G",
        hasRecord: false,
        snapshot: false,
      },
      {
        attendanceId: ids.otherAttendanceId,
        title: "Other Live",
        date: "2027-01-11",
        venueName: "Other hall",
        artistColor: null,
        concertId: ids.otherConcertId,
        groupId: fixture.otherGroupId,
        groupName: "J",
        hasRecord: false,
        snapshot: false,
      },
      {
        attendanceId: ids.tourAttendanceId,
        title: "Winter Tour",
        date: "2027-01-12",
        venueName: "Arena",
        artistColor: null,
        concertId: ids.tourConcertId,
        groupId: fixture.groupId,
        groupName: "G",
        hasRecord: false,
        snapshot: false,
      },
    ]);
    await expect(list()).resolves.toEqual(upcoming);
  });

  it("AP-09 lists past attendances newest first, including snapshots without a group name", async () => {
    const ids = setupCrossGroupAttendances();

    const past = await list({ when: "past" });

    expect(past).toEqual([
      {
        attendanceId: ids.pastAttendanceId,
        title: "Autumn Live",
        date: "2026-12-20",
        venueName: "Arena",
        artistColor: null,
        concertId: ids.pastConcertId,
        groupId: fixture.groupId,
        groupName: "G",
        hasRecord: true,
        snapshot: false,
      },
      {
        attendanceId: ids.snapshotAttendanceId,
        title: "Old Snapshot",
        date: "2026-12-15",
        venueName: "Old Venue",
        artistColor: null,
        concertId: null,
        groupId: null,
        groupName: null,
        hasRecord: true,
        snapshot: true,
      },
    ]);
    await expect(list({ when: "past", year: "2026" })).resolves.toEqual(past);
    await expect(list({ when: "upcoming", year: "2027" })).resolves.toHaveLength(4);
    await expect(years()).resolves.toEqual([
      { year: 2027, upcomingCount: 4, pastCount: 0 },
      { year: 2026, upcomingCount: 0, pastCount: 2 },
    ]);
  });

  it("returns the first artist color and null for attendances without artists", async () => {
    const concertId = addConcert({ title: "Color Live", date: "2027-01-11" });
    fixture.sqlite
      .prepare("INSERT INTO catalog_concert_artists (concert_id, artist_id, position) VALUES (?, ?, ?)")
      .run(concertId, fixture.secondArtistId, 1);
    fixture.sqlite
      .prepare("INSERT INTO catalog_concert_artists (concert_id, artist_id, position) VALUES (?, ?, ?)")
      .run(concertId, fixture.artistId, 2);
    const coloredAttendanceId = addAttendance(concertId);
    const plainConcertId = addConcert({ title: "Plain Live", date: "2027-01-12" });
    const plainAttendanceId = addAttendance(plainConcertId);

    const upcoming = await list({ when: "upcoming" });

    expect(upcoming).toEqual([
      expect.objectContaining({ attendanceId: coloredAttendanceId, artistColor: "#1565C0" }),
      expect.objectContaining({ attendanceId: plainAttendanceId, artistColor: null }),
    ]);
  });

  it("uses the smaller artist id when two artists have the same position", async () => {
    const concertId = addConcert({ title: "Tie Live", date: "2027-01-11" });
    fixture.sqlite
      .prepare("INSERT INTO catalog_concert_artists (concert_id, artist_id, position) VALUES (?, ?, 1)")
      .run(concertId, fixture.secondArtistId);
    fixture.sqlite
      .prepare("INSERT INTO catalog_concert_artists (concert_id, artist_id, position) VALUES (?, ?, 1)")
      .run(concertId, fixture.artistId);
    const attendanceId = addAttendance(concertId);

    await expect(list({ when: "upcoming" })).resolves.toEqual([
      expect.objectContaining({ attendanceId, artistColor: "#C2185B" }),
    ]);
  });

  it("keeps the number of D1 queries constant as attendances increase", async () => {
    async function prepareCount() {
      const originalPrepare = fixture.db.prepare;
      let count = 0;
      fixture.db.prepare = (sql: string) => {
        count += 1;
        return originalPrepare(sql);
      };
      try {
        await list({ when: "upcoming" });
      } finally {
        fixture.db.prepare = originalPrepare;
      }
      return count;
    }

    addAttendance(fixture.concertId);
    const firstCount = await prepareCount();
    for (const title of ["Two", "Three", "Four"]) {
      addAttendance(addConcert({ title, date: "2027-01-11" }));
    }

    await expect(list({ when: "upcoming" })).resolves.toHaveLength(4);
    expect(await prepareCount()).toBe(firstCount);
  });

  it("AP-02 lists a past attendance without a record as hasRecord false", async () => {
    const concertId = addConcert({ title: "Recordless Live", date: "2026-12-20" });
    const attendanceId = addAttendance(concertId);

    await expect(list({ when: "past" })).resolves.toEqual([
      expect.objectContaining({ attendanceId, hasRecord: false }),
    ]);
  });

  it("AP-09 filters by group without returning snapshots or other groups", async () => {
    const ids = setupCrossGroupAttendances();

    const groupUpcoming = await list({
      when: "upcoming",
      groupId: fixture.groupId,
    });
    expect(groupUpcoming.map((item) => item.attendanceId)).toEqual([
      ids.firstSameDayAttendanceId,
      ids.secondSameDayAttendanceId,
      ids.tourAttendanceId,
    ]);
    expect(groupUpcoming.every((item) => item.groupId === fixture.groupId)).toBe(true);

    const groupPast = await list({ when: "past", groupId: fixture.groupId });
    expect(groupPast.map((item) => item.attendanceId)).toEqual([
      ids.pastAttendanceId,
    ]);
    expect(groupPast.map((item) => item.attendanceId)).not.toContain(
      ids.snapshotAttendanceId,
    );

    const otherGroup = await list({
      when: "upcoming",
      groupId: fixture.otherGroupId,
    });
    expect(otherGroup.map((item) => item.attendanceId)).toEqual([
      ids.otherAttendanceId,
    ]);
  });

  it("AE-01 rejects unauthenticated users and non-members for a filtered group without writing", async () => {
    setupCrossGroupAttendances();
    const attendanceCount = fixture.count("attendance_attendances");
    const snapshotCount = fixture.count("attendance_concert_snapshots");

    await expect(
      list({ when: "upcoming", groupId: fixture.groupId }, null),
    ).rejects.toMatchObject({ code: "unauthenticated" });
    await expect(
      list({ when: "upcoming", groupId: fixture.groupId }, auth("c")),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(years(null)).rejects.toMatchObject({ code: "unauthenticated" });

    expect(fixture.count("attendance_attendances")).toBe(attendanceCount);
    expect(fixture.count("attendance_concert_snapshots")).toBe(snapshotCount);
    expect(fixture.count("write_guards")).toBe(0);
  });

  it("rejects malformed filters", async () => {
    await expect(list({ when: "today" })).rejects.toMatchObject({
      code: "invalid_input",
      details: { errors: [{ path: "when", code: "invalid" }] },
    });
    await expect(list({ year: "27" })).rejects.toMatchObject({
      code: "invalid_input",
      details: { errors: [{ path: "year", code: "invalid" }] },
    });
    await expect(list({ groupId: "not-a-uuid" })).rejects.toMatchObject({
      code: "invalid_input",
      details: { errors: [{ path: "groupId", code: "invalid" }] },
    });
  });
});

describe("listAttendanceYears", () => {
  it("AP-10 returns years newest first with upcoming and past counts split at today", async () => {
    const pastConcertId = addConcert({ title: "Past Live", date: "2026-12-31" });
    addAttendance(pastConcertId);
    const todayConcertId = addConcert({ title: "Today Live", date: "2027-01-01" });
    addAttendance(todayConcertId);
    const futureConcertId = addConcert({ title: "Future Live", date: "2027-02-01" });
    addAttendance(futureConcertId);

    await expect(years()).resolves.toEqual([
      { year: 2027, upcomingCount: 2, pastCount: 0 },
      { year: 2026, upcomingCount: 0, pastCount: 1 },
    ]);
  });

  it("AB-06 uses the concert year at year boundaries", async () => {
    for (const [title, date] of [
      ["End 2019", "2019-12-31"],
      ["Start 2020", "2020-01-01"],
      ["End 2026", "2026-12-31"],
      ["Start 2027", "2027-01-01"],
    ] as const) {
      addAttendance(addConcert({ title, date }));
    }

    await expect(years()).resolves.toEqual([
      { year: 2027, upcomingCount: 1, pastCount: 0 },
      { year: 2026, upcomingCount: 0, pastCount: 1 },
      { year: 2020, upcomingCount: 0, pastCount: 1 },
      { year: 2019, upcomingCount: 0, pastCount: 1 },
    ]);

    const end2026 = await list({ when: "past", year: "2026" });
    expect(end2026.map((item) => item.date)).toEqual(["2026-12-31"]);
    const start2020 = await list({ when: "past", year: "2020" });
    expect(start2020.map((item) => item.date)).toEqual(["2020-01-01"]);
  });
});

describe("Japan-time attendance boundaries", () => {
  it("AB-04 keeps the concert day upcoming until Japan midnight and moves it to past the next day", async () => {
    const attendanceId = addAttendance(fixture.concertId);
    const cases = [
      { at: Date.UTC(2027, 0, 9, 14, 59, 59, 999), upcoming: true },
      { at: Date.UTC(2027, 0, 9, 15, 0, 0, 0), upcoming: true },
      { at: Date.UTC(2027, 0, 10, 14, 59, 59, 999), upcoming: true },
      { at: Date.UTC(2027, 0, 10, 15, 0, 0, 0), upcoming: false },
    ];

    for (const testCase of cases) {
      fixture.setNow(testCase.at);
      const upcoming = await list({ when: "upcoming" });
      const past = await list({ when: "past" });
      expect(upcoming.map((item) => item.attendanceId)).toEqual(
        testCase.upcoming ? [attendanceId] : [],
      );
      expect(past.map((item) => item.attendanceId)).toEqual(
        testCase.upcoming ? [] : [attendanceId],
      );
      await expect(years()).resolves.toEqual([
        {
          year: 2027,
          upcomingCount: testCase.upcoming ? 1 : 0,
          pastCount: testCase.upcoming ? 0 : 1,
        },
      ]);
    }
  });

  it("AB-05 keeps a record when the concert moves to the future and lists the attendance as upcoming", async () => {
    const concertId = addConcert({ title: "Moved Live", date: "2026-12-20" });
    const attendanceId = addAttendance(concertId);
    insertAttendanceRecord(fixture.sqlite, {
      attendanceId,
      seat: "A-1",
      recordedAt: fixture.now,
    });

    fixture.sqlite
      .prepare("UPDATE catalog_concerts SET date = ? WHERE id = ?")
      .run("2027-01-20", concertId);

    const upcoming = await list({ when: "upcoming" });
    expect(upcoming).toEqual([
      expect.objectContaining({
        attendanceId,
        date: "2027-01-20",
        hasRecord: true,
      }),
    ]);
    await expect(list({ when: "past" })).resolves.toEqual([]);
    await expect(
      list({ when: "past", groupId: fixture.groupId }),
    ).resolves.toEqual([]);
    expect(
      fixture.sqlite
        .prepare(
          "SELECT count(*) AS n FROM attendance_attendance_records WHERE attendance_id = ?",
        )
        .get(attendanceId),
    ).toMatchObject({ n: 1 });
  });
});
