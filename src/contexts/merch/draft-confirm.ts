import { readConcertGroupAndTour, readTourGroup } from "../catalog/index.ts";
import {
  GroupError,
  groupAccess,
  groupQueries,
  isGuardFailure,
  isUuid7,
} from "../group/index.ts";
import type { GroupDatabase, GroupStatement } from "../group/index.ts";
import { confirmImageCopy } from "./image-copy.ts";
import type { MerchItemResponse } from "./items.ts";
import { merchItemsPerOwnerMax } from "./shared.ts";
import type { MerchOwner } from "./shared.ts";
import type { MerchStorage } from "./storage.ts";

type BindValue = string | number | null;
type Query = (sql: string, ...values: BindValue[]) => GroupStatement;
type Guard = (condition: string, ...values: BindValue[]) => GroupStatement;

export type MerchDraftConfirmOptions = {
  db: GroupDatabase;
  storage?: MerchStorage;
  now?: () => number;
};
export type MerchDraftConfirmResult = {
  item: MerchItemResponse;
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
type ItemRow = {
  id: string;
  groupId: string;
  tourId: string | null;
  concertId: string | null;
  name: string;
  price: number | null;
  imageKey: string | null;
  position: number;
  sourceDraftId: string | null;
};

function invalid(path: string, code = "invalid"): never {
  throw new GroupError("invalid_input", { errors: [{ path, code }] });
}

function inputFields(input: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (input === null || typeof input !== "object" || Array.isArray(input) ||
    Object.keys(input).some((key) => !allowed.includes(key))) invalid("");
  return input as Record<string, unknown>;
}

function confirmInput(input: unknown): { itemId: string } {
  const record = inputFields(input, ["itemId"]);
  const itemId = record.itemId;
  if (typeof itemId !== "string" || !isUuid7(itemId)) invalid("itemId");
  return { itemId };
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

function helpers(db: GroupDatabase) {
  const { query, guard } = groupQueries(db);
  return { query, guard, access: groupAccess(db) };
}

function requireStorage(storage: MerchStorage | undefined): MerchStorage {
  if (storage === undefined) throw new Error("Merch storage is required for image copies");
  return storage;
}

async function writeActor(db: GroupDatabase, authUserId: string | null, groupId: string) {
  const { access } = helpers(db);
  const result = await access.requireGroup(authUserId, groupId);
  if (result.group.status !== "active") throw new GroupError("group_closing");
  return result;
}

async function ownerExists(db: GroupDatabase, groupId: string, owner: MerchOwner): Promise<boolean> {
  const placement = owner.kind === "concert"
    ? await readConcertGroupAndTour(db, groupId, owner.id)
    : await readTourGroup(db, groupId, owner.id);
  return placement !== null;
}

async function draftById(query: Query, id: string): Promise<DraftRow | null> {
  return query(`SELECT id, group_id AS groupId, created_by AS createdBy, source,
    payload, created_at AS createdAt FROM merch_drafts WHERE id = ?`, id).first<DraftRow>();
}

async function itemById(query: Query, id: string): Promise<ItemRow | null> {
  return query(`SELECT id, group_id AS groupId, tour_id AS tourId, concert_id AS concertId,
    name, price, image_key AS imageKey, position, source_draft_id AS sourceDraftId
    FROM merch_items WHERE id = ?`, id).first<ItemRow>();
}

function ownerOf(row: ItemRow): MerchOwner {
  if (row.tourId !== null) return { kind: "tour", id: row.tourId };
  if (row.concertId !== null) return { kind: "concert", id: row.concertId };
  throw new Error("Merch item owner missing");
}

function responseFrom(row: ItemRow): MerchItemResponse {
  return {
    id: row.id,
    name: row.name,
    price: row.price,
    imageKey: row.imageKey,
    owner: ownerOf(row),
    position: row.position,
  };
}

function ownerColumn(owner: MerchOwner): "tour_id" | "concert_id" {
  return owner.kind === "tour" ? "tour_id" : "concert_id";
}

async function ownerItemCount(query: Query, owner: MerchOwner): Promise<number> {
  const column = ownerColumn(owner);
  const row = await query(`SELECT count(*) AS itemCount FROM merch_items WHERE ${column} = ?`, owner.id)
    .first<{ itemCount: number }>();
  return row?.itemCount ?? 0;
}

function ownerGuard(guard: Guard, groupId: string, owner: MerchOwner): GroupStatement {
  if (owner.kind === "concert") {
    return guard("SELECT 1 FROM catalog_concerts WHERE group_id = ? AND id = ?", groupId, owner.id);
  }
  return guard("SELECT 1 FROM catalog_tours WHERE group_id = ? AND id = ?", groupId, owner.id);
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

function itemAbsentGuard(guard: Guard, itemId: string): GroupStatement {
  return guard("SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM merch_items WHERE id = ?)", itemId);
}

function ownerCapacityGuard(guard: Guard, owner: MerchOwner): GroupStatement {
  const column = ownerColumn(owner);
  return guard(`SELECT 1 WHERE (SELECT count(*) FROM merch_items WHERE ${column} = ?) < ?`,
  owner.id, merchItemsPerOwnerMax);
}

function insertItem(
  query: Query,
  itemId: string,
  groupId: string,
  draftId: string,
  payload: DraftPayload,
  imageKey: string | null,
): GroupStatement {
  if (payload.owner.kind === "tour") {
    return query(`INSERT INTO merch_items
      (id, group_id, tour_id, concert_id, name, price, image_key, position, source_draft_id)
      VALUES (?, ?, ?, NULL, ?, ?, ?, (
        SELECT COALESCE(MAX(position), 0) + 1 FROM merch_items WHERE tour_id = ?
      ), ?)`,
    itemId, groupId, payload.owner.id, payload.name, payload.price, imageKey, payload.owner.id, draftId);
  }
  return query(`INSERT INTO merch_items
    (id, group_id, tour_id, concert_id, name, price, image_key, position, source_draft_id)
    VALUES (?, ?, NULL, ?, ?, ?, ?, (
      SELECT COALESCE(MAX(position), 0) + 1 FROM merch_items WHERE concert_id = ?
    ), ?)`,
  itemId, groupId, payload.owner.id, payload.name, payload.price, imageKey, payload.owner.id, draftId);
}

function deleteDraft(query: Query, draftId: string, groupId: string, userId: string): GroupStatement {
  return query("DELETE FROM merch_drafts WHERE id = ? AND group_id = ? AND created_by = ?", draftId, groupId, userId);
}

function insertObjectDeletion(query: Query, key: string, requestedAt: number): GroupStatement {
  return query(`INSERT INTO merch_object_deletions (object_key, requested_at, attempts)
    VALUES (?, ?, 0) ON CONFLICT(object_key) DO NOTHING`, key, requestedAt);
}

async function readInsertedItem(query: Query, itemId: string, groupId: string): Promise<MerchItemResponse> {
  const row = await itemById(query, itemId);
  if (row === null || row.groupId !== groupId) throw new Error("Confirmed merch item missing");
  return responseFrom(row);
}

async function rethrowAccessFailure(
  db: GroupDatabase,
  authUserId: string | null,
  groupId: string,
): Promise<void> {
  const { group } = await groupAccess(db).requireGroup(authUserId, groupId);
  if (group.status !== "active") throw new GroupError("group_closing");
}

function completedItemResult(item: ItemRow, draftId: string, groupId: string): MerchDraftConfirmResult {
  if (item.groupId !== groupId) throw new GroupError("id_conflict");
  if (item.sourceDraftId !== null && item.sourceDraftId !== draftId) throw new GroupError("id_conflict");
  if (item.sourceDraftId === null) throw new GroupError("not_found");
  return { item: responseFrom(item), status: 200 };
}

async function completedResult(
  query: Query,
  draftId: string,
  itemId: string,
  groupId: string,
): Promise<MerchDraftConfirmResult | null> {
  const [draft, item] = await Promise.all([draftById(query, draftId), itemById(query, itemId)]);
  if (draft !== null || item === null) return null;
  return completedItemResult(item, draftId, groupId);
}

async function classifyConfirmFailure(
  error: unknown,
  db: GroupDatabase,
  authUserId: string | null,
  groupId: string,
  actorUserId: string,
  draftId: string,
  itemId: string,
  originalPayloadText: string,
  owner: MerchOwner,
): Promise<MerchDraftConfirmResult> {
  const { query } = helpers(db);
  await rethrowAccessFailure(db, authUserId, groupId);
  if (!isGuardFailure(error)) {
    const completed = await completedResult(query, draftId, itemId, groupId);
    if (completed !== null) return completed;
    throw error;
  }
  const [draft, item] = await Promise.all([draftById(query, draftId), itemById(query, itemId)]);
  if (draft !== null && (draft.groupId !== groupId || draft.createdBy !== actorUserId || draft.source !== "manual")) {
    throw new GroupError("not_found");
  }
  if (draft === null) {
    if (item !== null) return completedItemResult(item, draftId, groupId);
    throw new GroupError("not_found");
  }
  if (item !== null) throw new GroupError("id_conflict");
  if (draft.payload !== originalPayloadText) throw new GroupError("not_found");
  if (!await ownerExists(db, groupId, owner)) throw new GroupError("not_found");
  if (await ownerItemCount(query, owner) >= merchItemsPerOwnerMax) invalid("owner", "too_big");
  throw new GroupError("not_found");
}

/**
 * 同じ`itemId`の再送は、下書きが消えたあとでも、品目の`source_draft_id`がその下書きのときだけ200で返す。
 * 画像つきの下書きでは、コピー先のキーは`confirmImageCopy`の確定コールバックが返す値だけを使う。
 * @throws {GroupError} `not_found`（下書きが無い、他人の下書き、確定中にpayloadか属する先が変わった）、`id_conflict`（`itemId`の品目が既にある）、`invalid_input`（`itemId`の形式、属する先の品目数の上限）。
 */
export async function confirmMerchDraft(
  options: MerchDraftConfirmOptions,
  authUserId: string | null,
  groupId: string,
  draftId: string,
  input: unknown,
): Promise<MerchDraftConfirmResult> {
  const db = options.db;
  const now = options.now ?? Date.now;
  const { query, guard, access } = helpers(db);
  const { actor } = await writeActor(db, authUserId, groupId);
  const data = confirmInput(input);
  const draft = await draftById(query, draftId);
  if (draft !== null && (draft.groupId !== groupId || draft.createdBy !== actor.id || draft.source !== "manual")) {
    throw new GroupError("not_found");
  }
  if (draft === null) {
    const completed = await completedResult(query, draftId, data.itemId, groupId);
    if (completed !== null) return completed;
    throw new GroupError("not_found");
  }

  const payload = parsePayload(draft.payload);
  if (!await ownerExists(db, groupId, payload.owner)) throw new GroupError("not_found");
  const existingItem = await itemById(query, data.itemId);
  if (existingItem !== null) throw new GroupError("id_conflict");
  if (await ownerItemCount(query, payload.owner) >= merchItemsPerOwnerMax) invalid("owner", "too_big");

  const guardStatements = [
    ownerGuard(guard, groupId, payload.owner),
    samePayloadGuard(guard, draft.id, groupId, actor.id, draft.payload),
    itemAbsentGuard(guard, data.itemId),
    ownerCapacityGuard(guard, payload.owner),
  ];
  const deleteDraftStatement = deleteDraft(query, draft.id, groupId, actor.id);

  if (payload.imageKey === null) {
    try {
      await db.batch([
        access.membershipGuard(actor.id, groupId),
        ...guardStatements,
        insertItem(query, data.itemId, groupId, draft.id, payload, null),
        deleteDraftStatement,
      ]);
    } catch (error) {
      return classifyConfirmFailure(
        error, db, authUserId, groupId, actor.id, draftId, data.itemId, draft.payload, payload.owner,
      );
    }
    return { item: await readInsertedItem(query, data.itemId, groupId), status: 201 };
  }

  try {
    await confirmImageCopy(
      { db, storage: requireStorage(options.storage), now },
      authUserId,
      groupId,
      {
        source: { kind: "draft", key: payload.imageKey },
        target: { kind: "item", itemId: data.itemId },
        finalizeStatements: (copy) => [
          ...guardStatements,
          insertItem(query, data.itemId, groupId, draft.id, payload, copy.destinationKey),
          deleteDraftStatement,
          insertObjectDeletion(query, copy.sourceKey, copy.startedAt),
        ],
      },
    );
  } catch (error) {
    return classifyConfirmFailure(
      error, db, authUserId, groupId, actor.id, draftId, data.itemId, draft.payload, payload.owner,
    );
  }
  return { item: await readInsertedItem(query, data.itemId, groupId), status: 201 };
}
