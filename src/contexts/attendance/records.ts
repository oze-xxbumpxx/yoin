import { GroupError, isUuid7, newUuid7 } from "../group/index.ts";
import type { GroupStatement } from "../group/index.ts";
import {
  attendanceShared,
  codePointLength,
  isForeignKeyFailure,
  isGuardFailure,
  isJapanDateTodayOrBefore,
  japanToday,
  nullIfEmpty,
} from "./shared.ts";
import type {
  AttendanceRecordResponse,
  AttendanceRecordRow,
  AttendanceServiceOptions,
  BindValue,
  Query,
} from "./shared.ts";

const seatMaxLength = 100;
const commentMaxLength = 1000;
const companionsMaxLength = 20;
const companionNameMaxLength = 50;
const inputFields = ["seat", "comment", "companions"] as const;

type NormalizedCompanion = { userId: string } | { name: string };
type NormalizedRecordInput = {
  seat: string | null;
  comment: string | null;
  companions: NormalizedCompanion[];
};
type AttendanceForRecordRow = {
  id: string;
  userId: string;
  groupId: string | null;
  concertId: string | null;
  concertDate: string | null;
  recordAttendanceId: string | null;
};
type OwnedAttendanceForRecord = AttendanceForRecordRow & {
  groupId: string;
  concertId: string;
  concertDate: string;
};

function invalid(path: string, code = "invalid"): never {
  throw new GroupError("invalid_input", { errors: [{ path, code }] });
}

function fields(
  input: unknown,
  allowed: readonly string[],
): Record<string, unknown> {
  if (
    input === null ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some((key) => !allowed.includes(key))
  )
    invalid("");
  return input as Record<string, unknown>;
}

function nullableText(
  value: unknown,
  path: string,
  maxLength: number,
): string | null {
  if (value === null) return null;
  if (typeof value !== "string") invalid(path);
  if (codePointLength(value) > maxLength) invalid(path, "too_big");
  return nullIfEmpty(value);
}

function normalizeCompanions(
  input: unknown,
  actorUserId: string,
): NormalizedCompanion[] {
  if (!Array.isArray(input)) invalid("companions");
  const companions: NormalizedCompanion[] = [];
  const userIds = new Set<string>();
  const names = new Set<string>();
  input.forEach((item, index) => {
    const path = `companions.${index}`;
    if (item === null || typeof item !== "object" || Array.isArray(item))
      invalid(path);
    const record = item as Record<string, unknown>;
    const keys = Object.keys(record);
    if (keys.length !== 1 || (keys[0] !== "userId" && keys[0] !== "name"))
      invalid(path);
    if (keys[0] === "userId") {
      if (typeof record.userId !== "string" || !isUuid7(record.userId))
        invalid(`${path}.userId`);
      if (record.userId === actorUserId) invalid(`${path}.userId`);
      if (!userIds.has(record.userId)) {
        userIds.add(record.userId);
        companions.push({ userId: record.userId });
      }
      return;
    }
    if (typeof record.name !== "string") invalid(`${path}.name`);
    const name = record.name.trim();
    if (name === "") invalid(`${path}.name`, "required");
    if (codePointLength(name) > companionNameMaxLength)
      invalid(`${path}.name`, "too_big");
    if (!names.has(name)) {
      names.add(name);
      companions.push({ name });
    }
  });
  if (companions.length > companionsMaxLength) invalid("companions", "too_big");
  return companions;
}

function normalizeRecordInput(
  input: unknown,
  actorUserId: string,
): NormalizedRecordInput {
  const data = fields(input, inputFields);
  if (!("seat" in data) || data.seat === undefined) invalid("seat", "required");
  if (!("comment" in data) || data.comment === undefined)
    invalid("comment", "required");
  if (!("companions" in data) || data.companions === undefined)
    invalid("companions", "required");
  return {
    seat: nullableText(data.seat, "seat", seatMaxLength),
    comment: nullableText(data.comment, "comment", commentMaxLength),
    companions: normalizeCompanions(data.companions, actorUserId),
  };
}

function companionUserIds(companions: readonly NormalizedCompanion[]) {
  return companions.flatMap((companion) =>
    "userId" in companion ? [companion.userId] : [],
  );
}

async function readAttendanceForRecord(query: Query, attendanceId: string) {
  return query(
    `SELECT a.id, a.user_id AS userId, a.group_id AS groupId, a.concert_id AS concertId,
      c.date AS concertDate, r.attendance_id AS recordAttendanceId
    FROM attendance_attendances a
    LEFT JOIN catalog_concerts c ON c.id = a.concert_id AND c.group_id = a.group_id
    LEFT JOIN attendance_attendance_records r ON r.attendance_id = a.id
    WHERE a.id = ?`,
    attendanceId,
  ).first<AttendanceForRecordRow>();
}

