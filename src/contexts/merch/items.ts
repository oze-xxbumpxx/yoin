import { GroupError, groupAccess, groupQueries, isGuardFailure } from "../group/index.ts";
import type { GroupDatabase, GroupStatement } from "../group/index.ts";
import { confirmImageCopy, merchImageCopyDestinationKey, merchImageKeyMatchesBase } from "./image-copy.ts";
import type { MerchImageCopyFinalizeContext } from "./image-copy.ts";
import type { MerchBuyer, MerchRequestEntry } from "./list.ts";
import type { MerchOwner } from "./shared.ts";
import type { MerchStorage } from "./storage.ts";

type BindValue = string | number | null;
type Query = (sql: string, ...values: BindValue[]) => GroupStatement;
type Guard = (condition: string, ...values: BindValue[]) => GroupStatement;

export type MerchItemWriteOptions = {
  db: GroupDatabase;
  storage: MerchStorage;
  now?: () => number;
  newGeneration?: (timestamp: number) => string;
};
export type MerchItemDeleteOptions = {
  db: GroupDatabase;
  now?: () => number;
};
export type MerchItemReadOptions = {
  db: GroupDatabase;
};
export type MerchItemResponse = {
  id: string;
  name: string;
  price: number | null;
  imageKey: string | null;
  owner: MerchOwner;
  position: number;
};
export type MerchItemDeletionImpact = {
  concertId: string;
  requests: MerchRequestEntry[];
  buyer: MerchBuyer | null;
};
export type MerchItemDeletionImpactResponse = {
  impacts: MerchItemDeletionImpact[];
};

type MerchItemRow = {
  id: string;
  groupId: string;
  tourId: string | null;
  concertId: string | null;
  name: string;
  price: number | null;
  imageKey: string | null;
  position: number;
};
type MerchItemPatch = {
  name?: string;
  price?: number | null;
  uploadKey?: string | null;
};
type RequestImpactRow = {
  concertId: string;
  userId: string;
  quantity: number;
};
type BuyerImpactRow = {
  concertId: string;
  userId: string;
};

const patchFields = ["name", "price", "uploadKey"] as const;

function invalid(path: string, code = "invalid"): never {
  throw new GroupError("invalid_input", { errors: [{ path, code }] });
}

function fields(input: unknown): Record<string, unknown> {
  if (
    input === null ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some((key) => !(patchFields as readonly string[]).includes(key))
  ) {
    invalid("");
  }
  return input as Record<string, unknown>;
}

function itemPatch(input: unknown): MerchItemPatch {
  const data = fields(input);
  const patch: MerchItemPatch = {};
  if ("name" in data && data.name !== undefined) {
    if (typeof data.name !== "string") invalid("name");
    const name = data.name.trim();
    if (name === "") invalid("name", "too_small");
    if ([...name].length > 200) invalid("name", "too_big");
    patch.name = name;
  }
  if ("price" in data && data.price !== undefined) {
    if (data.price !== null) {
      if (typeof data.price !== "number" || !Number.isInteger(data.price)) invalid("price");
      if (data.price < 0) invalid("price", "too_small");
      if (data.price > 999_999) invalid("price", "too_big");
    }
    patch.price = data.price as number | null;
  }
  if ("uploadKey" in data && data.uploadKey !== undefined) {
    if (data.uploadKey !== null && typeof data.uploadKey !== "string") invalid("uploadKey");
    patch.uploadKey = data.uploadKey as string | null;
  }
  return patch;
}

function ownerFrom(row: MerchItemRow): MerchOwner {
  if (row.tourId !== null) return { kind: "tour", id: row.tourId };
  if (row.concertId !== null) return { kind: "concert", id: row.concertId };
  throw new Error("Merch item owner missing");
}

function responseFrom(row: MerchItemRow): MerchItemResponse {
  return {
    id: row.id,
    name: row.name,
    price: row.price,
    imageKey: row.imageKey,
    owner: ownerFrom(row),
    position: row.position,
  };
}

