import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { erasureRunner } from "../src/erasure.ts";
import type { ErasureJobId } from "../src/erasure-types.ts";
import { attendanceAttendancesModule } from "../src/contexts/attendance/index.ts";
import { catalogService } from "../src/contexts/catalog/index.ts";
import { GroupError, groupManagement } from "../src/contexts/group/index.ts";
import { createMerchDraft, merchDraftObjectsPrefix } from "../src/contexts/merch/index.ts";
import type { MerchStorage } from "../src/contexts/merch/index.ts";
import { ticketApplicationService } from "../src/contexts/ticket/index.ts";
import {
  createAttendanceFixture,
  insertGroup,
  insertMember,
  sqliteDatabase,
  start,
} from "./contexts/attendance/write-test-utils.ts";

type Fixture = ReturnType<typeof createAttendanceFixture>;
type AcceptanceKind = "remove" | "leave" | "disband" | "withdraw";
type WriteKind = "concert" | "ticket" | "attendance" | "merch";

function applyMigrations(sqlite: DatabaseSync, directory: string) {
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync(directory).filter((name) => name.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(join(directory, file), "utf8"));
  }
}

function createSendDb() {
  const sqlite = new DatabaseSync(":memory:");
  applyMigrations(sqlite, "db/migrations/send-log");
  return { sqlite, db: sqliteDatabase(sqlite) };
}

const emptyStorage: MerchStorage = {
  async put() { return null; },
  async get() { return null; },
  async delete() {},
  async list() { return { objects: [], truncated: false }; },
};

function management(fx: Fixture, now = start) {
  return groupManagement({ db: fx.db, now: () => now });
}

async function accept(fx: Fixture, kind: AcceptanceKind, now = start) {
  const service = management(fx, now);
  const prefix = (groupId: string, userId: string) =>
    (joinedAt: number) => merchDraftObjectsPrefix(groupId, userId, joinedAt);
  if (kind === "remove") {
    await service.removeMember(fx.users.a.auth, fx.groupId, fx.users.b.user, {}, prefix(fx.groupId, fx.users.b.user));
    return;
  }
  if (kind === "leave") {
    await service.removeMember(fx.users.b.auth, fx.groupId, fx.users.b.user, {}, prefix(fx.groupId, fx.users.b.user));
    return;
  }
  if (kind === "disband") {
    await service.disbandGroup(fx.users.a.auth, fx.groupId, { name: "G" });
    return;
  }
  await service.withdraw(fx.users.b.auth, merchDraftObjectsPrefix);
}

async function performWrite(fx: Fixture, kind: WriteKind) {
  const auth = fx.users.b.auth;
  if (kind === "concert") {
    await catalogService({ db: fx.db, now: () => start }).updateConcert(auth, fx.groupId, fx.concertId, {
      title: "Written before the boundary",
    });
    return { kind, id: fx.concertId };
  }
  if (kind === "ticket") {
    const id = fx.id();
    await ticketApplicationService({ db: fx.db, now: () => start }).createApplication(auth, fx.groupId, {
      id,
      concertId: fx.concertId,
      saleName: null,
      quantity: 1,
      pickupMethod: "smart",
      status: "applied",
      resultAnnouncedAt: null,
      paymentDeadline: null,
      pickupStartsAt: null,
      seatOrEntryNumber: null,
    });
    return { kind, id };
  }
  if (kind === "attendance") {
    const id = fx.id();
    await attendanceAttendancesModule({ db: fx.db, now: () => start }).createAttendance(auth, fx.groupId, fx.concertId, { id });
    return { kind, id };
  }
  const id = fx.id();
  await createMerchDraft({ db: fx.db, now: () => start }, auth, fx.groupId, {
    id,
    name: "Boundary draft",
    price: null,
    owner: { kind: "concert", id: fx.concertId },
  });
  return { kind, id };
}

function countRow(fx: Fixture, sql: string, ...values: (string | number)[]) {
  return Number(fx.sqlite.prepare(sql).get(...values)?.n ?? 0);
}

