import { GroupError, isUuid7 } from "../group/index.ts";
import {
  attendanceShared,
  isForeignKeyFailure,
  isGuardFailure,
} from "./shared.ts";
import type {
  AttendanceResponse,
  AttendanceRow,
  AttendanceServiceOptions,
} from "./shared.ts";

function invalid(path: string, code = "invalid"): never {
  throw new GroupError("invalid_input", { errors: [{ path, code }] });
}

function createInput(input: unknown) {
  if (
    input === null ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some((key) => key !== "id")
  )
    invalid("");
  const data = input as Record<string, unknown>;
  if (!isUuid7(data.id)) invalid("id");
  return { id: data.id };
}

function japanTime(timestamp: number) {
  return new Date(timestamp + 9 * 60 * 60_000)
    .toISOString()
    .replace(/Z$/u, "+09:00");
}

function mapAttendance(row: AttendanceRow): AttendanceResponse {
  return {
    id: row.id,
    userId: row.userId,
    groupId: row.groupId,
    concertId: row.concertId,
    createdAt: japanTime(row.createdAt),
  };
}

export function attendanceAttendancesModule(options: AttendanceServiceOptions) {
  const db = options.db;
  const now = options.now ?? Date.now;
  const { access, query, readGroup, checkGuardFailure } = attendanceShared({
    ...options,
    now,
  });

  async function attendanceById(id: string) {
    return query(
      `SELECT id, user_id AS userId, group_id AS groupId, concert_id AS concertId, created_at AS createdAt
      FROM attendance_attendances WHERE id = ?`,
      id,
    ).first<AttendanceRow>();
  }

  async function attendanceByUserConcert(userId: string, concertId: string) {
    return query(
      `SELECT id, user_id AS userId, group_id AS groupId, concert_id AS concertId, created_at AS createdAt
      FROM attendance_attendances WHERE user_id = ? AND concert_id = ?`,
      userId,
      concertId,
    ).first<AttendanceRow>();
  }

  async function concertExists(groupId: string, concertId: string) {
    const row = await query(
      "SELECT id FROM catalog_concerts WHERE id = ? AND group_id = ?",
      concertId,
      groupId,
    ).first<{ id: string }>();
    return row !== null;
  }

  function concertGuard(groupId: string, concertId: string) {
    return query(
      `INSERT INTO write_guards (ok) SELECT 0 WHERE NOT EXISTS (
      SELECT 1 FROM catalog_concerts WHERE id = ? AND group_id = ?
    )`,
      concertId,
      groupId,
    );
  }

  function attendanceOwnerGuard(
    userId: string,
    groupId: string,
    attendanceId: string,
  ) {
    return query(
      `INSERT INTO write_guards (ok) SELECT 0 WHERE NOT EXISTS (
      SELECT 1 FROM attendance_attendances
      WHERE id = ? AND group_id = ? AND user_id = ? AND concert_id IS NOT NULL
    )`,
      attendanceId,
      groupId,
      userId,
    );
  }

  async function handleCreateFailure(
    error: unknown,
    authUserId: string | null,
    groupId: string,
    concertId: string,
  ): Promise<never> {
    if (isGuardFailure(error)) {
      await checkGuardFailure(error, authUserId, groupId);
      if (!(await concertExists(groupId, concertId)))
        throw new GroupError("not_found");
    }
    if (
      isForeignKeyFailure(error) &&
      !(await concertExists(groupId, concertId))
    )
      throw new GroupError("not_found");
    throw error;
  }

  async function createAttendance(
    authUserId: string | null,
    groupId: string,
    concertId: string,
    input: unknown,
  ) {
    const { actor } = await readGroup(authUserId, groupId, true);
    const values = createInput(input);
    if (!(await concertExists(groupId, concertId)))
      throw new GroupError("not_found");
    let inserted = false;
    try {
      const result = await db.batch<{ id: string }>([
        access.membershipGuard(actor.id, groupId),
        concertGuard(groupId, concertId),
        query(
          `INSERT INTO attendance_attendances (id, user_id, group_id, concert_id, created_at)
          VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING id`,
          values.id,
          actor.id,
          groupId,
          concertId,
          now(),
        ),
      ]);
      inserted = result[2].results.length === 1;
    } catch (error) {
      await handleCreateFailure(error, authUserId, groupId, concertId);
    }
    const row = await attendanceById(values.id);
    if (row !== null) {
      if (
        row.userId !== actor.id ||
        row.groupId !== groupId ||
        row.concertId !== concertId
      ) {
        throw new GroupError("id_conflict");
      }
      return { attendance: mapAttendance(row), created: inserted };
    }
    const existing = await attendanceByUserConcert(actor.id, concertId);
    if (existing !== null)
      throw new GroupError("already_exists", { existingId: existing.id });
    if (!(await concertExists(groupId, concertId)))
      throw new GroupError("not_found");
    throw new GroupError("id_conflict");
  }

  async function cancelableAttendance(
    userId: string,
    groupId: string,
    attendanceId: string,
  ) {
    const row = await attendanceById(attendanceId);
    if (row === null || row.groupId !== groupId || row.concertId === null)
      throw new GroupError("not_found");
    if (row.userId !== userId) throw new GroupError("forbidden");
    return row;
  }

  async function handleCancelFailure(
    error: unknown,
    authUserId: string | null,
    userId: string,
    groupId: string,
    attendanceId: string,
  ): Promise<never> {
    if (isGuardFailure(error)) {
      await checkGuardFailure(error, authUserId, groupId);
      await cancelableAttendance(userId, groupId, attendanceId);
    }
    throw error;
  }

  async function cancelAttendance(
    authUserId: string | null,
    groupId: string,
    attendanceId: string,
  ) {
    const { actor } = await readGroup(authUserId, groupId, true);
    await cancelableAttendance(actor.id, groupId, attendanceId);
    try {
      await db.batch([
        access.membershipGuard(actor.id, groupId),
        attendanceOwnerGuard(actor.id, groupId, attendanceId),
        query(
          "DELETE FROM attendance_attendances WHERE id = ? AND group_id = ? AND user_id = ?",
          attendanceId,
          groupId,
          actor.id,
        ),
      ]);
    } catch (error) {
      await handleCancelFailure(
        error,
        authUserId,
        actor.id,
        groupId,
        attendanceId,
      );
    }
  }

  return { createAttendance, cancelAttendance };
}
