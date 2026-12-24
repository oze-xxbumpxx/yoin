import { readConcertGroupAndTour, readTourGroup } from "../catalog/index.ts";
import {
  GroupError,
  groupAccess,
  groupQueries,
  isGuardFailure,
  isUuid7,
} from "../group/index.ts";
import type { GroupDatabase, GroupStatement } from "../group/index.ts";
import {
  confirmImageCopy,
  merchImageCopyDestinationKey,
  merchImageKeyMatchesBase,
} from "./image-copy.ts";
import type { MerchOwner } from "./shared.ts";
import type { MerchStorage } from "./storage.ts";

type BindValue = string | number | null;
type Query = (sql: string, ...values: BindValue[]) => GroupStatement;
type Guard = (condition: string, ...values: BindValue[]) => GroupStatement;

export type MerchDraftServiceOptions = {
  db: GroupDatabase;
  storage?: MerchStorage;
  now?: () => number;
  newGeneration?: (timestamp: number) => string;
};
export type MerchDraft = {
  id: string;
  name: string;
  price: number | null;
  owner: MerchOwner;
  imageKey: string | null;
  createdAt: number;
};
export type MerchDraftCreateInput = {
  id: string;
  name: string;
  price: number | null;
  owner: MerchOwner;
  uploadKey?: string;
};
export type MerchDraftPatchInput = {
  name?: string;
  price?: number | null;
  owner?: MerchOwner;
  uploadKey?: string | null;
};
export type MerchDraftCreateResult = {
  draft: MerchDraft;
  status: 200 | 201;
};

type DraftRow = {
  id: string;
  groupId: string;
  createdBy: string;
  source: string;
  payload: string;
  createdAt: number;
};
type DraftPayload = {
  name: string;
  price: number | null;
  owner: MerchOwner;
  imageKey: string | null;
};
type ImageChange =
  | { kind: "keep" }
  | { kind: "clear" }
  | { kind: "upload"; key: string };

function invalid(path: string, code = "invalid"): never {
  throw new GroupError("invalid_input", { errors: [{ path, code }] });
}

function inputFields(input: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (input === null || typeof input !== "object" || Array.isArray(input) ||
    Object.keys(input).some((key) => !allowed.includes(key))) invalid("");
  return input as Record<string, unknown>;
}

function required(record: Record<string, unknown>, key: string): unknown {
  if (!(key in record) || record[key] === undefined) invalid(key, "required");
  return record[key];
}

function nameFrom(value: unknown): string {
  if (typeof value !== "string") invalid("name");
  const name = value.trim();
  if (name === "") invalid("name", "required");
  if ([...name].length > 200) invalid("name", "too_big");
  return name;
}

function priceFrom(value: unknown): number | null {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isInteger(value)) invalid("price");
  if (value < 0) invalid("price", "too_small");
  if (value > 999_999) invalid("price", "too_big");
  return value;
}

function ownerFrom(value: unknown): MerchOwner {
  const record = inputFields(value, ["kind", "id"]);
  const kind = required(record, "kind");
  const id = required(record, "id");
  if ((kind !== "tour" && kind !== "concert") || typeof id !== "string" || !isUuid7(id)) {
    invalid("owner");
  }
  return { kind, id };
}

function createInput(input: unknown) {
  const record = inputFields(input, ["id", "name", "price", "owner", "uploadKey"]);
  const id = required(record, "id");
  if (typeof id !== "string" || !isUuid7(id)) invalid("id");
  const uploadKey = record.uploadKey;
  if (uploadKey !== undefined && typeof uploadKey !== "string") invalid("uploadKey");
  return {
    id,
    name: nameFrom(required(record, "name")),
    price: priceFrom(required(record, "price")),
    owner: ownerFrom(required(record, "owner")),
    uploadKey: uploadKey ?? null,
  };
}

