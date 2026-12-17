import type { GroupDatabase } from "../group/index.ts";

/** 認証とグループの確認は呼び出し側で済ませる。件数だけを返し、行の中身は返さない。 */
export async function countAttendancesByConcert(
  db: GroupDatabase, groupId: string, concertId: string,
): Promise<number> {
  const row = await db.prepare(`SELECT count(*) AS attendanceCount FROM attendance_attendances
    WHERE group_id = ? AND concert_id = ? AND concert_id IS NOT NULL`).bind(groupId, concertId)
    .first<{ attendanceCount: number }>();
  return Number(row?.attendanceCount ?? 0);
}
