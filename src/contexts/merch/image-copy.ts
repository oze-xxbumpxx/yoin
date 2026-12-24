import { GroupError, groupAccess, groupQueries, isGuardFailure, isUuid7, newUuid7 } from "../group/index.ts";
import type { GroupDatabase, GroupStatement } from "../group/index.ts";
import {
  merchDraftObjectKey,
  merchImageObjectCountSql,
  merchItemObjectKey,
  merchR2ClassAMonthlyLimit,
  merchR2ClassBMonthlyLimit,
  merchR2ObjectLimit,
  merchR2UsageMonth,
} from "./shared.ts";
import {
  claimMerchObjectDeletions,
  completeMerchObjectDeletionClaims,
  releaseMerchObjectDeletionClaims,
} from "./object-deletion-claims.ts";
import type { MerchStorage, MerchStorageObject } from "./storage.ts";

type BindValue = string | number | null;
type Query = (sql: string, ...values: BindValue[]) => GroupStatement;
type Guard = (condition: string, ...values: BindValue[]) => GroupStatement;

export type MerchImageCopySource =
  | { kind: "upload"; key: string }
  | { kind: "draft"; key: string };

export type MerchImageCopyTarget =
  | { kind: "draft"; draftId: string }
  | { kind: "item"; itemId: string };

export type MerchImageCopyFinalizeContext = {
  sourceKey: string;
  destinationKey: string;
  actorUserId: string;
  joinedAt: number;
  startedAt: number;
};

export type ConfirmImageCopyInput = {
  source: MerchImageCopySource;
  target: MerchImageCopyTarget;
  finalizeStatements: (copy: MerchImageCopyFinalizeContext) => GroupStatement[];
};

export type MerchImageCopyDependencies = {
  db: GroupDatabase;
  storage: MerchStorage;
  now?: () => number;
  newGeneration?: (timestamp: number) => string;
};

type MemberRow = { joinedAt: number };
type UsageRow = { classA: number; classB: number };
type ConfirmationRow = { objectKey: string; joinedAt: number; startedAt: number };

/** 論理的なコピー先の基底キーを返す。実際のコピー先は、古い削除が届かないよう、この後ろに世代のUUIDv7を付ける。 */
export function merchImageCopyDestinationKey(
  target: MerchImageCopyTarget,
  sourceKey: string,
  groupId: string,
  userId: string,
  joinedAt: number,
): string | null {
  const parts = sourceKey.split("/");
  const uploadId = parts[0] === "uploads" ? parts[3] ?? null
    : parts[0] === "groups" && parts[2] === "drafts" ? parts[6] ?? null
    : null;
  if (uploadId === null || !isUuid7(uploadId)) return null;
  if (target.kind === "draft") {
    if (!isUuid7(target.draftId)) return null;
    return merchDraftObjectKey(groupId, userId, joinedAt, target.draftId, uploadId);
  }
  if (!isUuid7(target.itemId)) return null;
  return merchItemObjectKey(groupId, target.itemId, uploadId);
}

function keyParts(key: string): string[] | null {
  const parts = key.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) return null;
  return parts;
}

function sourceKeyHasValidShape(source: MerchImageCopySource, groupId: string, userId: string): boolean {
  const parts = keyParts(source.key);
  if (parts === null) return false;
  if (source.kind === "upload") {
    return parts.length === 4 && parts[0] === "uploads" && parts[1] === groupId && parts[2] === userId && isUuid7(parts[3]);
  }
  if (parts.length !== 7 && parts.length !== 8) return false;
  if (parts[0] !== "groups" || parts[1] !== groupId || parts[2] !== "drafts") return false;
  if (!isUuid7(parts[6])) return false;
  return parts.length === 7 || isUuid7(parts[7]);
}

function incrementUsage(query: Query, month: string, column: "class_a" | "class_b"): GroupStatement {
  return query(`INSERT INTO merch_r2_usage (month, class_a, class_b) VALUES (?, ?, ?)
    ON CONFLICT(month) DO UPDATE SET ${column} = ${column} + 1`,
  month, column === "class_a" ? 1 : 0, column === "class_b" ? 1 : 0);
}