function patchInput(input: unknown) {
  const record = inputFields(input, ["name", "price", "owner", "uploadKey"]);
  let image: ImageChange = { kind: "keep" };
  if (record.uploadKey === null) image = { kind: "clear" };
  if (typeof record.uploadKey === "string") image = { kind: "upload", key: record.uploadKey };
  if (record.uploadKey !== undefined && record.uploadKey !== null && typeof record.uploadKey !== "string") {
    invalid("uploadKey");
  }
  return {
    name: record.name === undefined ? undefined : nameFrom(record.name),
    price: record.price === undefined ? undefined : priceFrom(record.price),
    owner: record.owner === undefined ? undefined : ownerFrom(record.owner),
    image,
  };
}

function payloadText(payload: DraftPayload): string {
  return JSON.stringify({
    name: payload.name,
    price: payload.price,
    owner: { kind: payload.owner.kind, id: payload.owner.id },
    imageKey: payload.imageKey,
  });
}

function parsePayload(text: string): DraftPayload {
  const parsed: unknown = JSON.parse(text);
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Merch draft payload is not an object");
  }
  const record = parsed as Record<string, unknown>;
  const owner = record.owner;
  if (typeof record.name !== "string" ||
    !(typeof record.price === "number" || record.price === null) ||
    owner === null || typeof owner !== "object" || Array.isArray(owner) ||
    !(typeof record.imageKey === "string" || record.imageKey === null)) {
    throw new Error("Merch draft payload has an unexpected shape");
  }
  const ownerRecord = owner as Record<string, unknown>;
  if ((ownerRecord.kind !== "tour" && ownerRecord.kind !== "concert") || typeof ownerRecord.id !== "string") {
    throw new Error("Merch draft owner has an unexpected shape");
  }
  return {
    name: record.name,
    price: record.price,
    owner: { kind: ownerRecord.kind, id: ownerRecord.id },
    imageKey: record.imageKey,
  };
}

function sameImageKey(left: string | null, right: string | null, baseKey: string | null): boolean {
  if (left === null || right === null) return left === right;
  if (baseKey === null) return left === right;
  return merchImageKeyMatchesBase(left, baseKey) && merchImageKeyMatchesBase(right, baseKey);
}

function samePayload(left: DraftPayload, right: DraftPayload, imageBaseKey: string | null = null): boolean {
  return left.name === right.name && left.price === right.price &&
    left.owner.kind === right.owner.kind && left.owner.id === right.owner.id &&
    sameImageKey(left.imageKey, right.imageKey, imageBaseKey);
}

function helpers(db: GroupDatabase) {
  const { query, guard } = groupQueries(db);
  return { query, guard, access: groupAccess(db) };
}

function requireStorage(storage: MerchStorage | undefined): MerchStorage {
  if (storage === undefined) throw new Error("Merch storage is required for image copies");
  return storage;
}

async function writeActor(
  db: GroupDatabase,
  authUserId: string | null,
  groupId: string,
) {
  const { access, query } = helpers(db);
  const result = await access.requireGroup(authUserId, groupId);
  if (result.group.status !== "active") throw new GroupError("group_closing");
  const member = await query(`SELECT joined_at AS joinedAt FROM groups_members
    WHERE group_id = ? AND user_id = ? AND status = 'active'`, groupId, result.actor.id)
    .first<{ joinedAt: number }>();
  if (member === null) throw new GroupError("not_found");
  return { ...result, joinedAt: member.joinedAt };
}

async function requireOwner(
  db: GroupDatabase,
  groupId: string,
  owner: MerchOwner,
): Promise<void> {
  const placement = owner.kind === "concert"
    ? await readConcertGroupAndTour(db, groupId, owner.id)
    : await readTourGroup(db, groupId, owner.id);
  if (placement === null) throw new GroupError("not_found");
}

async function draftById(query: Query, id: string): Promise<DraftRow | null> {
  return query(`SELECT id, group_id AS groupId, created_by AS createdBy, source, payload,
    created_at AS createdAt FROM merch_drafts WHERE id = ?`, id).first<DraftRow>();
}

