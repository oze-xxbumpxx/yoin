import { GroupError, groupAccess, groupQueries, isGuardFailure, newUuid7 } from "../group/index.ts";
import type { GroupDatabase, GroupStatement } from "../group/index.ts";
import {
  merchGroupObjectsPrefix,
  merchImageMaxBytes,
  merchImageObjectCountSql,
  merchR2ClassAMonthlyLimit,
  merchR2ClassBMonthlyLimit,
  merchR2ObjectLimit,
  merchR2UsageMonth,
  merchUploadObjectKey,
} from "./shared.ts";
import type { MerchStorage } from "./storage.ts";

const uploadGrantLifetime = 24 * 60 * 60_000;

const imageContentTypes = {
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
} as const;

type ImageKind = keyof typeof imageContentTypes;
type BindValue = string | number | null;
type Query = (sql: string, ...values: BindValue[]) => GroupStatement;
type Guard = (condition: string, ...values: BindValue[]) => GroupStatement;

/** nowはミリ秒を返す時計で、省略時はDate.nowを使う。 */
export type MerchImageDependencies = {
  db: GroupDatabase;
  storage: MerchStorage;
  now?: () => number;
};

/** bodyは1回だけ読むStream。contentLengthはContent-Lengthが無いときnullにする。 */
export type CreateImageUploadInput = {
  contentType: string | null;
  contentLength: number | null;
  body: ReadableStream<Uint8Array> | null;
};

export type MerchImageContent = {
  body: ReadableStream | ArrayBuffer;
  contentType: string | null;
  size: number;
  etag: string;
};

function invalid(path: string, code = "invalid"): never {
  throw new GroupError("invalid_input", { errors: [{ path, code }] });
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.slice(offset, offset + length));
}

function detectImageKind(bytes: Uint8Array): ImageKind | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "png";
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") return "webp";
  if (bytes.length >= 12 && ascii(bytes, 4, 4) === "ftyp" && ascii(bytes, 8, 4) === "heic") return "heic";
  return null;
}

async function readLimitedBody(body: ReadableStream<Uint8Array> | null): Promise<Uint8Array> {
  if (body === null) invalid("body", "required");
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value === undefined) continue;
      total += value.byteLength;
      if (total > merchImageMaxBytes) {
        try {
          await reader.cancel();
        } catch {
          // 読み止めに失敗しても、大きい本文を拒否する判断は変わらない。
        }
        invalid("body", "too_big");
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof GroupError) throw error;
    invalid("body");
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

async function imageBytes(input: CreateImageUploadInput): Promise<{ bytes: Uint8Array; contentType: string }> {
  if (input.contentLength !== null) {
    if (!Number.isInteger(input.contentLength) || input.contentLength < 0) invalid("contentLength");
    if (input.contentLength > merchImageMaxBytes) invalid("contentLength", "too_big");
  }
  const bytes = await readLimitedBody(input.body);
  const kind = detectImageKind(bytes);
  if (input.contentType === null || kind === null || input.contentType !== imageContentTypes[kind]) {
    invalid("contentType");
  }
  return { bytes, contentType: imageContentTypes[kind] };
}

type UsageRow = { classA: number; classB: number };

async function readUsage(query: Query, month: string): Promise<UsageRow> {
  const row = await query("SELECT class_a AS classA, class_b AS classB FROM merch_r2_usage WHERE month = ?", month)
    .first<UsageRow>();
  return row ?? { classA: 0, classB: 0 };
}

async function objectCount(query: Query): Promise<number> {
  const row = await query(merchImageObjectCountSql).first<{ objectCount: number }>();
  return row?.objectCount ?? 0;
}

async function ensureUploadCapacity(query: Query, month: string): Promise<void> {
  const [count, usage] = await Promise.all([objectCount(query), readUsage(query, month)]);
  if (count >= merchR2ObjectLimit || usage.classA >= merchR2ClassAMonthlyLimit ||
    usage.classB >= merchR2ClassBMonthlyLimit) {
    throw new GroupError("limit_reached");
  }
}

async function ensureReadCapacity(query: Query, month: string): Promise<void> {
  const usage = await readUsage(query, month);
  if (usage.classB >= merchR2ClassBMonthlyLimit) throw new GroupError("not_found");
}

function objectCapacityGuard(guard: Guard): GroupStatement {
  return guard(`SELECT 1 WHERE (${merchImageObjectCountSql}) < ?`, merchR2ObjectLimit);
}

function uploadUsageGuard(guard: Guard, month: string): GroupStatement {
  return guard(`SELECT 1 WHERE
    COALESCE((SELECT class_a FROM merch_r2_usage WHERE month = ?), 0) < ?
    AND COALESCE((SELECT class_b FROM merch_r2_usage WHERE month = ?), 0) < ?`,
  month, merchR2ClassAMonthlyLimit, month, merchR2ClassBMonthlyLimit);
}

function readUsageGuard(guard: Guard, month: string): GroupStatement {
  return guard("SELECT 1 WHERE COALESCE((SELECT class_b FROM merch_r2_usage WHERE month = ?), 0) < ?",
    month, merchR2ClassBMonthlyLimit);
}

function incrementUsage(query: Query, month: string, column: "class_a" | "class_b"): GroupStatement {
  return query(`INSERT INTO merch_r2_usage (month, class_a, class_b) VALUES (?, ?, ?)
    ON CONFLICT(month) DO UPDATE SET ${column} = ${column} + 1`,
  month, column === "class_a" ? 1 : 0, column === "class_b" ? 1 : 0);
}

