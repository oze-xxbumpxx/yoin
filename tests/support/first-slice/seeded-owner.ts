import { createHmac } from "node:crypto";
import type { BrowserContext } from "@playwright/test";
import { newUuid7 } from "../../../src/contexts/group/index.ts";
import { executeD1, sqlText, voidServerInfo } from "./void-runtime.ts";

export type SeededOwner = {
  authUserId: string;
  userId: string;
  personalGroupId: string;
  groupId: string;
  sessionToken: string;
};

export type SeededMember = {
  authUserId: string;
  userId: string;
  personalGroupId: string;
  groupId: string;
  sessionToken: string;
};

function signedSessionCookie(token: string): string {
  const signature = createHmac("sha256", voidServerInfo().authSecret).update(token).digest("base64");
  return encodeURIComponent(`${token}.${signature}`);
}

/**
 * X01が最初のオーナー登録を試せるよう、/setupを通らずに利用者とグループを直接入れる。
 * 入れた行はcleanupFirstSliceOwnerですべて消すこと。
 */
export async function seedFirstSliceOwner(context: BrowserContext, input: {
  displayName: string;
  groupName: string;
}): Promise<SeededOwner> {
  const now = Date.now();
  const seeded: SeededOwner = {
    authUserId: newUuid7(now),
    userId: newUuid7(now + 1),
    personalGroupId: newUuid7(now + 2),
    groupId: newUuid7(now + 3),
    sessionToken: newUuid7(now + 4),
  };
  const sessionId = newUuid7(now + 5);
  try {
    executeD1(
      "DB",
      `INSERT INTO auth_user (id, name, email, emailVerified, createdAt, updatedAt)
    VALUES (${sqlText(seeded.authUserId)}, ${sqlText(input.displayName)}, ${sqlText(`${seeded.authUserId}@example.invalid`)}, 0, ${now}, ${now});
INSERT INTO auth_session (id, userId, token, expiresAt, createdAt, updatedAt)
    VALUES (${sqlText(sessionId)}, ${sqlText(seeded.authUserId)}, ${sqlText(seeded.sessionToken)}, ${now + 3_600_000}, ${now}, ${now});
INSERT INTO groups_users (id, auth_user_id, display_name, status, created_at)
    VALUES (${sqlText(seeded.userId)}, ${sqlText(seeded.authUserId)}, ${sqlText(input.displayName)}, 'active', ${now});
INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at)
    VALUES (${sqlText(seeded.personalGroupId)}, ${sqlText(input.displayName)}, ${sqlText(seeded.userId)}, 'personal', 'active', ${now});
INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at)
    VALUES (${sqlText(seeded.groupId)}, ${sqlText(input.groupName)}, ${sqlText(seeded.userId)}, 'shared', 'active', ${now});
INSERT INTO groups_members (group_id, user_id, joined_at, status)
    VALUES (${sqlText(seeded.personalGroupId)}, ${sqlText(seeded.userId)}, ${now}, 'active');
INSERT INTO groups_members (group_id, user_id, joined_at, status)
    VALUES (${sqlText(seeded.groupId)}, ${sqlText(seeded.userId)}, ${now}, 'active');`,
    );
    await context.addCookies([{
      name: "__Host-yoin.session_token",
      value: signedSessionCookie(seeded.sessionToken),
      domain: new URL(voidServerInfo().origin).hostname,
      path: "/",
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
    }]);
  } catch (error) {
    cleanupFirstSliceOwner(seeded);
    throw error;
  }
  return seeded;
}

/** seedFirstSliceOwnerが入れた利用者と、その画面操作で増えた行を、外部キーの依存順ですべて消す。 */
export function cleanupFirstSliceOwner(seeded: SeededOwner): void {
  const user = sqlText(seeded.userId);
  const authUser = sqlText(seeded.authUserId);
  const groups = `(${sqlText(seeded.groupId)}, ${sqlText(seeded.personalGroupId)})`;
  executeD1(
    "DB",
    `DELETE FROM notification_reminders WHERE user_id = ${user};
DELETE FROM notification_push_subscriptions WHERE user_id = ${user};
DELETE FROM ticket_distributions WHERE user_id = ${user} OR ticket_application_id IN
  (SELECT id FROM ticket_ticket_applications WHERE applicant_user_id = ${user} OR group_id IN ${groups});
DELETE FROM ticket_ticket_applications WHERE applicant_user_id = ${user} OR group_id IN ${groups};
DELETE FROM merch_requests WHERE requested_by = ${user};
DELETE FROM merch_buyers WHERE user_id = ${user};
DELETE FROM merch_image_confirmations WHERE user_id = ${user} OR group_id IN ${groups};
DELETE FROM merch_drafts WHERE created_by = ${user} OR group_id IN ${groups};
DELETE FROM attendance_companions WHERE user_id = ${user};
DELETE FROM attendance_attendances WHERE user_id = ${user} OR group_id IN ${groups};
DELETE FROM catalog_concert_change_notices WHERE user_id = ${user} OR group_id IN ${groups};
DELETE FROM catalog_drafts WHERE created_by = ${user} OR group_id IN ${groups};
DELETE FROM merch_lists WHERE group_id IN ${groups};
DELETE FROM merch_items WHERE group_id IN ${groups};
DELETE FROM catalog_concerts WHERE group_id IN ${groups};
DELETE FROM catalog_tours WHERE group_id IN ${groups};
DELETE FROM catalog_venues WHERE group_id IN ${groups};
DELETE FROM catalog_artists WHERE group_id IN ${groups};
DELETE FROM groups_recovery_links WHERE user_id = ${user} OR created_by = ${user} OR group_id IN ${groups};
DELETE FROM groups_invite_links WHERE group_id IN ${groups};
DELETE FROM groups_members WHERE user_id = ${user} OR group_id IN ${groups};
DELETE FROM groups_groups WHERE id IN ${groups};
DELETE FROM groups_users WHERE id = ${user};
DELETE FROM auth_user WHERE id = ${authUser};`,
  );
}

