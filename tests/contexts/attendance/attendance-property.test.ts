import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { catalogService } from "../../../src/contexts/catalog/index.ts";
import {
  attendanceAttendancesModule,
  countAttendancesByConcert,
  deleteAttendanceRecord,
  listConcertAttendances,
  saveAttendanceRecord,
} from "../../../src/contexts/attendance/index.ts";
import type { GroupStatement } from "../../../src/contexts/group/index.ts";
import { countTicketApplicationsByConcert } from "../../../src/contexts/ticket/index.ts";
import {
  createAttendanceFixture,
  insertAttendanceRecord,
  insertCompanion,
  insertConcert,
} from "./write-test-utils.ts";
import type { AttendanceFixture } from "./write-test-utils.ts";

const concertDayStartsAt = Date.UTC(2027, 0, 9, 15);

type BatchKind = "createAttendance" | "deleteConcert" | "other";
type ControlledBatch = { kind: BatchKind; release: () => void };

function controlBatches(fixture: AttendanceFixture) {
  const entries: ControlledBatch[] = [];
  const originalBatch = fixture.db.batch.bind(fixture.db);
  let notifyTwo: () => void = () => undefined;
  const twoBatches = new Promise<void>((resolve) => {
    notifyTwo = resolve;
  });
  fixture.db.batch = async <T,>(statements: GroupStatement[]) => {
    const sql = statements.map((statement) => (statement as { sql?: string }).sql ?? "");
    const kind: BatchKind = sql.some((text) => text.includes("INSERT INTO attendance_attendances"))
      ? "createAttendance"
      : sql.some((text) => text.includes("DELETE FROM catalog_concerts"))
        ? "deleteConcert"
        : "other";
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    entries.push({ kind, release });
    if (entries.length === 2) notifyTwo();
    await gate;
    return originalBatch<T>(statements);
  };
  return {
    twoBatches,
    release(kind: BatchKind, occurrence = 0) {
      const entry = entries.filter((controlled) => controlled.kind === kind)[occurrence];
      if (entry === undefined) throw new Error(`${kind} batch missing`);
      entry.release();
    },
    restore() {
      fixture.db.batch = originalBatch;
    },
  };
}

async function settled<T>(promise: Promise<T>) {
  return promise.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
}

function attendances(fixture: AttendanceFixture) {
  return attendanceAttendancesModule({ db: fixture.db, now: () => fixture.now });
}

function catalog(fixture: AttendanceFixture) {
  return catalogService({
    db: fixture.db,
    now: () => fixture.now,
    countTicketApplications: (groupId, concertId) => countTicketApplicationsByConcert(fixture.db, groupId, concertId),
    countAttendances: (groupId, concertId) => countAttendancesByConcert(fixture.db, groupId, concertId),
  });
}

function save(fixture: AttendanceFixture, user: "a" | "b" | "d", attendanceId: string, input: unknown) {
  return saveAttendanceRecord(
    { db: fixture.db, now: () => fixture.now },
    fixture.users[user].auth,
    fixture.groupId,
    attendanceId,
    input,
  );
}

