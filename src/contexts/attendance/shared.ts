import { GroupError, groupAccess } from "../group/index.ts";
import type { GroupDatabase, GroupStatement } from "../group/index.ts";

export type BindValue = string | number | null;
export type Query = (sql: string, ...values: BindValue[]) => GroupStatement;
export type AttendanceServiceOptions = {
  db: GroupDatabase;
  now?: () => number;
};

export type AttendanceRow = {
  id: string;
  userId: string;
  groupId: string | null;
  concertId: string | null;
  createdAt: number;
};
export type AttendanceRecordRow = {
  attendanceId: string;
  seat: string | null;
  comment: string | null;
  hiddenCompanionCount: number;
  recordedAt: number;
};
export type AttendanceCompanionRow = {
  id: string;
  attendanceId: string;
  userId: string | null;
  name: string | null;
};
export type ConcertSnapshotRow = {
  attendanceId: string;
  title: string;
  date: string;
  venueName: string;
  artistNames: string;
  artistNameKeys: string;
  setlist: string;
  takenAt: number;
};

export type MemberCompanion = { userId: string; displayName: string };
export type NamedCompanion = { name: string };
export type CompanionResponse = MemberCompanion | NamedCompanion;
export type AttendanceResponse = {
  id: string;
  userId: string;
  groupId: string | null;
  concertId: string | null;
  createdAt: string;
};
export type AttendanceRecordResponse = {
  seat: string | null;
  comment: string | null;
  hiddenCompanionCount: number;
  companions: CompanionResponse[];
};
export type SnapshotAttendanceRecordResponse = Omit<AttendanceRecordResponse, "companions"> & {
  companions: [];
  companionCount: number;
};
export type ConcertAttendanceItem = {
  userId: string;
  displayName: string;
  attendanceId: string | null;
  record: AttendanceRecordResponse | null;
};
export type ConcertAttendancesResponse = {
  attendances: ConcertAttendanceItem[];
  invitedBy: { userId: string; displayName: string }[];
};
export type SnapshotSetlistItem = {
  title: string;
  position: number;
  artistName: string | null;
  note: string | null;
};
export type MyAttendanceListItem = {
  attendanceId: string;
  title: string;
  date: string;
  venueName: string;
  artistColor: string | null;
  concertId: string | null;
  groupId: string | null;
  groupName: string | null;
  hasRecord: boolean;
  snapshot: boolean;
};
export type AttendanceYear = {
  year: number;
  upcomingCount: number;
  pastCount: number;
};
export type MyAttendanceDetail = MyAttendanceListItem & {
  artistNames: string[];
  setlist: SnapshotSetlistItem[] | null;
  record: AttendanceRecordResponse | SnapshotAttendanceRecordResponse | null;
};
export type ArtistSummaryItem = {
  nameKey: string;
  displayName: string;
  count: number;
  dates: string[];
  artistColor: string | null;
};

export const firstConcertArtistColorSql = `(SELECT ar.color
  FROM catalog_concert_artists ca
  JOIN catalog_artists ar ON ar.id = ca.artist_id
  WHERE ca.concert_id = a.concert_id
  ORDER BY ca.position, ar.id
  LIMIT 1)`;

export function errorIs(error: unknown, fragment: string) {
  return error instanceof Error && (error.message.includes(fragment) ||
    (error.cause instanceof Error && error.cause.message.includes(fragment)));
}

export function isGuardFailure(error: unknown) {
  return errorIs(error, "CHECK constraint failed: write_guard");
}

export function isUniqueFailure(error: unknown, fragment: string) {
  return errorIs(error, "UNIQUE constraint failed") && errorIs(error, fragment);
}

export function isForeignKeyFailure(error: unknown) {
  return errorIs(error, "FOREIGN KEY constraint failed");
}

export function japanToday(now: number) {
  return new Date(now + 9 * 60 * 60_000).toISOString().slice(0, 10);
}

export function compareJapanDate(date: string, now: number) {
  return date.localeCompare(japanToday(now));
}

export function isJapanDateBeforeToday(date: string, now: number) {
  return compareJapanDate(date, now) < 0;
}

export function isJapanDateTodayOrBefore(date: string, now: number) {
  return compareJapanDate(date, now) <= 0;
}

export function attendanceWhen(date: string, now: number): "upcoming" | "past" {
  return isJapanDateBeforeToday(date, now) ? "past" : "upcoming";
}

export function nullIfEmpty(value: string): string | null {
  return value === "" ? null : value;
}

export function codePointLength(value: string) {
  return [...value].length;
}

export function stringifyJsonArray(value: readonly unknown[]) {
  return JSON.stringify(value);
}

export function parseJsonArray<T>(value: string, isItem: (item: unknown) => item is T): T[] {
  const parsed: unknown = JSON.parse(value);
  if (!Array.isArray(parsed)) throw new Error("JSON array expected");
  for (const item of parsed) {
    if (!isItem(item)) throw new Error("JSON array item has an unexpected shape");
  }
  return parsed as T[];
}

export function parseStringJsonArray(value: string): string[] {
  return parseJsonArray(value, (item): item is string => typeof item === "string");
}

export function attendanceShared({ db, now = Date.now }: AttendanceServiceOptions) {
  const query: Query = (sql, ...values) => db.prepare(sql).bind(...values);
  const access = groupAccess(db);

  async function readGroup(authUserId: string | null, groupId: string, write = false) {
    const result = await access.requireGroup(authUserId, groupId);
    if (write && result.group.status !== "active") throw new GroupError("group_closing");
    return result;
  }

  async function checkGuardFailure(error: unknown, authUserId: string | null, groupId: string) {
    if (!isGuardFailure(error)) throw error;
    const { group } = await access.requireGroup(authUserId, groupId);
    if (group.status !== "active") throw new GroupError("group_closing");
  }

  async function handleGuardFailure(error: unknown, authUserId: string | null, groupId: string): Promise<never> {
    await checkGuardFailure(error, authUserId, groupId);
    throw error;
  }

  return { access, query, readGroup, checkGuardFailure, handleGuardFailure, now };
}
