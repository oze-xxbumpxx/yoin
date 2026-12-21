import { readConcertGroupAndTour } from "../catalog/index.ts";
import {
  GroupError,
  groupAccess,
  isGuardFailure,
  newUuid7,
} from "../group/index.ts";
import type { GroupDatabase, GroupStatement } from "../group/index.ts";
import type { MerchBuyer, MerchPurchaseStatus } from "./list.ts";

type BindValue = string | number | null;
type Query = (sql: string, ...values: BindValue[]) => GroupStatement;

export type MerchBuyerOptions = {
  db: GroupDatabase;
  now?: () => number;
};
export type MerchBuyerResponse = {
  itemId: string;
  buyer: MerchBuyer;
  purchaseStatus: MerchPurchaseStatus | null;
};
export type MerchPurchaseStatusResponse = {
  itemId: string;
  purchaseStatus: MerchPurchaseStatus | null;
};

type MerchItemOwnerRow = {
  id: string;
  groupId: string;
  tourId: string | null;
  concertId: string | null;
};
type ActiveMemberRow = { userId: string; displayName: string };
type BuyerRow = {
  userId: string;
  displayName: string;
  purchaseStatus: MerchPurchaseStatus | null;
};
type WrittenBuyerRow = {
  userId: string;
  purchaseStatus: MerchPurchaseStatus | null;
};

function invalid(path: string, code = "invalid"): never {
  throw new GroupError("invalid_input", { errors: [{ path, code }] });
}

function errorIs(error: unknown, fragment: string) {
  return (
    error instanceof Error &&
    (error.message.includes(fragment) ||
      (error.cause instanceof Error && error.cause.message.includes(fragment)))
  );
}

function isForeignKeyFailure(error: unknown) {
  return errorIs(error, "FOREIGN KEY constraint failed");
}

function buyerUserIdFromInput(input: unknown): string {
  if (
    input === null ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some((key) => key !== "userId")
  )
    invalid("");
  const values = input as Record<string, unknown>;
  if (!("userId" in values)) invalid("userId", "required");
  const userId = values.userId;
  if (typeof userId !== "string" || userId.length === 0) invalid("userId");
  return userId;
}

function purchaseStatusFromInput(input: unknown): MerchPurchaseStatus | null {
  if (
    input === null ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some((key) => key !== "purchaseStatus")
  )
    invalid("");
  const values = input as Record<string, unknown>;
  if (!("purchaseStatus" in values)) invalid("purchaseStatus", "required");
  const purchaseStatus = values.purchaseStatus;
  if (
    purchaseStatus !== null &&
    purchaseStatus !== "bought" &&
    purchaseStatus !== "sold_out"
  )
    invalid("purchaseStatus");
  return purchaseStatus;
}

function buyerHelpers(db: GroupDatabase) {
  const query: Query = (sql, ...values) => db.prepare(sql).bind(...values);
  const access = groupAccess(db);

  async function readGroup(authUserId: string | null, groupId: string) {
    const result = await access.requireGroup(authUserId, groupId);
    if (result.group.status !== "active") throw new GroupError("group_closing");
    return result;
  }

  async function checkGuardFailure(
    error: unknown,
    authUserId: string | null,
    groupId: string,
  ) {
    if (!isGuardFailure(error)) throw error;
    const { group } = await access.requireGroup(authUserId, groupId);
    if (group.status !== "active") throw new GroupError("group_closing");
  }

  return { access, query, readGroup, checkGuardFailure };
}

async function merchItem(query: Query, itemId: string) {
  return query(
    `SELECT id, group_id AS groupId, tour_id AS tourId, concert_id AS concertId
    FROM merch_items WHERE id = ?`,
    itemId,
  ).first<MerchItemOwnerRow>();
}

function itemCanBeOnList(
  item: MerchItemOwnerRow,
  groupId: string,
  concertId: string,
  concertTourId: string | null,
) {
  return (
    item.groupId === groupId &&
    (item.concertId === concertId ||
      (item.tourId !== null &&
        concertTourId !== null &&
        item.tourId === concertTourId))
  );
}

async function listableItem(
  db: GroupDatabase,
  query: Query,
  groupId: string,
  concertId: string,
  itemId: string,
) {
  const concert = await readConcertGroupAndTour(db, groupId, concertId);
  if (concert === null) return null;
  const item = await merchItem(query, itemId);
  if (
    item === null ||
    !itemCanBeOnList(item, groupId, concertId, concert.tourId)
  )
    return null;
  return { concert, item };
}

function listableItemGuard(
  query: Query,
  groupId: string,
  concertId: string,
  concertTourId: string | null,
  itemId: string,
) {
  return query(
    `INSERT INTO write_guards (ok) SELECT 0 WHERE NOT EXISTS (
    SELECT 1 FROM merch_items
    WHERE id = ? AND group_id = ? AND (concert_id = ? OR (tour_id IS NOT NULL AND tour_id = ?))
  )`,
    itemId,
    groupId,
    concertId,
    concertTourId,
  );
}

