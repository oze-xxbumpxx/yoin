import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { attendanceAttendancesModule } from "../../../src/contexts/attendance/attendances.ts";
import { listConcertAttendances } from "../../../src/contexts/attendance/concert-attendances.ts";
import {
  createAttendanceFixture,
  insertAttendanceRecord,
  insertCompanion,
  insertConcert,
} from "./write-test-utils.ts";
import type { AttendanceFixture, UserKey } from "./write-test-utils.ts";

let fixture: AttendanceFixture;

beforeEach(() => {
  fixture = createAttendanceFixture();
});

afterEach(() => {
  fixture.close();
});

function list(
  authUserId: string | null,
  concertId = fixture.concertId,
  groupId = fixture.groupId,
) {
  return listConcertAttendances(
    { db: fixture.db, now: () => fixture.now },
    authUserId,
    groupId,
    concertId,
  );
}

function insertRecord(
  attendanceId: string,
  companions: ({ userId: string } | { name: string })[],
  hiddenCompanionCount = 0,
) {
  insertAttendanceRecord(fixture.sqlite, {
    attendanceId,
    seat: "Cブロック 8列 19番",
    comment: "また行きたい",
    hiddenCompanionCount,
    recordedAt: fixture.now,
  });
  for (const companion of companions) {
    insertCompanion(fixture.sqlite, {
      id: fixture.id(),
      attendanceId,
      ...companion,
    });
  }
}

function insertSecondConcert() {
  const concertId = fixture.id();
  insertConcert(fixture.sqlite, {
    id: concertId,
    groupId: fixture.groupId,
    venueId: fixture.secondVenueId,
    title: "Second Live",
    date: "2027-02-01",
  });
  return concertId;
}

function insertOtherConcert() {
  const concertId = fixture.id();
  insertConcert(fixture.sqlite, {
    id: concertId,
    groupId: fixture.otherGroupId,
    venueId: fixture.otherVenueId,
    title: "Other Live",
    date: "2027-02-01",
  });
  return concertId;
}

function invitedUserIds(user: UserKey) {
  return list(fixture.users[user].auth).then((result) =>
    result.invitedBy.map((writer) => writer.userId),
  );
}

