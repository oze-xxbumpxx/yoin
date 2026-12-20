import { readConcertGroupAndTour } from "../catalog/index.ts";
import {
  GroupError,
  groupAccess,
  isGuardFailure,
  newUuid7,
} from "../group/index.ts";
import type { GroupDatabase, GroupStatement } from "../group/index.ts";

type BindValue = string | number | null;
type Query = (sql: string, ...values: BindValue[]) => GroupStatement;

export type MerchRequestOptions = {
  db: GroupDatabase;
  now?: () => number;
};
export type MerchRequestResponse = {
  itemId: string;
  quantity: number;
};

type MerchItemOwnerRow = {
  id: string;
  groupId: string;
  tourId: string | null;
  concertId: string | null;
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

function quantityFromInput(input: unknown): number {
  if (
    input === null ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some((key) => key !== "quantity")
  )
    invalid("");
  const values = input as Record<string, unknown>;
  if (!("quantity" in values)) invalid("quantity", "required");
  const quantity = values.quantity;
  if (typeof quantity !== "number" || !Number.isInteger(quantity))
    invalid("quantity");
  if (quantity < 1) invalid("quantity", "too_small");
  if (quantity > 99) invalid("quantity", "too_big");
  return quantity;
}

function requestHelpers(db: GroupDatabase) {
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

function itemCanBeRequested(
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

async function requestableItem(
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
    !itemCanBeRequested(item, groupId, concertId, concert.tourId)
  )
    return null;
  return { concert, item };
}

function requestableItemGuard(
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

async function classifyPutFailure(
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
): Promise<never> {
  if (isGuardFailure(error)) {
    await checkGuardFailure(error, authUserId, groupId);
    if ((await requestableItem(db, query, groupId, concertId, itemId)) === null)
      throw new GroupError("not_found");
  }
  if (
    isForeignKeyFailure(error) &&
    (await requestableItem(db, query, groupId, concertId, itemId)) === null
  ) {
    throw new GroupError("not_found");
  }
  throw error;
}

/**
 * 欲しい数は同じ人・品目・グッズリストで1行だけにし、再送と再入力は最後の数へ全体置き換えする。
 * @throws {GroupError} `not_found`（公演・品目が無いかリストに載せられない）、`invalid_input`（数量が1〜99の整数でない）。
 */
export async function putMerchRequest(
  options: MerchRequestOptions,
  authUserId: string | null,
  groupId: string,
  concertId: string,
  itemId: string,
  input: unknown,
): Promise<MerchRequestResponse> {
  const db = options.db;
  const now = options.now ?? Date.now;
  const { access, query, readGroup, checkGuardFailure } = requestHelpers(db);
  const { actor } = await readGroup(authUserId, groupId);
  const quantity = quantityFromInput(input);
  const target = await requestableItem(db, query, groupId, concertId, itemId);
  if (target === null) throw new GroupError("not_found");

  const timestamp = now();
  try {
    await db.batch([
      access.membershipGuard(actor.id, groupId),
      requestableItemGuard(
        query,
        groupId,
        concertId,
        target.concert.tourId,
        itemId,
      ),
      query(
        `INSERT INTO merch_lists (id, group_id, concert_id)
        VALUES (?, ?, ?) ON CONFLICT(concert_id) DO NOTHING`,
        newUuid7(timestamp),
        groupId,
        concertId,
      ),
      query(
        `INSERT INTO merch_requests (id, merch_list_id, merch_item_id, requested_by, quantity)
        VALUES (?, (SELECT id FROM merch_lists WHERE concert_id = ?), ?, ?, ?)
        ON CONFLICT(merch_list_id, merch_item_id, requested_by) DO UPDATE SET quantity = excluded.quantity`,
        newUuid7(timestamp + 1),
        concertId,
        itemId,
        actor.id,
        quantity,
      ),
    ]);
  } catch (error) {
    await classifyPutFailure(
      error,
      db,
      query,
      checkGuardFailure,
      authUserId,
      groupId,
      concertId,
      itemId,
    );
  }
  return { itemId, quantity };
}

/**
 * 自分の欲しい数だけを消す。行が無い再送は`not_found`で、副作用は重ならない。
 * @throws {GroupError} `not_found`（公演が無いか、自分の欲しい数の行が無い）。
 */
export async function deleteMerchRequest(
  options: MerchRequestOptions,
  authUserId: string | null,
  groupId: string,
  concertId: string,
  itemId: string,
): Promise<void> {
  const db = options.db;
  const { access, query, readGroup, checkGuardFailure } = requestHelpers(db);
  const { actor } = await readGroup(authUserId, groupId);
  const concert = await readConcertGroupAndTour(db, groupId, concertId);
  if (concert === null) throw new GroupError("not_found");

  let result: { results: { id: string }[] }[];
  try {
    result = await db.batch<{ id: string }>([
      access.membershipGuard(actor.id, groupId),
      query(
        `DELETE FROM merch_requests
        WHERE requested_by = ? AND merch_item_id = ? AND merch_list_id = (
          SELECT id FROM merch_lists WHERE concert_id = ? AND group_id = ?
        ) RETURNING id`,
        actor.id,
        itemId,
        concertId,
        groupId,
      ),
    ]);
  } catch (error) {
    if (!isGuardFailure(error)) throw error;
    await checkGuardFailure(error, authUserId, groupId);
    throw error;
  }
  if (result[1].results.length === 0) throw new GroupError("not_found");
}
