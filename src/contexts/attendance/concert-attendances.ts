import { GroupError } from "../group/index.ts";
import { attendanceShared } from "./shared.ts";
import type {
  AttendanceRecordResponse,
  AttendanceServiceOptions,
  ConcertAttendanceItem,
  ConcertAttendancesResponse,
} from "./shared.ts";

type ConcertAttendanceQueryRow = {
  memberUserId: string;
  memberDisplayName: string;
  attendanceId: string | null;
  seat: string | null;
  comment: string | null;
  hiddenCompanionCount: number | null;
  companionId: string | null;
  companionUserId: string | null;
  companionDisplayName: string | null;
  companionName: string | null;
};

function addCompanion(
  record: AttendanceRecordResponse,
  row: ConcertAttendanceQueryRow,
) {
  if (row.companionId === null) return;
  if (row.companionUserId !== null) {
    if (row.companionDisplayName === null)
      throw new Error("Companion display name missing");
    record.companions.push({
      userId: row.companionUserId,
      displayName: row.companionDisplayName,
    });
    return;
  }
  if (row.companionName === null)
    throw new Error("Attendance companion row inconsistent");
  record.companions.push({ name: row.companionName });
}

/**
 * 知らせは通知表を持たず、この読み取りで見えた同行者と参戦だけから計算する。
 * @throws {GroupError} `unauthenticated`（未ログイン）、`not_found`（非メンバー、無い公演、別グループの公演）。
 */
export async function listConcertAttendances(
  options: AttendanceServiceOptions,
  authUserId: string | null,
  groupId: string,
  concertId: string,
): Promise<ConcertAttendancesResponse> {
  const { query, readGroup } = attendanceShared(options);
  const { actor } = await readGroup(authUserId, groupId);
  const { results } = await query(
    `SELECT
      m.user_id AS memberUserId,
      u.display_name AS memberDisplayName,
      a.id AS attendanceId,
      r.seat AS seat,
      r.comment AS comment,
      r.hidden_companion_count AS hiddenCompanionCount,
      c.id AS companionId,
      c.user_id AS companionUserId,
      cu.display_name AS companionDisplayName,
      c.name AS companionName
    FROM catalog_concerts concert
    JOIN groups_members m ON m.group_id = concert.group_id
    JOIN groups_users u ON u.id = m.user_id
    LEFT JOIN attendance_attendances a ON a.user_id = m.user_id
      AND a.group_id = m.group_id
      AND a.concert_id = concert.id
    LEFT JOIN attendance_attendance_records r ON r.attendance_id = a.id
    LEFT JOIN attendance_companions c ON c.attendance_id = r.attendance_id
    LEFT JOIN groups_users cu ON cu.id = c.user_id
    WHERE concert.id = ? AND concert.group_id = ?
      AND m.status = 'active' AND u.status = 'active'
    ORDER BY m.joined_at, m.user_id, c.id`,
    concertId,
    groupId,
  ).all<ConcertAttendanceQueryRow>();
  if (results.length === 0) throw new GroupError("not_found");

  const attendances: ConcertAttendanceItem[] = [];
  const byMember = new Map<string, ConcertAttendanceItem>();
  const invitations = new Map<
    string,
    { userId: string; displayName: string }
  >();

  for (const row of results) {
    let item = byMember.get(row.memberUserId);
    if (item === undefined) {
      item = {
        userId: row.memberUserId,
        displayName: row.memberDisplayName,
        attendanceId: row.attendanceId,
        record: null,
      };
      if (row.attendanceId !== null && row.hiddenCompanionCount !== null) {
        item.record = {
          seat: row.seat,
          comment: row.comment,
          hiddenCompanionCount: row.hiddenCompanionCount,
          companions: [],
        };
      }
      byMember.set(row.memberUserId, item);
      attendances.push(item);
    }
    if (item.record !== null) addCompanion(item.record, row);
    if (row.companionUserId === actor.id) {
      invitations.set(row.memberUserId, {
        userId: row.memberUserId,
        displayName: row.memberDisplayName,
      });
    }
  }

  const callerAttendance = byMember.get(actor.id);
  const callerHasAttendance =
    callerAttendance !== undefined && callerAttendance.attendanceId !== null;
  const memberOrder = new Map(
    attendances.map((item, index) => [item.userId, index] as const),
  );
  const invitedBy = callerHasAttendance
    ? []
    : [...invitations.values()].sort(
        (left, right) =>
          (memberOrder.get(left.userId) ?? Number.MAX_SAFE_INTEGER) -
          (memberOrder.get(right.userId) ?? Number.MAX_SAFE_INTEGER),
      );

  return { attendances, invitedBy };
}
