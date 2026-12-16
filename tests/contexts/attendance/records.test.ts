import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  deleteAttendanceRecord,
  saveAttendanceRecord,
} from "../../../src/contexts/attendance/records.ts";
import { GroupError } from "../../../src/contexts/group/index.ts";
import {
  createAttendanceFixture,
  insertAttendanceRecord,
  insertCompanion,
  insertConcert,
} from "./write-test-utils.ts";
import type { AttendanceFixture } from "./write-test-utils.ts";

const recordTable = "attendance_attendance_records";
const companionTable = "attendance_companions";
const concertDayStartsInJapan = Date.UTC(2027, 0, 9, 15, 0, 0);

let fixture: AttendanceFixture;

beforeEach(() => {
  fixture = createAttendanceFixture();
});

afterEach(() => {
  fixture.close();
});

function options(db = fixture.db) {
  return { db, now: () => fixture.now };
}

function input(overrides: Record<string, unknown> = {}) {
  return { seat: null, comment: null, companions: [], ...overrides };
}

function save(
  attendanceId: string,
  value: unknown,
  authUserId = fixture.users.a.auth,
  groupId = fixture.groupId,
  db = fixture.db,
) {
  return saveAttendanceRecord(
    options(db),
    authUserId,
    groupId,
    attendanceId,
    value,
  );
}

function remove(
  attendanceId: string,
  authUserId = fixture.users.a.auth,
  groupId = fixture.groupId,
) {
  return deleteAttendanceRecord(options(), authUserId, groupId, attendanceId);
}

function companionRows(attendanceId: string) {
  return fixture.sqlite
    .prepare(
      `SELECT user_id AS userId, name FROM attendance_companions
    WHERE attendance_id = ?`,
    )
    .all(attendanceId) as { userId: string | null; name: string | null }[];
}

function recordRow(attendanceId: string) {
  return fixture.sqlite
    .prepare(
      `SELECT seat, comment, hidden_companion_count AS hiddenCompanionCount,
      recorded_at AS recordedAt
    FROM attendance_attendance_records WHERE attendance_id = ?`,
    )
    .get(attendanceId) as
    | {
        seat: string | null;
        comment: string | null;
        hiddenCompanionCount: number;
        recordedAt: number;
      }
    | undefined;
}

function allowRecordOnConcertDay() {
  fixture.setNow(concertDayStartsInJapan);
}

describe("AP-05 / AP-06 attendance record save and delete", () => {
  it("AP-05 saves seat, member and named companions and comment from the concert day", async () => {
    allowRecordOnConcertDay();
    const attendanceId = fixture.insertNormalAttendance();

    const result = await save(
      attendanceId,
      input({
        seat: "アリーナA1",
        comment: "最高の夜だった",
        companions: [{ userId: fixture.users.b.user }, { name: "母" }],
      }),
    );

    expect(result).toEqual({
      seat: "アリーナA1",
      comment: "最高の夜だった",
      hiddenCompanionCount: 0,
      companions: [
        { userId: fixture.users.b.user, displayName: fixture.users.b.name },
        { name: "母" },
      ],
    });
    expect(recordRow(attendanceId)).toEqual({
      seat: "アリーナA1",
      comment: "最高の夜だった",
      hiddenCompanionCount: 0,
      recordedAt: fixture.now,
    });
    expect(companionRows(attendanceId)).toEqual(
      expect.arrayContaining([
        { userId: fixture.users.b.user, name: null },
        { userId: null, name: "母" },
      ]),
    );
    expect(companionRows(attendanceId)).toHaveLength(2);
  });

  it("AP-06 replaces companions, deletes only the record and makes a repeated delete not_found", async () => {
    allowRecordOnConcertDay();
    const attendanceId = fixture.insertNormalAttendance();
    await save(
      attendanceId,
      input({
        seat: "1階",
        companions: [{ userId: fixture.users.b.user }, { name: "母" }],
      }),
    );

    fixture.setNow(concertDayStartsInJapan + 1_000);
    const replaced = await save(
      attendanceId,
      input({
        seat: "2階",
        comment: "書き直し",
        companions: [{ name: "父" }],
      }),
    );

    expect(replaced.companions).toEqual([{ name: "父" }]);
    expect(companionRows(attendanceId)).toEqual([{ userId: null, name: "父" }]);
    expect(recordRow(attendanceId)).toMatchObject({
      seat: "2階",
      comment: "書き直し",
      recordedAt: fixture.now,
    });

    await remove(attendanceId);
    expect(
      fixture.sqlite
        .prepare(
          `SELECT count(*) AS n FROM attendance_attendances WHERE id = ?`,
        )
        .get(attendanceId),
    ).toMatchObject({ n: 1 });
    expect(fixture.count(recordTable)).toBe(0);
    expect(fixture.count(companionTable)).toBe(0);

    await expect(remove(attendanceId)).rejects.toMatchObject({
      code: "not_found",
    });
    expect(
      fixture.sqlite
        .prepare(
          `SELECT count(*) AS n FROM attendance_attendances WHERE id = ?`,
        )
        .get(attendanceId),
    ).toMatchObject({ n: 1 });
    expect(fixture.count(recordTable)).toBe(0);
    expect(fixture.count(companionTable)).toBe(0);
  });
});