async function activeMember(
  query: Query,
  groupId: string,
  userId: string,
): Promise<ActiveMemberRow | null> {
  return query(
    `SELECT u.id AS userId, u.display_name AS displayName
    FROM groups_users u
    JOIN groups_members m ON m.user_id = u.id
    WHERE u.id = ? AND m.group_id = ? AND u.status = 'active' AND m.status = 'active'`,
    userId,
    groupId,
  ).first<ActiveMemberRow>();
}

function activeMemberGuard(query: Query, groupId: string, userId: string) {
  return query(
    `INSERT INTO write_guards (ok) SELECT 0 WHERE NOT EXISTS (
    SELECT 1 FROM groups_members m JOIN groups_users u ON u.id = m.user_id
    WHERE m.group_id = ? AND m.user_id = ? AND m.status = 'active' AND u.status = 'active'
  )`,
    groupId,
    userId,
  );
}

async function buyerRow(
  query: Query,
  groupId: string,
  concertId: string,
  itemId: string,
): Promise<BuyerRow | null> {
  return query(
    `SELECT b.user_id AS userId, u.display_name AS displayName,
      b.purchase_status AS purchaseStatus
    FROM merch_buyers b
    JOIN merch_lists l ON l.id = b.merch_list_id
    JOIN groups_users u ON u.id = b.user_id
    WHERE l.group_id = ? AND l.concert_id = ? AND b.merch_item_id = ?`,
    groupId,
    concertId,
    itemId,
  ).first<BuyerRow>();
}

function buyerActorGuard(
  query: Query,
  groupId: string,
  concertId: string,
  itemId: string,
  actorUserId: string,
) {
  return query(
    `INSERT INTO write_guards (ok) SELECT 0 WHERE NOT EXISTS (
    SELECT 1 FROM merch_buyers b JOIN merch_lists l ON l.id = b.merch_list_id
    WHERE l.group_id = ? AND l.concert_id = ? AND b.merch_item_id = ? AND b.user_id = ?
  )`,
    groupId,
    concertId,
    itemId,
    actorUserId,
  );
}

async function classifyPutBuyerFailure(
  error: unknown,
  db: GroupDatabase,
  query: Query,
  checkGuardFailure: (
    error: unknown,
    authUserId: string | null,
    groupId: string,
  ) => Promise<void>,
  authUserId: string | null,
  groupId: string,
  concertId: string,
  itemId: string,
  buyerUserId: string,
): Promise<never> {
  if (isGuardFailure(error)) {
    await checkGuardFailure(error, authUserId, groupId);
    if ((await listableItem(db, query, groupId, concertId, itemId)) === null)
      throw new GroupError("not_found");
    if ((await activeMember(query, groupId, buyerUserId)) === null)
      invalid("userId");
  }
  if (isForeignKeyFailure(error)) {
    if ((await listableItem(db, query, groupId, concertId, itemId)) === null)
      throw new GroupError("not_found");
    if ((await activeMember(query, groupId, buyerUserId)) === null)
      invalid("userId");
  }
  throw error;
}

/**
 * 同じ担当への再送では印を残し、別の担当へ替えたときだけ印を外す。
 * @throws {GroupError} `not_found`（公演・品目が無いかリストに載せられない）、`invalid_input`（担当が同じグループの有効なメンバーでない）。
 */
export async function putMerchBuyer(
  options: MerchBuyerOptions,
  authUserId: string | null,
  groupId: string,
  concertId: string,
  itemId: string,
  input: unknown,
): Promise<MerchBuyerResponse> {
  const db = options.db;
  const now = options.now ?? Date.now;
  const { access, query, readGroup, checkGuardFailure } = buyerHelpers(db);
  const { actor } = await readGroup(authUserId, groupId);
  const buyerUserId = buyerUserIdFromInput(input);
  const target = await listableItem(db, query, groupId, concertId, itemId);
  if (target === null) throw new GroupError("not_found");
  const assignee = await activeMember(query, groupId, buyerUserId);
  if (assignee === null) invalid("userId");

  const timestamp = now();
  let writtenRows: WrittenBuyerRow[] | null = null;
  try {
    const result = await db.batch<WrittenBuyerRow>([
      access.membershipGuard(actor.id, groupId),
      listableItemGuard(
        query,
        groupId,
        concertId,
        target.concert.tourId,
        itemId,
      ),
      activeMemberGuard(query, groupId, buyerUserId),
      query(
        `INSERT INTO merch_lists (id, group_id, concert_id)
        VALUES (?, ?, ?) ON CONFLICT(concert_id) DO NOTHING`,
        newUuid7(timestamp),
        groupId,
        concertId,
      ),
      query(
        `INSERT INTO merch_buyers (merch_list_id, merch_item_id, user_id)
        VALUES ((SELECT id FROM merch_lists WHERE concert_id = ?), ?, ?)
        ON CONFLICT(merch_list_id, merch_item_id) DO UPDATE SET
          user_id = excluded.user_id,
          purchase_status = CASE
            WHEN merch_buyers.user_id = excluded.user_id THEN merch_buyers.purchase_status
            ELSE NULL
          END
        RETURNING user_id AS userId, purchase_status AS purchaseStatus`,
        concertId,
        itemId,
        buyerUserId,
      ),
    ]);
    writtenRows = result[4].results;
  } catch (error) {
    await classifyPutBuyerFailure(
      error,
      db,
      query,
      checkGuardFailure,
      authUserId,
      groupId,
      concertId,
      itemId,
      buyerUserId,
    );
    throw error;
  }
  if (writtenRows === null || writtenRows.length === 0)
    throw new Error("Merch buyer missing after write");
  const row = writtenRows[0];
  return {
    itemId,
    buyer: { userId: row.userId, displayName: assignee.displayName },
    purchaseStatus: row.purchaseStatus,
  };
}

