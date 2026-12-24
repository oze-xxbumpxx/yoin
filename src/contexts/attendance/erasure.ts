import type { ErasurePreview, ErasureTarget } from "../../erasure-types.ts";
import { GroupError, groupQueries, isGuardFailure, isUuid7 } from "../group/index.ts";
import type { GroupStatement } from "../group/index.ts";
import { attendanceShared, japanToday } from "./shared.ts";
import type { AttendanceServiceOptions, BindValue, Query } from "./shared.ts";

type AttendanceScope = {
  where: string;
  values: BindValue[];
};

type CountRow = { count: number };

const artistNamesSql = `COALESCE((
  SELECT json_group_array(ar.name ORDER BY ca.position, ar.id)
  FROM catalog_concert_artists ca
  JOIN catalog_artists ar ON ar.id = ca.artist_id
  WHERE ca.concert_id = c.id
), '[]')`;

const artistNameKeysSql = `COALESCE((
  SELECT json_group_array(ar.name_key ORDER BY ca.position, ar.id)
  FROM catalog_concert_artists ca
  JOIN catalog_artists ar ON ar.id = ca.artist_id
  WHERE ca.concert_id = c.id
), '[]')`;

const setlistSql = `COALESCE((
  SELECT json_group_array(json_object(
    'title', si.title,
    'position', si.position,
    'artistName', ar.name,
    'note', si.note
  ) ORDER BY si.position, si.id)
  FROM catalog_setlist_items si
  LEFT JOIN catalog_artists ar ON ar.id = si.artist_id
  WHERE si.concert_id = c.id
), '[]')`;

function emptyPreview(): ErasurePreview {
  return {
    lost: {
      attendances: 0,
      companions: 0,
      ticketApplications: 0,
      ticketDistributions: 0,
      merchRequests: 0,
      merchDrafts: 0,
      merchBuyerAssignments: 0,
      catalogDrafts: 0,
      changeNotices: 0,
      concerts: 0,
      merchItems: 0,
      members: 0,
      reminders: 0,
      pushSubscriptions: 0,
    },
    kept: { attendances: 0 },
    activeTickets: [],
  };
}

function snapshotScope(target: ErasureTarget): AttendanceScope | null {
  if (target.kind === "withdraw") return null;
  const conditions = ["a.concert_id IS NOT NULL"];
  const values: BindValue[] = [];
  if (target.kind === "leave") {
    conditions.push("a.user_id = ?", "a.group_id = ?");
    values.push(target.userId, target.groupId);
  } else {
    conditions.push("a.group_id = ?");
    values.push(target.groupId);
  }
  return { where: conditions.join(" AND "), values };
}

function snapshotSelectSql(scope: AttendanceScope) {
  return `FROM attendance_attendances a
  JOIN catalog_concerts c ON c.id = a.concert_id AND c.group_id = a.group_id
  JOIN catalog_venues v ON v.group_id = c.group_id AND v.id = c.venue_id
  LEFT JOIN catalog_tours t ON t.group_id = c.group_id AND t.id = c.tour_id
  WHERE ${scope.where}`;
}

function insertSnapshotStatement(
  query: Query,
  scope: AttendanceScope,
  boundary: string,
  takenAt: number,
) {
  return query(
    `INSERT INTO attendance_concert_snapshots (
      attendance_id, title, date, venue_name, artist_names, artist_name_keys, setlist, taken_at
    )
    SELECT a.id, COALESCE(c.title, t.name), c.date, v.name,
      ${artistNamesSql}, ${artistNameKeysSql}, ${setlistSql}, ?
    ${snapshotSelectSql(scope)} AND c.date <= ?
    ON CONFLICT(attendance_id) DO NOTHING`,
    takenAt,
    ...scope.values,
    boundary,
  );
}

function addSnapshotCompanionsToCountsStatement(
  query: Query,
  scope: AttendanceScope,
  boundary: string,
) {
  return query(
    `UPDATE attendance_attendance_records
    SET hidden_companion_count = hidden_companion_count + (
      SELECT count(*)
      FROM attendance_companions companions
      WHERE companions.attendance_id = attendance_attendance_records.attendance_id
    )
    WHERE attendance_attendance_records.attendance_id IN (
      SELECT a.id
      ${snapshotSelectSql(scope)} AND c.date <= ?
    )`,
    ...scope.values,
    boundary,
  );
}

