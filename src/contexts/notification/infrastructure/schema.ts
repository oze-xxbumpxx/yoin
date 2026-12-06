import { sql } from "void/db";
import { check, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "void/schema-d1";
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

export const notificationPushSubscriptions = sqliteTable("notification_push_subscriptions", {
  id: text().primaryKey(),
  userId: text("user_id").notNull().references(() => groupUsers.id, { onDelete: "restrict" }),
  endpoint: text().notNull(),
  p256dh: text().notNull(),
  auth: text().notNull(),
  label: text().notNull(),
  createdAt: integer("created_at").notNull(),
  lastFailedAt: integer("last_failed_at"),
  expiresAt: integer("expires_at"),
}, (t) => [
  uniqueIndex("notification_push_subscriptions_endpoint_unique").on(t.endpoint),
]);

export const notificationReminderDeliveries = sqliteTable("notification_reminder_deliveries", {
  reminderId: text("reminder_id").notNull().references(() => notificationReminders.id, { onDelete: "cascade" }),
  pushSubscriptionId: text("push_subscription_id").notNull().references(() => notificationPushSubscriptions.id, { onDelete: "cascade" }),
  attemptNo: integer("attempt_no").notNull(),
  status: text().notNull(),
  attemptedAt: integer("attempted_at").notNull(),
}, (t) => [
  primaryKey({ columns: [t.reminderId, t.pushSubscriptionId] }),
  check("notification_reminder_deliveries_attempt_no", sql`${t.attemptNo} BETWEEN 1 AND 4`),
  check("notification_reminder_deliveries_status", sql`${t.status} IN ('sent', 'failed', 'gone')`),
]);
