import { GroupError, isUuid7 } from "../group/index.ts";
import { attendanceShared, parseJsonArray } from "./shared.ts";
import type {
  AttendanceServiceOptions,
  CompanionResponse,
  MyAttendanceDetail,
  Query,
  SnapshotSetlistItem,
} from "./shared.ts";

type DetailRow = {
  attendanceId: string;
  groupId: string | null;
  concertId: string | null;
  concertTitle: string | null;
  concertDate: string | null;
  concertVenueName: string | null;
  tourName: string | null;
  groupName: string | null;
  snapshotAttendanceId: string | null;
  snapshotTitle: string | null;
  snapshotDate: string | null;
  snapshotVenueName: string | null;
  snapshotArtistNames: string | null;
  snapshotSetlist: string | null;
  recordAttendanceId: string | null;
  seat: string | null;
  comment: string | null;
  hiddenCompanionCount: number | null;
};

type CompanionRow = {
  userId: string | null;
  name: string | null;
  displayName: string | null;
};

function invalidAttendanceId(): never {
  throw new GroupError("invalid_input", {
    errors: [{ path: "attendanceId", code: "invalid" }],
  });
}

function isStringJsonArrayItem(item: unknown): item is string {
  return typeof item === "string";
}

function isSnapshotSetlistItem(item: unknown): item is SnapshotSetlistItem {
  if (item === null || typeof item !== "object" || Array.isArray(item)) {
    return false;
  }
  const value = item as Record<string, unknown>;
  return (
    typeof value.title === "string" &&
    typeof value.position === "number" &&
    Number.isFinite(value.position) &&
    (value.artistName === null || typeof value.artistName === "string") &&
    (value.note === null || typeof value.note === "string")
  );
}

function snapshotSetlist(value: string): SnapshotSetlistItem[] {
  return parseJsonArray(value, isSnapshotSetlistItem).map((item) => ({
    title: item.title,
    position: item.position,
    artistName: item.artistName,
    note: item.note,
  }));
}

function snapshotArtistNames(value: string): string[] {
  return parseJsonArray(value, isStringJsonArrayItem);
}

async function detailRow(
  query: Query,
  attendanceId: string,
  userId: string,
) {
  return query(
    `SELECT a.id AS attendanceId, a.group_id AS groupId, a.concert_id AS concertId,
      c.title AS concertTitle, c.date AS concertDate, v.name AS concertVenueName,
      t.name AS tourName, g.name AS groupName,
      s.attendance_id AS snapshotAttendanceId, s.title AS snapshotTitle,
      s.date AS snapshotDate, s.venue_name AS snapshotVenueName,
      s.artist_names AS snapshotArtistNames, s.setlist AS snapshotSetlist,
      r.attendance_id AS recordAttendanceId, r.seat, r.comment,
      r.hidden_companion_count AS hiddenCompanionCount
    FROM attendance_attendances a
    LEFT JOIN catalog_concerts c ON c.id = a.concert_id AND c.group_id = a.group_id
    LEFT JOIN catalog_tours t ON t.group_id = c.group_id AND t.id = c.tour_id
    LEFT JOIN catalog_venues v ON v.group_id = c.group_id AND v.id = c.venue_id
    LEFT JOIN groups_groups g ON g.id = a.group_id
    LEFT JOIN attendance_concert_snapshots s ON s.attendance_id = a.id
    LEFT JOIN attendance_attendance_records r ON r.attendance_id = a.id
    WHERE a.id = ? AND a.user_id = ?`,
    attendanceId,
    userId,
  ).first<DetailRow>();
}

async function normalArtistNames(
  query: Query,
  concertId: string,
) {
  const { results } = await query(
    `SELECT a.name
    FROM catalog_concert_artists ca
    JOIN catalog_artists a ON a.id = ca.artist_id
    WHERE ca.concert_id = ?
    ORDER BY ca.position, a.id`,
    concertId,
  ).all<{ name: string }>();
  return results.map((row) => row.name);
}