describe("AE-03 / AE-04 / AE-05 attendance record rejections", () => {
  it("AE-03 rejects another member's save and delete without changing rows", async () => {
    allowRecordOnConcertDay();
    const attendanceId = fixture.insertNormalAttendance();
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

    await expect(
      save(
        attendanceId,
        input({ seat: "Bが書く", companions: [] }),
        fixture.users.b.auth,
      ),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      remove(attendanceId, fixture.users.b.auth),
    ).rejects.toMatchObject({
      code: "forbidden",
    });

    expect(recordRow(attendanceId)).toMatchObject({
      seat: "Aの座席",
      comment: "Aのひとこと",
    });
    expect(companionRows(attendanceId)).toEqual([
      { userId: null, name: "Aの同行者" },
    ]);
  });

  it("AE-04 rejects companions outside the active members and the actor", async () => {
    allowRecordOnConcertDay();
    fixture.addMember("d");
    fixture.sqlite
      .prepare(
        "UPDATE groups_members SET status = 'leaving' WHERE group_id = ? AND user_id = ?",
      )
      .run(fixture.groupId, fixture.users.d.user);
    const attendanceId = fixture.insertNormalAttendance();
    insertAttendanceRecord(fixture.sqlite, {
      attendanceId,
      seat: "もとの座席",
      comment: "もとのひとこと",
      recordedAt: fixture.now,
    });
    insertCompanion(fixture.sqlite, {
      id: fixture.id(),
      attendanceId,
      name: "もとの同行者",
    });

    for (const companion of [
      { userId: fixture.users.c.user },
      { userId: fixture.users.d.user },
      { userId: fixture.users.a.user },
    ]) {
      await expect(
        save(attendanceId, input({ companions: [companion] })),
      ).rejects.toMatchObject({ code: "invalid_input" });
    }

    expect(recordRow(attendanceId)).toMatchObject({
      seat: "もとの座席",
      comment: "もとのひとこと",
    });
    expect(companionRows(attendanceId)).toEqual([
      { userId: null, name: "もとの同行者" },
    ]);
  });

  it("AE-04 rolls back the whole write when a companion leaves before the guarded batch", async () => {
    allowRecordOnConcertDay();
    fixture.addMember("d");
    const attendanceId = fixture.insertNormalAttendance();
    const originalBatch = fixture.db.batch.bind(fixture.db);
    fixture.db.batch = async (statements) => {
      fixture.sqlite
        .prepare(
          "UPDATE groups_members SET status = 'leaving' WHERE group_id = ? AND user_id = ?",
        )
        .run(fixture.groupId, fixture.users.d.user);
      return originalBatch(statements);
    };

    await expect(
      save(
        attendanceId,
        input({
          seat: "書きかけ",
          companions: [{ userId: fixture.users.d.user }],
        }),
      ),
    ).rejects.toMatchObject({ code: "invalid_input" });

    expect(fixture.count(recordTable)).toBe(0);
    expect(fixture.count(companionTable)).toBe(0);
  });

  it("AE-05 rejects saving before the concert day with the concert not_started error", async () => {
    const attendanceId = fixture.insertNormalAttendance();

    await expect(
      save(
        attendanceId,
        input({
          seat: "まだ書けない",
          companions: [{ userId: fixture.users.b.user }],
        }),
      ),
    ).rejects.toMatchObject({
      code: "invalid_input",
      details: { errors: [{ path: "concert", code: "not_started" }] },
    });

    expect(fixture.count(recordTable)).toBe(0);
    expect(fixture.count(companionTable)).toBe(0);
  });
});