function writtenRowCount(fx: Fixture, written: { kind: WriteKind; id: string }) {
  if (written.kind === "concert") return countRow(fx, "SELECT count(*) AS n FROM catalog_concerts WHERE id = ?", written.id);
  if (written.kind === "ticket") return countRow(fx, "SELECT count(*) AS n FROM ticket_ticket_applications WHERE id = ?", written.id);
  if (written.kind === "attendance") return countRow(fx, "SELECT count(*) AS n FROM attendance_attendances WHERE id = ?", written.id);
  return countRow(fx, "SELECT count(*) AS n FROM merch_drafts WHERE id = ?", written.id);
}

function foreignKeyViolations(fx: Fixture) {
  return fx.sqlite.prepare("PRAGMA foreign_key_check").all();
}

async function finishAllJobs(fx: Fixture, sendDb: ReturnType<typeof createSendDb>) {
  const runner = erasureRunner({
    db: fx.db,
    sendLogDb: sendDb.db,
    storage: emptyStorage,
    now: () => start + 20_000,
  });
  const rows = fx.sqlite.prepare(`SELECT id, kind FROM groups_erasure_jobs
    ORDER BY CASE kind WHEN 'disband' THEN 0 WHEN 'leave' THEN 1 ELSE 2 END, id`).all() as { id: string; kind: string }[];
  for (const row of rows) {
    const jobId = row.id as ErasureJobId;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const exists = fx.sqlite.prepare("SELECT 1 FROM groups_erasure_jobs WHERE id = ?").get(jobId) !== undefined;
      if (!exists) break;
      const result = await runner.advance(jobId);
      if (result.outcome === "completed") break;
      if (result.outcome === "failed" || result.outcome === "retry" || result.outcome === "wait" || result.outcome === "missing") {
        throw new Error(`erasure job did not finish: ${result.outcome}`);
      }
      if (attempt === 39) throw new Error("erasure job did not finish within 40 advances");
    }
  }
  const remaining = countRow(fx, "SELECT count(*) AS n FROM groups_erasure_jobs");
  if (remaining !== 0) throw new Error("erasure jobs remained");
}

async function capturedError(run: () => Promise<unknown>) {
  try {
    await run();
    return null;
  } catch (error) {
    return error;
  }
}

function expectWriteBlocked(error: unknown, acceptance: AcceptanceKind) {
  expect(error).toBeInstanceOf(GroupError);
  const code = (error as GroupError).code;
  if (acceptance === "withdraw") expect(code).toBe("account_closing");
  else if (acceptance === "disband") expect(code).toBe("group_closing");
  else expect(code).toBe("not_found");
}

function activeOwnerInvariant(fx: Fixture, groupId: string) {
  const group = fx.sqlite.prepare("SELECT status, owner_user_id AS ownerUserId FROM groups_groups WHERE id = ?")
    .get(groupId) as { status: string; ownerUserId: string } | undefined;
  if (group?.status !== "active") return;
  const owner = fx.sqlite.prepare(`SELECT u.status AS userStatus, m.status AS memberStatus
    FROM groups_users u LEFT JOIN groups_members m ON m.user_id = u.id AND m.group_id = ?
    WHERE u.id = ?`).get(groupId, group.ownerUserId) as { userStatus: string; memberStatus: string | null } | undefined;
  expect(owner).toMatchObject({ userStatus: "active", memberStatus: "active" });
}

function earliestActiveMember(fx: Fixture, groupId: string, excludeUserId: string) {
  return (fx.sqlite.prepare(`SELECT m.user_id AS userId FROM groups_members m JOIN groups_users u ON u.id = m.user_id
    WHERE m.group_id = ? AND m.user_id <> ? AND m.status = 'active' AND u.status = 'active'
    ORDER BY m.joined_at, m.user_id LIMIT 1`).get(groupId, excludeUserId) as { userId: string } | undefined)?.userId ?? null;
}

