import { readConcertGroupAndTour } from "../catalog/index.ts";
import { GroupError, groupAccess } from "../group/index.ts";
import type { GroupDatabase, GroupStatement } from "../group/index.ts";
import type {
  MerchBuyer,
  MerchPurchaseStatus,
  MerchRequestEntry,
  MerchServiceOptions,
} from "./list.ts";
import type { MerchOwner } from "./shared.ts";

type BindValue = string | number | null;
type Query = (sql: string, ...values: BindValue[]) => GroupStatement;
type MemberLookup = { displayName: string; order: number };

export type MerchPurchaseListItem = {
  id: string;
  name: string;
  price: number | null;
  imageKey: string | null;
  owner: MerchOwner;
  position: number;
  totalQuantity: number;
  requests: MerchRequestEntry[];
  purchaseStatus: MerchPurchaseStatus | null;
  amount: number | null;
};
export type MerchPurchaseListResponse = {
  items: MerchPurchaseListItem[];
  total: number;
  totalExcludingSoldOut: number;
  unpricedCount: number;
};
export type MerchRequestListItem = {
  id: string;
  name: string;
  price: number | null;
  imageKey: string | null;
  owner: MerchOwner;
  position: number;
  quantity: number;
  buyer: MerchBuyer | null;
  purchaseStatus: MerchPurchaseStatus | null;
  amount: number | null;
};
export type MerchRequestListResponse = {
  items: MerchRequestListItem[];
  total: number;
  unpricedCount: number;
};

type ItemOwnerColumns = {
  tourId: string | null;
  concertOwnerId: string | null;
};
type PurchaseQueryRow = ItemOwnerColumns & {
  id: string;
  name: string;
  price: number | null;
  imageKey: string | null;
  position: number;
  purchaseStatus: MerchPurchaseStatus | null;
  requestId: string | null;
  requestUserId: string | null;
  requestQuantity: number | null;
};
type RequestQueryRow = ItemOwnerColumns & {
  id: string;
  name: string;
  price: number | null;
  imageKey: string | null;
  position: number;
  quantity: number;
  buyerUserId: string | null;
  purchaseStatus: MerchPurchaseStatus | null;
};
type CalculationContext = {
  actor: { id: string };
  concertTourId: string | null;
  members: ReadonlyMap<string, MemberLookup>;
};

function ownerFrom(row: ItemOwnerColumns): MerchOwner {
  if (row.tourId !== null) return { kind: "tour", id: row.tourId };
  if (row.concertOwnerId !== null)
    return { kind: "concert", id: row.concertOwnerId };
  throw new Error("Merch item owner missing");
}

function amountFor(price: number | null, quantity: number): number | null {
  return price === null ? null : price * quantity;
}

async function readCalculationContext(
  db: GroupDatabase,
  authUserId: string | null,
  groupId: string,
  concertId: string,
): Promise<CalculationContext> {
  const access = groupAccess(db);
  const { actor } = await access.requireGroup(authUserId, groupId);
  const placement = await readConcertGroupAndTour(db, groupId, concertId);
  if (placement === null) throw new GroupError("not_found");
  const memberList = await access.members(authUserId, groupId);
  const members = new Map<string, MemberLookup>(
    memberList.map((member, order) => [
      member.userId,
      { displayName: member.displayName, order },
    ]),
  );
  return { actor, concertTourId: placement.tourId, members };
}

function emptyPurchaseItem(row: PurchaseQueryRow): MerchPurchaseListItem {
  return {
    id: row.id,
    name: row.name,
    price: row.price,
    imageKey: row.imageKey,
    owner: ownerFrom(row),
    position: row.position,
    totalQuantity: 0,
    requests: [],
    purchaseStatus: row.purchaseStatus,
    amount: null,
  };
}

function addPurchaseRequest(
  item: MerchPurchaseListItem,
  row: PurchaseQueryRow,
  members: ReadonlyMap<string, MemberLookup>,
): void {
  if (row.requestId === null) return;
  if (row.requestUserId === null || row.requestQuantity === null) {
    throw new Error("Merch request row inconsistent");
  }
  const member = members.get(row.requestUserId);
  if (member === undefined) return;
  item.requests.push({
    userId: row.requestUserId,
    displayName: member.displayName,
    quantity: row.requestQuantity,
  });
  item.totalQuantity += row.requestQuantity;
}

function sortRequests(
  item: MerchPurchaseListItem,
  members: ReadonlyMap<string, MemberLookup>,
): void {
  const orderOf = (userId: string): number =>
    members.get(userId)?.order ?? Number.MAX_SAFE_INTEGER;
  item.requests.sort(
    (a, b) =>
      orderOf(a.userId) - orderOf(b.userId) || a.userId.localeCompare(b.userId),
  );
}

function finishPurchaseItem(item: MerchPurchaseListItem): void {
  item.amount = amountFor(item.price, item.totalQuantity);
}

function purchaseTotals(
  items: MerchPurchaseListItem[],
): Pick<
  MerchPurchaseListResponse,
  "total" | "totalExcludingSoldOut" | "unpricedCount"
> {
  let total = 0;
  let totalExcludingSoldOut = 0;
  let unpricedCount = 0;
  for (const item of items) {
    if (item.price === null) unpricedCount += 1;
    if (item.amount === null) continue;
    total += item.amount;
    if (item.purchaseStatus !== "sold_out")
      totalExcludingSoldOut += item.amount;
  }
  return { total, totalExcludingSoldOut, unpricedCount };
}

