import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { attendanceAttendancesModule } from "../../../src/contexts/attendance/attendances.ts";
import type {
  GroupDatabase,
  GroupStatement,
} from "../../../src/contexts/group/index.ts";
import {
  createAttendanceFixture,
  insertCompanion,
  insertAttendanceRecord,
  insertConcert,
  insertConcertSnapshot,
  insertAttendance,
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

function service(database: GroupDatabase = fixture.db) {
  return attendanceAttendancesModule({ db: database, now: () => fixture.now });
}

async function expectCode(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toMatchObject({ code });
}

function attendanceRows() {
  return fixture.sqlite
    .prepare(
      `SELECT id, user_id AS userId, group_id AS groupId, concert_id AS concertId
    FROM attendance_attendances ORDER BY id`,
    )
    .all();
}

function insertSecondConcert(
  group = fixture.groupId,
  venue = fixture.secondVenueId,
) {
  const concertId = fixture.id();
  insertConcert(fixture.sqlite, {
    id: concertId,
    groupId: group,
    venueId: venue,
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

describe("createAttendance", () => {
  it("AP-01 creates one attendance and returns createdAt as Japan-time ISO 8601", async () => {
    const attendanceId = fixture.id();
    const created = await service().createAttendance(
      auth("a"),
      fixture.groupId,
      fixture.concertId,
      { id: attendanceId },
    );

    expect(created.created).toBe(true);
    expect(created.attendance).toEqual({
      id: attendanceId,
      userId: fixture.users.a.user,
      groupId: fixture.groupId,
      concertId: fixture.concertId,
      createdAt: "2027-01-01T09:00:00.000+09:00",
    });
    expect(attendanceRows()).toEqual([
      expect.objectContaining({
        id: attendanceId,
        userId: fixture.users.a.user,
        groupId: fixture.groupId,
        concertId: fixture.concertId,
      }),
    ]);
  });

  it("AP-03 returns the same attendance for a repeated request and rejects a second ID for the same concert", async () => {
    const attendanceId = fixture.id();
    const attendanceService = service();
    const created = await attendanceService.createAttendance(
      auth("a"),
      fixture.groupId,
      fixture.concertId,
      { id: attendanceId },
    );
    fixture.setNow(fixture.now + 60_000);

    for (let repeat = 0; repeat < 3; repeat += 1) {
      const repeated = await attendanceService.createAttendance(
        auth("a"),
        fixture.groupId,
        fixture.concertId,
        { id: attendanceId },
      );
      expect(repeated.created).toBe(false);
      expect(repeated.attendance).toEqual(created.attendance);
    }
    expect(fixture.count("attendance_attendances")).toBe(1);

    const secondId = fixture.id();
    await expect(
      attendanceService.createAttendance(
        auth("a"),
        fixture.groupId,
        fixture.concertId,
        { id: secondId },
      ),
    ).rejects.toMatchObject({
      code: "already_exists",
      details: { existingId: attendanceId },
    });
    expect(fixture.count("attendance_attendances")).toBe(1);
  });

  it("AE-02 rejects the same ID with a different concert, creator or group without adding a row", async () => {
    const attendanceId = fixture.id();
    const attendanceService = service();
    await attendanceService.createAttendance(
      auth("a"),
      fixture.groupId,
      fixture.concertId,
      { id: attendanceId },
    );
    const secondConcertId = insertSecondConcert();

    await expect(
      attendanceService.createAttendance(
        auth("a"),
        fixture.groupId,
        secondConcertId,
        { id: attendanceId },
      ),
    ).rejects.toMatchObject({ code: "id_conflict" });
    await expect(
      attendanceService.createAttendance(
        auth("b"),
        fixture.groupId,
        fixture.concertId,
        { id: attendanceId },
      ),
    ).rejects.toMatchObject({ code: "id_conflict" });

    fixture.addMember("a", fixture.otherGroupId);
    const otherConcertId = insertOtherConcert();
    await expect(
      attendanceService.createAttendance(
        auth("a"),
        fixture.otherGroupId,
        otherConcertId,
        { id: attendanceId },
      ),
    ).rejects.toMatchObject({ code: "id_conflict" });
    expect(fixture.count("attendance_attendances")).toBe(1);
  });

  it("AE-01 rejects unauthenticated users and non-members before writing", async () => {
    const attendanceService = service();
    await expectCode(
      attendanceService.createAttendance(
        null,
        fixture.groupId,
        fixture.concertId,
        { id: fixture.id() },
      ),
      "unauthenticated",
    );
    await expectCode(
      attendanceService.createAttendance(
        auth("c"),
        fixture.groupId,
        fixture.concertId,
        { id: fixture.id() },
      ),
      "not_found",
    );
    expect(fixture.count("attendance_attendances")).toBe(0);
  });

  it("AE-01 and the concert rule reject missing and other-group concerts as not_found", async () => {
    const attendanceService = service();
    await expectCode(
      attendanceService.createAttendance(
        auth("a"),
        fixture.groupId,
        fixture.id(),
        { id: fixture.id() },
      ),
      "not_found",
    );
    const otherConcertId = insertOtherConcert();
    await expectCode(
      attendanceService.createAttendance(
        auth("a"),
        fixture.groupId,
        otherConcertId,
        { id: fixture.id() },
      ),
      "not_found",
    );
    expect(fixture.count("attendance_attendances")).toBe(0);
  });

  it("AE-09 rejects malformed creation input before writing", async () => {
    const attendanceService = service();
    for (const input of [
      null,
      [],
      {},
      { id: "not-a-uuid-v7" },
      { id: 1 },
      { id: fixture.id(), unknown: true },
    ]) {
      await expect(
        attendanceService.createAttendance(
          auth("a"),
          fixture.groupId,
          fixture.concertId,
          input,
        ),
      ).rejects.toMatchObject({ code: "invalid_input" });
    }
    expect(fixture.count("attendance_attendances")).toBe(0);
  });

  it("puts membership and concert guards at the start of the creation batch", async () => {
    const sql: string[] = [];
    const trackingDb: GroupDatabase = {
      prepare: (sqlText) => fixture.db.prepare(sqlText),
      batch: async <T>(statements: GroupStatement[]) => {
        sql.push(
          ...statements.map(
            (statement) => (statement as { sql?: string }).sql ?? "",
          ),
        );
        return fixture.db.batch<T>(statements);
      },
    };

    await service(trackingDb).createAttendance(
      auth("a"),
      fixture.groupId,
      fixture.concertId,
      { id: fixture.id() },
    );
    expect(sql[0]).toContain("INSERT INTO write_guards");
    expect(sql[0]).toContain("groups_members");
    expect(sql[1]).toContain("INSERT INTO write_guards");
    expect(sql[1]).toContain("catalog_concerts");
    expect(fixture.count("write_guards")).toBe(0);
  });

  it("maps creation guard failures by rereading membership, group state and concert", async () => {
    const attendanceService = service();
    const originalBatch = fixture.db.batch.bind(fixture.db);
    let failure: "membership" | "group" | "concert" = "membership";
    fixture.db.batch = async <T>(): Promise<{ results: T[] }[]> => {
      if (failure === "membership") {
        fixture.sqlite
          .prepare(
            "DELETE FROM groups_members WHERE group_id = ? AND user_id = ?",
          )
          .run(fixture.groupId, fixture.users.a.user);
      } else if (failure === "group") {
        fixture.sqlite
          .prepare(
            "UPDATE groups_groups SET status = 'disbanding' WHERE id = ?",
          )
          .run(fixture.groupId);
      } else {
        fixture.sqlite
          .prepare("DELETE FROM catalog_concerts WHERE id = ?")
          .run(fixture.concertId);
      }
      throw new Error("CHECK constraint failed: write_guard");
    };
    try {
      await expectCode(
        attendanceService.createAttendance(
          auth("a"),
          fixture.groupId,
          fixture.concertId,
          { id: fixture.id() },
        ),
        "not_found",
      );

      fixture.sqlite
        .prepare(
          "INSERT INTO groups_members (group_id, user_id, joined_at, status) VALUES (?, ?, ?, 'active')",
        )
        .run(fixture.groupId, fixture.users.a.user, fixture.now);
      failure = "group";
      await expectCode(
        attendanceService.createAttendance(
          auth("a"),
          fixture.groupId,
          fixture.concertId,
          { id: fixture.id() },
        ),
        "group_closing",
      );

      fixture.sqlite
        .prepare("UPDATE groups_groups SET status = 'active' WHERE id = ?")
        .run(fixture.groupId);
      failure = "concert";
      await expectCode(
        attendanceService.createAttendance(
          auth("a"),
          fixture.groupId,
          fixture.concertId,
          { id: fixture.id() },
        ),
        "not_found",
      );
    } finally {
      fixture.db.batch = originalBatch;
    }
    expect(fixture.count("attendance_attendances")).toBe(0);
  });

  it("maps a foreign-key rejection caused by concert deletion to not_found", async () => {
    const originalBatch = fixture.db.batch.bind(fixture.db);
    fixture.db.batch = async <T>(): Promise<{ results: T[] }[]> => {
      fixture.sqlite
        .prepare("DELETE FROM catalog_concerts WHERE id = ?")
        .run(fixture.concertId);
      throw new Error("FOREIGN KEY constraint failed");
    };
    try {
      await expectCode(
        service().createAttendance(
          auth("a"),
          fixture.groupId,
          fixture.concertId,
          { id: fixture.id() },
        ),
        "not_found",
      );
    } finally {
      fixture.db.batch = originalBatch;
    }
    expect(fixture.count("attendance_attendances")).toBe(0);
  });
});

describe("cancelAttendance", () => {
  it("AP-04 cancels an attendance with a record and cascades record, companions and snapshot", async () => {
    const attendanceId = fixture.insertNormalAttendance(fixture.id(), "a");
    insertAttendanceRecord(fixture.sqlite, {
      attendanceId,
      seat: "A-1",
      comment: "memo",
    });
    insertCompanion(fixture.sqlite, {
      id: fixture.id(),
      attendanceId,
      userId: fixture.users.b.user,
    });
    insertConcertSnapshot(fixture.sqlite, {
      attendanceId,
      title: "Snapshot Live",
      date: "2027-01-10",
      venueName: "Hall",
      artistNames: ["First Act"],
      artistNameKeys: ["firstact"],
      setlist: [],
    });

    await expect(
      service().cancelAttendance(auth("a"), fixture.groupId, attendanceId),
    ).resolves.toBeUndefined();
    expect(
      fixture.sqlite
        .prepare(
          "SELECT count(*) AS n FROM attendance_attendances WHERE id = ?",
        )
        .get(attendanceId),
    ).toMatchObject({ n: 0 });
    expect(
      fixture.sqlite
        .prepare(
          "SELECT count(*) AS n FROM attendance_attendance_records WHERE attendance_id = ?",
        )
        .get(attendanceId),
    ).toMatchObject({ n: 0 });
    expect(
      fixture.sqlite
        .prepare(
          "SELECT count(*) AS n FROM attendance_companions WHERE attendance_id = ?",
        )
        .get(attendanceId),
    ).toMatchObject({ n: 0 });
    expect(
      fixture.sqlite
        .prepare(
          "SELECT count(*) AS n FROM attendance_concert_snapshots WHERE attendance_id = ?",
        )
        .get(attendanceId),
    ).toMatchObject({ n: 0 });
    await expectCode(
      service().cancelAttendance(auth("a"), fixture.groupId, attendanceId),
      "not_found",
    );
  });

  it("AP-04 cancels a recordless attendance and repeating the cancel is not_found without new effects", async () => {
    const attendanceId = fixture.insertNormalAttendance(fixture.id(), "a");
    await expect(
      service().cancelAttendance(auth("a"), fixture.groupId, attendanceId),
    ).resolves.toBeUndefined();
    expect(fixture.count("attendance_attendances")).toBe(0);

    await expectCode(
      service().cancelAttendance(auth("a"), fixture.groupId, attendanceId),
      "not_found",
    );
    expect(fixture.count("attendance_attendances")).toBe(0);
    expect(fixture.count("attendance_attendance_records")).toBe(0);
    expect(fixture.count("attendance_companions")).toBe(0);
  });

  it("AE-03 forbids another member from cancelling and leaves every row unchanged", async () => {
    const attendanceId = fixture.insertNormalAttendance(fixture.id(), "a");
    insertAttendanceRecord(fixture.sqlite, { attendanceId, seat: "A-1" });
    insertCompanion(fixture.sqlite, {
      id: fixture.id(),
      attendanceId,
      userId: fixture.users.b.user,
    });

    await expectCode(
      service().cancelAttendance(auth("b"), fixture.groupId, attendanceId),
      "forbidden",
    );
    expect(fixture.count("attendance_attendances")).toBe(1);
    expect(fixture.count("attendance_attendance_records")).toBe(1);
    expect(fixture.count("attendance_companions")).toBe(1);
  });

  it("AE-01 rejects unauthenticated users and non-members before cancellation", async () => {
    const attendanceId = fixture.insertNormalAttendance(fixture.id(), "a");
    const attendanceService = service();
    await expectCode(
      attendanceService.cancelAttendance(null, fixture.groupId, attendanceId),
      "unauthenticated",
    );
    await expectCode(
      attendanceService.cancelAttendance(
        auth("c"),
        fixture.groupId,
        attendanceId,
      ),
      "not_found",
    );
    expect(fixture.count("attendance_attendances")).toBe(1);
  });

  it("rejects creation and cancellation while the group is closing", async () => {
    const attendanceId = fixture.insertNormalAttendance(fixture.id(), "a");
    fixture.sqlite
      .prepare("UPDATE groups_groups SET status = 'disbanding' WHERE id = ?")
      .run(fixture.groupId);
    const attendanceService = service();

    await expectCode(
      attendanceService.createAttendance(
        auth("a"),
        fixture.groupId,
        fixture.concertId,
        { id: fixture.id() },
      ),
      "group_closing",
    );
    await expectCode(
      attendanceService.cancelAttendance(
        auth("a"),
        fixture.groupId,
        attendanceId,
      ),
      "group_closing",
    );
    expect(fixture.count("attendance_attendances")).toBe(1);
  });

  it("returns not_found for missing, other-group and snapshot attendances", async () => {
    const attendanceService = service();
    await expectCode(
      attendanceService.cancelAttendance(
        auth("a"),
        fixture.groupId,
        fixture.id(),
      ),
      "not_found",
    );

    const otherAttendanceId = fixture.id();
    const otherConcertId = insertOtherConcert();
    insertAttendance(fixture.sqlite, {
      id: otherAttendanceId,
      userId: fixture.users.c.user,
      groupId: fixture.otherGroupId,
      concertId: otherConcertId,
    });
    await expectCode(
      attendanceService.cancelAttendance(
        auth("a"),
        fixture.groupId,
        otherAttendanceId,
      ),
      "not_found",
    );

    const snapshotId = fixture.insertSnapshotAttendance(fixture.id(), "a");
    await expectCode(
      attendanceService.cancelAttendance(
        auth("a"),
        fixture.groupId,
        snapshotId,
      ),
      "not_found",
    );
    expect(fixture.count("attendance_attendances")).toBe(2);
  });

  it("puts membership and ownership guards before deletion and maps a deletion race to not_found", async () => {
    const attendanceId = fixture.insertNormalAttendance(fixture.id(), "a");
    const sql: string[] = [];
    const racingDb: GroupDatabase = {
      prepare: (sqlText) => fixture.db.prepare(sqlText),
      batch: async <T>(statements: GroupStatement[]) => {
        sql.push(
          ...statements.map(
            (statement) => (statement as { sql?: string }).sql ?? "",
          ),
        );
        fixture.sqlite
          .prepare("DELETE FROM attendance_attendances WHERE id = ?")
          .run(attendanceId);
        return fixture.db.batch<T>(statements);
      },
    };

    await expectCode(
      service(racingDb).cancelAttendance(
        auth("a"),
        fixture.groupId,
        attendanceId,
      ),
      "not_found",
    );
    expect(sql[0]).toContain("INSERT INTO write_guards");
    expect(sql[0]).toContain("groups_members");
    expect(sql[1]).toContain("INSERT INTO write_guards");
    expect(sql[1]).toContain("attendance_attendances");
    expect(fixture.count("attendance_attendances")).toBe(0);
    expect(fixture.count("write_guards")).toBe(0);
  });
});