async function requireWriteGroup(db: GroupDatabase, authUserId: string | null, groupId: string) {
  const result = await groupAccess(db).requireGroup(authUserId, groupId);
  if (result.group.status !== "active") throw new GroupError("group_closing");
  return result;
}

async function handleUploadGuardFailure(
  error: unknown,
  db: GroupDatabase,
  query: Query,
  authUserId: string | null,
  groupId: string,
  month: string,
): Promise<never> {
  if (!isGuardFailure(error)) throw error;
  await requireWriteGroup(db, authUserId, groupId);
  await ensureUploadCapacity(query, month);
  throw error;
}

/** アップロードの本体は2MB+1バイトまで順に読み、2MBを超えた時点で拒否する。R2のputに失敗したときは`unavailable`を投げ、元の例外は渡さない。 */
export async function createImageUpload(
  dependencies: MerchImageDependencies,
  authUserId: string | null,
  groupId: string,
  input: CreateImageUploadInput,
): Promise<{ uploadKey: string }> {
  const { db, storage } = dependencies;
  const now = dependencies.now ?? Date.now;
  const { query, guard } = groupQueries(db);
  const access = groupAccess(db);
  const { actor } = await requireWriteGroup(db, authUserId, groupId);
  const image = await imageBytes(input);
  const timestamp = now();
  const month = merchR2UsageMonth(timestamp);
  await ensureUploadCapacity(query, month);
  const uploadId = newUuid7(timestamp);
  const objectKey = merchUploadObjectKey(groupId, actor.id, uploadId);
  try {
    await db.batch([
      access.membershipGuard(actor.id, groupId),
      objectCapacityGuard(guard),
      uploadUsageGuard(guard, month),
      query("INSERT INTO merch_upload_grants (object_key, expires_at) VALUES (?, ?)",
        objectKey, timestamp + uploadGrantLifetime),
      incrementUsage(query, month, "class_a"),
    ]);
  } catch (error) {
    await handleUploadGuardFailure(error, db, query, authUserId, groupId, month);
  }
  try {
    await storage.put(objectKey, image.bytes, { httpMetadata: { contentType: image.contentType } });
  } catch {
    throw new GroupError("unavailable");
  }
  return { uploadKey: objectKey };
}

function decodeImageKey(rawKey: string): string {
  let key: string;
  try {
    key = decodeURIComponent(rawKey);
  } catch {
    throw new GroupError("not_found");
  }
  if (key.split("/").some((part) => part === "" || part === "." || part === "..")) throw new GroupError("not_found");
  return key;
}

const imageUseCondition = `EXISTS (
  SELECT 1 FROM merch_items WHERE group_id = ? AND image_key = ?
) OR EXISTS (
  SELECT 1 FROM merch_drafts WHERE group_id = ? AND created_by = ? AND json_extract(payload, '$.imageKey') = ?
)`;

async function imageIsUsed(query: Query, groupId: string, userId: string, key: string): Promise<boolean> {
  const row = await query(`SELECT 1 WHERE ${imageUseCondition}`, groupId, key, groupId, userId, key).first();
  return row !== null;
}

function imageUseGuard(guard: Guard, groupId: string, userId: string, key: string): GroupStatement {
  return guard(`SELECT 1 WHERE ${imageUseCondition}`, groupId, key, groupId, userId, key);
}

async function handleReadGuardFailure(
  error: unknown,
  query: Query,
  authUserId: string | null,
  groupId: string,
  userId: string,
  key: string,
  month: string,
  db: GroupDatabase,
): Promise<never> {
  if (!isGuardFailure(error)) throw error;
  const { group } = await groupAccess(db).requireGroup(authUserId, groupId);
  if (group.status !== "active") throw new GroupError("group_closing");
  if (!await imageIsUsed(query, groupId, userId, key)) throw new GroupError("not_found");
  await ensureReadCapacity(query, month);
  throw error;
}

/** 返す本体は文字列に変換しない。利用先の無いキーとclass Bの停止中は`not_found`、R2の読み取り失敗は元の例外を隠して`unavailable`を投げる。 */
export async function readMerchImage(
  dependencies: MerchImageDependencies,
  authUserId: string | null,
  groupId: string,
  rawKey: string,
): Promise<MerchImageContent> {
  const { db, storage } = dependencies;
  const now = dependencies.now ?? Date.now;
  const { query, guard } = groupQueries(db);
  const access = groupAccess(db);
  const { actor } = await access.requireGroup(authUserId, groupId);
  const key = decodeImageKey(rawKey);
  if (!key.startsWith(merchGroupObjectsPrefix(groupId))) throw new GroupError("not_found");
  if (!await imageIsUsed(query, groupId, actor.id, key)) throw new GroupError("not_found");
  const month = merchR2UsageMonth(now());
  await ensureReadCapacity(query, month);
  try {
    await db.batch([
      access.membershipGuard(actor.id, groupId),
      imageUseGuard(guard, groupId, actor.id, key),
      readUsageGuard(guard, month),
      incrementUsage(query, month, "class_b"),
    ]);
  } catch (error) {
    await handleReadGuardFailure(error, query, authUserId, groupId, actor.id, key, month, db);
  }
  let object;
  const headers = new Headers();
  try {
    object = await storage.get(key);
    if (object !== null) object.writeHttpMetadata(headers);
  } catch {
    throw new GroupError("unavailable");
  }
  if (object === null) throw new GroupError("not_found");
  return {
    body: object.body,
    contentType: headers.get("content-type"),
    size: object.size,
    etag: object.httpEtag,
  };
}