function deleteSnapshotCompanionsStatement(
  query: Query,
  scope: AttendanceScope,
  boundary: string,
) {
  return query(
    `DELETE FROM attendance_companions
    WHERE attendance_companions.attendance_id IN (
      SELECT a.id
      ${snapshotSelectSql(scope)} AND c.date <= ?
    )`,
    ...scope.values,
    boundary,
  );
}

function clearSnapshotLinksStatement(
  query: Query,
  scope: AttendanceScope,
  boundary: string,
) {
  return query(
    `UPDATE attendance_attendances
    SET concert_id = NULL, group_id = NULL
    WHERE attendance_attendances.id IN (
      SELECT a.id
      ${snapshotSelectSql(scope)} AND c.date <= ?
    )`,
    ...scope.values,
    boundary,
  );
}

function deleteFutureAttendancesStatement(
  query: Query,
  scope: AttendanceScope,
  boundary: string,
) {
  return query(
    `DELETE FROM attendance_attendances
    WHERE attendance_attendances.id IN (
      SELECT a.id
      ${snapshotSelectSql(scope)} AND c.date > ?
    )`,
    ...scope.values,
    boundary,
  );
}

function targetCompanionValues(target: ErasureTarget): {
  groupCondition: string;
  groupValues: BindValue[];
  userId: string;
} | null {
  if (target.kind === "disband") return null;
  return {
    groupCondition: target.kind === "leave" ? "AND owner.group_id = ?" : "",
    groupValues: target.kind === "leave" ? [target.groupId] : [],
    userId: target.userId,
  };
}

function addTargetCompanionsToCountsStatement(
  query: Query,
  target: ErasureTarget,
) {
  const companion = targetCompanionValues(target);
  if (companion === null) return null;
  return query(
    `UPDATE attendance_attendance_records
    SET hidden_companion_count = hidden_companion_count + (
      SELECT count(*)
      FROM attendance_companions counted
      WHERE counted.attendance_id = attendance_attendance_records.attendance_id
        AND counted.user_id = ?
    )
    WHERE attendance_attendance_records.attendance_id IN (
      SELECT companions.attendance_id
      FROM attendance_companions companions
      JOIN attendance_attendances owner ON owner.id = companions.attendance_id
      WHERE companions.user_id = ?
        AND owner.user_id <> ?
        ${companion.groupCondition}
    )`,
    companion.userId,
    companion.userId,
    companion.userId,
    ...companion.groupValues,
  );
}

function deleteTargetCompanionsStatement(
  query: Query,
  target: ErasureTarget,
) {
  const companion = targetCompanionValues(target);
  if (companion === null) return null;
  return query(
    `DELETE FROM attendance_companions
    WHERE user_id = ?
      AND attendance_id IN (
        SELECT owner.id
        FROM attendance_attendances owner
        WHERE owner.user_id <> ?
          ${companion.groupCondition}
      )`,
    companion.userId,
    companion.userId,
    ...companion.groupValues,
  );
}

function snapshotStatements(query: Query, target: ErasureTarget) {
  const scope = snapshotScope(target);
  if (scope === null) return [];
  const boundary = japanToday(target.acceptedAt);
  return [
    insertSnapshotStatement(query, scope, boundary, target.acceptedAt),
    addSnapshotCompanionsToCountsStatement(query, scope, boundary),
    deleteSnapshotCompanionsStatement(query, scope, boundary),
    clearSnapshotLinksStatement(query, scope, boundary),
    deleteFutureAttendancesStatement(query, scope, boundary),
  ];
}

async function countRows(query: Query, sql: string, values: readonly BindValue[]) {
  const row = await query(sql, ...values).first<CountRow>();
  return Number(row?.count ?? 0);
}

async function countSnapshotAttendances(
  query: Query,
  scope: AttendanceScope,
  boundary: string,
  comparison: "<=" | ">",
) {
  return countRows(
    query,
    `SELECT count(*) AS count
    ${snapshotSelectSql(scope)} AND c.date ${comparison} ?`,
    [...scope.values, boundary],
  );
}

async function countSnapshotCompanions(
  query: Query,
  scope: AttendanceScope,
  boundary: string,
) {
  return countRows(
    query,
    `SELECT count(*) AS count
    FROM attendance_companions companions
    WHERE EXISTS (
      SELECT 1
      ${snapshotSelectSql(scope)} AND c.date <= ? AND a.id = companions.attendance_id
    )`,
    [...scope.values, boundary],
  );
}