function itemHelpers(db: GroupDatabase) {
  const { query, guard } = groupQueries(db);
  const access = groupAccess(db);

  async function readGroup(authUserId: string | null, groupId: string, write: boolean) {
    const result = await access.requireGroup(authUserId, groupId);
    if (write && result.group.status !== "active") throw new GroupError("group_closing");
    return result;
  }

  async function readItem(groupId: string, itemId: string): Promise<MerchItemRow | null> {
    return query(
      `SELECT id, group_id AS groupId, tour_id AS tourId, concert_id AS concertId,
        name, price, image_key AS imageKey, position
      FROM merch_items WHERE id = ? AND group_id = ?`,
      itemId,
      groupId,
    ).first<MerchItemRow>();
  }

  return { access, query, guard, readGroup, readItem };
}

function itemStateGuard(
  guard: Guard,
  groupId: string,
  itemId: string,
  imageKey?: string | null,
): GroupStatement {
  const imageCondition = imageKey === undefined ? "" : " AND image_key IS ?";
  const values: BindValue[] = imageKey === undefined ? [itemId, groupId] : [itemId, groupId, imageKey];
  return guard(
    `SELECT 1 FROM merch_items WHERE id = ? AND group_id = ?${imageCondition}`,
    ...values,
  );
}

function updatedRow(row: MerchItemRow, patch: MerchItemPatch, imageKey: string | null): MerchItemRow {
  return {
    ...row,
    name: patch.name ?? row.name,
    price: patch.price === undefined ? row.price : patch.price,
    imageKey,
  };
}

function updateAssignments(patch: MerchItemPatch, imageKey?: string | null) {
  const assignments: string[] = [];
  const values: BindValue[] = [];
  if (patch.name !== undefined) {
    assignments.push("name = ?");
    values.push(patch.name);
  }
  if (patch.price !== undefined) {
    assignments.push("price = ?");
    values.push(patch.price);
  }
  if (imageKey !== undefined) {
    assignments.push("image_key = ?");
    values.push(imageKey);
  }
  return { assignments, values };
}

function objectDeletionStatement(query: Query, objectKey: string, requestedAt: number): GroupStatement {
  return query(
    `INSERT INTO merch_object_deletions (object_key, requested_at, attempts)
    VALUES (?, ?, 0) ON CONFLICT(object_key) DO NOTHING`,
    objectKey,
    requestedAt,
  );
}

async function classifyItemGuardFailure(
  error: unknown,
  helpers: ReturnType<typeof itemHelpers>,
  authUserId: string | null,
  groupId: string,
  itemId: string,
  expectedImageKey?: string | null,
): Promise<never> {
  if (!isGuardFailure(error)) throw error;
  const { group } = await helpers.access.requireGroup(authUserId, groupId);
  if (group.status !== "active") throw new GroupError("group_closing");
  const current = await helpers.readItem(groupId, itemId);
  if (current === null) throw new GroupError("not_found");
  if (expectedImageKey !== undefined && current.imageKey !== expectedImageKey) {
    throw new GroupError("not_found");
  }
  throw error;
}

/**
 * PATCHの`undefined`はその欄を変えず、`price`と`uploadKey`の`null`は値を消す。
 * 同じ画像の再送では、コピー先が今の`imageKey`と同じとき`upload_grants`とR2のコピーを省く。
 * @throws {GroupError} `not_found`（品目が無いか別グループ、コピー開始後に品目か画像が変わった）、`invalid_input`（品名・価格の境界外）、`retry_later`（削除待ちのキー）。
 */