function countRows(fixture: AttendanceFixture, table: string, where = "1 = 1", ...values: (string | number | null)[]) {
  return Number(fixture.sqlite.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${where}`).get(...values)?.n);
}

function tableSnapshot(fixture: AttendanceFixture) {
  const rows = (table: string) => fixture.sqlite.prepare(`SELECT * FROM ${table} ORDER BY 1`).all();
  return JSON.stringify({
    attendances: rows("attendance_attendances"),
    records: rows("attendance_attendance_records"),
    companions: fixture.sqlite.prepare(`SELECT attendance_id, user_id, name FROM attendance_companions ORDER BY attendance_id, user_id, name`).all(),
    snapshots: rows("attendance_concert_snapshots"),
  });
}

describe("AF attendance properties", () => {
  it("AF-01/AF-04 keeps one row for concurrent identical creates and makes only the first one created", async () => {
    await fc.assert(fc.asyncProperty(
      fc.boolean(),
      fc.integer({ min: 1, max: 4 }),
      async (releaseSecondFirst, extraReplays) => {
        const fixture = createAttendanceFixture();
        try {
          const controller = controlBatches(fixture);
          const service = attendances(fixture);
          const input = { id: fixture.id() };
          const first = settled(service.createAttendance(fixture.users.a.auth, fixture.groupId, fixture.concertId, input));
          const second = settled(service.createAttendance(fixture.users.a.auth, fixture.groupId, fixture.concertId, input));
          await controller.twoBatches;
          const firstOccurrence = releaseSecondFirst ? 1 : 0;
          controller.release("createAttendance", firstOccurrence);
          await Promise.resolve();
          controller.release("createAttendance", 1 - firstOccurrence);
          const results = await Promise.all([first, second]);
          controller.restore();

          expect(results.every((result) => result.ok)).toBe(true);
          const createdCount = results.filter((result) => result.ok && result.value.created).length;
          expect(createdCount).toBe(1);
          const bodies = results.map((result) => result.ok ? result.value.attendance : null);
          expect(bodies[0]).toEqual(bodies[1]);
          expect(countRows(fixture, "attendance_attendances", "user_id = ? AND concert_id = ?", fixture.users.a.user, fixture.concertId)).toBe(1);

          const before = tableSnapshot(fixture);
          for (let index = 0; index < extraReplays; index += 1) {
            const replay = await service.createAttendance(fixture.users.a.auth, fixture.groupId, fixture.concertId, input);
            expect(replay.created).toBe(false);
            expect(replay.attendance).toEqual(bodies[0]);
          }
          expect(tableSnapshot(fixture)).toBe(before);
        } finally {
          fixture.close();
        }
      },
    ), { numRuns: 10 });
  });

  it("AF-01 rejects conflicting ids and duplicate user/concert creates according to their actual difference", async () => {
    await fc.assert(fc.asyncProperty(
      fc.array(fc.record({
        idChoice: fc.constantFrom("same", "new"),
        concertChoice: fc.constantFrom("same", "other"),
        user: fc.constantFrom("a", "b"),
      }), { minLength: 2, maxLength: 6 }),
      async (attempts) => {
        const fixture = createAttendanceFixture();
        try {
          const service = attendances(fixture);
          const otherConcertId = fixture.id();
          insertConcert(fixture.sqlite, {
            id: otherConcertId,
            groupId: fixture.groupId,
            venueId: fixture.secondVenueId,
            title: "Other concert",
            date: "2027-01-11",
          });
          const firstId = fixture.id();
          const first = await service.createAttendance(fixture.users.a.auth, fixture.groupId, fixture.concertId, { id: firstId });
          expect(first.created).toBe(true);
          const rows = new Map<string, { id: string; userId: string; concertId: string }>([
            [`${fixture.users.a.user}:${fixture.concertId}`, { id: firstId, userId: fixture.users.a.user, concertId: fixture.concertId }],
          ]);
          const ids = new Map([[firstId, { userId: fixture.users.a.user, concertId: fixture.concertId }]]);

          for (const attempt of attempts) {
            const concertId = attempt.concertChoice === "same" ? fixture.concertId : otherConcertId;
            const userId = fixture.users[attempt.user].user;
            const id = attempt.idChoice === "same" ? firstId : fixture.id();
            const existingIdRow = ids.get(id);
            const existingUserConcert = rows.get(`${userId}:${concertId}`);
            const outcome = await settled(service.createAttendance(fixture.users[attempt.user].auth, fixture.groupId, concertId, { id }));

            if (existingIdRow !== undefined && (existingIdRow.userId !== userId || existingIdRow.concertId !== concertId)) {
              expect(outcome.ok).toBe(false);
              if (!outcome.ok) expect(outcome.error).toMatchObject({ code: "id_conflict" });
            } else if (existingIdRow !== undefined) {
              expect(outcome.ok).toBe(true);
              if (outcome.ok) expect(outcome.value.created).toBe(false);
            } else if (existingUserConcert !== undefined) {
              expect(outcome.ok).toBe(false);
              if (!outcome.ok) {
                expect(outcome.error).toMatchObject({ code: "already_exists", details: { existingId: existingUserConcert.id } });
              }
            } else {
              expect(outcome.ok).toBe(true);
              if (outcome.ok) expect(outcome.value.created).toBe(true);
              rows.set(`${userId}:${concertId}`, { id, userId, concertId });
              ids.set(id, { userId, concertId });
            }

            const dbRows = fixture.sqlite.prepare(`SELECT user_id AS userId, concert_id AS concertId, count(*) AS count
              FROM attendance_attendances GROUP BY user_id, concert_id`).all() as { count: number }[];
            expect(dbRows.every((row) => row.count === 1)).toBe(true);
            expect(countRows(fixture, "attendance_attendances")).toBe(rows.size);
          }
        } finally {
          fixture.close();
        }
      },
    ), { numRuns: 12 });
  });

  it("AF-02 never leaves a normal attendance after its concert disappears in either batch order", async () => {
    await fc.assert(fc.asyncProperty(
      fc.constantFrom("createAttendance", "deleteConcert"),
      fc.integer({ min: 0, max: 2 }),
      async (first, extraCreates) => {
        const fixture = createAttendanceFixture();
        try {
          const controller = controlBatches(fixture);
          const service = attendances(fixture);
          const input = { id: fixture.id() };
          const creation = settled(service.createAttendance(fixture.users.a.auth, fixture.groupId, fixture.concertId, input));
          const deletion = settled(catalog(fixture).deleteConcert(fixture.users.a.auth, fixture.groupId, fixture.concertId));
          await controller.twoBatches;
          controller.release(first);
          await Promise.resolve();
          controller.release(first === "createAttendance" ? "deleteConcert" : "createAttendance");
          const [created, deleted] = await Promise.all([creation, deletion]);
          controller.restore();

          const concertCount = countRows(fixture, "catalog_concerts", "id = ?", fixture.concertId);
          const attendanceCount = countRows(fixture, "attendance_attendances", "concert_id = ?", fixture.concertId);
          expect(!(concertCount === 0 && attendanceCount > 0)).toBe(true);
          if (first === "createAttendance") {
            expect(created.ok).toBe(true);
            expect(deleted.ok).toBe(false);
            if (!deleted.ok) {
              expect(deleted.error).toMatchObject({
                code: "in_use",
                details: { blockers: { ticketApplications: 0, setlistItems: 0, attendances: 1 } },
              });
            }
            expect(concertCount).toBe(1);
            expect(attendanceCount).toBe(1);
          } else {
            expect(deleted.ok).toBe(true);
            expect(created.ok).toBe(false);
            if (!created.ok) expect(created.error).toMatchObject({ code: "not_found" });
            expect(concertCount).toBe(0);
            expect(attendanceCount).toBe(0);
          }

          const before = tableSnapshot(fixture);
          for (let index = 0; index < extraCreates; index += 1) {
            const retry = await settled(service.createAttendance(fixture.users.a.auth, fixture.groupId, fixture.concertId, { id: fixture.id() }));
            if (first === "createAttendance") {
              expect(retry.ok).toBe(false);
              if (!retry.ok) expect(retry.error).toMatchObject({ code: "already_exists" });
            } else {
              expect(retry.ok).toBe(false);
              if (!retry.ok) expect(retry.error).toMatchObject({ code: "not_found" });
            }
          }
          expect(tableSnapshot(fixture)).toBe(before);
        } finally {
          fixture.close();
        }
      },
    ), { numRuns: 8 });
  });

  it("AF-03 shows invitedBy only while the caller is a companion and has no attendance", async () => {
    type Operation = "removeB" | "addB" | "createB" | "cancelB";
    await fc.assert(fc.asyncProperty(
      fc.array(fc.constantFrom<Operation>("removeB", "addB", "createB", "cancelB"), { minLength: 1, maxLength: 7 }),
      fc.boolean(),
      async (operations, includeD) => {
        const fixture = createAttendanceFixture();
        try {
          fixture.setNow(concertDayStartsAt);
          fixture.addMember("d");
          const service = attendances(fixture);
          const writerAttendance = fixture.insertNormalAttendance();
          let companionB = true;
          let bHasAttendance = false;
          let bAttendanceId = "";
          const companionsFor = () => [
            ...(companionB ? [{ userId: fixture.users.b.user }] : []),
            ...(includeD ? [{ userId: fixture.users.d.user }] : []),
            { name: "母" },
          ];
          await save(fixture, "a", writerAttendance, { seat: null, comment: null, companions: companionsFor() });

          for (const operation of operations) {
            if (operation === "removeB" || operation === "addB") {
              companionB = operation === "addB";
              await save(fixture, "a", writerAttendance, { seat: null, comment: null, companions: companionsFor() });
            } else if (operation === "createB" && !bHasAttendance) {
              bAttendanceId = fixture.id();
              await service.createAttendance(fixture.users.b.auth, fixture.groupId, fixture.concertId, { id: bAttendanceId });
              bHasAttendance = true;
            } else if (operation === "cancelB" && bHasAttendance) {
              await service.cancelAttendance(fixture.users.b.auth, fixture.groupId, bAttendanceId);
              bHasAttendance = false;
            }

            const list = await listConcertAttendances(
              { db: fixture.db, now: () => fixture.now },
              fixture.users.b.auth,
              fixture.groupId,
              fixture.concertId,
            );
            const expected = companionB && !bHasAttendance
              ? [{ userId: fixture.users.a.user, displayName: fixture.users.a.name }]
              : [];
            expect(list.invitedBy).toEqual(expected);
          }
        } finally {
          fixture.close();
        }
      },
    ), { numRuns: 16 });
  });

  it("AF-05 saving the same record twice leaves the same record, companions and hidden count", async () => {
    const companionArbitrary = fc.array(fc.oneof(
      fc.constant({ userId: "b" }),
      fc.constant({ userId: "d" }),
      fc.constant({ name: "母" }),
      fc.constant({ name: "父" }),
      fc.constant({ name: " 母 " }),
    ), { maxLength: 7 });
    await fc.assert(fc.asyncProperty(
      fc.string({ maxLength: 12 }),
      fc.string({ maxLength: 20 }),
      companionArbitrary,
      fc.integer({ min: 0, max: 4 }),
      async (seat, comment, rawCompanions, hiddenCompanionCount) => {
        const fixture = createAttendanceFixture();
        try {
          fixture.setNow(concertDayStartsAt);
          fixture.addMember("d");
          const attendanceId = fixture.insertNormalAttendance();
          insertAttendanceRecord(fixture.sqlite, { attendanceId, hiddenCompanionCount });
          const companions = rawCompanions.map((companion) => "userId" in companion
            ? { userId: fixture.users[companion.userId as "b" | "d"].user }
            : companion);
          const input = { seat, comment, companions };

          const first = await save(fixture, "a", attendanceId, input);
          const afterFirst = tableSnapshot(fixture);
          const second = await save(fixture, "a", attendanceId, input);
          const afterSecond = tableSnapshot(fixture);
          expect(second).toEqual(first);
          expect(afterSecond).toBe(afterFirst);
          expect(second.hiddenCompanionCount).toBe(hiddenCompanionCount);

          const expectedUsers = new Set<string>();
          const expectedNames = new Set<string>();
          const expectedCompanions: unknown[] = [];
          for (const companion of companions) {
            if ("userId" in companion) {
              if (expectedUsers.has(companion.userId)) continue;
              expectedUsers.add(companion.userId);
              expectedCompanions.push({
                userId: companion.userId,
                displayName: companion.userId === fixture.users.b.user ? fixture.users.b.name : fixture.users.d.name,
              });
            } else {
              const name = companion.name.trim();
              if (name === "" || expectedNames.has(name)) continue;
              expectedNames.add(name);
              expectedCompanions.push({ name });
            }
          }
          expect(second.companions).toEqual(expectedCompanions);
          expect(countRows(fixture, "attendance_companions", "attendance_id = ?", attendanceId)).toBe(expectedCompanions.length);
          const record = fixture.sqlite.prepare("SELECT hidden_companion_count AS hidden FROM attendance_attendance_records WHERE attendance_id = ?")
            .get(attendanceId) as { hidden: number };
          expect(record.hidden).toBe(hiddenCompanionCount);
        } finally {
          fixture.close();
        }
      },
    ), { numRuns: 14 });
  });

  it("AF-06 repeated attendance and record deletes do not multiply effects or remove unrelated rows", async () => {
    await fc.assert(fc.asyncProperty(
      fc.constantFrom("attendance", "record"),
      fc.boolean(),
      async (target, targetHasRecord) => {
        const fixture = createAttendanceFixture();
        try {
          const service = attendances(fixture);
          const targetAttendance = fixture.insertNormalAttendance();
          if (targetHasRecord) {
            insertAttendanceRecord(fixture.sqlite, { attendanceId: targetAttendance, hiddenCompanionCount: 1 });
            insertCompanion(fixture.sqlite, { id: fixture.id(), attendanceId: targetAttendance, name: "母" });
          }
          const otherConcert = fixture.id();
          insertConcert(fixture.sqlite, {
            id: otherConcert,
            groupId: fixture.groupId,
            venueId: fixture.secondVenueId,
            title: "Keep",
            date: "2027-01-12",
          });
          const keptAttendance = fixture.insertNormalAttendance(fixture.id(), "a", otherConcert);
          insertAttendanceRecord(fixture.sqlite, { attendanceId: keptAttendance, seat: "keep" });

          if (target === "attendance") {
            await service.cancelAttendance(fixture.users.a.auth, fixture.groupId, targetAttendance);
            const afterFirst = tableSnapshot(fixture);
            await expect(service.cancelAttendance(fixture.users.a.auth, fixture.groupId, targetAttendance))
              .rejects.toMatchObject({ code: "not_found" });
            expect(tableSnapshot(fixture)).toBe(afterFirst);
            expect(countRows(fixture, "attendance_attendances", "id = ?", targetAttendance)).toBe(0);
            expect(countRows(fixture, "attendance_attendance_records", "attendance_id = ?", targetAttendance)).toBe(0);
            expect(countRows(fixture, "attendance_companions", "attendance_id = ?", targetAttendance)).toBe(0);
          } else {
            if (!targetHasRecord) insertAttendanceRecord(fixture.sqlite, { attendanceId: targetAttendance, hiddenCompanionCount: 1 });
            await deleteAttendanceRecord({ db: fixture.db, now: () => fixture.now }, fixture.users.a.auth, fixture.groupId, targetAttendance);
            const afterFirst = tableSnapshot(fixture);
            await expect(deleteAttendanceRecord({ db: fixture.db, now: () => fixture.now }, fixture.users.a.auth, fixture.groupId, targetAttendance))
              .rejects.toMatchObject({ code: "not_found" });
            expect(tableSnapshot(fixture)).toBe(afterFirst);
            expect(countRows(fixture, "attendance_attendances", "id = ?", targetAttendance)).toBe(1);
            expect(countRows(fixture, "attendance_attendance_records", "attendance_id = ?", targetAttendance)).toBe(0);
          }
          expect(countRows(fixture, "attendance_attendances", "id = ?", keptAttendance)).toBe(1);
          expect(countRows(fixture, "attendance_attendance_records", "attendance_id = ?", keptAttendance)).toBe(1);
        } finally {
          fixture.close();
        }
      },
    ), { numRuns: 8 });
  });
});