function ownedAttendance(
  row: AttendanceForRecordRow | null,
  groupId: string,
  actorUserId: string,
): OwnedAttendanceForRecord {
  if (
    row === null ||
    row.groupId === null ||
    row.groupId !== groupId ||
    row.concertId === null
  ) {
    throw new GroupError("not_found");
  }
  if (row.userId !== actorUserId) throw new GroupError("forbidden");
  if (row.concertDate === null) throw new GroupError("not_found");
  return {
    ...row,
    groupId: row.groupId,
    concertId: row.concertId,
    concertDate: row.concertDate,
  };
}

async function activeCompanionCount(
  query: Query,
  groupId: string,
  actorUserId: string,
  userIds: readonly string[],
) {
  if (userIds.length === 0) return 0;
  const placeholders = userIds.map(() => "?").join(", ");
  const row = await query(
    `SELECT count(*) AS memberCount
    FROM groups_members m
    JOIN groups_users u ON u.id = m.user_id
    WHERE m.group_id = ? AND m.status = 'active' AND u.status = 'active'
      AND u.id <> ? AND u.id IN (${placeholders})`,
    groupId,
    actorUserId,
    ...userIds,
  ).first<{ memberCount: number }>();
  return Number(row?.memberCount ?? 0);
}

async function requireValidCompanions(
  query: Query,
  groupId: string,
  actorUserId: string,
  companions: readonly NormalizedCompanion[],
) {
  const userIds = companionUserIds(companions);
  if (
    (await activeCompanionCount(query, groupId, actorUserId, userIds)) !==
    userIds.length
  ) {
    invalid("companions");
  }
}

function saveRecordGuard(
  query: Query,
  attendanceId: string,
  groupId: string,
  actorUserId: string,
  today: string,
  userIds: readonly string[],
) {
  let companionCondition = "1 = 1";
  const companionValues: BindValue[] = [];
  if (userIds.length > 0) {
    const placeholders = userIds.map(() => "?").join(", ");
    companionCondition = `(SELECT count(*)
      FROM groups_members m
      JOIN groups_users u ON u.id = m.user_id
      WHERE m.group_id = ? AND m.status = 'active' AND u.status = 'active'
        AND u.id <> ? AND u.id IN (${placeholders})) = ?`;
    companionValues.push(groupId, actorUserId, ...userIds, userIds.length);
  }
  return query(
    `INSERT INTO write_guards (ok) SELECT 0 WHERE NOT EXISTS (
    SELECT 1
    FROM attendance_attendances a
    JOIN catalog_concerts c ON c.id = a.concert_id AND c.group_id = a.group_id
    WHERE a.id = ? AND a.group_id = ? AND a.user_id = ? AND c.date <= ?
      AND ${companionCondition}
  )`,
    attendanceId,
    groupId,
    actorUserId,
    today,
    ...companionValues,
  );
}

function deleteRecordGuard(
  query: Query,
  attendanceId: string,
  groupId: string,
  actorUserId: string,
) {
  return query(
    `INSERT INTO write_guards (ok) SELECT 0 WHERE NOT EXISTS (
    SELECT 1
    FROM attendance_attendances a
    JOIN attendance_attendance_records r ON r.attendance_id = a.id
    WHERE a.id = ? AND a.group_id = ? AND a.user_id = ?
  )`,
    attendanceId,
    groupId,
    actorUserId,
  );
}

async function classifySaveFailure(
  error: unknown,
  query: Query,
  now: number,
  groupId: string,
  actorUserId: string,
  attendanceId: string,
  companions: readonly NormalizedCompanion[],
): Promise<never> {
  const attendance = ownedAttendance(
    await readAttendanceForRecord(query, attendanceId),
    groupId,
    actorUserId,
  );
  if (!isJapanDateTodayOrBefore(attendance.concertDate, now))
    invalid("concert", "not_started");
  await requireValidCompanions(query, groupId, actorUserId, companions);
  throw error;
}

async function classifyDeleteFailure(
  error: unknown,
  query: Query,
  groupId: string,
  actorUserId: string,
  attendanceId: string,
): Promise<never> {
  const attendance = ownedAttendance(
    await readAttendanceForRecord(query, attendanceId),
    groupId,
    actorUserId,
  );
  if (attendance.recordAttendanceId === null) throw new GroupError("not_found");
  throw error;
}