async function readUsage(query: Query, month: string): Promise<UsageRow> {
  const row = await query("SELECT class_a AS classA, class_b AS classB FROM merch_r2_usage WHERE month = ?", month)
    .first<UsageRow>();
  return row ?? { classA: 0, classB: 0 };
}

async function objectCount(query: Query): Promise<number> {
  const row = await query(merchImageObjectCountSql).first<{ objectCount: number }>();
  return row?.objectCount ?? 0;
}

async function objectDeletionExists(query: Query, key: string): Promise<boolean> {
  return await query("SELECT 1 FROM merch_object_deletions WHERE object_key = ?", key).first() !== null;
}

async function readConfirmation(query: Query, key: string): Promise<ConfirmationRow | null> {
  return query(`SELECT object_key AS objectKey, joined_at AS joinedAt, started_at AS startedAt
    FROM merch_image_confirmations WHERE object_key = ?`, key).first<ConfirmationRow>();
}

export function merchImageKeyMatchesBase(imageKey: string | null, baseKey: string): boolean {
  if (imageKey === null) return false;
  if (imageKey === baseKey) return true;
  const prefix = `${baseKey}/`;
  return imageKey.startsWith(prefix) && isUuid7(imageKey.slice(prefix.length));
}

async function readFinalizedImageKey(
  query: Query,
  target: MerchImageCopyTarget,
  groupId: string,
): Promise<string | null> {
  if (target.kind === "item") {
    const row = await query("SELECT image_key AS imageKey FROM merch_items WHERE id = ? AND group_id = ?", target.itemId, groupId)
      .first<{ imageKey: string | null }>();
    return row?.imageKey ?? null;
  }
  const row = await query(`SELECT json_extract(payload, '$.imageKey') AS imageKey
    FROM merch_drafts WHERE id = ? AND group_id = ?`, target.draftId, groupId)
    .first<{ imageKey: string | null }>();
  return row?.imageKey ?? null;
}

async function readLogicalConfirmations(
  query: Query,
  baseKey: string,
  groupId: string,
  userId: string,
  joinedAt: number,
): Promise<ConfirmationRow[]> {
  const prefix = `${baseKey}/`;
  const rows = await query(`SELECT object_key AS objectKey, joined_at AS joinedAt, started_at AS startedAt
    FROM merch_image_confirmations
    WHERE group_id = ? AND user_id = ? AND joined_at = ?
      AND (object_key = ? OR substr(object_key, 1, length(?)) = ?)
    ORDER BY object_key ASC LIMIT 2`, groupId, userId, joinedAt, baseKey, prefix, prefix)
    .all<ConfirmationRow>();
  return rows.results;
}

async function requireCopyActor(db: GroupDatabase, authUserId: string | null, groupId: string) {
  const result = await groupAccess(db).requireGroup(authUserId, groupId);
  if (result.group.status !== "active") throw new GroupError("group_closing");
  const member = await db.prepare(`SELECT joined_at AS joinedAt FROM groups_members
    WHERE group_id = ? AND user_id = ?`).bind(groupId, result.actor.id).first<MemberRow>();
  if (member === null) throw new GroupError("not_found");
  return { actor: result.actor, joinedAt: member.joinedAt };
}

function joinedAtGuard(guard: Guard, groupId: string, userId: string, joinedAt: number): GroupStatement {
  return guard(`SELECT 1 FROM groups_members m
    JOIN groups_users u ON u.id = m.user_id
    JOIN groups_groups g ON g.id = m.group_id
    WHERE m.group_id = ? AND m.user_id = ? AND m.joined_at = ?
      AND m.status = 'active' AND u.status = 'active' AND g.status = 'active'`,
  groupId, userId, joinedAt);
}

function noObjectDeletionGuard(guard: Guard, key: string): GroupStatement {
  return guard("SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM merch_object_deletions WHERE object_key = ?)", key);
}