export async function updateMerchItem(
  options: MerchItemWriteOptions,
  authUserId: string | null,
  groupId: string,
  itemId: string,
  input: unknown,
): Promise<MerchItemResponse> {
  const { db, storage } = options;
  const now = options.now ?? Date.now;
  const helpers = itemHelpers(db);
  const { actor } = await helpers.readGroup(authUserId, groupId, true);
  const patch = itemPatch(input);
  const row = await helpers.readItem(groupId, itemId);
  if (row === null) throw new GroupError("not_found");
  if (Object.keys(patch).length === 0) return responseFrom(row);

  const writeDirectUpdate = async ({
    imageKey,
    deleteOldImage,
    checkImageKey,
  }: {
    imageKey: string | null | undefined;
    deleteOldImage: boolean;
    checkImageKey: boolean;
  }): Promise<void> => {
    const { assignments, values } = updateAssignments(patch, imageKey);
    const statements: GroupStatement[] = [
      helpers.access.membershipGuard(actor.id, groupId),
      itemStateGuard(helpers.guard, groupId, row.id, checkImageKey ? row.imageKey : undefined),
    ];
    if (assignments.length > 0) {
      statements.push(
        helpers.query(
          `UPDATE merch_items SET ${assignments.join(", ")} WHERE id = ? AND group_id = ?`,
          ...values,
          row.id,
          groupId,
        ),
      );
    }
    if (deleteOldImage && row.imageKey !== null) {
      statements.push(objectDeletionStatement(helpers.query, row.imageKey, now()));
    }
    try {
      await db.batch(statements);
    } catch (error) {
      await classifyItemGuardFailure(
        error,
        helpers,
        authUserId,
        groupId,
        row.id,
        checkImageKey ? row.imageKey : undefined,
      );
    }
  };

  if (patch.uploadKey === undefined) {
    await writeDirectUpdate({ imageKey: undefined, deleteOldImage: false, checkImageKey: false });
    return responseFrom(updatedRow(row, patch, row.imageKey));
  }

  if (patch.uploadKey === null) {
    await writeDirectUpdate({ imageKey: null, deleteOldImage: true, checkImageKey: true });
    return responseFrom(updatedRow(row, patch, null));
  }

  const actorMember = (await helpers.access.members(authUserId, groupId)).find(
    (member) => member.userId === actor.id,
  );
  if (actorMember === undefined) throw new GroupError("not_found");
  const joinedAt = actorMember.joinedAt;
  const destinationKey = merchImageCopyDestinationKey(
    { kind: "item", itemId },
    patch.uploadKey,
    groupId,
    actor.id,
    joinedAt,
  );
  if (destinationKey === null) throw new GroupError("not_found");
  if (merchImageKeyMatchesBase(row.imageKey, destinationKey)) {
    await writeDirectUpdate({ imageKey: undefined, deleteOldImage: false, checkImageKey: true });
    return responseFrom(updatedRow(row, patch, row.imageKey));
  }

  const finalizeStatements = (copy: MerchImageCopyFinalizeContext): GroupStatement[] => {
    const { assignments, values } = updateAssignments(patch, copy.destinationKey);
    const statements: GroupStatement[] = [
      itemStateGuard(helpers.guard, groupId, itemId, row.imageKey),
    ];
    if (assignments.length > 0) {
      statements.push(
        helpers.query(
          `UPDATE merch_items SET ${assignments.join(", ")} WHERE id = ? AND group_id = ?`,
          ...values,
          itemId,
          groupId,
        ),
      );
    }
    if (row.imageKey !== null) {
      statements.push(objectDeletionStatement(helpers.query, row.imageKey, copy.startedAt));
    }
    return statements;
  };

  try {
    const copied = await confirmImageCopy(
      { db, storage, now, newGeneration: options.newGeneration },
      authUserId,
      groupId,
      {
        source: { kind: "upload", key: patch.uploadKey },
        target: { kind: "item", itemId },
        finalizeStatements,
      },
    );
    return responseFrom(updatedRow(row, patch, copied.imageKey));
  } catch (error) {
    if (isGuardFailure(error)) {
      await classifyItemGuardFailure(error, helpers, authUserId, groupId, itemId, row.imageKey);
    }
    throw error;
  }
}

/**
 * 品目を消すと、欲しい数・購入担当・印は外部キーのCASCADEで消える。画像のR2削除は`object_deletions`を読む片づけへ回す。
 * @throws {GroupError} `not_found`（品目が無いか別グループ）。
 */
