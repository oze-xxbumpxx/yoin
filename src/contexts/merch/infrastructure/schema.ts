import { sql } from "void/db";
import { check, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "void/schema-d1";
import { catalogConcerts, catalogTours } from "../../catalog/index.ts";
import { groups, groupUsers } from "../../group/index.ts";

export const merchItems = sqliteTable("merch_items", {
  id: text().primaryKey(),
  groupId: text("group_id").notNull().references(() => groups.id, { onDelete: "restrict" }),
  tourId: text("tour_id").references(() => catalogTours.id, { onDelete: "restrict" }),
  concertId: text("concert_id").references(() => catalogConcerts.id, { onDelete: "restrict" }),
  name: text().notNull(),
  price: integer(),
  imageKey: text("image_key"),
  position: integer().notNull(),
  sourceDraftId: text("source_draft_id"),
}, (t) => [
  index("merch_items_tour_id").on(t.tourId),
  index("merch_items_concert_id").on(t.concertId),
  check(
    "merch_items_exactly_one_owner",
    sql`(${t.tourId} IS NOT NULL AND ${t.concertId} IS NULL) OR (${t.tourId} IS NULL AND ${t.concertId} IS NOT NULL)`,
  ),
  check("merch_items_name", sql`length(${t.name}) BETWEEN 1 AND 200`),
  check("merch_items_price", sql`${t.price} IS NULL OR ${t.price} BETWEEN 0 AND 999999`),
  check("merch_items_position", sql`${t.position} > 0`),
]);

export const merchLists = sqliteTable("merch_lists", {
  id: text().primaryKey(),
  groupId: text("group_id").notNull().references(() => groups.id, { onDelete: "restrict" }),
  concertId: text("concert_id").notNull().references(() => catalogConcerts.id, { onDelete: "restrict" }),
}, (t) => [uniqueIndex("merch_lists_concert_id").on(t.concertId)]);

export const merchBuyers = sqliteTable("merch_buyers", {
  merchListId: text("merch_list_id").notNull().references(() => merchLists.id, { onDelete: "cascade" }),
  merchItemId: text("merch_item_id").notNull().references(() => merchItems.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => groupUsers.id, { onDelete: "restrict" }),
  purchaseStatus: text("purchase_status", { enum: ["bought", "sold_out"] }),
}, (t) => [
  primaryKey({ columns: [t.merchListId, t.merchItemId] }),
  index("merch_buyers_user_id").on(t.userId),
  check("merch_buyers_purchase_status", sql`${t.purchaseStatus} IS NULL OR ${t.purchaseStatus} IN ('bought', 'sold_out')`),
]);

export const merchRequests = sqliteTable("merch_requests", {
  id: text().primaryKey(),
  merchListId: text("merch_list_id").notNull().references(() => merchLists.id, { onDelete: "cascade" }),
  merchItemId: text("merch_item_id").notNull().references(() => merchItems.id, { onDelete: "cascade" }),
  requestedBy: text("requested_by").notNull().references(() => groupUsers.id, { onDelete: "restrict" }),
  quantity: integer().notNull(),
}, (t) => [
  uniqueIndex("merch_requests_list_item_requester").on(t.merchListId, t.merchItemId, t.requestedBy),
  index("merch_requests_requested_by").on(t.requestedBy),
  check("merch_requests_quantity", sql`${t.quantity} BETWEEN 1 AND 99`),
]);

export const merchDrafts = sqliteTable("merch_drafts", {
  id: text().primaryKey(),
  groupId: text("group_id").notNull().references(() => groups.id, { onDelete: "restrict" }),
  createdBy: text("created_by").notNull().references(() => groupUsers.id, { onDelete: "restrict" }),
  source: text({ enum: ["manual", "autofill"] }).notNull(),
  payload: text().notNull(),
  createdAt: integer("created_at").notNull(),
}, (t) => [check("merch_drafts_source", sql`${t.source} IN ('manual', 'autofill')`)]);

export const merchObjectDeletions = sqliteTable("merch_object_deletions", {
  objectKey: text("object_key").primaryKey(),
  requestedAt: integer("requested_at").notNull(),
  attempts: integer().notNull(),
  claimToken: text("claim_token"),
  claimExpiresAt: integer("claim_expires_at"),
}, (t) => [check("merch_object_deletions_attempts", sql`${t.attempts} >= 0`)]);

export const merchImageConfirmations = sqliteTable("merch_image_confirmations", {
  objectKey: text("object_key").primaryKey(),
  groupId: text("group_id").notNull(),
  userId: text("user_id").notNull(),
  joinedAt: integer("joined_at").notNull(),
  startedAt: integer("started_at").notNull(),
}, (t) => [index("merch_image_confirmations_started_at").on(t.startedAt)]);

export const merchUploadGrants = sqliteTable("merch_upload_grants", {
  objectKey: text("object_key").primaryKey(),
  expiresAt: integer("expires_at").notNull(),
}, (t) => [index("merch_upload_grants_expires_at").on(t.expiresAt)]);

export const merchR2Usage = sqliteTable("merch_r2_usage", {
  month: text().primaryKey(),
  classA: integer("class_a").notNull(),
  classB: integer("class_b").notNull(),
}, (t) => [
  check("merch_r2_usage_month", sql`${t.month} GLOB '????-??'`),
  check("merch_r2_usage_class_a", sql`${t.classA} >= 0`),
  check("merch_r2_usage_class_b", sql`${t.classB} >= 0`),
]);

export const merchPrefixSweeps = sqliteTable("merch_prefix_sweeps", {
  prefix: text().primaryKey(),
  sweepAt: integer("sweep_at").notNull(),
});

export type MerchItemRow = typeof merchItems.$inferSelect;
export type MerchListRow = typeof merchLists.$inferSelect;
export type MerchBuyerRow = typeof merchBuyers.$inferSelect;
export type MerchRequestRow = typeof merchRequests.$inferSelect;
export type MerchDraftRow = typeof merchDrafts.$inferSelect;
export type MerchObjectDeletionRow = typeof merchObjectDeletions.$inferSelect;
export type MerchImageConfirmationRow = typeof merchImageConfirmations.$inferSelect;
export type MerchUploadGrantRow = typeof merchUploadGrants.$inferSelect;
export type MerchR2UsageRow = typeof merchR2Usage.$inferSelect;
export type MerchPrefixSweepRow = typeof merchPrefixSweeps.$inferSelect;