function logicalConfirmationGuard(
  guard: Guard,
  baseKey: string,
  groupId: string,
  userId: string,
  joinedAt: number,
  exceptKey: string | null,
): GroupStatement {
  const prefix = `${baseKey}/`;
  const values: BindValue[] = [groupId, userId, joinedAt, baseKey, prefix, prefix];
  if (exceptKey !== null) values.push(exceptKey);
  return guard(`SELECT 1 WHERE NOT EXISTS (
    SELECT 1 FROM merch_image_confirmations
    WHERE group_id = ? AND user_id = ? AND joined_at = ?
      AND (object_key = ? OR substr(object_key, 1, length(?)) = ?)${exceptKey === null ? "" : " AND object_key <> ?"}
  )`, ...values);
}

function unusedImageGuard(guard: Guard, key: string): GroupStatement {
  return guard(`SELECT 1 WHERE
    NOT EXISTS (SELECT 1 FROM merch_items WHERE image_key = ?)
    AND NOT EXISTS (SELECT 1 FROM merch_drafts WHERE json_extract(payload, '$.imageKey') = ?)`,
  key, key);
}

function copyCapacityGuard(guard: Guard, destinationKey: string, reusedKey: string | null): GroupStatement {
  const keys = reusedKey === null ? [destinationKey] : [destinationKey, reusedKey];
  return guard(`SELECT 1 WHERE
    EXISTS (SELECT 1 FROM merch_image_confirmations WHERE object_key IN (${keys.map(() => "?").join(", ")}))
    OR (${merchImageObjectCountSql}) < ?`,
  ...keys, merchR2ObjectLimit);
}

function copyUsageGuard(guard: Guard, month: string): GroupStatement {
  return guard(`SELECT 1 WHERE
    COALESCE((SELECT class_a FROM merch_r2_usage WHERE month = ?), 0) < ?
    AND COALESCE((SELECT class_b FROM merch_r2_usage WHERE month = ?), 0) < ?`,
  month, merchR2ClassAMonthlyLimit, month, merchR2ClassBMonthlyLimit);
}

function uploadSourceGuard(
  guard: Guard,
  sourceKey: string,
  groupId: string,
  userId: string,
  timestamp: number,
): GroupStatement {
  const prefix = `uploads/${groupId}/${userId}/`;
  return guard(`SELECT 1 WHERE
    EXISTS (
      SELECT 1 FROM merch_upload_grants
      WHERE object_key = ? AND expires_at > ?
        AND substr(object_key, 1, length(?)) = ?
        AND instr(substr(object_key, length(?) + 1), '/') = 0
    )
    AND NOT EXISTS (SELECT 1 FROM merch_object_deletions WHERE object_key = ?)`,
  sourceKey, timestamp, prefix, prefix, prefix, sourceKey);
}

function draftSourceGuard(guard: Guard, sourceKey: string): GroupStatement {
  return guard("SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM merch_object_deletions WHERE object_key = ?)", sourceKey);
}

async function uploadSourceIsUsable(
  query: Query,
  sourceKey: string,
  groupId: string,
  userId: string,
  timestamp: number,
): Promise<boolean> {
  const prefix = `uploads/${groupId}/${userId}/`;
  const row = await query(`SELECT 1 FROM merch_upload_grants
    WHERE object_key = ? AND expires_at > ?
      AND substr(object_key, 1, length(?)) = ?
      AND instr(substr(object_key, length(?) + 1), '/') = 0`,
  sourceKey, timestamp, prefix, prefix, prefix).first();
  return row !== null && !await objectDeletionExists(query, sourceKey);
}

async function sourceIsUsable(
  query: Query,
  source: MerchImageCopySource,
  groupId: string,
  userId: string,
  timestamp: number,
): Promise<boolean> {
  if (source.kind === "draft") return !await objectDeletionExists(query, source.key);
  return uploadSourceIsUsable(query, source.key, groupId, userId, timestamp);
}

async function copyCapacityIsAvailable(
  query: Query,
  hasConfirmation: boolean,
  month: string,
): Promise<boolean> {
  const [count, usage] = await Promise.all([
    objectCount(query),
    readUsage(query, month),
  ]);
  if (usage.classA >= merchR2ClassAMonthlyLimit || usage.classB >= merchR2ClassBMonthlyLimit) return false;
  return hasConfirmation || count < merchR2ObjectLimit;
}