export async function deleteMerchItem(
  options: MerchItemDeleteOptions,
  authUserId: string | null,
  groupId: string,
  itemId: string,
): Promise<void> {
  const { db } = options;
  const now = options.now ?? Date.now;
  const helpers = itemHelpers(db);
  const { actor } = await helpers.readGroup(authUserId, groupId, true);
  const row = await helpers.readItem(groupId, itemId);
  if (row === null) throw new GroupError("not_found");

  const statements: GroupStatement[] = [
    helpers.access.membershipGuard(actor.id, groupId),
    itemStateGuard(helpers.guard, groupId, itemId, row.imageKey),
  ];
  if (row.imageKey !== null) {
    statements.push(objectDeletionStatement(helpers.query, row.imageKey, now()));
  }
  statements.push(helpers.query("DELETE FROM merch_items WHERE id = ? AND group_id = ?", itemId, groupId));
  try {
    await db.batch(statements);
  } catch (error) {
    await classifyItemGuardFailure(error, helpers, authUserId, groupId, itemId, row.imageKey);
  }
}

/**
 * 返すのは欲しい数か購入担当が残る公演だけ。`requests`はメンバー順に並べ、担当の無い行では`buyer`をnullにする。
 * @throws {GroupError} `not_found`（品目が無いか別グループ）。
 */
export async function getMerchItemDeletionImpact(
  options: MerchItemReadOptions,
  authUserId: string | null,
  groupId: string,
  itemId: string,
): Promise<MerchItemDeletionImpactResponse> {
  const { db } = options;
  const helpers = itemHelpers(db);
  await helpers.readGroup(authUserId, groupId, false);
  const row = await helpers.readItem(groupId, itemId);
  if (row === null) throw new GroupError("not_found");
  const memberList = await helpers.access.memberDirectory(authUserId, groupId);
  const membersById = new Map(memberList.map((member) => [member.userId, member]));
  const memberOrder = new Map(memberList.map((member, index) => [member.userId, index]));
  const requestRows = await helpers.query(
    `SELECT l.concert_id AS concertId, r.requested_by AS userId, r.quantity
    FROM merch_requests r
    JOIN merch_lists l ON l.id = r.merch_list_id
    WHERE l.group_id = ? AND r.merch_item_id = ?
    ORDER BY l.concert_id, r.requested_by`,
    groupId,
    itemId,
  ).all<RequestImpactRow>();
  const buyerRows = await helpers.query(
    `SELECT l.concert_id AS concertId, b.user_id AS userId
    FROM merch_buyers b
    JOIN merch_lists l ON l.id = b.merch_list_id
    WHERE l.group_id = ? AND b.merch_item_id = ?
    ORDER BY l.concert_id`,
    groupId,
    itemId,
  ).all<BuyerImpactRow>();

  const byConcert = new Map<string, MerchItemDeletionImpact>();
  const entryFor = (concertId: string) => {
    let entry = byConcert.get(concertId);
    if (entry === undefined) {
      entry = { concertId, requests: [], buyer: null };
      byConcert.set(concertId, entry);
    }
    return entry;
  };
  for (const row of requestRows.results) {
    const member = membersById.get(row.userId);
    if (member === undefined) continue;
    entryFor(row.concertId).requests.push({
      userId: row.userId,
      displayName: member.displayName,
      quantity: row.quantity,
    });
  }
  for (const row of buyerRows.results) {
    const member = membersById.get(row.userId);
    if (member === undefined) continue;
    entryFor(row.concertId).buyer = { userId: row.userId, displayName: member.displayName };
  }
  const orderOf = (userId: string) => memberOrder.get(userId) ?? Number.MAX_SAFE_INTEGER;
  const impacts = [...byConcert.values()].map((entry) => ({
    ...entry,
    requests: entry.requests.sort(
      (a, b) => orderOf(a.userId) - orderOf(b.userId) || a.userId.localeCompare(b.userId),
    ),
  }));
  return { impacts };
}
