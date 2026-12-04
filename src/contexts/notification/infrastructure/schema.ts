import { sql } from "void/db";
import { check, index, integer, sqliteTable, text, uniqueIndex } from "void/schema-d1";
import { groupUsers } from "../../group/index.ts";

export const notificationReminders = sqliteTable("notification_reminders", {
  id: text().primaryKey(),
  userId: text("user_id").notNull().references(() => groupUsers.id, { onDelete: "restrict" }),
  dedupeKey: text("dedupe_key").notNull(),
  sendAt: integer("send_at").notNull(),
  attempts: integer().notNull().default(0),
  retryAt: integer("retry_at"),
  recoverUntil: integer("recover_until").notNull(),
  title: text().notNull(),
  body: text().notNull(),
  url: text(),
  status: text().notNull(),
  claimedAt: integer("claimed_at"),
  sentAt: integer("sent_at"),
}, (t) => [
  uniqueIndex("notification_reminders_dedupe_key_unique").on(t.dedupeKey),
  index("notification_reminders_status_send_at").on(t.status, t.sendAt),
  check("notification_reminders_attempts", sql`${t.attempts} BETWEEN 0 AND 4`),
  check("notification_reminders_retry_status", sql`${t.retryAt} IS NULL OR ${t.status} = 'sending'`),
  check("notification_reminders_status", sql`${t.status} IN ('scheduled', 'sending', 'sent', 'canceled', 'held')`),
]);
