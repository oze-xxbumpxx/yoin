import { GroupError, isUuid7 } from "../group/index.ts";
import { attendanceShared, firstConcertArtistColorSql, japanToday } from "./shared.ts";
import type {
  AttendanceServiceOptions,
  AttendanceYear,
  BindValue,
  MyAttendanceListItem,
  Query,
} from "./shared.ts";

export type MyAttendanceListQuery = {
  when?: string | null;
  year?: string | null;
  groupId?: string | null;
};

type MyAttendanceRow = {
  attendanceId: string;
  title: string | null;
  date: string | null;
  venueName: string | null;
  artistColor: string | null;
  concertId: string | null;
  groupId: string | null;
  groupName: string | null;
  hasRecord: 0 | 1;
  snapshot: 0 | 1;
};

type AttendanceYearRow = {
  year: number;
  upcomingCount: number;
  pastCount: number;
};

const concertDate = "COALESCE(c.date, s.date)";

function invalid(path: string, code = "invalid"): never {
  throw new GroupError("invalid_input", { errors: [{ path, code }] });
}

function normalizeListQuery(input: MyAttendanceListQuery) {
  const when = input.when ?? "upcoming";
  if (when !== "upcoming" && when !== "past") invalid("when");
  if (input.year !== null && input.year !== undefined && !/^\d{4}$/u.test(input.year)) {
    invalid("year");
  }
  if (input.groupId !== null && input.groupId !== undefined && !isUuid7(input.groupId)) {
    invalid("groupId");
  }
  return {
    when,
    year: input.year ?? null,
    groupId: input.groupId ?? null,
  };
}

function mapMyAttendance(row: MyAttendanceRow): MyAttendanceListItem {
  if (row.title === null || row.date === null || row.venueName === null) {
    throw new Error("Attendance concert details missing");
  }
  return {
    attendanceId: row.attendanceId,
    title: row.title,
    date: row.date,
    venueName: row.venueName,
    artistColor: row.artistColor,
    concertId: row.concertId,
    groupId: row.groupId,
    groupName: row.groupName,
    hasRecord: row.hasRecord === 1,
    snapshot: row.snapshot === 1,
  };
}

async function requireGroupMember(
  query: Query,
  userId: string,
  groupId: string,
) {
  const row = await query(
    `SELECT g.id
    FROM groups_groups g
    JOIN groups_members m ON m.group_id = g.id
    WHERE g.id = ? AND m.user_id = ? AND m.status = 'active'`,
    groupId,
    userId,
  ).first<{ id: string }>();
  if (row === null) throw new GroupError("not_found");
}

/**
 * `when`を省略したときは`upcoming`にそろえる。`groupId`を付けたときは写しを返さない。
 * @throws {GroupError} `unauthenticated`・`not_registered`・`account_closing`、
 * `groupId`のグループのメンバーでないときは`not_found`、不正な絞り込みは`invalid_input`。
 */
export async function listMyAttendances(
  options: AttendanceServiceOptions,
  authUserId: string | null,
  input: MyAttendanceListQuery = {},
): Promise<MyAttendanceListItem[]> {
  const { access, query, now } = attendanceShared(options);
  const actor = await access.requireUser(authUserId);
  const filter = normalizeListQuery(input);
  if (filter.groupId !== null) {
    await requireGroupMember(query, actor.id, filter.groupId);
  }

  const direction = filter.when === "upcoming" ? "ASC" : "DESC";
  const comparison = filter.when === "upcoming" ? ">=" : "<";
  const conditions = ["a.user_id = ?", `${concertDate} ${comparison} ?`];
  const values: BindValue[] = [actor.id, japanToday(now())];
  if (filter.year !== null) {
    conditions.push(`substr(${concertDate}, 1, 4) = ?`);
    values.push(filter.year);
  }
  if (filter.groupId !== null) {
    conditions.push("a.group_id = ?", "a.concert_id IS NOT NULL");
    values.push(filter.groupId);
  }

  const { results } = await query(
    `SELECT a.id AS attendanceId,
      COALESCE(c.title, t.name, s.title) AS title,
      ${concertDate} AS date,
      COALESCE(v.name, s.venue_name) AS venueName,
      ${firstConcertArtistColorSql} AS artistColor,
      a.concert_id AS concertId,
      a.group_id AS groupId,
      CASE WHEN s.attendance_id IS NULL THEN g.name ELSE NULL END AS groupName,
      r.attendance_id IS NOT NULL AS hasRecord,
      s.attendance_id IS NOT NULL AS snapshot
    FROM attendance_attendances a
    LEFT JOIN catalog_concerts c ON c.id = a.concert_id AND c.group_id = a.group_id
    LEFT JOIN catalog_venues v ON v.group_id = c.group_id AND v.id = c.venue_id
    LEFT JOIN catalog_tours t ON t.group_id = c.group_id AND t.id = c.tour_id
    LEFT JOIN groups_groups g ON g.id = a.group_id
    LEFT JOIN attendance_concert_snapshots s ON s.attendance_id = a.id
    LEFT JOIN attendance_attendance_records r ON r.attendance_id = a.id
    WHERE ${conditions.join(" AND ")}
    ORDER BY ${concertDate} ${direction}, a.id ASC`,
    ...values,
  ).all<MyAttendanceRow>();
  return results.map(mapMyAttendance);
}

/**
 * 年ごとの件数は、その年の全部の参戦を日本時間の今日で`upcoming`と`past`へ分ける。
 * @throws {GroupError} `unauthenticated`・`not_registered`・`account_closing`。
 */
export async function listAttendanceYears(
  options: AttendanceServiceOptions,
  authUserId: string | null,
): Promise<AttendanceYear[]> {
  const { access, query, now } = attendanceShared(options);
  const actor = await access.requireUser(authUserId);
  const today = japanToday(now());
  const { results } = await query(
    `SELECT CAST(substr(${concertDate}, 1, 4) AS INTEGER) AS year,
      SUM(CASE WHEN ${concertDate} >= ? THEN 1 ELSE 0 END) AS upcomingCount,
      SUM(CASE WHEN ${concertDate} < ? THEN 1 ELSE 0 END) AS pastCount
    FROM attendance_attendances a
    LEFT JOIN catalog_concerts c ON c.id = a.concert_id AND c.group_id = a.group_id
    LEFT JOIN attendance_concert_snapshots s ON s.attendance_id = a.id
    WHERE a.user_id = ? AND ${concertDate} IS NOT NULL
    GROUP BY substr(${concertDate}, 1, 4)
    ORDER BY year DESC`,
    today,
    today,
    actor.id,
  ).all<AttendanceYearRow>();
  return results.map((row) => ({
    year: Number(row.year),
    upcomingCount: Number(row.upcomingCount),
    pastCount: Number(row.pastCount),
  }));
}
