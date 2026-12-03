import { sql } from "void/db";
import { check, integer, primaryKey, sqliteTable, text, uniqueIndex } from "void/schema-d1";

export const groupUsers = sqliteTable("groups_users", {
  id: text().primaryKey(),
  authUserId: text("auth_user_id").notNull().unique(),
  displayName: text("display_name").notNull(),
  status: text({ enum: ["active", "withdrawing"] }).notNull(),
  createdAt: integer("created_at").notNull(),
}, (t) => [check("groups_users_status", sql`${t.status} IN ('active', 'withdrawing')`)]);

export const groups = sqliteTable("groups_groups", {
  id: text().primaryKey(),
  name: text().notNull(),
  ownerUserId: text("owner_user_id").notNull().references(() => groupUsers.id, { onDelete: "restrict" }),
  kind: text({ enum: ["shared", "personal"] }).notNull(),
  status: text({ enum: ["active", "disbanding"] }).notNull(),
  createdAt: integer("created_at").notNull(),
}, (t) => [
  uniqueIndex("groups_one_personal").on(t.ownerUserId).where(sql`${t.kind} = 'personal'`),
  check("groups_kind", sql`${t.kind} IN ('shared', 'personal')`),
  check("groups_status", sql`${t.status} IN ('active', 'disbanding')`),
]);

export const groupMembers = sqliteTable("groups_members", {
  groupId: text("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => groupUsers.id, { onDelete: "restrict" }),
  joinedAt: integer("joined_at").notNull(),
  status: text({ enum: ["active", "leaving"] }).notNull(),
}, (t) => [
  primaryKey({ columns: [t.groupId, t.userId] }),
  check("groups_members_status", sql`${t.status} IN ('active', 'leaving')`),
]);

export const groupInviteLinks = sqliteTable("groups_invite_links", {
  id: text().primaryKey(),
  groupId: text("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  createdBy: text("created_by").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: integer("expires_at").notNull(),
  expiresInDays: integer("expires_in_days"),
  maxUses: integer("max_uses").notNull(),
  usedCount: integer("used_count").notNull().default(0),
  revokedAt: integer("revoked_at"),
}, (t) => [
  check("groups_invite_limits", sql`${t.maxUses} BETWEEN 1 AND 10 AND ${t.usedCount} BETWEEN 0 AND ${t.maxUses}`),
]);

export const groupRecoveryLinks = sqliteTable("groups_recovery_links", {
  id: text().primaryKey(),
  userId: text("user_id").notNull().references(() => groupUsers.id, { onDelete: "cascade" }),
  groupId: text("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  createdBy: text("created_by").notNull().references(() => groupUsers.id, { onDelete: "restrict" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: integer("expires_at").notNull(),
  usedAt: integer("used_at"),
  revokedAt: integer("revoked_at"),
  recoveryAttempts: text("recovery_attempts").notNull().default("{}"),
  completedRecoveryId: text("completed_recovery_id"),
  createdAt: integer("created_at").notNull(),
}, (t) => [check("groups_recovery_different_user", sql`${t.userId} <> ${t.createdBy}`)]);

export const groupSetupState = sqliteTable("groups_setup_state", {
  id: integer().primaryKey(),
  failedCount: integer("failed_count").notNull().default(0),
  lockedUntil: integer("locked_until"),
  ownerUserId: text("owner_user_id").references(() => groupUsers.id, { onDelete: "set null" }),
  recoveryAttempts: text("recovery_attempts").notNull().default("{}"),
  completedRecoveryId: text("completed_recovery_id"),
}, (t) => [check("groups_one_setup_state", sql`${t.id} = 1`)]);

export const writeGuards = sqliteTable("write_guards", {
  ok: integer().notNull(),
}, (t) => [check("write_guard", sql`${t.ok} = 1`)]);
