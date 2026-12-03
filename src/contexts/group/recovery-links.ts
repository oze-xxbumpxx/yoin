import { GroupError, groupAccess } from "./group-access.ts";
import { isGuardFailure } from "./infrastructure/queries.ts";
import { parseRecoveryAttempts, reusableRecoveryAttempt } from "./recovery-attempts.ts";
import type { LinkRow, RecoveryDeps } from "./recovery-types.ts";
import { hashInviteToken, isUuid7, issueRegistrationTicket, makeInviteToken, newUuid7 } from "./registration-secrets.ts";

function invalidInput(): never {
  throw new GroupError("invalid_input");
}

function recoveryUnusable(): never {
  throw new GroupError("recovery_unusable");
}

function internal(): never {
  throw new Error("Recovery state inconsistent");
}

export function recoveryLinks(deps: RecoveryDeps) {
  const { db, secrets, now, query, guard, membership, day } = deps;

  async function findLink(token: string): Promise<LinkRow | null> {
    const hash = await hashInviteToken(token);
    if (hash === null) return null;
    return query(`SELECT rl.id, rl.user_id AS userId, rl.group_id AS groupId, rl.created_by AS createdBy,
      rl.expires_at AS expiresAt, rl.used_at AS usedAt, rl.revoked_at AS revokedAt,
      rl.recovery_attempts AS recoveryAttempts, rl.completed_recovery_id AS completedRecoveryId,
      u.display_name AS displayName, u.auth_user_id AS authUserId, u.status AS userStatus,
      g.status AS groupStatus, g.owner_user_id AS groupOwnerUserId,
      tm.status AS targetMemberStatus, om.status AS ownerMemberStatus, ou.status AS ownerUserStatus,
      ss.owner_user_id AS setupOwnerUserId
      FROM groups_recovery_links rl
      JOIN groups_users u ON u.id = rl.user_id
      JOIN groups_groups g ON g.id = rl.group_id
      LEFT JOIN groups_members tm ON tm.group_id = rl.group_id AND tm.user_id = rl.user_id
      LEFT JOIN groups_members om ON om.group_id = rl.group_id AND om.user_id = rl.created_by
      LEFT JOIN groups_users ou ON ou.id = rl.created_by
      LEFT JOIN groups_setup_state ss ON ss.id = 1
      WHERE rl.token_hash = ?`, hash).first<LinkRow>();
  }

  function usableLink(row: LinkRow, timestamp: number): boolean {
    return row.userStatus === "active" && row.groupStatus === "active" && row.targetMemberStatus === "active" &&
      row.ownerMemberStatus === "active" && row.ownerUserStatus === "active" && row.groupOwnerUserId === row.createdBy &&
      row.setupOwnerUserId === row.createdBy && row.usedAt === null && row.revokedAt === null && row.expiresAt > timestamp;
  }

  async function issueRecoveryLink(authUserId: string | null, groupId: string, targetUserId: string, input: unknown) {
    const { actor, group } = await groupAccess(db).requireGroup(authUserId, groupId);
    if (group.kind !== "shared" || !group.isOwner) throw new GroupError("forbidden");
    if (group.status !== "active") throw new GroupError("group_closing");
    if (targetUserId === actor.id) throw new GroupError("forbidden");
    if (input === null || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).some((key) => key !== "id")) invalidInput();
    const { id } = input as { id?: unknown };
    if (!isUuid7(id)) invalidInput();
    const target = await query(`SELECT u.status AS userStatus, m.status AS memberStatus
      FROM groups_users u JOIN groups_members m ON m.user_id = u.id AND m.group_id = ?
      WHERE u.id = ?`, groupId, targetUserId).first<{ userStatus: string; memberStatus: string }>();
    if (target === null || target.userStatus !== "active" || target.memberStatus !== "active") {
      throw new GroupError("not_found");
    }
    const setupOwner = await query("SELECT owner_user_id AS ownerUserId FROM groups_setup_state WHERE id = 1")
      .first<{ ownerUserId: string | null }>();
    if (setupOwner?.ownerUserId !== actor.id) throw new GroupError("forbidden");
    const token = await makeInviteToken(secrets.recovery, id);
    const tokenHash = await hashInviteToken(token);
    if (tokenHash === null) internal();
    const existing = await query(`SELECT user_id AS userId, group_id AS groupId, created_by AS createdBy
      FROM groups_recovery_links WHERE id = ?`, id)
      .first<{ userId: string; groupId: string; createdBy: string }>();
    if (existing !== null &&
      (existing.userId !== targetUserId || existing.groupId !== groupId || existing.createdBy !== actor.id)) {
      throw new GroupError("id_conflict");
    }
    const timestamp = now();
    let inserted: { id: string }[] = [];
    try {
      const results = await db.batch<{ id: string }>([
        guard(`${membership} AND g.id = ? AND g.status = 'active' AND g.kind = 'shared' AND g.owner_user_id = ?
          AND EXISTS (SELECT 1 FROM groups_setup_state ss WHERE ss.id = 1 AND ss.owner_user_id = ?)`,
          actor.id, groupId, actor.id, actor.id),
        guard(`SELECT 1 FROM groups_users u JOIN groups_members m ON m.user_id = u.id AND m.group_id = ?
          WHERE u.id = ? AND u.status = 'active' AND m.status = 'active'`, groupId, targetUserId),
        query(`UPDATE groups_recovery_links AS rl SET revoked_at = ?
          WHERE rl.user_id = ? AND rl.created_by = ? AND rl.id <> ? AND rl.revoked_at IS NULL AND rl.used_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM groups_recovery_links existing WHERE existing.id = ?)`,
          timestamp, targetUserId, actor.id, id, id),
        query(`INSERT INTO groups_recovery_links
          (id, user_id, group_id, created_by, token_hash, expires_at, recovery_attempts, created_at)
          VALUES (?, ?, ?, ?, ?, ?, '{}', ?) ON CONFLICT(id) DO NOTHING RETURNING id`,
          id, targetUserId, groupId, actor.id, tokenHash, timestamp + day, timestamp),
      ]);
      inserted = results[3].results;
    } catch (error) {
      if (!isGuardFailure(error)) throw error;
      throw new GroupError("forbidden");
    }
    const current = await query(`SELECT user_id AS userId, group_id AS groupId, created_by AS createdBy
      FROM groups_recovery_links WHERE id = ?`, id)
      .first<{ userId: string; groupId: string; createdBy: string }>();
    if (current === null || current.userId !== targetUserId || current.groupId !== groupId || current.createdBy !== actor.id) {
      throw new GroupError("id_conflict");
    }
    return { token, status: inserted.length > 0 ? 201 : 200 };
  }

  async function issueLinkTicket(row: LinkRow, timestamp: number) {
    const attempts = parseRecoveryAttempts(row.recoveryAttempts);
    const reused = reusableRecoveryAttempt(attempts, timestamp);
    const recoveryId = reused ?? newUuid7(timestamp);
    if (reused === null) {
      const attempt = JSON.stringify({ ticket_issued_at: timestamp });
      await db.batch([
        query(`UPDATE groups_recovery_links SET recovery_attempts = json_set(recovery_attempts, ?, json(?))
          WHERE id = ?`, `$.${recoveryId}`, attempt, row.id),
      ]);
    }
    return issueRegistrationTicket(secrets.auth, { kind: "recovery", recoveryId }, timestamp);
  }

  async function readRecoveryLink(token: string) {
    const timestamp = now();
    const row = await findLink(token);
    if (row === null || !usableLink(row, timestamp)) recoveryUnusable();
    return { displayName: row.displayName, ticket: await issueLinkTicket(row, timestamp) };
  }

  return { findLink, usableLink, issueRecoveryLink, readRecoveryLink };
}
