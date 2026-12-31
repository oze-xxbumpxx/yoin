import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getArtistSummary } from "../../../src/contexts/attendance/artist-summary.ts";
import { listCompanionNames } from "../../../src/contexts/attendance/companion-names.ts";
import {
  createAttendanceFixture,
  insertArtist,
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

function summary(user: UserKey = "a") {
  return getArtistSummary(options(), fixture.users[user].auth);
}

function companionNames(user: UserKey = "a") {
  return listCompanionNames(options(), fixture.users[user].auth);
}

function insertConcertWithArtists(
  date: string,
  artistIds: readonly string[],
  groupId = fixture.groupId,
  venueId = fixture.secondVenueId,
) {
  const concertId = fixture.id();
  insertConcert(fixture.sqlite, {
    id: concertId,
    groupId,
    venueId,
    title: `Live ${date}`,
    date,
  });
  artistIds.forEach((artistId, index) => {
    fixture.sqlite
      .prepare("INSERT INTO catalog_concert_artists (concert_id, artist_id, position) VALUES (?, ?, ?)")
      .run(concertId, artistId, index + 1);
  });
  return concertId;
}

function attend(concertId: string, user: UserKey = "a", groupId = fixture.groupId) {
  return fixture.insertNormalAttendance(fixture.id(), user, concertId, groupId);
}

function insertRecordWithNames(user: UserKey, names: readonly string[], recordedAt: number) {
  const attendanceId = fixture.insertSnapshotAttendance(fixture.id(), user);
  insertAttendanceRecord(fixture.sqlite, { attendanceId, recordedAt });
  for (const name of names) {
    insertCompanion(fixture.sqlite, { id: fixture.id(), attendanceId, name });
  }
}

describe("getArtistSummary", () => {
  it("AP-13 groups the same name key, sorts by count and latest date, and uses the latest display name", async () => {
    fixture.setNow(Date.UTC(2027, 0, 11, 15, 0, 0));
    fixture.addMember("a", fixture.otherGroupId);
    const renamedFirstArtistId = fixture.id();
    insertArtist(fixture.sqlite, {
      id: renamedFirstArtistId,
      groupId: fixture.otherGroupId,
      name: "First Act Revisited",
      nameKey: "firstact",
      color: "#6A1B9A",
    });
    const thirdArtistId = fixture.id();
    insertArtist(fixture.sqlite, {
      id: thirdArtistId,
      groupId: fixture.groupId,
      name: "Third Act",
      nameKey: "thirdact",
      color: "#00838F",
    });

    const firstConcertId = insertConcertWithArtists("2026-12-20", [fixture.artistId]);
    attend(firstConcertId);
    const revisitedConcertId = insertConcertWithArtists(
      "2026-12-25",
      [renamedFirstArtistId],
      fixture.otherGroupId,
      fixture.otherVenueId,
    );
    attend(revisitedConcertId, "a", fixture.otherGroupId);
    const secondConcertId = insertConcertWithArtists("2026-12-24", [fixture.secondArtistId]);
    attend(secondConcertId);
    const thirdConcertId = insertConcertWithArtists("2026-12-26", [thirdArtistId]);
    attend(thirdConcertId);

    await expect(summary()).resolves.toEqual([
      {
        nameKey: "firstact",
        displayName: "First Act Revisited",
        count: 2,
        dates: ["2026-12-25", "2026-12-20"],
        attendances: [
          {
            date: "2026-12-25",
            title: "Live 2026-12-25",
            concertId: revisitedConcertId,
            groupId: fixture.otherGroupId,
          },
          {
            date: "2026-12-20",
            title: "Live 2026-12-20",
            concertId: firstConcertId,
            groupId: fixture.groupId,
          },
        ],
        artistColor: "#6A1B9A",
      },
      {
        nameKey: "thirdact",
        displayName: "Third Act",
        count: 1,
        dates: ["2026-12-26"],
        attendances: [
          {
            date: "2026-12-26",
            title: "Live 2026-12-26",
            concertId: thirdConcertId,
            groupId: fixture.groupId,
          },
        ],
        artistColor: "#00838F",
      },
      {
        nameKey: "secondact",
        displayName: "Second Act",
        count: 1,
        dates: ["2026-12-24"],
        attendances: [
          {
            date: "2026-12-24",
            title: "Live 2026-12-24",
            concertId: secondConcertId,
            groupId: fixture.groupId,
          },
        ],
        artistColor: "#1565C0",
      },
    ]);
  });

  it("AP-13 counts snapshot-only artists and mixes snapshot rows with normal concerts", async () => {
    fixture.setNow(Date.UTC(2027, 0, 11, 15, 0, 0));
    const concertId = insertConcertWithArtists("2026-12-20", [fixture.artistId]);
    attend(concertId);
    const snapshotAttendanceId = fixture.id();
    insertAttendance(fixture.sqlite, {
      id: snapshotAttendanceId,
      userId: fixture.users.a.user,
      groupId: null,
      concertId: null,
    });
    insertConcertSnapshot(fixture.sqlite, {
      attendanceId: snapshotAttendanceId,
      title: "Old Live",
      date: "2026-12-21",
      venueName: "Old Hall",
      artistNames: ["First Act Snapshot", "Snapshot Act"],
      artistNameKeys: ["firstact", "snapshotact"],
      setlist: [],
    });

    await expect(summary()).resolves.toEqual([
      {
        nameKey: "firstact",
        displayName: "First Act Snapshot",
        count: 2,
        dates: ["2026-12-21", "2026-12-20"],
        attendances: [
          { date: "2026-12-21", title: "Old Live", concertId: null, groupId: null },
          {
            date: "2026-12-20",
            title: "Live 2026-12-20",
            concertId,
            groupId: fixture.groupId,
          },
        ],
        artistColor: null,
      },
      {
        nameKey: "snapshotact",
        displayName: "Snapshot Act",
        count: 1,
        dates: ["2026-12-21"],
        attendances: [
          { date: "2026-12-21", title: "Old Live", concertId: null, groupId: null },
        ],
        artistColor: null,
      },
    ]);
  });

  it("uses the latest attendance color when the latest row is a normal concert", async () => {
    fixture.setNow(Date.UTC(2027, 0, 11, 15, 0, 0));
    const concertId = insertConcertWithArtists("2026-12-25", [fixture.artistId]);
    attend(concertId);
    const snapshotAttendanceId = fixture.id();
    insertAttendance(fixture.sqlite, {
      id: snapshotAttendanceId,
      userId: fixture.users.a.user,
      groupId: null,
      concertId: null,
    });
    insertConcertSnapshot(fixture.sqlite, {
      attendanceId: snapshotAttendanceId,
      title: "Old Live",
      date: "2026-12-20",
      venueName: "Old Hall",
      artistNames: ["First Act Snapshot"],
      artistNameKeys: ["firstact"],
      setlist: [],
    });

    await expect(summary()).resolves.toEqual([
      {
        nameKey: "firstact",
        displayName: "First Act",
        count: 2,
        dates: ["2026-12-25", "2026-12-20"],
        attendances: [
          {
            date: "2026-12-25",
            title: "Live 2026-12-25",
            concertId,
            groupId: fixture.groupId,
          },
          { date: "2026-12-20", title: "Old Live", concertId: null, groupId: null },
        ],
        artistColor: "#C2185B",
      },
    ]);
  });

  it("AP-13 reads only the signed-in user's attendances", async () => {
    fixture.setNow(Date.UTC(2027, 0, 11, 15, 0, 0));
    attend(insertConcertWithArtists("2026-12-20", [fixture.artistId]), "b");

    await expect(summary()).resolves.toEqual([]);
  });

  it("AP-13 does not link snapshot attendances and does not leak other groups beyond the user's own attendances", async () => {
    fixture.setNow(Date.UTC(2027, 0, 11, 15, 0, 0));
    fixture.insertSnapshotAttendance(fixture.id(), "a");
    insertAttendance(fixture.sqlite, {
      id: fixture.id(),
      userId: fixture.users.b.user,
      groupId: fixture.groupId,
      concertId: fixture.concertId,
    });

    const result = await summary();
    const snapshotEntry = result.find((item) => item.nameKey === "firstact");
    expect(snapshotEntry?.attendances).toEqual([
      { date: "2024-05-01", title: "Snapshot Live", concertId: null, groupId: null },
    ]);
    expect(result.flatMap((item) => item.attendances)).toHaveLength(1);
  });

  it("uses the tour name when the concert belongs to a tour and has no title", async () => {
    fixture.setNow(Date.UTC(2027, 0, 11, 15, 0, 0));
    const tourId = fixture.id();
    fixture.sqlite
      .prepare(
        `INSERT INTO catalog_tours (id, group_id, name, merch_sales_info, official_url)
        VALUES (?, ?, ?, NULL, NULL)`,
      )
      .run(tourId, fixture.groupId, "Winter Tour");
    const concertId = fixture.id();
    insertConcert(fixture.sqlite, {
      id: concertId,
      groupId: fixture.groupId,
      venueId: fixture.venueId,
      title: null,
      date: "2026-12-20",
      tourId,
    });
    fixture.sqlite
      .prepare("INSERT INTO catalog_concert_artists (concert_id, artist_id, position) VALUES (?, ?, 1)")
      .run(concertId, fixture.artistId);
    attend(concertId);

    const result = await summary();
    expect(result).toHaveLength(1);
    expect(result[0]?.attendances).toEqual([
      { date: "2026-12-20", title: "Winter Tour", concertId, groupId: fixture.groupId },
    ]);
  });

  it("AB-04 counts concerts only after the concert date becomes yesterday in Japan time", async () => {
    fixture.insertNormalAttendance();
    fixture.setNow(Date.UTC(2027, 0, 10, 14, 59, 59));
    await expect(summary()).resolves.toEqual([]);

    fixture.setNow(Date.UTC(2027, 0, 10, 15, 0, 0));
    await expect(summary()).resolves.toEqual([
      {
        nameKey: "firstact",
        displayName: "First Act",
        count: 1,
        dates: ["2027-01-10"],
        attendances: [
          {
            date: "2027-01-10",
            title: "Spring Live",
            concertId: fixture.concertId,
            groupId: fixture.groupId,
          },
        ],
        artistColor: "#C2185B",
      },
    ]);
  });

  it("rejects an unauthenticated call before reading", async () => {
    await expect(getArtistSummary(options(), null)).rejects.toMatchObject({
      code: "unauthenticated",
    });
  });
});

describe("listCompanionNames", () => {
  it("AP-14 returns the latest 20 distinct names from the signed-in user's records only", async () => {
    insertRecordWithNames("a", ["母"], 100);
    insertRecordWithNames("a", ["父"], 200);
    for (let index = 1; index <= 21; index += 1) {
      insertRecordWithNames("a", [`名前${String(index).padStart(2, "0")}`], 200 + index);
    }
    insertRecordWithNames("a", ["母"], 300);
    insertRecordWithNames("b", ["弟"], 400);

    const expected = [
      "母",
      ...Array.from({ length: 19 }, (_, index) => `名前${String(21 - index).padStart(2, "0")}`),
    ];
    const result = await companionNames();

    expect(result).toEqual(expected);
    expect(result).toHaveLength(20);
    expect(result).not.toContain("父");
    expect(result).not.toContain("名前01");
    expect(result).not.toContain("名前02");
    expect(result).not.toContain("弟");
  });

  it("rejects an unauthenticated call before reading", async () => {
    await expect(listCompanionNames(options(), null)).rejects.toMatchObject({
      code: "unauthenticated",
    });
  });
});
