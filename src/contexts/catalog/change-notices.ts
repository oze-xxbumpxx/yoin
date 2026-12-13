import { GroupError } from "../group/index.ts";
import { catalogShared, invalid, isGuardFailure } from "./shared.ts";
import type { CatalogServiceOptions } from "./shared.ts";

const timestampPattern = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/u;

function timestamp(value: unknown): number {
  if (value === undefined || value === null) invalid("seenAt", "required");
  if (typeof value !== "string") invalid("seenAt");
  const trimmed = value.trim();
  const match = timestampPattern.exec(trimmed);
  if (match === null) invalid("seenAt");
  const [, yearText, monthText, dayText, hourText, minuteText, secondText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = secondText === undefined ? 0 : Number(secondText);
  const calendar = new Date(Date.UTC(year, month - 1, day));
  if (month < 1 || month > 12 || calendar.getUTCFullYear() !== year || calendar.getUTCMonth() !== month - 1 ||
    calendar.getUTCDate() !== day || hour > 23 || minute > 59 || second > 59) invalid("seenAt");
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) invalid("seenAt");
  return parsed;
}

export function catalogChangeNoticesModule(options: CatalogServiceOptions) {
  const db = options.db;
  const now = options.now ?? Date.now;
  const { access, query, readGroup, checkGuardFailure } = catalogShared({ ...options, now });

  function concertGuard(groupId: string, concertId: string) {
    return query(`INSERT INTO write_guards (ok) SELECT 0 WHERE NOT EXISTS (
      SELECT 1 FROM catalog_concerts WHERE id = ? AND group_id = ?
    )`, concertId, groupId);
  }

  async function concertExists(groupId: string, concertId: string) {
    const row = await query("SELECT id FROM catalog_concerts WHERE id = ? AND group_id = ?", concertId, groupId)
      .first<{ id: string }>();
    return row !== null;
  }

  async function handleGuardFailure(error: unknown, authUserId: string | null, groupId: string, concertId: string): Promise<never> {
    if (!isGuardFailure(error)) throw error;
    await checkGuardFailure(error, authUserId, groupId);
    if (!await concertExists(groupId, concertId)) throw new GroupError("not_found");
    throw error;
  }

  async function clearChangeNotice(authUserId: string | null, groupId: string, concertId: string, input: unknown) {
    const { actor } = await readGroup(authUserId, groupId, true);
    const seenAt = timestamp(input);
    if (!await concertExists(groupId, concertId)) throw new GroupError("not_found");
    try {
      await db.batch([
        access.membershipGuard(actor.id, groupId),
        concertGuard(groupId, concertId),
        query(`DELETE FROM catalog_concert_change_notices
          WHERE concert_id = ? AND user_id = ? AND changed_at <= ?`, concertId, actor.id, seenAt),
      ]);
    } catch (error) {
      await handleGuardFailure(error, authUserId, groupId, concertId);
    }
  }

  async function deleteChangeNoticesForUser(groupId: string, userId: string) {
    await query("DELETE FROM catalog_concert_change_notices WHERE group_id = ? AND user_id = ?", groupId, userId).all();
  }

  async function deleteChangeNoticesForGroup(groupId: string) {
    await query("DELETE FROM catalog_concert_change_notices WHERE group_id = ?", groupId).all();
  }

  return { clearChangeNotice, deleteChangeNoticesForUser, deleteChangeNoticesForGroup };
}
