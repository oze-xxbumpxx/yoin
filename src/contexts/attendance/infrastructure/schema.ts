import { sql } from "void/db";
import { check, index, integer, sqliteTable, text, uniqueIndex } from "void/schema-d1";
import { catalogConcerts } from "../../catalog/index.ts";
import { groups, groupUsers } from "../../group/index.ts";

export const attendanceAttendances = sqliteTable("attendance_attendances", {
  id: text().primaryKey(),
  userId: text("user_id").notNull().references(() => groupUsers.id, { onDelete: "restrict" }),
  groupId: text("group_id").references(() => groups.id, { onDelete: "restrict" }),
  concertId: text("concert_id").references(() => catalogConcerts.id, { onDelete: "restrict" }),
  createdAt: integer("created_at").notNull(),
}, (t) => [
  uniqueIndex("attendance_attendances_user_concert").on(t.userId, t.concertId),
  index("attendance_attendances_group_concert").on(t.groupId, t.concertId),
]);

export const attendanceAttendanceRecords = sqliteTable("attendance_attendance_records", {
  attendanceId: text("attendance_id").primaryKey().references(() => attendanceAttendances.id, { onDelete: "cascade" }),
  seat: text(),
  comment: text(),
  hiddenCompanionCount: integer("hidden_companion_count").notNull().default(0),
  recordedAt: integer("recorded_at").notNull(),
}, (t) => [
  check("attendance_attendance_records_hidden_companion_count", sql`${t.hiddenCompanionCount} >= 0`),
]);

export const attendanceCompanions = sqliteTable("attendance_companions", {
  id: text().primaryKey(),
  attendanceId: text("attendance_id").notNull()
    .references(() => attendanceAttendanceRecords.attendanceId, { onDelete: "cascade" }),
  userId: text("user_id").references(() => groupUsers.id, { onDelete: "restrict" }),
  name: text(),
}, (t) => [
  index("attendance_companions_user_id").on(t.userId),
  check(
    "attendance_companions_user_or_name",
    sql`(${t.userId} IS NOT NULL AND ${t.name} IS NULL) OR (${t.userId} IS NULL AND ${t.name} IS NOT NULL)`,
  ),
]);

export const attendanceConcertSnapshots = sqliteTable("attendance_concert_snapshots", {
  attendanceId: text("attendance_id").primaryKey().references(() => attendanceAttendances.id, { onDelete: "cascade" }),
  title: text().notNull(),
  date: text().notNull(),
  venueName: text("venue_name").notNull(),
  artistNames: text("artist_names").notNull(),
  artistNameKeys: text("artist_name_keys").notNull(),
  setlist: text().notNull(),
  takenAt: integer("taken_at").notNull(),
});
