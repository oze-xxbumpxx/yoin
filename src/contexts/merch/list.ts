import { readConcertGroupAndTour } from "../catalog/index.ts";
import { GroupError, groupAccess } from "../group/index.ts";
import type { GroupDatabase, GroupStatement } from "../group/index.ts";
import { merchR2ClassBMonthlyLimit, merchR2UsageMonth } from "./shared.ts";
import type { MerchOwner } from "./shared.ts";

type BindValue = string | number | null;
type Query = (sql: string, ...values: BindValue[]) => GroupStatement;

export type MerchServiceOptions = {
  db: GroupDatabase;
  now?: () => number;
};
export type MerchPurchaseStatus = "bought" | "sold_out";
export type MerchBuyer = { userId: string; displayName: string };
export type MerchRequestEntry = {
  userId: string;
  displayName: string;
  quantity: number;
};
export type MerchListItem = {
  id: string;
  name: string;
  price: number | null;
  imageKey: string | null;
  owner: MerchOwner;
  position: number;
  totalQuantity: number;
  myQuantity: number;
  requests: MerchRequestEntry[];
  buyer: MerchBuyer | null;
  purchaseStatus: MerchPurchaseStatus | null;
};
export type MerchListResponse = {
  tourItems: MerchListItem[];
  concertItems: MerchListItem[];
  imagesPaused: boolean;
  myDraftCount: number;
};
export type MerchSummary = { itemCount: number; myPurchaseCount: number };

type MerchListQueryRow = {
  id: string;
  name: string;
  price: number | null;
  imageKey: string | null;
  tourId: string | null;
  concertOwnerId: string | null;
  position: number;
  requestId: string | null;
  requestUserId: string | null;
  requestDisplayName: string | null;
  requestQuantity: number | null;
  buyerUserId: string | null;
  buyerDisplayName: string | null;
  purchaseStatus: MerchPurchaseStatus | null;
};
type UsageAndDraftCountRow = { classB: number | null; myDraftCount: number };

function ownerFrom(
  row: Pick<MerchListQueryRow, "tourId" | "concertOwnerId">,
): MerchOwner {
  if (row.tourId !== null) return { kind: "tour", id: row.tourId };
  if (row.concertOwnerId !== null)
    return { kind: "concert", id: row.concertOwnerId };
  throw new Error("Merch item owner missing");
}

function emptyItem(row: MerchListQueryRow): MerchListItem {
  return {
    id: row.id,
    name: row.name,
    price: row.price,
    imageKey: row.imageKey,
    owner: ownerFrom(row),
    position: row.position,
    totalQuantity: 0,
    myQuantity: 0,
    requests: [],
    buyer: null,
    purchaseStatus: null,
  };
}

function addBuyer(item: MerchListItem, row: MerchListQueryRow) {
  if (row.buyerUserId === null) return;
  if (row.buyerDisplayName === null)
    throw new Error("Merch buyer display name missing");
  item.buyer = { userId: row.buyerUserId, displayName: row.buyerDisplayName };
  item.purchaseStatus = row.purchaseStatus;
}

function addRequest(
  item: MerchListItem,
  row: MerchListQueryRow,
  actorUserId: string,
) {
  if (row.requestId === null) return;
  if (
    row.requestUserId === null ||
    row.requestDisplayName === null ||
    row.requestQuantity === null
  ) {
    throw new Error("Merch request row inconsistent");
  }
  item.requests.push({
    userId: row.requestUserId,
    displayName: row.requestDisplayName,
    quantity: row.requestQuantity,
  });
  item.totalQuantity += row.requestQuantity;
  if (row.requestUserId === actorUserId) item.myQuantity = row.requestQuantity;
}

async function readPlacement(
  db: GroupDatabase,
  authUserId: string | null,
  groupId: string,
  concertId: string,
) {
  const { actor } = await groupAccess(db).requireGroup(authUserId, groupId);
  const placement = await readConcertGroupAndTour(db, groupId, concertId);
  if (placement === null) throw new GroupError("not_found");
  return { actor, placement };
}

/**
 * 返り値の`imageKey`はR2のキーで、API層が`imageUrl`へ変換するまで外へ出さない。
 * `myQuantity`は自分の欲しい数の行が無いとき0にする。
 * @throws {GroupError} `unauthenticated`、`not_registered`、`account_closing`、`not_found`（非メンバー、無い公演、別グループの公演）。
 */