function mapDraft(row: DraftRow): MerchDraft {
  return { id: row.id, createdAt: row.createdAt, ...parsePayload(row.payload) };
}

function sameRow(
  row: DraftRow,
  groupId: string,
  userId: string,
  payload: DraftPayload,
  imageBaseKey: string | null = null,
): boolean {
  return row.groupId === groupId && row.createdBy === userId && row.source === "manual" &&
    samePayload(parsePayload(row.payload), payload, imageBaseKey);
}

function samePayloadGuard(
  guard: Guard,
  id: string,
  groupId: string,
  userId: string,
  payload: string,
): GroupStatement {
  return guard(`SELECT 1 FROM merch_drafts
    WHERE id = ? AND group_id = ? AND created_by = ? AND source = 'manual' AND payload = ?`,
  id, groupId, userId, payload);
}

function ownerGuard(guard: Guard, groupId: string, owner: MerchOwner): GroupStatement {
  if (owner.kind === "concert") {
    return guard("SELECT 1 FROM catalog_concerts WHERE group_id = ? AND id = ?", groupId, owner.id);
  }
  return guard("SELECT 1 FROM catalog_tours WHERE group_id = ? AND id = ?", groupId, owner.id);
}

function insertDraft(
  query: Query,
  id: string,
  groupId: string,
  userId: string,
  payload: string,
  createdAt: number,
): GroupStatement {
  return query(`INSERT INTO merch_drafts (id, group_id, created_by, source, payload, created_at)
    VALUES (?, ?, ?, 'manual', ?, ?) ON CONFLICT(id) DO NOTHING RETURNING id`,
  id, groupId, userId, payload, createdAt);
}

function insertObjectDeletion(query: Query, key: string, requestedAt: number): GroupStatement {
  return query(`INSERT INTO merch_object_deletions (object_key, requested_at, attempts)
    VALUES (?, ?, 0) ON CONFLICT(object_key) DO NOTHING`, key, requestedAt);
}

function uploadKeyShape(key: string, groupId: string, userId: string): boolean {
  const parts = key.split("/");
  return parts.length === 4 && parts[0] === "uploads" && parts[1] === groupId &&
    parts[2] === userId && isUuid7(parts[3] ?? "");
}

function draftImageKey(
  uploadKey: string,
  groupId: string,
  userId: string,
  joinedAt: number,
  draftId: string,
): string {
  if (!uploadKeyShape(uploadKey, groupId, userId)) throw new GroupError("not_found");
  const key = merchImageCopyDestinationKey(
    { kind: "draft", draftId },
    uploadKey,
    groupId,
    userId,
    joinedAt,
  );
  if (key === null) throw new GroupError("not_found");
  return key;
}

function watchInsert(db: GroupDatabase, insert: () => GroupStatement | null) {
  let inserted: boolean | null = null;
  const watching: GroupDatabase = {
    prepare: (sql) => db.prepare(sql),
    async batch<T>(statements: GroupStatement[]) {
      const results = await db.batch<T>(statements);
      const current = insert();
      const index = current === null ? -1 : statements.indexOf(current);
      if (index !== -1) inserted = results[index]?.results.length === 1;
      return results;
    },
  };
  return {
    db: watching,
    inserted: () => inserted,
  };
}

async function createResultAfterBatch(
  query: Query,
  id: string,
  groupId: string,
  userId: string,
  payload: DraftPayload,
  inserted: boolean,
  draft: MerchDraft,
  imageBaseKey: string | null = null,
): Promise<MerchDraftCreateResult> {
  if (inserted) return { draft, status: 201 };
  const row = await draftById(query, id);
  if (row !== null && sameRow(row, groupId, userId, payload, imageBaseKey)) {
    return { draft: mapDraft(row), status: 200 };
  }
  throw new GroupError("id_conflict");
}

