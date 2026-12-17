import { attendanceShared } from "./shared.ts";
import type { AttendanceServiceOptions } from "./shared.ts";

/**
 * 本人の記録に書いた名前だけを返す。同じ名前は1件にし、最後に使った記録の新しい順で20件までにする。
 * @throws {GroupError} `unauthenticated`、`not_registered`、`account_closing`。
 */
export async function listCompanionNames(
  options: AttendanceServiceOptions,
  authUserId: string | null,
): Promise<string[]> {
  const { access, query } = attendanceShared(options);
  const actor = await access.requireUser(authUserId);
  const { results } = await query(
    `SELECT c.name AS name, max(r.recorded_at) AS lastRecordedAt
    FROM attendance_companions c
    JOIN attendance_attendance_records r ON r.attendance_id = c.attendance_id
    JOIN attendance_attendances a ON a.id = r.attendance_id
    WHERE a.user_id = ? AND c.name IS NOT NULL
    GROUP BY c.name
    ORDER BY lastRecordedAt DESC, c.name ASC
    LIMIT 20`,
    actor.id,
  ).all<{ name: string; lastRecordedAt: number }>();
  return results.map((row) => row.name);
}