export async function listMerchList(
  options: MerchServiceOptions,
  authUserId: string | null,
  groupId: string,
  concertId: string,
): Promise<MerchListResponse> {
  const { db, now = Date.now } = options;
  const query: Query = (sql, ...values) => db.prepare(sql).bind(...values);
  const { actor, placement } = await readPlacement(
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
      r.id AS requestId,
      r.requested_by AS requestUserId,
      ru.display_name AS requestDisplayName,
      r.quantity AS requestQuantity,
      b.user_id AS buyerUserId,
      bu.display_name AS buyerDisplayName,
      b.purchase_status AS purchaseStatus
    FROM merch_items i
    LEFT JOIN merch_lists l ON l.concert_id = ? AND l.group_id = i.group_id
    LEFT JOIN merch_buyers b ON b.merch_list_id = l.id AND b.merch_item_id = i.id
    LEFT JOIN groups_users bu ON bu.id = b.user_id
    LEFT JOIN merch_requests r ON r.merch_list_id = l.id AND r.merch_item_id = i.id
    LEFT JOIN groups_users ru ON ru.id = r.requested_by
    LEFT JOIN groups_members rm ON rm.group_id = i.group_id AND rm.user_id = r.requested_by
    WHERE i.group_id = ? AND (i.concert_id = ? OR i.tour_id = ?)
    ORDER BY i.position, i.id, rm.joined_at, r.requested_by`,
    concertId,
    groupId,
    concertId,
    placement.tourId,
  ).all<MerchListQueryRow>();

  const items: MerchListItem[] = [];
  const byId = new Map<string, MerchListItem>();
  for (const row of results) {
    let item = byId.get(row.id);
    if (item === undefined) {
      item = emptyItem(row);
      byId.set(row.id, item);
      items.push(item);
    }
    addBuyer(item, row);
    addRequest(item, row, actor.id);
  }

  const usageAndDraftCount = await query(
    `SELECT
      (SELECT class_b FROM merch_r2_usage WHERE month = ?) AS classB,
      (SELECT count(*) FROM merch_drafts
        WHERE group_id = ? AND created_by = ?
          AND ((json_extract(payload, '$.owner.kind') = 'concert' AND json_extract(payload, '$.owner.id') = ?)
            OR (json_extract(payload, '$.owner.kind') = 'tour' AND json_extract(payload, '$.owner.id') = ?))
      ) AS myDraftCount`,
    merchR2UsageMonth(now()),
    groupId,
    actor.id,
    concertId,
    placement.tourId,
  ).first<UsageAndDraftCountRow>();

  return {
    tourItems: items.filter((item) => item.owner.kind === "tour"),
    concertItems: items.filter((item) => item.owner.kind === "concert"),
    imagesPaused:
      Number(usageAndDraftCount?.classB ?? 0) >= merchR2ClassBMonthlyLimit,
    myDraftCount: Number(usageAndDraftCount?.myDraftCount ?? 0),
  };
}

/**
 * `myPurchaseCount`には、欲しい数の無い品目でも自分が購入担当のものを入れる。
 * @throws {GroupError} `unauthenticated`、`not_registered`、`account_closing`、`not_found`（非メンバー、無い公演、別グループの公演）。
 */
export async function getMerchSummary(
  options: MerchServiceOptions,
  authUserId: string | null,
  groupId: string,
  concertId: string,
): Promise<MerchSummary> {
  const { db } = options;
  const { actor, placement } = await readPlacement(
    db,
    authUserId,
    groupId,
    concertId,
  );
  const row = await db
    .prepare(
      `SELECT
      (SELECT count(*) FROM merch_items i
        WHERE i.group_id = ? AND (i.concert_id = ? OR i.tour_id = ?)
      ) AS itemCount,
      (SELECT count(DISTINCT b.merch_item_id)
        FROM merch_buyers b
        JOIN merch_lists l ON l.id = b.merch_list_id
        JOIN merch_items i ON i.id = b.merch_item_id
        WHERE b.user_id = ? AND l.group_id = ? AND l.concert_id = ?
          AND i.group_id = ? AND (i.concert_id = ? OR i.tour_id = ?)
      ) AS myPurchaseCount`,
    )
    .bind(
      groupId,
      concertId,
      placement.tourId,
      actor.id,
      groupId,
      concertId,
      groupId,
      concertId,
      placement.tourId,
    )
    .first<MerchSummary>();

  return {
    itemCount: Number(row?.itemCount ?? 0),
    myPurchaseCount: Number(row?.myPurchaseCount ?? 0),
  };
}