async function rethrowAccessFailure(
  db: GroupDatabase,
  authUserId: string | null,
  groupId: string,
): Promise<void> {
  const { group } = await groupAccess(db).requireGroup(authUserId, groupId);
  if (group.status !== "active") throw new GroupError("group_closing");
}

async function classifyCreateFailure(
  error: unknown,
  db: GroupDatabase,
  authUserId: string | null,
  groupId: string,
  userId: string,
  draftId: string,
  payload: DraftPayload,
  imageBaseKey: string | null = null,
): Promise<MerchDraftCreateResult> {
  if (!isGuardFailure(error)) throw error;
  await rethrowAccessFailure(db, authUserId, groupId);
  const { query } = helpers(db);
  const row = await draftById(query, draftId);
  if (row !== null && sameRow(row, groupId, userId, payload, imageBaseKey)) {
    return { draft: mapDraft(row), status: 200 };
  }
  if (row !== null) throw new GroupError("id_conflict");
  throw new GroupError("not_found");
}

async function classifyUpdateFailure(
  error: unknown,
  db: GroupDatabase,
  authUserId: string | null,
  groupId: string,
  userId: string,
  draftId: string,
  payload: DraftPayload,
  imageBaseKey: string | null = null,
): Promise<MerchDraft> {
  if (!isGuardFailure(error)) throw error;
  await rethrowAccessFailure(db, authUserId, groupId);
  const { query } = helpers(db);
  const row = await draftById(query, draftId);
  if (row !== null && row.groupId === groupId && row.createdBy === userId &&
    samePayload(parsePayload(row.payload), payload, imageBaseKey)) {
    return mapDraft(row);
  }
  throw new GroupError("not_found");
}

/** 同じIDと同じ正規化した中身の再送は200を返し、画像のコピーをやり直さない。 */
export async function createMerchDraft(
  options: MerchDraftServiceOptions,
  authUserId: string | null,
  groupId: string,
  input: unknown,
): Promise<MerchDraftCreateResult> {
  const db = options.db;
  const now = options.now ?? Date.now;
  const { query, guard, access } = helpers(db);
  const { actor, joinedAt } = await writeActor(db, authUserId, groupId);
  const data = createInput(input);
  await requireOwner(db, groupId, data.owner);
  const imageBaseKey = data.uploadKey === null
    ? null
    : draftImageKey(data.uploadKey, groupId, actor.id, joinedAt, data.id);
  const payload: DraftPayload = {
    name: data.name,
    price: data.price,
    owner: data.owner,
    imageKey: imageBaseKey,
  };
  const existing = await draftById(query, data.id);
  if (existing !== null) {
    if (!sameRow(existing, groupId, actor.id, payload, imageBaseKey)) throw new GroupError("id_conflict");
    return { draft: mapDraft(existing), status: 200 };
  }

  const createdAt = now();
  const ownerCheck = ownerGuard(guard, groupId, data.owner);
  if (data.uploadKey === null) {
    const text = payloadText(payload);
    const insert = insertDraft(query, data.id, groupId, actor.id, text, createdAt);
    const verify = samePayloadGuard(guard, data.id, groupId, actor.id, text);
    const draft: MerchDraft = { id: data.id, createdAt, ...payload };
    let inserted = false;
    try {
      const statements = [
        access.membershipGuard(actor.id, groupId),
        ownerCheck,
        insert,
        verify,
      ];
      const result = await db.batch<{ id: string }>(statements);
      inserted = result[statements.indexOf(insert)]?.results.length === 1;
    } catch (error) {
      return classifyCreateFailure(error, db, authUserId, groupId, actor.id, data.id, payload);
    }
    return createResultAfterBatch(query, data.id, groupId, actor.id, payload, inserted, draft);
  }

  let finalPayload: DraftPayload | null = null;
  let insert: GroupStatement | null = null;
  const copyDb = watchInsert(db, () => insert);
  let copied: { imageKey: string };
  try {
    copied = await confirmImageCopy(
      {
        db: copyDb.db,
        storage: requireStorage(options.storage),
        now,
        newGeneration: options.newGeneration,
      },
      authUserId,
      groupId,
      {
        source: { kind: "upload", key: data.uploadKey },
        target: { kind: "draft", draftId: data.id },
        finalizeStatements: (copy) => {
          finalPayload = {
            name: data.name,
            price: data.price,
            owner: data.owner,
            imageKey: copy.destinationKey,
          };
          const finalText = payloadText(finalPayload);
          insert = insertDraft(query, data.id, groupId, actor.id, finalText, createdAt);
          const verify = samePayloadGuard(guard, data.id, groupId, actor.id, finalText);
          return [ownerCheck, insert, verify];
        },
      },
    );
  } catch (error) {
    return classifyCreateFailure(error, db, authUserId, groupId, actor.id, data.id, payload, imageBaseKey);
  }
  const storedPayload = finalPayload ?? { ...payload, imageKey: copied.imageKey };
  const draft: MerchDraft = { id: data.id, createdAt, ...storedPayload };
  return createResultAfterBatch(
    query,
    data.id,
    groupId,
    actor.id,
    payload,
    copyDb.inserted() === true,
    draft,
    imageBaseKey,
  );
}