function requestTotals(
  items: MerchRequestListItem[],
): Pick<MerchRequestListResponse, "total" | "unpricedCount"> {
  let total = 0;
  let unpricedCount = 0;
  for (const item of items) {
    if (item.price === null) unpricedCount += 1;
    if (item.amount !== null) total += item.amount;
  }
  return { total, unpricedCount };
}

/**
 * 返り値の`imageKey`はR2のキーで、API層が`imageUrl`へ変換するまで外へ出さない。
 * 頼んだ人ごとの数と`totalQuantity`には、今もactiveなメンバーの行だけを入れる。
 * @throws {GroupError} `unauthenticated`、`not_registered`、`account_closing`、`not_found`（非メンバー、無い公演、別グループの公演）。
 */
export async function listMyPurchases(
  options: MerchServiceOptions,
  authUserId: string | null,
  groupId: string,
  concertId: string,
): Promise<MerchPurchaseListResponse> {
  const { db } = options;
  const query: Query = (sql, ...values) => db.prepare(sql).bind(...values);
  const { actor, concertTourId, members } = await readCalculationContext(
    db,
    authUserId,
    groupId,
    concertId,
  );

  const { results } = await query(
    `SELECT
      i.id,
      i.name,
      i.price,
      i.image_key AS imageKey,
      i.tour_id AS tourId,
      i.concert_id AS concertOwnerId,
      i.position,
      b.purchase_status AS purchaseStatus,
      r.id AS requestId,
      r.requested_by AS requestUserId,
      r.quantity AS requestQuantity
    FROM merch_buyers b
    JOIN merch_lists l ON l.id = b.merch_list_id
    JOIN merch_items i ON i.id = b.merch_item_id
    LEFT JOIN merch_requests r
      ON r.merch_list_id = b.merch_list_id AND r.merch_item_id = b.merch_item_id
    WHERE b.user_id = ? AND l.group_id = ? AND l.concert_id = ?
      AND i.group_id = ? AND (i.concert_id = ? OR i.tour_id = ?)
    ORDER BY i.position, i.id`,
    actor.id,
    groupId,
    concertId,
    groupId,
    concertId,
    concertTourId,
  ).all<PurchaseQueryRow>();

  const items: MerchPurchaseListItem[] = [];
  const byId = new Map<string, MerchPurchaseListItem>();
  for (const row of results) {
    let item = byId.get(row.id);
    if (item === undefined) {
      item = emptyPurchaseItem(row);
      byId.set(row.id, item);
      items.push(item);
    }
    addPurchaseRequest(item, row, members);
  }
  for (const item of items) {
    sortRequests(item, members);
    finishPurchaseItem(item);
  }

  return { items, ...purchaseTotals(items) };
}

/**
 * 返り値の`imageKey`はR2のキーで、API層が`imageUrl`へ変換するまで外へ出さない。
 * 担当がactiveなメンバーでなくなった行は`buyer`と`purchaseStatus`をnullにそろえる。
 * @throws {GroupError} `unauthenticated`、`not_registered`、`account_closing`、`not_found`（非メンバー、無い公演、別グループの公演）。
 */
export async function listMyRequests(
  options: MerchServiceOptions,
  authUserId: string | null,
  groupId: string,
  concertId: string,
): Promise<MerchRequestListResponse> {
  const { db } = options;
  const query: Query = (sql, ...values) => db.prepare(sql).bind(...values);
  const { actor, concertTourId, members } = await readCalculationContext(
    db,
    authUserId,
    groupId,
    concertId,
  );

  const { results } = await query(
    `SELECT
      i.id,
      i.name,
      i.price,
      i.image_key AS imageKey,
      i.tour_id AS tourId,
      i.concert_id AS concertOwnerId,
      i.position,
      r.quantity,
      b.user_id AS buyerUserId,
      b.purchase_status AS purchaseStatus
    FROM merch_requests r
    JOIN merch_lists l ON l.id = r.merch_list_id
    JOIN merch_items i ON i.id = r.merch_item_id
    LEFT JOIN merch_buyers b
      ON b.merch_list_id = r.merch_list_id AND b.merch_item_id = r.merch_item_id
    WHERE r.requested_by = ? AND l.group_id = ? AND l.concert_id = ?
      AND i.group_id = ? AND (i.concert_id = ? OR i.tour_id = ?)
    ORDER BY i.position, i.id`,
    actor.id,
    groupId,
    concertId,
    groupId,
    concertId,
    concertTourId,
  ).all<RequestQueryRow>();

  const items = results.map((row): MerchRequestListItem => {
    const buyerMember =
      row.buyerUserId === null ? undefined : members.get(row.buyerUserId);
    const buyer =
      row.buyerUserId !== null && buyerMember !== undefined
        ? { userId: row.buyerUserId, displayName: buyerMember.displayName }
        : null;
    return {
      id: row.id,
      name: row.name,
      price: row.price,
      imageKey: row.imageKey,
      owner: ownerFrom(row),
      position: row.position,
      quantity: row.quantity,
      buyer,
      purchaseStatus: buyer === null ? null : row.purchaseStatus,
      amount: amountFor(row.price, row.quantity),
    };
  });

  return { items, ...requestTotals(items) };
}
