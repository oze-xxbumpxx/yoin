import { sql } from "void/db";
import { check, foreignKey, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "void/schema-d1";
import { groups, groupUsers } from "../../group/index.ts";

export const catalogArtists = sqliteTable("catalog_artists", {
  id: text().primaryKey(),
  groupId: text("group_id").notNull().references(() => groups.id, { onDelete: "restrict" }),
  name: text().notNull(),
  nameKey: text("name_key").notNull(),
  color: text().notNull(),
}, (t) => [
  uniqueIndex("catalog_artists_group_id_id").on(t.groupId, t.id),
  uniqueIndex("catalog_artists_group_name_key").on(t.groupId, t.nameKey),
  check("catalog_artists_color", sql`${t.color} IN (
    '#C2185B', '#1565C0', '#2E7D32', '#6A1B9A', '#E65100', '#00838F',
    '#AD1457', '#283593', '#558B2F', '#4527A0', '#BF360C', '#00695C'
  )`),
]);

export const catalogVenues = sqliteTable("catalog_venues", {
  id: text().primaryKey(),
  groupId: text("group_id").notNull().references(() => groups.id, { onDelete: "restrict" }),
  name: text().notNull(),
  nearestStation: text("nearest_station"),
  memo: text(),
}, (t) => [uniqueIndex("catalog_venues_group_id_id").on(t.groupId, t.id)]);

export const catalogTours = sqliteTable("catalog_tours", {
  id: text().primaryKey(),
  groupId: text("group_id").notNull().references(() => groups.id, { onDelete: "restrict" }),
  name: text().notNull(),
  merchSalesInfo: text("merch_sales_info"),
  officialUrl: text("official_url"),
}, (t) => [uniqueIndex("catalog_tours_group_id_id").on(t.groupId, t.id)]);

export const catalogConcerts = sqliteTable("catalog_concerts", {
  id: text().primaryKey(),
  groupId: text("group_id").notNull().references(() => groups.id, { onDelete: "restrict" }),
  tourId: text("tour_id"),
  venueId: text("venue_id").notNull(),
  title: text(),
  date: text().notNull(),
  doorsOpenAt: text("doors_open_at"),
  startsAt: text("starts_at"),
  officialUrl: text("official_url"),
  sourceDraftId: text("source_draft_id"),
}, (t) => [
  foreignKey({
    columns: [t.groupId, t.tourId],
    foreignColumns: [catalogTours.groupId, catalogTours.id],
    name: "catalog_concerts_tour_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [t.groupId, t.venueId],
    foreignColumns: [catalogVenues.groupId, catalogVenues.id],
    name: "catalog_concerts_venue_fk",
  }).onDelete("restrict"),
  check("catalog_concerts_title_or_tour", sql`${t.tourId} IS NOT NULL OR ${t.title} IS NOT NULL`),
  check("catalog_concerts_date", sql`${t.date} GLOB '????-??-??'`),
  check("catalog_concerts_doors_open_at", sql`${t.doorsOpenAt} IS NULL OR ${t.doorsOpenAt} GLOB '??:??'`),
  check("catalog_concerts_starts_at", sql`${t.startsAt} IS NULL OR ${t.startsAt} GLOB '??:??'`),
]);

export const catalogConcertArtists = sqliteTable("catalog_concert_artists", {
  concertId: text("concert_id").notNull().references(() => catalogConcerts.id, { onDelete: "cascade" }),
  artistId: text("artist_id").notNull().references(() => catalogArtists.id, { onDelete: "restrict" }),
  position: integer().notNull(),
}, (t) => [
  primaryKey({ columns: [t.concertId, t.artistId] }),
  check("catalog_concert_artists_position", sql`${t.position} > 0`),
]);

export const catalogSetlists = sqliteTable("catalog_setlists", {
  concertId: text("concert_id").primaryKey().references(() => catalogConcerts.id, { onDelete: "cascade" }),
  version: integer().notNull(),
  updatedBy: text("updated_by").references(() => groupUsers.id, { onDelete: "restrict" }),
  updatedAt: integer("updated_at").notNull(),
});

export const catalogSetlistItems = sqliteTable("catalog_setlist_items", {
  id: text().primaryKey(),
  concertId: text("concert_id").notNull().references(() => catalogSetlists.concertId, { onDelete: "cascade" }),
  position: integer().notNull(),
  title: text().notNull(),
  artistId: text("artist_id").references(() => catalogArtists.id, { onDelete: "set null" }),
  note: text(),
}, (t) => [
  uniqueIndex("catalog_setlist_items_concert_position").on(t.concertId, t.position),
  check("catalog_setlist_items_position", sql`${t.position} > 0`),
]);

export const catalogConcertChangeNotices = sqliteTable("catalog_concert_change_notices", {
  concertId: text("concert_id").notNull().references(() => catalogConcerts.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => groupUsers.id, { onDelete: "restrict" }),
  groupId: text("group_id").notNull().references(() => groups.id, { onDelete: "restrict" }),
  changed: integer().notNull(),
  changedAt: integer("changed_at").notNull(),
}, (t) => [
  primaryKey({ columns: [t.concertId, t.userId] }),
  index("catalog_concert_change_notices_user_id").on(t.userId),
  index("catalog_concert_change_notices_group_id").on(t.groupId),
  check("catalog_concert_change_notices_changed", sql`${t.changed} BETWEEN 1 AND 7`),
]);

export const catalogDrafts = sqliteTable("catalog_drafts", {
  id: text().primaryKey(),
  groupId: text("group_id").notNull().references(() => groups.id, { onDelete: "restrict" }),
  createdBy: text("created_by").notNull().references(() => groupUsers.id, { onDelete: "restrict" }),
  source: text({ enum: ["manual", "autofill"] }).notNull(),
  payload: text().notNull(),
  createdAt: integer("created_at").notNull(),
}, (t) => [check("catalog_drafts_source", sql`${t.source} IN ('manual', 'autofill')`)]);