/** 自分が作った下書きだけを作成時刻とIDの順で返す。 */
export async function listMerchDrafts(
  options: MerchDraftServiceOptions,
  authUserId: string | null,
  groupId: string,
): Promise<MerchDraft[]> {
  const db = options.db;
  const { query, access } = helpers(db);
  const { actor } = await access.requireGroup(authUserId, groupId);
  const { results } = await query(`SELECT id, group_id AS groupId, created_by AS createdBy, source,
    payload, created_at AS createdAt FROM merch_drafts
    WHERE group_id = ? AND created_by = ? ORDER BY created_at, id`, groupId, actor.id)
    .all<DraftRow>();
  return results.map(mapDraft);
}

/** 画像を替えたときだけ前の画像を削除待ちに入れ、同じ画像の再送ではコピーと削除待ちを増やさない。 */
export async function updateMerchDraft(
  options: MerchDraftServiceOptions,
  authUserId: string | null,
  groupId: string,
  draftId: string,
  input: unknown,
): Promise<MerchDraft> {
  const db = options.db;
  const now = options.now ?? Date.now;
  const { query, guard, access } = helpers(db);
  const { actor, joinedAt } = await writeActor(db, authUserId, groupId);
  const row = await draftById(query, draftId);
  if (row === null || row.groupId !== groupId || row.createdBy !== actor.id || row.source !== "manual") {
    throw new GroupError("not_found");
  }
  const current = parsePayload(row.payload);
  const patch = patchInput(input);
  if (patch.owner !== undefined) await requireOwner(db, groupId, patch.owner);

  let imageKey = current.imageKey;
  let copyUploadKey: string | null = null;
  let imageBaseKey: string | null = null;
  if (patch.image.kind === "clear") {
    imageKey = null;
  } else if (patch.image.kind === "upload") {
    const destination = draftImageKey(patch.image.key, groupId, actor.id, joinedAt, draftId);
    imageBaseKey = destination;
    if (!merchImageKeyMatchesBase(current.imageKey, destination)) {
      imageKey = destination;
      copyUploadKey = patch.image.key;
    }
  }
  const next: DraftPayload = {
    name: patch.name ?? current.name,
    price: patch.price === undefined ? current.price : patch.price,
    owner: patch.owner ?? current.owner,
    imageKey,
  };
  const optimisticGuard = samePayloadGuard(guard, draftId, groupId, actor.id, row.payload);
  const ownerChecks = patch.owner === undefined ? [] : [ownerGuard(guard, groupId, patch.owner)];
  const deleteCurrentImage = current.imageKey !== null &&
    (patch.image.kind === "clear" || copyUploadKey !== null);
  const deletion = deleteCurrentImage && current.imageKey !== null
    ? [insertObjectDeletion(query, current.imageKey, now())]
    : [];

  if (copyUploadKey === null) {
    const nextText = payloadText(next);
    const update = query(`UPDATE merch_drafts SET payload = ?
      WHERE id = ? AND group_id = ? AND created_by = ?`, nextText, draftId, groupId, actor.id);
    const draft: MerchDraft = { id: draftId, createdAt: row.createdAt, ...next };
    try {
      await db.batch([
        access.membershipGuard(actor.id, groupId),
        optimisticGuard,
        ...ownerChecks,
        update,
        ...deletion,
      ]);
    } catch (error) {
      return classifyUpdateFailure(error, db, authUserId, groupId, actor.id, draftId, next, imageBaseKey);
    }
    return draft;
  }

  const copiedState: { payload: DraftPayload | null } = { payload: null };
  try {
    await confirmImageCopy(
      {
        db,
        storage: requireStorage(options.storage),
        now,
        newGeneration: options.newGeneration,
      },
      authUserId,
      groupId,
      {
        source: { kind: "upload", key: copyUploadKey },
        target: { kind: "draft", draftId },
        finalizeStatements: (copy) => {
          copiedState.payload = { ...next, imageKey: copy.destinationKey };
          const copiedText = payloadText(copiedState.payload);
          const update = query(`UPDATE merch_drafts SET payload = ?
            WHERE id = ? AND group_id = ? AND created_by = ?`, copiedText, draftId, groupId, actor.id);
          return [optimisticGuard, ...ownerChecks, update, ...deletion];
        },
      },
    );
  } catch (error) {
    return classifyUpdateFailure(error, db, authUserId, groupId, actor.id, draftId, next, imageBaseKey);
  }
  if (copiedState.payload === null) {
    const latest = await draftById(query, draftId);
    if (latest !== null && latest.groupId === groupId && latest.createdBy === actor.id &&
      latest.source === "manual" && samePayload(parsePayload(latest.payload), next, imageBaseKey)) {
      return mapDraft(latest);
    }
    throw new GroupError("not_found");
  }
  return { id: draftId, createdAt: row.createdAt, ...copiedState.payload };
}

