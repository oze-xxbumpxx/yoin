import { groupQueries } from "./infrastructure/queries.ts";
import type { GroupDatabase } from "./infrastructure/queries.ts";

type GroupErrorCode = "unauthenticated" | "not_registered" | "account_closing" | "not_found" |
  "forbidden" | "group_closing" | "invalid_input" | "id_conflict" | "invite_unusable" | "setup_closed" | "too_many_attempts";

export class GroupError extends Error {
  constructor(readonly code: GroupErrorCode) {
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

  return { requireUser, requireGroup, membershipGuard };
}