async function companionRows(
  query: Query,
  attendanceId: string,
) {
  const { results } = await query(
    `SELECT c.user_id AS userId, c.name, u.display_name AS displayName
    FROM attendance_companions c
    LEFT JOIN groups_users u ON u.id = c.user_id
    WHERE c.attendance_id = ?
    ORDER BY c.rowid`,
    attendanceId,
  ).all<CompanionRow>();
  return results;
}

function companionsForNormal(rows: readonly CompanionRow[]): CompanionResponse[] {
  return rows.map((row) => {
    if (row.name !== null) return { name: row.name };
    if (row.userId === null || row.displayName === null) {
      throw new Error("Companion display name missing");
    }
    return { userId: row.userId, displayName: row.displayName };
  });
}

function recordFromRow(
  row: DetailRow,
  companions: readonly CompanionRow[],
  snapshot: boolean,
): MyAttendanceDetail["record"] {
  if (row.recordAttendanceId === null) return null;
  const hiddenCompanionCount = row.hiddenCompanionCount ?? 0;
  if (snapshot) {
    return {
      seat: row.seat,
      comment: row.comment,
      hiddenCompanionCount,
      companions: [],
      companionCount: companions.length + hiddenCompanionCount,
    };
  }
  return {
    seat: row.seat,
    comment: row.comment,
    hiddenCompanionCount,
    companions: companionsForNormal(companions),
  };
}

function normalDetail(
  row: DetailRow,
  artistNames: string[],
  record: MyAttendanceDetail["record"],
): MyAttendanceDetail {
  const title = row.concertTitle ?? row.tourName;
  if (
    row.groupId === null ||
    row.concertId === null ||
    row.concertDate === null ||
    row.concertVenueName === null ||
    row.groupName === null ||
    title === null
  ) {
    throw new GroupError("not_found");
  }
  return {
    attendanceId: row.attendanceId,
    title,
    date: row.concertDate,
    venueName: row.concertVenueName,
    concertId: row.concertId,
    groupId: row.groupId,
    groupName: row.groupName,
    hasRecord: row.recordAttendanceId !== null,
    snapshot: false,
    artistNames,
    setlist: null,
    record,
  };
}

function snapshotDetail(
  row: DetailRow,
  record: MyAttendanceDetail["record"],
): MyAttendanceDetail {
  if (
    row.groupId !== null ||
    row.concertId !== null ||
    row.snapshotAttendanceId === null ||
    row.snapshotTitle === null ||
    row.snapshotDate === null ||
    row.snapshotVenueName === null ||
    row.snapshotArtistNames === null ||
    row.snapshotSetlist === null
  ) {
    throw new GroupError("not_found");
  }
  return {
    attendanceId: row.attendanceId,
    title: row.snapshotTitle,
    date: row.snapshotDate,
    venueName: row.snapshotVenueName,
    concertId: null,
    groupId: null,
    groupName: null,
    hasRecord: row.recordAttendanceId !== null,
    snapshot: true,
    artistNames: snapshotArtistNames(row.snapshotArtistNames),
    setlist: snapshotSetlist(row.snapshotSetlist),
    record,
  };
}

/**
 * 本人の参戦だけを返す。写しでは同行者を個別に返さず、人数だけにそろえる。
 * @throws {GroupError} `unauthenticated`・`not_registered`・`account_closing`、
 * `invalid_input`（IDの形）、`not_found`（参戦が無い・他人の参戦・消えた参戦・写しが無い）。
 */
export async function getMyAttendance(
  options: AttendanceServiceOptions,
  authUserId: string | null,
  attendanceId: string,
): Promise<MyAttendanceDetail> {
  const { access, query } = attendanceShared(options);
  const actor = await access.requireUser(authUserId);
  if (!isUuid7(attendanceId)) invalidAttendanceId();
  const row = await detailRow(query, attendanceId, actor.id);
  if (row === null) throw new GroupError("not_found");

  const snapshot = row.concertId === null;
  const companions = row.recordAttendanceId === null
    ? []
    : await companionRows(query, attendanceId);
  const record = recordFromRow(row, companions, snapshot);
  if (snapshot) return snapshotDetail(row, record);
  return normalDetail(
    row,
    row.concertId === null ? [] : await normalArtistNames(query, row.concertId),
    record,
  );
}