async function countTargetCompanions(query: Query, target: ErasureTarget) {
  const companion = targetCompanionValues(target);
  if (companion === null) return 0;
  return countRows(
    query,
    `SELECT count(*) AS count
    FROM attendance_companions companions
    JOIN attendance_attendances owner ON owner.id = companions.attendance_id
    WHERE companions.user_id = ?
      AND owner.user_id <> ?
      ${companion.groupCondition}`,
    [companion.userId, companion.userId, ...companion.groupValues],
  );
}

async function snapshotPreview(query: Query, target: ErasureTarget, scope: AttendanceScope) {
  const boundary = japanToday(target.acceptedAt);
  const preview = emptyPreview();
  preview.kept.attendances = await countSnapshotAttendances(query, scope, boundary, "<=");
  preview.lost.attendances = await countSnapshotAttendances(query, scope, boundary, ">");
  preview.lost.companions = await countSnapshotCompanions(query, scope, boundary) +
    await countTargetCompanions(query, target);
  return preview;
}

async function withdrawPreview(query: Query, target: ErasureTarget) {
  if (target.kind !== "withdraw") throw new Error("Withdraw erasure target expected");
  const preview = emptyPreview();
  preview.lost.attendances = await countRows(
    query,
    "SELECT count(*) AS count FROM attendance_attendances WHERE user_id = ?",
    [target.userId],
  );
  preview.lost.companions = await countTargetCompanions(query, target);
  return preview;
}

function invalidAttendanceId(): never {
  throw new GroupError("invalid_input", {
    errors: [{ path: "attendanceId", code: "invalid" }],
  });
}

/** attendanceの片づけの文と、写しの参戦を消す処理を作る。 */
export function attendanceErasure({ db }: AttendanceServiceOptions) {
  const { access, query } = attendanceShared({ db });
  const { guard } = groupQueries(db);

  /** attendanceの段の文を返す。1回の`batch()`で流す。同じ文を2回流しても、写しと人数が増えない。 */
  function statements(target: ErasureTarget): GroupStatement[] {
    if (target.kind === "withdraw") {
      const targetCount = addTargetCompanionsToCountsStatement(query, target);
      const targetDelete = deleteTargetCompanionsStatement(query, target);
      return [
        query("DELETE FROM attendance_attendances WHERE user_id = ?", target.userId),
        ...(targetCount === null ? [] : [targetCount]),
        ...(targetDelete === null ? [] : [targetDelete]),
      ];
    }
    const targetCount = addTargetCompanionsToCountsStatement(query, target);
    const targetDelete = deleteTargetCompanionsStatement(query, target);
    return [
      ...snapshotStatements(query, target),
      ...(targetCount === null ? [] : [targetCount]),
      ...(targetDelete === null ? [] : [targetDelete]),
    ];
  }

  /** `statements`と同じ条件で、残る参戦、消える参戦、人数に変わる同行者の件数を返す。 */
  async function preview(target: ErasureTarget): Promise<ErasurePreview> {
    if (target.kind === "withdraw") return withdrawPreview(query, target);
    const scope = snapshotScope(target);
    if (scope === null) throw new Error("Snapshot erasure target expected");
    return snapshotPreview(query, target, scope);
  }

  /** 本人の写し付きの参戦だけを消す。他人・写しでない・無いものは、区別できない`not_found`にする。 */
  async function deleteSnapshotAttendance(
    authUserId: string | null,
    attendanceId: string,
  ): Promise<void> {
    const actor = await access.requireUser(authUserId);
    if (!isUuid7(attendanceId)) invalidAttendanceId();
    try {
      const result = await db.batch<{ id: string }>([
        guard("SELECT 1 FROM groups_users WHERE id = ? AND status = 'active'", actor.id),
        query(
          `DELETE FROM attendance_attendances
          WHERE id = ? AND user_id = ? AND concert_id IS NULL AND group_id IS NULL
            AND EXISTS (
              SELECT 1
              FROM attendance_concert_snapshots snapshot
              WHERE snapshot.attendance_id = attendance_attendances.id
            )
          RETURNING id`,
          attendanceId,
          actor.id,
        ),
      ]);
      if (result[1].results.length === 0) throw new GroupError("not_found");
    } catch (error) {
      if (isGuardFailure(error)) await access.requireUser(authUserId);
      throw error;
    }
  }

  return { statements, preview, deleteSnapshotAttendance };
}