/**
 * seedFirstSliceOwnerが作った共有グループに入る2人目を直接入れる。
 * 入れた行はcleanupFirstSliceMemberですべて消すこと。
 */
export async function seedFirstSliceMember(context: BrowserContext, input: {
  displayName: string;
  groupId: string;
}): Promise<SeededMember> {
  const now = Date.now();
  const seeded: SeededMember = {
    authUserId: newUuid7(now),
    userId: newUuid7(now + 1),
    personalGroupId: newUuid7(now + 2),
    groupId: input.groupId,
    sessionToken: newUuid7(now + 4),
  };
  const sessionId = newUuid7(now + 5);
  try {
    executeD1(
      "DB",
      `INSERT INTO auth_user (id, name, email, emailVerified, createdAt, updatedAt)
    VALUES (${sqlText(seeded.authUserId)}, ${sqlText(input.displayName)}, ${sqlText(`${seeded.authUserId}@example.invalid`)}, 0, ${now}, ${now});
INSERT INTO auth_session (id, userId, token, expiresAt, createdAt, updatedAt)
    VALUES (${sqlText(sessionId)}, ${sqlText(seeded.authUserId)}, ${sqlText(seeded.sessionToken)}, ${now + 3_600_000}, ${now}, ${now});
INSERT INTO groups_users (id, auth_user_id, display_name, status, created_at)
    VALUES (${sqlText(seeded.userId)}, ${sqlText(seeded.authUserId)}, ${sqlText(input.displayName)}, 'active', ${now});
INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at)
    VALUES (${sqlText(seeded.personalGroupId)}, ${sqlText(input.displayName)}, ${sqlText(seeded.userId)}, 'personal', 'active', ${now});
INSERT INTO groups_members (group_id, user_id, joined_at, status)
    VALUES (${sqlText(seeded.personalGroupId)}, ${sqlText(seeded.userId)}, ${now}, 'active');
INSERT INTO groups_members (group_id, user_id, joined_at, status)
    VALUES (${sqlText(seeded.groupId)}, ${sqlText(seeded.userId)}, ${now + 1}, 'active');`,
    );
    await context.addCookies([{
      name: "__Host-yoin.session_token",
      value: signedSessionCookie(seeded.sessionToken),
      domain: new URL(voidServerInfo().origin).hostname,
      path: "/",
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
    }]);
  } catch (error) {
    cleanupFirstSliceMember(seeded);
    throw error;
  }
  return seeded;
}

/** seedFirstSliceMemberが入れた利用者と、その画面操作で増えた行を、外部キーの依存順ですべて消す。 */
export function cleanupFirstSliceMember(seeded: SeededMember): void {
  const user = sqlText(seeded.userId);
  const authUser = sqlText(seeded.authUserId);
  const groups = `(${sqlText(seeded.personalGroupId)})`;
  executeD1(
    "DB",
    `DELETE FROM notification_reminders WHERE user_id = ${user};
DELETE FROM notification_push_subscriptions WHERE user_id = ${user};
DELETE FROM ticket_distributions WHERE user_id = ${user} OR ticket_application_id IN
  (SELECT id FROM ticket_ticket_applications WHERE applicant_user_id = ${user} OR group_id IN ${groups});
DELETE FROM ticket_ticket_applications WHERE applicant_user_id = ${user} OR group_id IN ${groups};
DELETE FROM merch_requests WHERE requested_by = ${user};
DELETE FROM merch_buyers WHERE user_id = ${user};
DELETE FROM merch_image_confirmations WHERE user_id = ${user} OR group_id IN ${groups};
DELETE FROM merch_drafts WHERE created_by = ${user} OR group_id IN ${groups};
DELETE FROM attendance_companions WHERE user_id = ${user};
DELETE FROM attendance_attendances WHERE user_id = ${user} OR group_id IN ${groups};
DELETE FROM catalog_concert_change_notices WHERE user_id = ${user} OR group_id IN ${groups};
DELETE FROM catalog_drafts WHERE created_by = ${user} OR group_id IN ${groups};
DELETE FROM merch_lists WHERE group_id IN ${groups};
DELETE FROM merch_items WHERE group_id IN ${groups};
DELETE FROM catalog_concerts WHERE group_id IN ${groups};
DELETE FROM catalog_tours WHERE group_id IN ${groups};
DELETE FROM catalog_venues WHERE group_id IN ${groups};
DELETE FROM catalog_artists WHERE group_id IN ${groups};
DELETE FROM groups_recovery_links WHERE user_id = ${user} OR created_by = ${user} OR group_id IN ${groups};
DELETE FROM groups_invite_links WHERE created_by = ${user} OR group_id IN ${groups};
DELETE FROM groups_members WHERE user_id = ${user} OR group_id IN ${groups};
DELETE FROM groups_groups WHERE id IN ${groups};
DELETE FROM groups_users WHERE id = ${user};
DELETE FROM auth_user WHERE id = ${authUser};`,
  );
}
