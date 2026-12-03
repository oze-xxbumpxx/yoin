import { hour } from "./duration.ts";
import type { GroupDatabase } from "./infrastructure/queries.ts";

const abandonedAuthUserIds = `SELECT auth_user.id FROM auth_user
  WHERE auth_user.createdAt < ?
    AND NOT EXISTS (
      SELECT 1 FROM groups_users WHERE groups_users.auth_user_id = auth_user.id
    )`;

/**
 * Removes Better Auth users that no `groups_users` row references when
 * `auth_user.createdAt` is strictly earlier than one hour before `now()`.
 * One hour is 3_600_000 milliseconds, the unit stored in `createdAt`.
 * The same batch removes those users' accounts, passkeys, and sessions.
 * A user with a `groups_users` row is kept. A second call deletes nothing more.
 * Names, email addresses, and credential material are not written to the log.
 */
export async function deleteAbandonedAuthUsers(db: GroupDatabase, now: () => number = Date.now): Promise<number> {
  const cutoff = now() - hour;
  // Child rows are selected from auth_user, so they have to go before that row.
  const deleted = await db.batch<{ id: string }>([
    db.prepare(`DELETE FROM auth_account WHERE userId IN (${abandonedAuthUserIds})`).bind(cutoff),
    db.prepare(`DELETE FROM auth_passkey WHERE userId IN (${abandonedAuthUserIds})`).bind(cutoff),
    db.prepare(`DELETE FROM auth_session WHERE userId IN (${abandonedAuthUserIds})`).bind(cutoff),
    db.prepare(`DELETE FROM auth_user WHERE id IN (${abandonedAuthUserIds}) RETURNING id`).bind(cutoff),
  ]);
  return deleted[3].results.length;
}