describe("AE-09 invalid inputs", () => {
  it("rejects malformed ids, unknown keys and wrong input shapes without writing", async () => {
    allowRecordOnConcertDay();
    const attendanceId = fixture.insertNormalAttendance();
    const cases: { attendanceId: string; value: unknown }[] = [
      { attendanceId: "not-a-uuid", value: input() },
      { attendanceId, value: input({ unknown: true }) },
      { attendanceId, value: input({ companions: {} }) },
      { attendanceId, value: input({ seat: 1 }) },
      {
        attendanceId,
        value: input({
          companions: [{ userId: fixture.users.b.user, name: "母" }],
        }),
      },
      { attendanceId, value: input({ companions: [{}] }) },
    ];

    for (const testCase of cases) {
      await expect(
        save(testCase.attendanceId, testCase.value),
      ).rejects.toMatchObject({
        code: "invalid_input",
      });
    }

    const secretSeat = "secret-seat";
    const rejection = await save(
      attendanceId,
      input({ seat: secretSeat, companions: [{}] }),
    ).catch((error: unknown) => error);
    if (!(rejection instanceof GroupError))
      throw new Error("GroupError expected");
    expect(rejection.code).toBe("invalid_input");
    expect(rejection.message).not.toContain(secretSeat);
    expect(JSON.stringify(rejection.details)).not.toContain(secretSeat);
    expect(fixture.count(recordTable)).toBe(0);
    expect(fixture.count(companionTable)).toBe(0);
  });
});

