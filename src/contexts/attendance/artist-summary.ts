import { attendanceShared, japanToday } from "./shared.ts";
import type { ArtistSummaryItem, AttendanceServiceOptions } from "./shared.ts";

type ArtistEventRow = {
  nameKey: string;
  displayName: string | null;
  date: string;
  title: string;
  concertId: string | null;
  groupId: string | null;
  artistColor: string | null;
};

/**
 * 行った参戦だけを集計する。`dates`と`attendances`は同じ並びの新しい順で、表示名は最後に行った参戦のもの。
 * `dates`は前の版の画面のために残す。`attendances`の`concertId`と`groupId`はグループのある参戦だけに入り、写しの参戦はnull。
 * 公演名は、題の無いツアーの公演ではツアーの名にする。
 * @throws {GroupError} `unauthenticated`、`not_registered`、`account_closing`。
 */
export async function getArtistSummary(
  options: AttendanceServiceOptions,
  authUserId: string | null,
): Promise<ArtistSummaryItem[]> {
  const { access, query, now } = attendanceShared(options);
  const actor = await access.requireUser(authUserId);
  const today = japanToday(now());
  const { results } = await query(
    `SELECT nameKey, displayName, date, title, concertId, groupId, artistColor FROM (
      SELECT ar.name_key AS nameKey, ar.name AS displayName, c.date AS date,
        COALESCE(c.title, t.name) AS title, c.id AS concertId, a.group_id AS groupId, ar.color AS artistColor
      FROM attendance_attendances a
      JOIN catalog_concerts c ON c.id = a.concert_id AND c.group_id = a.group_id
      JOIN catalog_concert_artists ca ON ca.concert_id = c.id
      JOIN catalog_artists ar ON ar.id = ca.artist_id
      LEFT JOIN catalog_tours t ON t.group_id = c.group_id AND t.id = c.tour_id
      WHERE a.user_id = ? AND c.date < ?
      UNION ALL
      SELECT keyRows.value AS nameKey,
        json_extract(s.artist_names, '$[' || keyRows.key || ']') AS displayName,
        s.date AS date,
        s.title AS title,
        NULL AS concertId,
        NULL AS groupId,
        NULL AS artistColor
      FROM attendance_attendances a
      JOIN attendance_concert_snapshots s ON s.attendance_id = a.id
      JOIN json_each(s.artist_name_keys) AS keyRows
      WHERE a.user_id = ? AND a.concert_id IS NULL AND s.date < ?
    ) ORDER BY nameKey, date DESC`,
    actor.id,
    today,
    actor.id,
    today,
  ).all<ArtistEventRow>();

  const byNameKey = new Map<string, ArtistSummaryItem & { lastDate: string }>();
  for (const row of results) {
    if (row.displayName === null)
      throw new Error("Snapshot artist display name missing");
    const attendance = {
      date: row.date,
      title: row.title,
      concertId: row.concertId,
      groupId: row.groupId,
    };
    const existing = byNameKey.get(row.nameKey);
    if (existing === undefined) {
      byNameKey.set(row.nameKey, {
        nameKey: row.nameKey,
        displayName: row.displayName,
        count: 1,
        dates: [row.date],
        attendances: [attendance],
        artistColor: row.artistColor,
        lastDate: row.date,
      });
    } else {
      existing.count += 1;
      existing.dates.push(row.date);
      existing.attendances.push(attendance);
    }
  }

  return [...byNameKey.values()]
    .sort((left, right) =>
      right.count - left.count ||
      right.lastDate.localeCompare(left.lastDate) ||
      left.nameKey.localeCompare(right.nameKey)
    )
    .map(({ lastDate: _lastDate, ...item }) => item);
}