async function ensureCopyCanStart(
  query: Query,
  source: MerchImageCopySource,
  destinationKey: string,
  groupId: string,
  userId: string,
  timestamp: number,
  month: string,
  hasConfirmation: boolean,
): Promise<void> {
  if (await objectDeletionExists(query, destinationKey)) throw new GroupError("retry_later");
  if (!await sourceIsUsable(query, source, groupId, userId, timestamp)) throw new GroupError("not_found");
  if (!await copyCapacityIsAvailable(query, hasConfirmation, month)) throw new GroupError("limit_reached");
}

async function classifyStartGuardFailure(
  error: unknown,
  db: GroupDatabase,
  query: Query,
  authUserId: string | null,
  groupId: string,
  source: MerchImageCopySource,
  baseKey: string,
  destinationKey: string,
  timestamp: number,
  month: string,
  expectedJoinedAt: number,
  stoppedConfirmation: ConfirmationRow | null,
): Promise<never> {
  if (!isGuardFailure(error)) throw error;
  const current = await requireCopyActor(db, authUserId, groupId);
  if (current.joinedAt !== expectedJoinedAt) throw new GroupError("not_found");
  const currentConfirmations = await readLogicalConfirmations(query, baseKey, groupId, current.actor.id, expectedJoinedAt);
  const sameStoppedConfirmation = stoppedConfirmation !== null && currentConfirmations.length === 1 &&
    currentConfirmations[0]?.objectKey === stoppedConfirmation.objectKey &&
    currentConfirmations[0]?.startedAt === stoppedConfirmation.startedAt;
  if (!sameStoppedConfirmation && currentConfirmations.length > 0) throw new GroupError("retry_later");
  await ensureCopyCanStart(
    query,
    source,
    destinationKey,
    groupId,
    current.actor.id,
    timestamp,
    month,
    stoppedConfirmation !== null,
  );
  throw new GroupError("retry_later");
}

function confirmationGuard(
  guard: Guard,
  destinationKey: string,
  groupId: string,
  userId: string,
  joinedAt: number,
  startedAt: number,
): GroupStatement {
  return guard(`SELECT 1 FROM merch_image_confirmations
    WHERE object_key = ? AND group_id = ? AND user_id = ? AND joined_at = ? AND started_at = ?`,
  destinationKey, groupId, userId, joinedAt, startedAt);
}

function cleanupSafetyGuard(guard: Guard, destinationKey: string, startedAt: number): GroupStatement {
  return guard(`SELECT 1 WHERE
    (
      NOT EXISTS (SELECT 1 FROM merch_image_confirmations WHERE object_key = ?)
      OR EXISTS (SELECT 1 FROM merch_image_confirmations WHERE object_key = ? AND started_at = ?)
    )
    AND NOT EXISTS (SELECT 1 FROM merch_image_confirmations WHERE object_key = ? AND started_at <> ?)
    AND NOT EXISTS (SELECT 1 FROM merch_items WHERE image_key = ?)
    AND NOT EXISTS (SELECT 1 FROM merch_drafts WHERE json_extract(payload, '$.imageKey') = ?)`,
  destinationKey, destinationKey, startedAt, destinationKey, startedAt, destinationKey, destinationKey);
}