describe("AB-01 / AB-02 / AB-03 / AB-07 attendance record boundaries", () => {
  it("AB-01 accepts the exact code point limits", async () => {
    allowRecordOnConcertDay();
    const boundedCases = [
      input({
        seat: "🙂".repeat(100),
        comment: "𐍈".repeat(1000),
        companions: [{ name: "🙂".repeat(50) }],
      }),
      input({
        companions: Array.from({ length: 20 }, (_, index) => ({
          name: `Person ${index}`,
        })),
      }),
    ];

    for (const value of boundedCases) {
      const attendanceId = fixture.insertNormalAttendance();
      const result = await save(attendanceId, value);
      expect(result.seat).toBe((value as { seat: string | null }).seat);
      expect(result.comment).toBe(
        (value as { comment: string | null }).comment,
      );
      expect(result.companions).toHaveLength(
        (value as { companions: unknown[] }).companions.length,
      );
      fixture.sqlite
        .prepare("DELETE FROM attendance_attendances WHERE id = ?")
        .run(attendanceId);
    }
  });

  it("AB-01 rejects values one code point or one companion over the limits", async () => {
    allowRecordOnConcertDay();
    const attendanceId = fixture.insertNormalAttendance();
    const invalidCases = [
      input({ seat: "🙂".repeat(101) }),
      input({ comment: "𐍈".repeat(1001) }),
      input({ companions: [{ name: "🙂".repeat(51) }] }),
      input({
        companions: Array.from({ length: 21 }, (_, index) => ({
          name: `Person ${index}`,
        })),
      }),
    ];

    for (const value of invalidCases) {
      await expect(save(attendanceId, value)).rejects.toMatchObject({
        code: "invalid_input",
      });
    }
    expect(fixture.count(recordTable)).toBe(0);
    expect(fixture.count(companionTable)).toBe(0);
  });

  it("AB-02 stores empty seat and comment as null and rejects an empty companion name", async () => {
    allowRecordOnConcertDay();
    const attendanceId = fixture.insertNormalAttendance();
    const result = await save(
      attendanceId,
      input({
        seat: "",
        comment: "",
        companions: [{ name: "  母  " }],
      }),
    );

    expect(result).toMatchObject({
      seat: null,
      comment: null,
      companions: [{ name: "母" }],
    });
    expect(recordRow(attendanceId)).toMatchObject({
      seat: null,
      comment: null,
    });
    expect(companionRows(attendanceId)).toEqual([{ userId: null, name: "母" }]);

    await remove(attendanceId);
    for (const name of ["", "   "]) {
      await expect(
        save(attendanceId, input({ companions: [{ name }] })),
      ).rejects.toMatchObject({ code: "invalid_input" });
    }
    expect(fixture.count(recordTable)).toBe(0);
    expect(fixture.count(companionTable)).toBe(0);
  });

  it("AB-03 deduplicates members and trimmed names before applying the twenty-companion limit", async () => {
    allowRecordOnConcertDay();
    const attendanceId = fixture.insertNormalAttendance();
    const result = await save(
      attendanceId,
      input({
        companions: [
          { userId: fixture.users.b.user },
          { userId: fixture.users.b.user },
          { name: "  母  " },
          { name: "母" },
        ],
      }),
    );

    expect(result.companions).toEqual([
      { userId: fixture.users.b.user, displayName: fixture.users.b.name },
      { name: "母" },
    ]);
    expect(companionRows(attendanceId)).toHaveLength(2);

    const twentyUniqueCompanions = [
      { userId: fixture.users.b.user },
      { userId: fixture.users.b.user },
      ...Array.from({ length: 19 }, (_, index) => ({
        name: `Person ${index}`,
      })),
    ];
    expect(twentyUniqueCompanions).toHaveLength(21);
    const replaced = await save(
      attendanceId,
      input({ companions: twentyUniqueCompanions }),
    );
    expect(replaced.companions).toHaveLength(20);
    expect(companionRows(attendanceId)).toHaveLength(20);
  });

  it("AB-07 keeps hiddenCompanionCount when companions are replaced", async () => {
    allowRecordOnConcertDay();
    const attendanceId = fixture.insertNormalAttendance();
    insertAttendanceRecord(fixture.sqlite, {
      attendanceId,
      hiddenCompanionCount: 2,
      recordedAt: fixture.now - 1,
    });

    const result = await save(attendanceId, input({ companions: [] }));

    expect(result.hiddenCompanionCount).toBe(2);
    expect(result.companions).toEqual([]);
    expect(recordRow(attendanceId)).toMatchObject({
      hiddenCompanionCount: 2,
      recordedAt: fixture.now,
    });
    expect(fixture.count(companionTable)).toBe(0);
  });
});

describe("attendance classification", () => {
  it("returns not_found for missing, other-group and snapshot attendances", async () => {
    allowRecordOnConcertDay();
    const missingId = fixture.id();
    await expect(save(missingId, input())).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(remove(missingId)).rejects.toMatchObject({
      code: "not_found",
    });

    const otherConcertId = fixture.id();
    insertConcert(fixture.sqlite, {
      id: otherConcertId,
      groupId: fixture.otherGroupId,
      venueId: fixture.otherVenueId,
      date: "2027-01-10",
    });
    const otherAttendanceId = fixture.insertNormalAttendance(
      fixture.id(),
      "c",
      otherConcertId,
      fixture.otherGroupId,
    );
    insertAttendanceRecord(fixture.sqlite, { attendanceId: otherAttendanceId });
    await expect(save(otherAttendanceId, input())).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(remove(otherAttendanceId)).rejects.toMatchObject({
      code: "not_found",
    });

    const snapshotAttendanceId = fixture.insertSnapshotAttendance();
    insertAttendanceRecord(fixture.sqlite, {
      attendanceId: snapshotAttendanceId,
    });
    await expect(save(snapshotAttendanceId, input())).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(remove(snapshotAttendanceId)).rejects.toMatchObject({
      code: "not_found",
    });
  });
});
