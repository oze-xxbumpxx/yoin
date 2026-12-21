import { groupQueries, isGuardFailure } from "../group/index.ts";
import type { GroupDatabase, GroupStatement } from "../group/index.ts";
import { merchR2UsageMonth } from "./shared.ts";
import type { MerchStorage } from "./storage.ts";

const imageDeletionBatchSize = 10;
const imageConfirmationBatchSize = 5;
const expiredUploadBatchSize = 10;
const confirmationRetention = 15 * 60_000;

type BindValue = string | number | null;
type Query = (sql: string, ...values: BindValue[]) => GroupStatement;
type Guard = (condition: string, ...values: BindValue[]) => GroupStatement;

export type MerchImageCleanupDependencies = {
  db: GroupDatabase;
  storage: MerchStorage;
  now?: () => number;
};

export type MerchImageCleanupDatabaseDependencies = {
  db: GroupDatabase;
  now?: () => number;
};

export type ImageDeletionCleanupResult = {
  processed: number;
  deleted: number;
  failed: number;
};

export type ImageConfirmationCleanupResult = {
  processed: number;
  moved: number;
  skipped: number;
  deleted: number;
  failed: number;
};

export type ExpiredUploadCleanupResult = {
  processed: number;
  moved: number;
  skipped: number;
};

type ObjectDeletionRow = { objectKey: string };
type ImageConfirmationRow = {
  objectKey: string;
  groupId: string;
  userId: string;
  joinedAt: number;
  startedAt: number;
};
type UploadGrantRow = { objectKey: string; expiresAt: number };

function placeholders(count: number): string {
  return Array.from({ length: count }, () => "?").join(", ");
}

function incrementClassA(query: Query, month: string, amount: number): GroupStatement {
  return query(`INSERT INTO merch_r2_usage (month, class_a, class_b) VALUES (?, ?, 0)
    ON CONFLICT(month) DO UPDATE SET class_a = class_a + ?`, month, amount, amount);
}

async function countDeleteOperations(
  db: GroupDatabase,
  query: Query,
  timestamp: number,
  amount: number,
): Promise<void> {
  if (amount === 0) return;
  await db.batch([incrementClassA(query, merchR2UsageMonth(timestamp), amount)]);
}

async function deleteStorageObjects(
  db: GroupDatabase,
  query: Query,
  storage: MerchStorage,
  rows: ObjectDeletionRow[],
): Promise<{ deleted: number; failed: number }> {
  const deletedKeys: string[] = [];
  const failedKeys: string[] = [];
  for (const row of rows) {
    try {
      await storage.delete(row.objectKey);
      deletedKeys.push(row.objectKey);
    } catch {
      failedKeys.push(row.objectKey);
    }
  }
  await db.batch([
    ...(deletedKeys.length === 0 ? [] : [
      query(`DELETE FROM merch_object_deletions WHERE object_key IN (${placeholders(deletedKeys.length)})`, ...deletedKeys),
    ]),
    ...(failedKeys.length === 0 ? [] : [
      query(`UPDATE merch_object_deletions SET attempts = attempts + 1
        WHERE object_key IN (${placeholders(failedKeys.length)})`, ...failedKeys),
    ]),
  ]);
  return { deleted: deletedKeys.length, failed: failedKeys.length };
}

/** R2から消せたキーだけ削除待ちの行を消す。deleteを呼ぶ前にclass Aを数え、失敗したキーは`attempts`を足して残す。 */
export async function processImageDeletions(
  dependencies: MerchImageCleanupDependencies,
  limit = imageDeletionBatchSize,
): Promise<ImageDeletionCleanupResult> {
  const { db, storage } = dependencies;
  const now = dependencies.now ?? Date.now;
  const { query } = groupQueries(db);
  const rows = await query(`SELECT object_key AS objectKey FROM merch_object_deletions
    ORDER BY attempts ASC, requested_at ASC, object_key ASC LIMIT ?`, limit).all<ObjectDeletionRow>();
  const result: ImageDeletionCleanupResult = { processed: rows.results.length, deleted: 0, failed: 0 };
  if (rows.results.length === 0) return result;
  await countDeleteOperations(db, query, now(), rows.results.length);
  const deleted = await deleteStorageObjects(db, query, storage, rows.results);
  result.deleted = deleted.deleted;
  result.failed = deleted.failed;
  return result;
}