async function cleanupFailedFinalCopy(
  db: GroupDatabase,
  query: Query,
  guard: Guard,
  storage: MerchStorage,
  now: () => number,
  destinationKey: string,
  startedAt: number,
  target: MerchImageCopyTarget,
  baseKey: string,
  groupId: string,
): Promise<void> {
  const timestamp = now();
  let removeConfirmation = false;
  try {
    const finalizedImageKey = await readFinalizedImageKey(query, target, groupId);
    removeConfirmation = finalizedImageKey !== null && merchImageKeyMatchesBase(finalizedImageKey, baseKey);
  } catch {
    return;
  }
  try {
    await db.batch([
      cleanupSafetyGuard(guard, destinationKey, startedAt),
      query(`INSERT INTO merch_object_deletions (object_key, requested_at, attempts) VALUES (?, ?, 0)
        ON CONFLICT(object_key) DO NOTHING`, destinationKey, timestamp),
      ...(removeConfirmation
        ? [query("DELETE FROM merch_image_confirmations WHERE object_key = ?", destinationKey)]
        : []),
    ]);
  } catch {
    return;
  }
  let claims;
  try {
    claims = await claimMerchObjectDeletions(db, [destinationKey], now);
  } catch {
    return;
  }
  const claim = claims[0];
  if (claim === undefined) return;
  try {
    await db.batch([incrementUsage(query, merchR2UsageMonth(timestamp), "class_a")]);
  } catch {
    return;
  }
  let deleted = false;
  try {
    await storage.delete(destinationKey);
    deleted = true;
  } catch {
    deleted = false;
  }
  try {
    if (deleted) {
      await completeMerchObjectDeletionClaims(db, [claim], now);
    } else {
      await releaseMerchObjectDeletionClaims(db, [claim], now);
    }
  } catch {
    // 行が残ってもCronが同じ削除をやり直す。元の失敗を隠さない。
  }
}

async function classifyFinalFailure(
  error: unknown,
  db: GroupDatabase,
  query: Query,
  authUserId: string | null,
  groupId: string,
  destinationKey: string,
  startedAt: number,
  expectedJoinedAt: number,
  target: MerchImageCopyTarget,
  baseKey: string,
): Promise<unknown> {
  if (!isGuardFailure(error)) return error;
  try {
    const current = await requireCopyActor(db, authUserId, groupId);
    if (current.joinedAt !== expectedJoinedAt) return new GroupError("not_found");
  } catch (accessError) {
    return accessError;
  }
  const finalizedImageKey = await readFinalizedImageKey(query, target, groupId);
  if (finalizedImageKey !== null && merchImageKeyMatchesBase(finalizedImageKey, baseKey)) return error;
  if (await objectDeletionExists(query, destinationKey)) return new GroupError("retry_later");
  const confirmation = await readConfirmation(query, destinationKey);
  if (confirmation === null || confirmation.startedAt !== startedAt || confirmation.joinedAt !== expectedJoinedAt) {
    return new GroupError("retry_later");
  }
  return error;
}

/**
 * コピー先を`image_confirmations`で確保してからR2をgetとputで複写し、最後の`batch()`に呼び出し側の更新を乗せる。
 * `finalizeStatements`は`image_confirmations`とコピー先の`object_deletions`を触れない文だけを返す。
 * 実際のコピー先は論理キーに世代のUUIDv7を付け、確定中のやり直しでは古い世代を削除待ちへ移して新しい世代へ進める。R2の例外は`unavailable`に読み替え、元の`message`は渡さない。
 */