describe("listConcertAttendances", () => {
  it("AP-07 and AB-08 return every active member in joining order with records and hidden companion count", async () => {
    fixture.addMember("d", fixture.groupId, fixture.now + 2);
    const aAttendanceId = fixture.insertNormalAttendance(fixture.id(), "a");
    const bAttendanceId = fixture.insertNormalAttendance(fixture.id(), "b");
    insertRecord(
      aAttendanceId,
      [{ userId: fixture.users.b.user }, { name: "母" }],
      2,
    );

    const result = await list(fixture.users.b.auth);

    expect(result).toEqual({
      attendances: [
        {
          userId: fixture.users.a.user,
          displayName: fixture.users.a.name,
          attendanceId: aAttendanceId,
          record: {
            seat: "Cブロック 8列 19番",
            comment: "また行きたい",
            hiddenCompanionCount: 2,
            companions: [
              {
                userId: fixture.users.b.user,
                displayName: fixture.users.b.name,
              },
              { name: "母" },
            ],
          },
        },
        {
          userId: fixture.users.b.user,
          displayName: fixture.users.b.name,
          attendanceId: bAttendanceId,
          record: null,
        },
        {
          userId: fixture.users.d.user,
          displayName: fixture.users.d.name,
          attendanceId: null,
          record: null,
        },
      ],
      invitedBy: [],
    });
  });

  it("AP-17 returns only the writer's userId and displayName in invitedBy, and returns none for the writer", async () => {
    const aAttendanceId = fixture.insertNormalAttendance(fixture.id(), "a");
    insertRecord(aAttendanceId, [{ userId: fixture.users.b.user }]);

    const forB = await list(fixture.users.b.auth);
    expect(forB.invitedBy).toEqual([
      { userId: fixture.users.a.user, displayName: fixture.users.a.name },
    ]);

    const forA = await list(fixture.users.a.auth);
    expect(forA.invitedBy).toEqual([]);
  });

  it("AP-08 clears invitedBy after the called member creates an attendance", async () => {
    const aAttendanceId = fixture.insertNormalAttendance(fixture.id(), "a");
    insertRecord(aAttendanceId, [{ userId: fixture.users.b.user }]);
    await expect(invitedUserIds("b")).resolves.toEqual([fixture.users.a.user]);

    await attendanceAttendancesModule({
      db: fixture.db,
      now: () => fixture.now,
    }).createAttendance(
      fixture.users.b.auth,
      fixture.groupId,
      fixture.concertId,
      { id: fixture.id() },
    );

    await expect(invitedUserIds("b")).resolves.toEqual([]);
  });

  it("AP-08 clears invitedBy after the writer removes the member from companions", async () => {
    const aAttendanceId = fixture.insertNormalAttendance(fixture.id(), "a");
    insertRecord(aAttendanceId, [{ userId: fixture.users.b.user }]);
    await expect(invitedUserIds("b")).resolves.toEqual([fixture.users.a.user]);

    fixture.sqlite
      .prepare(
        "DELETE FROM attendance_companions WHERE attendance_id = ? AND user_id = ?",
      )
      .run(aAttendanceId, fixture.users.b.user);

    await expect(invitedUserIds("b")).resolves.toEqual([]);
  });

  it("orders invitedBy by the writers' joining order and dedupes the same writer", async () => {
    fixture.addMember("d", fixture.groupId, fixture.now + 2);
    fixture.addMember("c", fixture.groupId, fixture.now + 3);
    for (const user of ["c", "d", "a"] as const) {
      const attendanceId = fixture.insertNormalAttendance(fixture.id(), user);
      insertRecord(attendanceId, [{ userId: fixture.users.b.user }]);
    }
    const aAttendanceId = fixture.sqlite
      .prepare(
        "SELECT id FROM attendance_attendances WHERE user_id = ? AND concert_id = ?",
      )
      .get(fixture.users.a.user, fixture.concertId) as { id: string };
    insertCompanion(fixture.sqlite, {
      id: fixture.id(),
      attendanceId: aAttendanceId.id,
      userId: fixture.users.b.user,
    });

    const result = await list(fixture.users.b.auth);

    expect(result.invitedBy).toEqual([
      { userId: fixture.users.a.user, displayName: fixture.users.a.name },
      { userId: fixture.users.d.user, displayName: fixture.users.d.name },
      { userId: fixture.users.c.user, displayName: fixture.users.c.name },
    ]);
  });

  it("does not mix records from other concerts, other groups or snapshots", async () => {
    fixture.addMember("d", fixture.groupId, fixture.now + 2);
    fixture.addMember("c", fixture.groupId, fixture.now + 3);
    const mainAttendanceId = fixture.insertNormalAttendance(fixture.id(), "a");
    insertRecord(mainAttendanceId, [{ userId: fixture.users.b.user }]);

    const secondConcertId = insertSecondConcert();
    const secondAttendanceId = fixture.insertNormalAttendance(
      fixture.id(),
      "d",
      secondConcertId,
    );
    insertRecord(secondAttendanceId, [{ userId: fixture.users.b.user }]);

    const otherConcertId = insertOtherConcert();
    const otherAttendanceId = fixture.insertNormalAttendance(
      fixture.id(),
      "c",
      otherConcertId,
      fixture.otherGroupId,
    );
    insertRecord(otherAttendanceId, [{ userId: fixture.users.b.user }]);

    const snapshotAttendanceId = fixture.insertSnapshotAttendance(
      fixture.id(),
      "c",
    );
    insertRecord(snapshotAttendanceId, [{ userId: fixture.users.b.user }]);

    const result = await list(fixture.users.b.auth);

    expect(result.invitedBy).toEqual([
      { userId: fixture.users.a.user, displayName: fixture.users.a.name },
    ]);
    const dItem = result.attendances.find(
      (item) => item.userId === fixture.users.d.user,
    );
    expect(dItem).toMatchObject({ attendanceId: null, record: null });
  });

  it("returns only active members whose users are active", async () => {
    fixture.addMember("c", fixture.groupId, fixture.now + 2);
    fixture.addMember("d", fixture.groupId, fixture.now + 3);
    fixture.sqlite
      .prepare(
        "UPDATE groups_members SET status = 'leaving' WHERE group_id = ? AND user_id = ?",
      )
      .run(fixture.groupId, fixture.users.c.user);
    fixture.sqlite
      .prepare("UPDATE groups_users SET status = 'withdrawing' WHERE id = ?")
      .run(fixture.users.d.user);

    const result = await list(fixture.users.a.auth);

    expect(result.attendances.map((item) => item.userId)).toEqual([
      fixture.users.a.user,
      fixture.users.b.user,
    ]);
  });

  it("rejects unauthenticated users and non-members as the access layer does", async () => {
    await expect(list(null)).rejects.toMatchObject({
      code: "unauthenticated",
    });
    await expect(list(fixture.users.c.auth)).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("rejects missing and other-group concerts as not_found", async () => {
    await expect(
      list(fixture.users.a.auth, fixture.id()),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(
      list(fixture.users.a.auth, insertOtherConcert()),
    ).rejects.toMatchObject({ code: "not_found" });
  });
});