function confirmationMoveGuard(guard: Guard, row: ImageConfirmationRow): GroupStatement {
  return guard(`SELECT 1 WHERE
    EXISTS (
      SELECT 1 FROM merch_image_confirmations
      WHERE object_key = ? AND group_id = ? AND user_id = ? AND joined_at = ? AND started_at = ?
    )
    AND NOT EXISTS (
      SELECT 1 FROM merch_image_confirmations
      WHERE object_key = ?
        AND NOT (group_id = ? AND user_id = ? AND joined_at = ? AND started_at = ?)
    )
    AND NOT EXISTS (SELECT 1 FROM merch_items WHERE image_key = ?)
    AND NOT EXISTS (SELECT 1 FROM merch_drafts WHERE json_extract(payload, '$.imageKey') = ?)`,
  row.objectKey, row.groupId, row.userId, row.joinedAt, row.startedAt,
  row.objectKey, row.groupId, row.userId, row.joinedAt, row.startedAt,
  row.objectKey, row.objectKey);
}

/** 15分より前の確定中だけを削除待ちへ移し、移せたキーからR2のオブジェクトを消す。品目か下書きが使うキーは残す。 */
export async function processImageConfirmations(
  dependencies: MerchImageCleanupDependencies,
  limit = imageConfirmationBatchSize,
): Promise<ImageConfirmationCleanupResult> {
  const { db, storage } = dependencies;
  const now = dependencies.now ?? Date.now;
  const { query, guard } = groupQueries(db);
  const timestamp = now();
  const cutoff = timestamp - confirmationRetention;
  const rows = await query(`SELECT object_key AS objectKey, group_id AS groupId, user_id AS userId,
      joined_at AS joinedAt, started_at AS startedAt
    FROM merch_image_confirmations
    WHERE started_at < ?
      AND NOT EXISTS (SELECT 1 FROM merch_items WHERE image_key = merch_image_confirmations.object_key)
      AND NOT EXISTS (
        SELECT 1 FROM merch_drafts WHERE json_extract(payload, '$.imageKey') = merch_image_confirmations.object_key
      )
    ORDER BY started_at ASC, object_key ASC LIMIT ?`, cutoff, limit).all<ImageConfirmationRow>();
  const result: ImageConfirmationCleanupResult = {
    processed: rows.results.length,
    moved: 0,
    skipped: 0,
    deleted: 0,
    failed: 0,
  };
  const movedRows: ObjectDeletionRow[] = [];
  for (const row of rows.results) {
    try {
      await db.batch([
        confirmationMoveGuard(guard, row),
        query("DELETE FROM merch_image_confirmations WHERE object_key = ?", row.objectKey),
        query(`INSERT INTO merch_object_deletions (object_key, requested_at, attempts) VALUES (?, ?, 0)
          ON CONFLICT(object_key) DO NOTHING`, row.objectKey, timestamp),
      ]);
    } catch (error) {
      if (!isGuardFailure(error)) throw error;
      result.skipped += 1;
      continue;
    }
    result.moved += 1;
    movedRows.push({ objectKey: row.objectKey });
  }
  if (movedRows.length === 0) return result;
  await countDeleteOperations(db, query, timestamp, movedRows.length);
  const deleted = await deleteStorageObjects(db, query, storage, movedRows);
  result.deleted = deleted.deleted;
  result.failed = deleted.failed;
  return result;
}

/** 期限を過ぎた一時置き場の行だけを削除待ちへ移す。R2からの削除は`processImageDeletions`に任せる。 */
export async function cleanupExpiredUploads(
  dependencies: MerchImageCleanupDatabaseDependencies,
  limit = expiredUploadBatchSize,
): Promise<ExpiredUploadCleanupResult> {
  const { db } = dependencies;
  const now = dependencies.now ?? Date.now;
  const { query } = groupQueries(db);
  const timestamp = now();
  const rows = await query(`SELECT object_key AS objectKey, expires_at AS expiresAt FROM merch_upload_grants
    WHERE expires_at < ?
    ORDER BY expires_at ASC, object_key ASC LIMIT ?`, timestamp, limit).all<UploadGrantRow>();
  const result: ExpiredUploadCleanupResult = { processed: rows.results.length, moved: 0, skipped: 0 };
  if (rows.results.length === 0) return result;
  const keys = rows.results.map((row) => row.objectKey);
  const values = rows.results.flatMap((row): BindValue[] => [row.objectKey, timestamp]);
  await db.batch([
    query(`DELETE FROM merch_upload_grants WHERE object_key IN (${placeholders(keys.length)})`, ...keys),
    query(`INSERT INTO merch_object_deletions (object_key, requested_at, attempts)
      VALUES ${rows.results.map(() => "(?, ?, 0)").join(", ")}
      ON CONFLICT(object_key) DO NOTHING`, ...values),
  ]);
  result.moved = rows.results.length;
  return result;
}