async function savedRecordResponse(
  query: Query,
  attendanceId: string,
  companions: readonly NormalizedCompanion[],
): Promise<AttendanceRecordResponse> {
  const record = await query(
    `SELECT attendance_id AS attendanceId, seat, comment,
      hidden_companion_count AS hiddenCompanionCount, recorded_at AS recordedAt
    FROM attendance_attendance_records WHERE attendance_id = ?`,
    attendanceId,
  ).first<AttendanceRecordRow>();
  if (record === null) throw new Error("Attendance record missing after save");
  const userIds = companionUserIds(companions);
  const displayNames = new Map<string, string>();
  if (userIds.length > 0) {
    const placeholders = userIds.map(() => "?").join(", ");
    const { results } = await query(
      `SELECT id, display_name AS displayName
      FROM groups_users WHERE id IN (${placeholders})`,
      ...userIds,
    ).all<{ id: string; displayName: string }>();
    for (const row of results) displayNames.set(row.id, row.displayName);
  }
  return {
    seat: record.seat,
    comment: record.comment,
    hiddenCompanionCount: record.hiddenCompanionCount,
    companions: companions.map((companion) => {
      if ("name" in companion) return { name: companion.name };
      const displayName = displayNames.get(companion.userId);
      if (displayName === undefined)
        throw new Error("Companion display name missing");
      return { userId: companion.userId, displayName };
    }),
  };
}

/**
 * 記録は同行者ごと全体を置き換える。再送しても同じ結果になり、`hiddenCompanionCount`は変えない。
 * @throws {GroupError} `not_found`（参戦が無い・別グループ・写し）、`forbidden`（他人の参戦）、
 * `invalid_input`（公演日前、上限超過、同行者が無効）。
 */
export async function saveAttendanceRecord(
  options: AttendanceServiceOptions,
  authUserId: string | null,
  groupId: string,
  attendanceId: string,
  input: unknown,
): Promise<AttendanceRecordResponse> {
  const { access, query, readGroup, checkGuardFailure, now } =
    attendanceShared(options);
  const { actor } = await readGroup(authUserId, groupId, true);
  if (!isUuid7(attendanceId)) invalid("attendanceId");
  const recordInput = normalizeRecordInput(input, actor.id);
  const timestamp = now();
  const attendance = ownedAttendance(
    await readAttendanceForRecord(query, attendanceId),
    groupId,
    actor.id,
  );
  if (!isJapanDateTodayOrBefore(attendance.concertDate, timestamp))
    invalid("concert", "not_started");
  await requireValidCompanions(
    query,
    groupId,
    actor.id,
    recordInput.companions,
  );

  const userIds = companionUserIds(recordInput.companions);
  const statements: GroupStatement[] = [
    access.membershipGuard(actor.id, groupId),
    saveRecordGuard(
      query,
      attendanceId,
      groupId,
      actor.id,
      japanToday(timestamp),
      userIds,
    ),
    query(
      `INSERT INTO attendance_attendance_records (attendance_id, seat, comment, recorded_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(attendance_id) DO UPDATE SET
        seat = excluded.seat,
        comment = excluded.comment,
        recorded_at = excluded.recorded_at`,
      attendanceId,
      recordInput.seat,
      recordInput.comment,
      timestamp,
    ),
    query(
      "DELETE FROM attendance_companions WHERE attendance_id = ?",
      attendanceId,
    ),
  ];
  recordInput.companions.forEach((companion, index) => {
    statements.push(
      query(
        "INSERT INTO attendance_companions (id, attendance_id, user_id, name) VALUES (?, ?, ?, ?)",
        newUuid7(timestamp + index),
        attendanceId,
        "userId" in companion ? companion.userId : null,
        "name" in companion ? companion.name : null,
      ),
    );
  });

  try {
    await options.db.batch(statements);
  } catch (error) {
    if (isGuardFailure(error))
      await checkGuardFailure(error, authUserId, groupId);
    else if (!isForeignKeyFailure(error)) throw error;
    await classifySaveFailure(
      error,
      query,
      now(),
      groupId,
      actor.id,
      attendanceId,
      recordInput.companions,
    );
  }
  return savedRecordResponse(query, attendanceId, recordInput.companions);
}

/**
 * 記録だけを消し、参戦は残す。記録が無い再送は`not_found`で、副作用は重ならない。
 * @throws {GroupError} `not_found`（参戦か記録が無い・別グループ・写し）、`forbidden`（他人の参戦）。
 */
export async function deleteAttendanceRecord(
  options: AttendanceServiceOptions,
  authUserId: string | null,
  groupId: string,
  attendanceId: string,
): Promise<void> {
  const { access, query, readGroup, checkGuardFailure } =
    attendanceShared(options);
  const { actor } = await readGroup(authUserId, groupId, true);
  if (!isUuid7(attendanceId)) invalid("attendanceId");
  const attendance = ownedAttendance(
    await readAttendanceForRecord(query, attendanceId),
    groupId,
    actor.id,
  );
  if (attendance.recordAttendanceId === null) throw new GroupError("not_found");

  try {
    await options.db.batch([
      access.membershipGuard(actor.id, groupId),
      deleteRecordGuard(query, attendanceId, groupId, actor.id),
      query(
        "DELETE FROM attendance_attendance_records WHERE attendance_id = ?",
        attendanceId,
      ),
    ]);
  } catch (error) {
    if (!isGuardFailure(error)) throw error;
    await checkGuardFailure(error, authUserId, groupId);
    await classifyDeleteFailure(error, query, groupId, actor.id, attendanceId);
  }
}
