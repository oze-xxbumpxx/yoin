import { artistColorForName, normalizeArtistName } from "../../../src/contexts/catalog/index.ts";
import { newUuid7 } from "../../../src/contexts/group/index.ts";
import { japanDateInput } from "./dates.ts";
import { executeD1, rows, sqlText } from "./void-runtime.ts";

export type SeededConcertAttendances = {
  concertId: string;
  title: string;
  date: string;
  venueName: string;
  artistName: string;
  attendances: { userId: string; attendanceId: string }[];
};

export function seedConcertAttendances(input: {
  groupId: string;
  title: string;
  dateOffsetDays: number;
  userIds: readonly string[];
  artistName: string;
  venueName?: string;
}): SeededConcertAttendances {
  const now = Date.now();
  const concertId = newUuid7(now);
  const venueId = newUuid7(now + 1);
  const artistId = newUuid7(now + 2);
  const date = japanDateInput(input.dateOffsetDays);
  const venueName = input.venueName ?? "GM25ホール";
  const statements = [
    `INSERT INTO catalog_artists (id, group_id, name, name_key, color)
    VALUES (${sqlText(artistId)}, ${sqlText(input.groupId)}, ${sqlText(input.artistName)}, ${sqlText(normalizeArtistName(input.artistName))}, ${sqlText(artistColorForName(input.artistName))})`,
    `INSERT INTO catalog_venues (id, group_id, name, nearest_station)
    VALUES (${sqlText(venueId)}, ${sqlText(input.groupId)}, ${sqlText(venueName)}, 'GM25駅')`,
    `INSERT INTO catalog_concerts (id, group_id, tour_id, venue_id, title, date, doors_open_at, starts_at, official_url)
    VALUES (${sqlText(concertId)}, ${sqlText(input.groupId)}, NULL, ${sqlText(venueId)}, ${sqlText(input.title)}, ${sqlText(date)}, '17:30', '18:00', NULL)`,
    `INSERT INTO catalog_concert_artists (concert_id, artist_id, position)
    VALUES (${sqlText(concertId)}, ${sqlText(artistId)}, 1)`,
  ];
  const attendances = input.userIds.map((userId, index) => ({
    userId,
    attendanceId: newUuid7(now + 10 + index),
  }));
  for (const [index, attendance] of attendances.entries()) {
    statements.push(
      `INSERT INTO attendance_attendances (id, user_id, group_id, concert_id, created_at)
      VALUES (${sqlText(attendance.attendanceId)}, ${sqlText(attendance.userId)}, ${sqlText(input.groupId)}, ${sqlText(concertId)}, ${now + index})`,
      `INSERT INTO attendance_attendance_records (attendance_id, seat, comment, hidden_companion_count, recorded_at)
      VALUES (${sqlText(attendance.attendanceId)}, NULL, NULL, 0, ${now + index})`,
    );
  }
  executeD1("DB", `${statements.join(";\n")};`);
  return { concertId, title: input.title, date, venueName, artistName: input.artistName, attendances };
}

export type FirstSliceUserIdentity = {
  authUserId: string;
  userId: string;
  personalGroupId: string;
};

export function readFirstSliceUserIdentity(displayName: string): FirstSliceUserIdentity {
  const row = rows<{
    auth_user_id: string;
    user_id: string;
    personal_group_id: string | null;
  }>(executeD1(
    "DB",
    `SELECT u.auth_user_id, u.id AS user_id, personal.id AS personal_group_id
    FROM groups_users u
    LEFT JOIN groups_groups personal ON personal.owner_user_id = u.id AND personal.kind = 'personal'
    WHERE u.display_name = ${sqlText(displayName)}
    ORDER BY u.created_at DESC, u.id DESC
    LIMIT 1`,
  ))[0] ?? null;
  if (row === null || row.personal_group_id === null) throw new Error(`seeded user is missing: ${displayName}`);
  return { authUserId: row.auth_user_id, userId: row.user_id, personalGroupId: row.personal_group_id };
}

export function seedEmptySharedGroup(input: {
  name: string;
  ownerUserId: string;
  memberUserIds: readonly string[];
}): string {
  const now = Date.now();
  const groupId = newUuid7(now);
  const memberships = [input.ownerUserId, ...input.memberUserIds].map((userId, index) =>
    `INSERT INTO groups_members (group_id, user_id, joined_at, status)
    VALUES (${sqlText(groupId)}, ${sqlText(userId)}, ${now + index}, 'active')`
  );
  executeD1(
    "DB",
    `INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at)
    VALUES (${sqlText(groupId)}, ${sqlText(input.name)}, ${sqlText(input.ownerUserId)}, 'shared', 'active', ${now});
${memberships.join(";\n")};`,
  );
  return groupId;
}

export function deleteEmptySharedGroup(groupId: string): void {
  executeD1(
    "DB",
    `DELETE FROM groups_recovery_links WHERE group_id = ${sqlText(groupId)};
DELETE FROM groups_invite_links WHERE group_id = ${sqlText(groupId)};
DELETE FROM groups_members WHERE group_id = ${sqlText(groupId)};
DELETE FROM groups_groups WHERE id = ${sqlText(groupId)};`,
  );
}