export async function confirmImageCopy(
  dependencies: MerchImageCopyDependencies,
  authUserId: string | null,
  groupId: string,
  input: ConfirmImageCopyInput,
): Promise<{ imageKey: string }> {
  const { db, storage } = dependencies;
  const now = dependencies.now ?? Date.now;
  const { query, guard } = groupQueries(db);
  const access = groupAccess(db);
  const { actor, joinedAt } = await requireCopyActor(db, authUserId, groupId);
  const baseKey = merchImageCopyDestinationKey(input.target, input.source.key, groupId, actor.id, joinedAt);
  if (baseKey === null || !sourceKeyHasValidShape(input.source, groupId, actor.id)) {
    throw new GroupError("not_found");
  }
  const finalizedImageKey = await readFinalizedImageKey(query, input.target, groupId);
  if (finalizedImageKey !== null && merchImageKeyMatchesBase(finalizedImageKey, baseKey)) {
    return { imageKey: finalizedImageKey };
  }

  const timestamp = now();
  const month = merchR2UsageMonth(timestamp);
  const logicalConfirmations = await readLogicalConfirmations(query, baseKey, groupId, actor.id, joinedAt);
  if (logicalConfirmations.length > 1) throw new GroupError("retry_later");
  const stoppedConfirmation = logicalConfirmations[0] ?? null;
  const generation = (dependencies.newGeneration ?? newUuid7)(timestamp);
  const destinationKey = `${baseKey}/${generation}`;
  await ensureCopyCanStart(query, input.source, destinationKey, groupId, actor.id, timestamp, month, stoppedConfirmation !== null);
  try {
    await db.batch([
      access.membershipGuard(actor.id, groupId),
      joinedAtGuard(guard, groupId, actor.id, joinedAt),
      noObjectDeletionGuard(guard, destinationKey),
      logicalConfirmationGuard(guard, baseKey, groupId, actor.id, joinedAt, stoppedConfirmation?.objectKey ?? null),
      copyCapacityGuard(guard, destinationKey, stoppedConfirmation?.objectKey ?? null),
      copyUsageGuard(guard, month),
      input.source.kind === "upload"
        ? uploadSourceGuard(guard, input.source.key, groupId, actor.id, timestamp)
        : draftSourceGuard(guard, input.source.key),
      ...(stoppedConfirmation === null ? [
        query(`INSERT INTO merch_image_confirmations (object_key, group_id, user_id, joined_at, started_at)
          VALUES (?, ?, ?, ?, ?)`,
        destinationKey, groupId, actor.id, joinedAt, timestamp),
      ] : [
        confirmationGuard(guard, stoppedConfirmation.objectKey, groupId, actor.id, joinedAt, stoppedConfirmation.startedAt),
        unusedImageGuard(guard, stoppedConfirmation.objectKey),
        query(`UPDATE merch_image_confirmations SET object_key = ?, started_at = ? WHERE object_key = ?`,
          destinationKey, timestamp, stoppedConfirmation.objectKey),
        query(`INSERT INTO merch_object_deletions (object_key, requested_at, attempts) VALUES (?, ?, 0)
          ON CONFLICT(object_key) DO NOTHING`, stoppedConfirmation.objectKey, timestamp),
      ]),
      incrementUsage(query, month, "class_b"),
      incrementUsage(query, month, "class_a"),
    ]);
  } catch (error) {
    await classifyStartGuardFailure(
      error, db, query, authUserId, groupId, input.source, baseKey, destinationKey, timestamp, month, joinedAt,
      stoppedConfirmation,
    );
  }

  const confirmation = await readConfirmation(query, destinationKey);
  if (confirmation === null) throw new GroupError("retry_later");
  const startedAt = timestamp;

  let sourceObject: MerchStorageObject | null;
  let contentType: string | null = null;
  try {
    sourceObject = await storage.get(input.source.key);
    if (sourceObject !== null) {
      const headers = new Headers();
      sourceObject.writeHttpMetadata(headers);
      contentType = headers.get("content-type");
    }
  } catch {
    throw new GroupError("unavailable");
  }
  if (sourceObject === null) throw new GroupError("not_found");
  try {
    await storage.put(
      destinationKey,
      sourceObject.body,
      contentType === null ? {} : { httpMetadata: { contentType } },
    );
  } catch {
    throw new GroupError("unavailable");
  }

  const copy = {
    sourceKey: input.source.key,
    destinationKey,
    actorUserId: actor.id,
    joinedAt,
    startedAt,
  };
  try {
    const callerStatements = input.finalizeStatements(copy);
    await db.batch([
      access.membershipGuard(actor.id, groupId),
      joinedAtGuard(guard, groupId, actor.id, joinedAt),
      confirmationGuard(guard, destinationKey, groupId, actor.id, joinedAt, startedAt),
      noObjectDeletionGuard(guard, destinationKey),
      ...callerStatements,
      query("DELETE FROM merch_image_confirmations WHERE object_key = ?", destinationKey),
    ]);
  } catch (error) {
    await cleanupFailedFinalCopy(db, query, guard, storage, now, destinationKey, startedAt, input.target, baseKey, groupId);
    throw await classifyFinalFailure(
      error, db, query, authUserId, groupId, destinationKey, startedAt, joinedAt, input.target, baseKey,
    );
  }
  return { imageKey: destinationKey };
}
