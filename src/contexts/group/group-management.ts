import type { ErasureTarget } from "../../erasure-types.ts";
import { GroupError, groupAccess } from "./group-access.ts";
import { normalizedGroupName } from "./group-name.ts";
import { groupQueries, isGuardFailure } from "./infrastructure/queries.ts";
import type { GroupDatabase, GroupStatement } from "./infrastructure/queries.ts";

export type GroupErasureReadiness =
  | { state: "ready" }
  | { state: "waiting"; reason: "recovery_attempts" | "owner_groups" | "setup_recovery_attempts" }
  | { state: "failed"; reason: "waited_job_failed" };

type CountRow = { count: number };

function linkScope(target: ErasureTarget): { sql: string; values: (string | number | null)[] } {
  if (target.kind === "disband") return { sql: "rl.group_id = ?", values: [target.groupId] };
  if (target.kind === "leave") return { sql: "rl.group_id = ? AND rl.user_id = ?", values: [target.groupId, target.userId] };
  return { sql: "(rl.user_id = ? OR rl.created_by = ?)", values: [target.userId, target.userId] };
}

/** groupの段に入ってよいかを返す。recovery_attemptsは確定または片づけで項目が外れるまで待つ。 */
export function groupManagement({ db }: { db: GroupDatabase }) {
  const { query, guard, membership } = groupQueries(db);
  const access = groupAccess(db);

  async function groupErasureReadiness(target: ErasureTarget): Promise<GroupErasureReadiness> {
    const scope = linkScope(target);
    const pendingLinks = await query(
      `SELECT count(*) AS count FROM groups_recovery_links rl
       WHERE ${scope.sql} AND EXISTS (SELECT 1 FROM json_each(rl.recovery_attempts))`,
      ...scope.values,
    ).first<CountRow>();
    if (Number(pendingLinks?.count ?? 0) > 0) return { state: "waiting", reason: "recovery_attempts" };
    if (target.kind !== "withdraw") return { state: "ready" };

    const ownerGroups = await query(
      `SELECT g.id, j.status AS jobStatus FROM groups_groups g
       LEFT JOIN groups_erasure_jobs j ON j.id = 'disband:' || g.id
       WHERE g.owner_user_id = ?`,
      target.userId,
    ).all<{ id: string; jobStatus: string | null }>();
    if (ownerGroups.results.some((row) => row.jobStatus === "failed")) return { state: "failed", reason: "waited_job_failed" };
    if (ownerGroups.results.length > 0) return { state: "waiting", reason: "owner_groups" };

    const setupPending = await query(
      `SELECT count(*) AS count FROM groups_setup_state s
       WHERE s.owner_user_id = ? AND EXISTS (SELECT 1 FROM json_each(s.recovery_attempts))`,
      target.userId,
    ).first<CountRow>();
    if (Number(setupPending?.count ?? 0) > 0) return { state: "waiting", reason: "setup_recovery_attempts" };
    return { state: "ready" };
  }

  function renameInputName(input: unknown): string {
    if (input === null || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).some((key) => key !== "name")) throw new GroupError("invalid_input");
    return normalizedGroupName((input as { name?: unknown }).name);
  }

  function ensureRenameAllowed(group: { kind: "shared" | "personal"; status: "active" | "disbanding"; isOwner: boolean }) {
    if (!group.isOwner || group.kind !== "shared") throw new GroupError("forbidden");
    if (group.status !== "active") throw new GroupError("group_closing");
  }

  /** 同じ名前なら書かず、変えるときだけbatchの先頭で権限と状態を確かめる。 */
  async function renameGroup(authUserId: string | null, groupId: string, input: unknown) {
    const { actor, group } = await access.requireGroup(authUserId, groupId);
    ensureRenameAllowed(group);
    const name = renameInputName(input);
    if (name === group.name) return group;
    try {
      await db.batch([
        guard(`${membership} AND g.id = ? AND g.status = 'active' AND g.kind = 'shared' AND g.owner_user_id = ?`,
          actor.id, groupId, actor.id),
        query("UPDATE groups_groups SET name = ? WHERE id = ?", name, groupId),
      ]);
    } catch (error) {
      if (!isGuardFailure(error)) throw error;
      const latest = await access.requireGroup(authUserId, groupId);
      ensureRenameAllowed(latest.group);
      throw error;
    }
    return { ...group, name };
  }

  /** 本体を消す文と12時間後のR2確認を返す。ジョブ行の削除は呼び出し側が同じbatchへ足す。 */
  function groupErasureFinalStatements(target: ErasureTarget, prefixes: readonly string[], sweepAt: number): GroupStatement[] {
    const statements: GroupStatement[] = [];
    if (target.kind === "disband") {
      statements.push(
        query("DELETE FROM groups_recovery_links WHERE group_id = ?", target.groupId),
        query("DELETE FROM groups_invite_links WHERE group_id = ?", target.groupId),
        query("DELETE FROM groups_members WHERE group_id = ?", target.groupId),
        query("DELETE FROM groups_groups WHERE id = ?", target.groupId),
      );
    } else if (target.kind === "leave") {
      statements.push(
        query("DELETE FROM groups_recovery_links WHERE group_id = ? AND user_id = ?", target.groupId, target.userId),
        query("DELETE FROM groups_members WHERE group_id = ? AND user_id = ?", target.groupId, target.userId),
      );
    } else {
      statements.push(
        query("DELETE FROM groups_recovery_links WHERE user_id = ? OR created_by = ?", target.userId, target.userId),
        query("DELETE FROM groups_members WHERE user_id = ?", target.userId),
        query("DELETE FROM auth_user WHERE id IN (SELECT auth_user_id FROM groups_users WHERE id = ?)", target.userId),
        query("DELETE FROM groups_users WHERE id = ?", target.userId),
      );
    }
    for (const prefix of [...new Set(prefixes)]) {
      statements.push(query("INSERT OR IGNORE INTO merch_prefix_sweeps (prefix, sweep_at) VALUES (?, ?)", prefix, sweepAt));
    }
    return statements;
  }

  return { groupErasureReadiness, groupErasureFinalStatements, renameGroup };
}