/** 下書きの削除と画像の削除待ちを同じ`batch()`に入れ、R2からの削除はCronへ任せる。 */
export async function deleteMerchDraft(
  options: MerchDraftServiceOptions,
  authUserId: string | null,
  groupId: string,
  draftId: string,
): Promise<void> {
  const db = options.db;
  const now = options.now ?? Date.now;
  const { query, guard, access } = helpers(db);
  const { actor } = await writeActor(db, authUserId, groupId);
  const row = await draftById(query, draftId);
  if (row === null || row.groupId !== groupId || row.createdBy !== actor.id || row.source !== "manual") {
    throw new GroupError("not_found");
  }
  const imageKey = parsePayload(row.payload).imageKey;
  const statements: GroupStatement[] = [
    access.membershipGuard(actor.id, groupId),
    samePayloadGuard(guard, draftId, groupId, actor.id, row.payload),
  ];
  if (imageKey !== null) statements.push(insertObjectDeletion(query, imageKey, now()));
  const deleteIndex = statements.length;
  statements.push(query(`DELETE FROM merch_drafts
    WHERE id = ? AND group_id = ? AND created_by = ? RETURNING id`, draftId, groupId, actor.id));
  try {
    const result = await db.batch<{ id: string }>(statements);
    if (result[deleteIndex]?.results.length === 0) throw new GroupError("not_found");
  } catch (error) {
    if (!isGuardFailure(error)) throw error;
    await rethrowAccessFailure(db, authUserId, groupId);
    throw new GroupError("not_found");
  }
}