/**
 * 担当の行ごと消すため、印も同時に残らない。行が無い再送は`not_found`で、副作用は重ならない。
 * @throws {GroupError} `not_found`（公演・品目が無いかリストに載せられない、または担当の行が無い）。
 */
export async function deleteMerchBuyer(
  options: MerchBuyerOptions,
  authUserId: string | null,
  groupId: string,
  concertId: string,
  itemId: string,
): Promise<void> {
  const db = options.db;
  const { access, query, readGroup, checkGuardFailure } = buyerHelpers(db);
  const { actor } = await readGroup(authUserId, groupId);
  const target = await listableItem(db, query, groupId, concertId, itemId);
  if (target === null) throw new GroupError("not_found");

  let result: { results: { userId: string }[] }[];
  try {
    result = await db.batch<{ userId: string }>([
      access.membershipGuard(actor.id, groupId),
      listableItemGuard(
        query,
        groupId,
        concertId,
        target.concert.tourId,
        itemId,
      ),
      query(
        `DELETE FROM merch_buyers
        WHERE merch_item_id = ? AND merch_list_id = (
          SELECT id FROM merch_lists WHERE concert_id = ? AND group_id = ?
        ) RETURNING user_id AS userId`,
        itemId,
        concertId,
        groupId,
      ),
    ]);
  } catch (error) {
    if (!isGuardFailure(error)) throw error;
    await checkGuardFailure(error, authUserId, groupId);
    if ((await listableItem(db, query, groupId, concertId, itemId)) === null)
      throw new GroupError("not_found");
    throw error;
  }
  if (result[2].results.length === 0) throw new GroupError("not_found");
}

/**
 * 印は担当の行にだけ置き、同じ印や`null`の再送は同じ状態にする。
 * @throws {GroupError} `not_found`（公演・品目が無いかリストに載せられない、または担当が無い）、`forbidden`（担当本人でない）。
 */
export async function putMerchPurchaseStatus(
  options: MerchBuyerOptions,
  authUserId: string | null,
  groupId: string,
  concertId: string,
  itemId: string,
  input: unknown,
): Promise<MerchPurchaseStatusResponse> {
  const db = options.db;
  const { access, query, readGroup, checkGuardFailure } = buyerHelpers(db);
  const { actor } = await readGroup(authUserId, groupId);
  const purchaseStatus = purchaseStatusFromInput(input);
  const target = await listableItem(db, query, groupId, concertId, itemId);
  if (target === null) throw new GroupError("not_found");
  const buyer = await buyerRow(query, groupId, concertId, itemId);
  if (buyer === null) throw new GroupError("not_found");
  if (buyer.userId !== actor.id) throw new GroupError("forbidden");

  try {
    await db.batch([
      access.membershipGuard(actor.id, groupId),
      listableItemGuard(
        query,
        groupId,
        concertId,
        target.concert.tourId,
        itemId,
      ),
      buyerActorGuard(query, groupId, concertId, itemId, actor.id),
      query(
        `UPDATE merch_buyers SET purchase_status = ?
        WHERE merch_item_id = ? AND user_id = ? AND merch_list_id = (
          SELECT id FROM merch_lists WHERE concert_id = ? AND group_id = ?
        )`,
        purchaseStatus,
        itemId,
        actor.id,
        concertId,
        groupId,
      ),
    ]);
  } catch (error) {
    if (!isGuardFailure(error)) throw error;
    await checkGuardFailure(error, authUserId, groupId);
    if ((await listableItem(db, query, groupId, concertId, itemId)) === null)
      throw new GroupError("not_found");
    const latestBuyer = await buyerRow(query, groupId, concertId, itemId);
    if (latestBuyer === null) throw new GroupError("not_found");
    if (latestBuyer.userId !== actor.id) throw new GroupError("forbidden");
    throw error;
  }
  return { itemId, purchaseStatus };
}