describe("group management properties", () => {
  it("GP-04: 受け付けと代表的な書き込みのどちらが先でも、あとの書き込みを断り外部キーの孤児を残さない", async () => {
    await fc.assert(fc.asyncProperty(
      fc.record({
        acceptance: fc.constantFrom<AcceptanceKind>("remove", "leave", "disband", "withdraw"),
        write: fc.constantFrom<WriteKind>("concert", "ticket", "attendance", "merch"),
        writeFirst: fc.boolean(),
      }),
      async (input) => {
        const fx = createAttendanceFixture();
        const sendDb = createSendDb();
        try {
          let written: { kind: WriteKind; id: string } | null = null;
          if (input.writeFirst) {
            written = await performWrite(fx, input.write);
            expect(writtenRowCount(fx, written)).toBe(1);
          }

          await accept(fx, input.acceptance);
          const blocked = await capturedError(() => performWrite(fx, input.write));
          expectWriteBlocked(blocked, input.acceptance);

          await finishAllJobs(fx, sendDb);
          expect(foreignKeyViolations(fx)).toEqual([]);
          if (written !== null) {
            if (written.kind === "concert" && input.acceptance !== "disband") {
              expect(writtenRowCount(fx, written)).toBe(1);
            } else {
              expect(writtenRowCount(fx, written)).toBe(0);
            }
          }
        } finally {
          fx.close();
          sendDb.sqlite.close();
        }
      },
    ), { numRuns: 16 });
  });

  it("GP-05: 引き継ぎと相手の退会・抜けるが重なっても、activeな共有グループにactiveなオーナーが残る", async () => {
    await fc.assert(fc.asyncProperty(
      fc.record({
        scenario: fc.constantFrom(
          "ownerWithdraw-successorWithdraw",
          "ownerWithdraw-successorLeave",
          "ownerLeave-successorWithdraw",
        ),
        reverse: fc.boolean(),
        sameJoinedAt: fc.boolean(),
        cFirst: fc.boolean(),
      }),
      async (input) => {
        const fx = createAttendanceFixture();
        try {
          const groupId = fx.id();
          const owner = fx.users.a.user;
          const firstUser = input.cFirst ? fx.users.c.user : fx.users.d.user;
          const secondUser = input.cFirst ? fx.users.d.user : fx.users.c.user;
          insertGroup(fx.sqlite, { id: groupId, name: "Succession", ownerUserId: owner, createdAt: start });
          insertMember(fx.sqlite, { groupId, userId: owner, joinedAt: start });
          insertMember(fx.sqlite, { groupId, userId: firstUser, joinedAt: start + 1_000 });
          insertMember(fx.sqlite, {
            groupId,
            userId: secondUser,
            joinedAt: input.sameJoinedAt ? start + 1_000 : start + 2_000,
          });
          const successor = input.sameJoinedAt ? [firstUser, secondUser].sort()[0] : firstUser;
          const other = successor === firstUser ? secondUser : firstUser;
          const successorAuth = successor === fx.users.c.user ? fx.users.c.auth : fx.users.d.auth;
          const service = management(fx);
          const leavePrefix = (userId: string) => (joinedAt: number) => merchDraftObjectsPrefix(groupId, userId, joinedAt);

          const operations = {
            ownerWithdraw: async () => {
              const beforeOwner = (fx.sqlite.prepare("SELECT owner_user_id AS owner FROM groups_groups WHERE id = ?")
                .get(groupId) as { owner: string }).owner;
              await service.withdraw(fx.users.a.auth, merchDraftObjectsPrefix);
              const after = fx.sqlite.prepare("SELECT owner_user_id AS owner FROM groups_groups WHERE id = ?")
                .get(groupId) as { owner: string };
              if (beforeOwner === fx.users.a.user) {
                expect(after.owner).toBe(earliestActiveMember(fx, groupId, fx.users.a.user));
              }
            },
            successorWithdraw: async () => {
              const beforeOwner = (fx.sqlite.prepare("SELECT owner_user_id AS owner FROM groups_groups WHERE id = ?")
                .get(groupId) as { owner: string }).owner;
              await service.withdraw(successorAuth, merchDraftObjectsPrefix);
              const after = fx.sqlite.prepare("SELECT owner_user_id AS owner FROM groups_groups WHERE id = ?")
                .get(groupId) as { owner: string };
              if (beforeOwner === successor) {
                expect(after.owner).toBe(earliestActiveMember(fx, groupId, successor));
              }
            },
            ownerLeave: async () => {
              await service.removeMember(fx.users.a.auth, groupId, owner, { nextOwnerUserId: successor }, leavePrefix(owner));
            },
            successorLeave: async () => {
              const beforeOwner = (fx.sqlite.prepare("SELECT owner_user_id AS owner FROM groups_groups WHERE id = ?")
                .get(groupId) as { owner: string }).owner;
              const inputForLeave = beforeOwner === successor ? { nextOwnerUserId: other } : {};
              await service.removeMember(successorAuth, groupId, successor, inputForLeave, leavePrefix(successor));
            },
          } as const;

          const pair = input.scenario === "ownerWithdraw-successorWithdraw"
            ? [operations.ownerWithdraw, operations.successorWithdraw]
            : input.scenario === "ownerWithdraw-successorLeave"
              ? [operations.ownerWithdraw, operations.successorLeave]
              : [operations.ownerLeave, operations.successorWithdraw];
          if (input.reverse) pair.reverse();
          for (const operation of pair) {
            const error = await capturedError(operation);
            if (error !== null) expect(error).toBeInstanceOf(GroupError);
          }

          activeOwnerInvariant(fx, groupId);
          expect(foreignKeyViolations(fx)).toEqual([]);
        } finally {
          fx.close();
        }
      },
    ), { numRuns: 16 });
  });

  it("GP-06: 残す写しの境目は実行時刻ではなくジョブのcreated_atで決まる", async () => {
    const japanMidnightUtc = Date.UTC(2027, 0, 9, 15, 0);
    await fc.assert(fc.asyncProperty(
      fc.record({
        acceptanceOffsetMinutes: fc.integer({ min: -12 * 60, max: 12 * 60 }),
        concertOffsetDays: fc.integer({ min: -1, max: 1 }),
        firstExecutionHours: fc.integer({ min: 0, max: 72 }),
        secondExecutionHours: fc.integer({ min: 0, max: 72 }),
      }),
      async (input) => {
        const acceptedAt = japanMidnightUtc + input.acceptanceOffsetMinutes * 60_000;
        const boundary = new Date(acceptedAt + 9 * 60 * 60_000).toISOString().slice(0, 10);
        const boundaryDate = new Date(`${boundary}T00:00:00Z`);
        boundaryDate.setUTCDate(boundaryDate.getUTCDate() + input.concertOffsetDays);
        const concertDate = boundaryDate.toISOString().slice(0, 10);
        const outcomes: string[] = [];

        for (const executionHours of [input.firstExecutionHours, input.secondExecutionHours]) {
          const fx = createAttendanceFixture();
          const sendDb = createSendDb();
          try {
            fx.sqlite.prepare("UPDATE catalog_concerts SET date = ? WHERE id = ?").run(concertDate, fx.concertId);
            const attendanceId = fx.insertNormalAttendance(fx.id(), "b", fx.concertId, fx.groupId);
            await accept(fx, "leave", acceptedAt);
            const runner = erasureRunner({
              db: fx.db,
              sendLogDb: sendDb.db,
              storage: emptyStorage,
              now: () => acceptedAt + executionHours * 60 * 60_000,
            });
            const jobId = `leave:${fx.groupId}:${fx.users.b.user}` as ErasureJobId;
            const result = await runner.advance(jobId);
            expect(["continue", "completed"]).toContain(result.outcome);
            const attendance = fx.sqlite.prepare("SELECT group_id AS groupId, concert_id AS concertId FROM attendance_attendances WHERE id = ?")
              .get(attendanceId) as { groupId: string | null; concertId: string | null } | undefined;
            outcomes.push(attendance === undefined ? "deleted" : attendance.groupId === null && attendance.concertId === null ? "snapshot" : "unchanged");
          } finally {
            fx.close();
            sendDb.sqlite.close();
          }
        }

        const expected = concertDate <= boundary ? "snapshot" : "deleted";
        expect(outcomes).toEqual([expected, expected]);
      },
    ), { numRuns: 20 });
  });
});
