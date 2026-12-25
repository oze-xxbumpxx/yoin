import { groupQueries } from "./infrastructure/queries.ts";
import type { GroupDatabase } from "./infrastructure/queries.ts";

type GroupErrorCode = "unauthenticated" | "not_registered" | "account_closing" | "not_found" |
  "forbidden" | "group_closing" | "invalid_input" | "id_conflict" | "already_exists" | "invite_unusable" | "setup_closed" | "too_many_attempts" |
  "recovery_unusable" | "recovery_pending" | "invalid_transition" | "reminder_conflict" | "stale_version" | "in_use" | "limit_reached" | "retry_later" | "last_member" | "unavailable";

type GroupErrorDetails = {
  errors?: { path: string; code: string }[];
  existingId?: string;
  blockers?: unknown;
  current?: unknown;
};

export class GroupError extends Error {
  constructor(readonly code: GroupErrorCode, readonly details: GroupErrorDetails = {}) {
    super(code);
  }
}

type GroupRow = {
  id: string; name: string; kind: "shared" | "personal"; status: "active" | "disbanding"; ownerUserId: string; isOwner: 0 | 1;
};

export function groupAccess(db: GroupDatabase) {
  const { query, guard, membership, user } = groupQueries(db);

  async function requireUser(authUserId: string | null) {
    if (authUserId === null) throw new GroupError("unauthenticated");
    const row = await user(authUserId);
    if (row === null) throw new GroupError("not_registered");
    if (row.status !== "active") throw new GroupError("account_closing");
    return row;
  }

  async function requireGroup(authUserId: string | null, groupId: string) {
    const actor = await requireUser(authUserId);
    const group = await query(`${membership} AND g.id = ?`, actor.id, groupId).first<GroupRow>();
    if (group === null) throw new GroupError("not_found");
    return { actor, group: { ...group, isOwner: group.isOwner === 1 } };
  }

  /** Put this at the start of a group write batch after checking access on read. */
  function membershipGuard(userId: string, groupId: string) {
    return guard(`${membership} AND g.id = ? AND g.status = 'active'`, userId, groupId);
  }

  async function me(authUserId: string | null) {
    const actor = await requireUser(authUserId);
    const personal = await query(`SELECT id FROM groups_groups WHERE owner_user_id = ? AND kind = 'personal'`, actor.id)
      .first<{ id: string }>();
    if (personal === null) throw new Error("Personal group missing");
    const setup = await query("SELECT owner_user_id AS ownerUserId FROM groups_setup_state WHERE id = 1")
      .first<{ ownerUserId: string | null }>();
    return {
      userId: actor.id, displayName: actor.displayName, personalGroupId: personal.id,
      canIssueRecoveryLinks: setup?.ownerUserId === actor.id,
    };
  }

  async function myGroups(authUserId: string | null) {
    const actor = await requireUser(authUserId);
    const { results } = await query(`SELECT visible.id, visible.name, visible.kind, visible.status, visible.isOwner,
      mine.joined_at AS joinedAt,
      (SELECT count(*) FROM groups_members m JOIN groups_users u ON m.user_id = u.id
        WHERE m.group_id = visible.id AND m.status = 'active' AND u.status = 'active') AS memberCount
      FROM (${membership}) visible
      JOIN groups_members mine ON mine.group_id = visible.id AND mine.user_id = ?
      WHERE visible.status = 'active' ORDER BY visible.id`, actor.id, actor.id)
      .all<Omit<GroupRow, "ownerUserId"> & { joinedAt: number; memberCount: number }>();
    return results.map((row) => ({ ...row, isOwner: row.isOwner === 1 }));
  }

  async function members(authUserId: string | null, groupId: string) {
    const { actor, group } = await requireGroup(authUserId, groupId);
    const { results } = await query(`SELECT u.id AS userId, u.display_name AS displayName, m.joined_at AS joinedAt,
      (u.id = g.ownerUserId) AS isOwner FROM (${membership} AND g.id = ?) g
      JOIN groups_members m ON m.group_id = g.id JOIN groups_users u ON m.user_id = u.id
      WHERE m.status = 'active' AND u.status = 'active' ORDER BY m.joined_at, u.id`, actor.id, group.id)
      .all<{ userId: string; displayName: string; joinedAt: number; isOwner: 0 | 1 }>();
    if (!results.length) throw new GroupError("not_found");
    return results.map((row) => ({ ...row, isOwner: row.isOwner === 1 }));
  }

  async function memberDirectory(authUserId: string | null, groupId: string) {
    const { actor, group } = await requireGroup(authUserId, groupId);
    const { results } = await query(`SELECT u.id AS userId, u.display_name AS displayName, m.joined_at AS joinedAt,
      (u.id = g.ownerUserId) AS isOwner, u.status AS userStatus, m.status AS memberStatus
      FROM (${membership} AND g.id = ?) g
      JOIN groups_members m ON m.group_id = g.id JOIN groups_users u ON m.user_id = u.id
      ORDER BY m.joined_at, u.id`, actor.id, group.id)
      .all<{
        userId: string; displayName: string; joinedAt: number; isOwner: 0 | 1;
        userStatus: "active" | "withdrawing"; memberStatus: "active" | "leaving";
      }>();
    if (!results.length) throw new GroupError("not_found");
    return results.map((row) => ({ ...row, isOwner: row.isOwner === 1 }));
  }

  function activeMembersSelection(groupId: string, excludeUserId: string) {
    return {
      sql: `SELECT m.user_id AS userId, m.group_id AS groupId
        FROM groups_members m JOIN groups_users u ON u.id = m.user_id
        WHERE m.group_id = ? AND m.status = 'active' AND u.status = 'active' AND u.id <> ?`,
      values: [groupId, excludeUserId],
    };
  }

  return { requireUser, requireGroup, membershipGuard, me, myGroups, members, memberDirectory, activeMembersSelection };
}
