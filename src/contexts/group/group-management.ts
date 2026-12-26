import { disbandErasureJobId, leaveErasureJobId, withdrawErasureJobId } from "../../erasure-types.ts";
import type { DisbandErasureJobId, ErasureTarget, LeaveErasureJobId, WithdrawErasureJobId } from "../../erasure-types.ts";
import { GroupError, groupAccess } from "./group-access.ts";
import { normalizedGroupName } from "./group-name.ts";
import { groupQueries, isGuardFailure } from "./infrastructure/queries.ts";
import type { GroupDatabase, GroupStatement } from "./infrastructure/queries.ts";

export type GroupErasureReadiness =
  | { state: "ready" }
  | { state: "waiting"; reason: "recovery_attempts" | "owner_groups" | "setup_recovery_attempts" }
  | { state: "failed"; reason: "waited_job_failed" };

type CountRow = { count: number };

type MemberState = {
  userId: string;
  joinedAt: number;
  memberStatus: "active" | "leaving";
  userStatus: "active" | "withdrawing";
};

type RemovalInput = { nextOwnerUserId: string | null };

type RemovalContext = {
  actorId: string;
  groupId: string;
  targetUserId: string;
  targetJoinedAt: number;
  operation: "remove" | "leave";
  ownerLeaving: boolean;
  nextOwnerUserId: string | null;
};

export type RemoveMemberResult = {
  jobId: LeaveErasureJobId;
};

export type DisbandGroupResult = {
  jobId: DisbandErasureJobId;
};

export type WithdrawResult = {
  jobId: WithdrawErasureJobId;
  childJobIds: DisbandErasureJobId[];
};

type WithdrawalMembership = {
  groupId: string;
  joinedAt: number;
};

type WithdrawalOwnerGroup = {
  groupId: string;
  kind: "shared" | "personal";
  status: "active" | "disbanding";
};

type WithdrawalContext = {
  actorId: string;
  authUserId: string;
  memberships: WithdrawalMembership[];
  ownedGroups: WithdrawalOwnerGroup[];
  activeSharedGroupIds: string[];
  activeCandidates: { groupId: string; userId: string; joinedAt: number }[];
  transfers: { groupId: string; nextOwnerUserId: string }[];
  closingGroupIds: string[];
};

function linkScope(target: ErasureTarget): { sql: string; values: (string | number | null)[] } {
  if (target.kind === "disband") return { sql: "rl.group_id = ?", values: [target.groupId] };
  if (target.kind === "leave") return { sql: "rl.group_id = ? AND rl.user_id = ?", values: [target.groupId, target.userId] };
  return { sql: "(rl.user_id = ? OR rl.created_by = ?)", values: [target.userId, target.userId] };
}

/** groupの段に入ってよいかを返す。recovery_attemptsは確定または片づけで項目が外れるまで待つ。 */
export function groupManagement({ db, now: clock }: { db: GroupDatabase; now?: () => number }) {
  const now = clock ?? Date.now;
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

  function removeMemberInput(input: unknown): RemovalInput {
    if (input === null || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).some((key) => key !== "nextOwnerUserId")) throw new GroupError("invalid_input");
    const value = (input as { nextOwnerUserId?: unknown }).nextOwnerUserId;
    if (value !== undefined && typeof value !== "string") throw new GroupError("invalid_input");
    return { nextOwnerUserId: typeof value === "string" ? value : null };
  }

  async function readMemberState(groupId: string, userId: string) {
    return query(`SELECT m.user_id AS userId, m.joined_at AS joinedAt, m.status AS memberStatus, u.status AS userStatus
      FROM groups_members m JOIN groups_users u ON u.id = m.user_id
      WHERE m.group_id = ? AND m.user_id = ?`, groupId, userId).first<MemberState>();
  }

  function activeMemberState(row: MemberState | null): row is MemberState {
    return row !== null && row.memberStatus === "active" && row.userStatus === "active";
  }

  async function readRemoval(authUserId: string | null, groupId: string, targetUserId: string, input: unknown): Promise<RemovalContext> {
    const { actor, group } = await access.requireGroup(authUserId, groupId);
    if (group.kind !== "shared") throw new GroupError("forbidden");
    if (group.status !== "active") throw new GroupError("group_closing");
    const data = removeMemberInput(input);

    const operation = actor.id === targetUserId ? "leave" : "remove";
    if (operation === "remove" && !group.isOwner) throw new GroupError("forbidden");
    if (operation === "remove" && data.nextOwnerUserId !== null) throw new GroupError("invalid_input");

    const target = await readMemberState(groupId, targetUserId);
    if (!activeMemberState(target)) throw new GroupError("not_found");
    if (operation === "remove") {
      return {
        actorId: actor.id, groupId, targetUserId, targetJoinedAt: target.joinedAt,
        operation, ownerLeaving: false, nextOwnerUserId: null,
      };
    }

    if (!group.isOwner) {
      if (data.nextOwnerUserId !== null) throw new GroupError("invalid_input");
      return {
        actorId: actor.id, groupId, targetUserId, targetJoinedAt: target.joinedAt,
        operation, ownerLeaving: false, nextOwnerUserId: null,
      };
    }

    if (data.nextOwnerUserId === null || data.nextOwnerUserId === actor.id) {
      const others = await query(
        `SELECT count(*) AS count FROM groups_members m JOIN groups_users u ON u.id = m.user_id
        WHERE m.group_id = ? AND m.status = 'active' AND u.status = 'active' AND m.user_id <> ?`,
        groupId,
        actor.id,
      ).first<CountRow>();
      if (Number(others?.count ?? 0) === 0) throw new GroupError("last_member");
      throw new GroupError("invalid_input");
    }
    const nextOwner = await readMemberState(groupId, data.nextOwnerUserId);
    if (!activeMemberState(nextOwner)) throw new GroupError("not_found");
    return {
      actorId: actor.id, groupId, targetUserId, targetJoinedAt: target.joinedAt,
      operation, ownerLeaving: true, nextOwnerUserId: data.nextOwnerUserId,
    };
  }

  async function acceptedRemovalReplay(authUserId: string | null, groupId: string, targetUserId: string) {
    if (authUserId === null) return false;
    const jobId = leaveErasureJobId(groupId, targetUserId);
    const job = await query("SELECT id FROM groups_erasure_jobs WHERE id = ?", jobId).first<{ id: string }>();
    if (job === null) return false;
    const actor = await query("SELECT id FROM groups_users WHERE auth_user_id = ?", authUserId).first<{ id: string }>();
    if (actor === null) return false;
    if (actor.id === targetUserId) return true;
    const owner = await query(
      "SELECT owner_user_id AS ownerUserId FROM groups_groups WHERE id = ? AND kind = 'shared'",
      groupId,
    ).first<{ ownerUserId: string }>();
    return owner?.ownerUserId === actor.id;
  }

  function removalGuards(context: RemovalContext) {
    const ownerRequired = context.operation === "remove" || context.ownerLeaving;
    const statements = [
      guard(`SELECT 1 FROM groups_groups g
        WHERE g.id = ? AND g.kind = 'shared' AND g.status = 'active'
        AND EXISTS (
          SELECT 1 FROM groups_members am JOIN groups_users au ON au.id = am.user_id
          WHERE am.group_id = g.id AND am.user_id = ? AND am.status = 'active' AND au.status = 'active'
        ) AND g.owner_user_id ${ownerRequired ? "=" : "<>"} ?`,
        context.groupId,
        context.actorId,
        context.actorId),
      guard(`SELECT 1 FROM groups_members tm JOIN groups_users tu ON tu.id = tm.user_id
        WHERE tm.group_id = ? AND tm.user_id = ? AND tm.status = 'active' AND tu.status = 'active'`,
        context.groupId,
        context.targetUserId),
    ];
    if (context.ownerLeaving && context.nextOwnerUserId !== null) {
      statements.push(guard(`SELECT 1 FROM groups_members nm JOIN groups_users nu ON nu.id = nm.user_id
        WHERE nm.group_id = ? AND nm.user_id = ? AND nm.user_id <> ? AND nm.status = 'active' AND nu.status = 'active'`,
        context.groupId,
        context.nextOwnerUserId,
        context.actorId));
    }
    return statements;
  }

  /** 受け付けだけを行う。Queuesへの送信は呼び出し側が行い、送れなくてもジョブは残る。 */
  async function removeMember(
    authUserId: string | null,
    groupId: string,
    targetUserId: string,
    input: unknown,
    draftsPrefix: (joinedAt: number) => string,
  ): Promise<RemoveMemberResult> {
    const jobId = leaveErasureJobId(groupId, targetUserId);
    if (await acceptedRemovalReplay(authUserId, groupId, targetUserId)) return { jobId };
    const context = await readRemoval(authUserId, groupId, targetUserId, input);
    const timestamp = now();
    const statements = removalGuards(context);
    if (context.ownerLeaving && context.nextOwnerUserId !== null) {
      statements.push(query("UPDATE groups_groups SET owner_user_id = ? WHERE id = ?", context.nextOwnerUserId, groupId));
    }
    statements.push(
      query("UPDATE groups_members SET status = 'leaving' WHERE group_id = ? AND user_id = ?", groupId, targetUserId),
    );
    if (context.operation === "remove") {
      statements.push(query("UPDATE groups_invite_links SET revoked_at = ? WHERE group_id = ? AND revoked_at IS NULL", timestamp, groupId));
    }
    statements.push(
      query(`UPDATE groups_recovery_links SET revoked_at = ?
        WHERE group_id = ? AND user_id = ? AND used_at IS NULL AND revoked_at IS NULL`, timestamp, groupId, targetUserId),
      query(`INSERT INTO groups_erasure_jobs
        (id, kind, group_id, user_id, drafts_prefixes, step, status, attempts, last_error, created_at, updated_at, queued_at)
        VALUES (?, 'leave', ?, ?, ?, 'attendance', 'running', 0, NULL, ?, ?, ?)`,
        jobId,
        groupId,
        targetUserId,
        JSON.stringify([draftsPrefix(context.targetJoinedAt)]),
        timestamp,
        timestamp,
        timestamp),
    );
    try {
      await db.batch(statements);
    } catch (error) {
      if (await acceptedRemovalReplay(authUserId, groupId, targetUserId)) return { jobId };
      if (!isGuardFailure(error)) throw error;
      await readRemoval(authUserId, groupId, targetUserId, input);
      throw new GroupError("invalid_transition");
    }
    return { jobId };
  }

  async function readWithdrawal(authUserId: string): Promise<WithdrawalContext> {
    const actor = await access.requireUser(authUserId);
    const memberships = (await query(
      `SELECT group_id AS groupId, joined_at AS joinedAt FROM groups_members WHERE user_id = ? ORDER BY group_id`,
      actor.id,
    ).all<WithdrawalMembership>()).results;
    const ownedGroups = (await query(
      `SELECT id AS groupId, kind, status FROM groups_groups WHERE owner_user_id = ? ORDER BY id`,
      actor.id,
    ).all<WithdrawalOwnerGroup>()).results;

    const activeSharedIds = ownedGroups
      .filter((group) => group.status === "active" && group.kind === "shared")
      .map((group) => group.groupId);
    const successorRows = activeSharedIds.length === 0 ? [] : (await query(
      `SELECT m.group_id AS groupId, m.user_id AS userId, m.joined_at AS joinedAt
      FROM groups_members m JOIN groups_users u ON u.id = m.user_id
      WHERE m.group_id IN (SELECT value FROM json_each(?))
        AND m.user_id <> ? AND m.status = 'active' AND u.status = 'active'
      ORDER BY m.group_id, m.joined_at, m.user_id`,
      JSON.stringify(activeSharedIds),
      actor.id,
    ).all<{ groupId: string; userId: string; joinedAt: number }>()).results;
    const successors = new Map<string, string>();
    for (const row of successorRows) {
      if (!successors.has(row.groupId)) successors.set(row.groupId, row.userId);
    }

    const transfers: { groupId: string; nextOwnerUserId: string }[] = [];
    const closingGroupIds: string[] = [];
    for (const group of ownedGroups) {
      if (group.status !== "active") continue;
      const nextOwnerUserId = group.kind === "shared" ? successors.get(group.groupId) : undefined;
      if (nextOwnerUserId !== undefined) transfers.push({ groupId: group.groupId, nextOwnerUserId });
      else closingGroupIds.push(group.groupId);
    }
    return {
      actorId: actor.id,
      authUserId,
      memberships,
      ownedGroups,
      activeSharedGroupIds: activeSharedIds,
      activeCandidates: successorRows.map((row) => ({ groupId: row.groupId, userId: row.userId, joinedAt: row.joinedAt })),
      transfers,
      closingGroupIds,
    };
  }

  async function acceptedWithdrawal(authUserId: string | null): Promise<WithdrawResult | null> {
    if (authUserId === null) return null;
    const row = await query(
      `SELECT u.id, u.status, j.id AS jobId FROM groups_users u
      LEFT JOIN groups_erasure_jobs j ON j.id = 'withdraw:' || u.id
      WHERE u.auth_user_id = ?`,
      authUserId,
    ).first<{ id: string; status: "active" | "withdrawing"; jobId: string | null }>();
    if (row === null || row.status !== "withdrawing" || row.jobId === null) return null;
    const children = await query(
      `SELECT j.id FROM groups_erasure_jobs j JOIN groups_groups g ON g.id = j.group_id
      WHERE j.kind = 'disband' AND g.owner_user_id = ? ORDER BY j.id`,
      row.id,
    ).all<{ id: string }>();
    return {
      jobId: withdrawErasureJobId(row.id),
      childJobIds: children.results.map((child) => child.id as DisbandErasureJobId),
    };
  }

  function withdrawalGuards(context: WithdrawalContext, jobId: WithdrawErasureJobId, childJobIds: DisbandErasureJobId[]) {
    const statements = [
      guard("SELECT 1 FROM groups_users WHERE id = ? AND status = 'active'", context.actorId),
      guard("SELECT 1 WHERE (SELECT count(*) FROM groups_members WHERE user_id = ?) = ?", context.actorId, context.memberships.length),
      guard("SELECT 1 WHERE (SELECT count(*) FROM groups_groups WHERE owner_user_id = ?) = ?", context.actorId, context.ownedGroups.length),
    ];
    if (context.memberships.length > 0) {
      statements.push(guard(
        `SELECT 1 WHERE (SELECT count(*) FROM groups_members m
          WHERE m.user_id = ? AND EXISTS (
            SELECT 1 FROM json_each(?) je
            WHERE json_extract(je.value, '$[0]') = m.group_id AND json_extract(je.value, '$[1]') = m.joined_at
          )) = ?`,
        context.actorId,
        JSON.stringify(context.memberships.map((member) => [member.groupId, member.joinedAt])),
        context.memberships.length,
      ));
    }
    if (context.ownedGroups.length > 0) {
      statements.push(guard(
        `SELECT 1 WHERE (SELECT count(*) FROM groups_groups g
          WHERE g.owner_user_id = ? AND EXISTS (
            SELECT 1 FROM json_each(?) je
            WHERE json_extract(je.value, '$[0]') = g.id AND json_extract(je.value, '$[1]') = g.kind AND json_extract(je.value, '$[2]') = g.status
          )) = ?`,
        context.actorId,
        JSON.stringify(context.ownedGroups.map((group) => [group.groupId, group.kind, group.status])),
        context.ownedGroups.length,
      ));
    }
    if (context.activeSharedGroupIds.length > 0) {
      statements.push(guard(
        `SELECT 1 WHERE (SELECT count(*) FROM groups_members m JOIN groups_users u ON u.id = m.user_id
          WHERE m.group_id IN (SELECT value FROM json_each(?))
            AND m.user_id <> ? AND m.status = 'active' AND u.status = 'active') = ?`,
        JSON.stringify(context.activeSharedGroupIds),
        context.actorId,
        context.activeCandidates.length,
      ));
      if (context.activeCandidates.length > 0) {
        statements.push(guard(
          `SELECT 1 WHERE (SELECT count(*) FROM groups_members m JOIN groups_users u ON u.id = m.user_id
            WHERE m.user_id <> ? AND m.status = 'active' AND u.status = 'active' AND EXISTS (
              SELECT 1 FROM json_each(?) je
              WHERE json_extract(je.value, '$[0]') = m.group_id AND json_extract(je.value, '$[1]') = m.user_id
                AND json_extract(je.value, '$[2]') = m.joined_at
            )) = ?`,
          context.actorId,
          JSON.stringify(context.activeCandidates.map((member) => [member.groupId, member.userId, member.joinedAt])),
          context.activeCandidates.length,
        ));
      }
    }
    const jobIds = [jobId, ...childJobIds];
    statements.push(guard(
      "SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM groups_erasure_jobs WHERE id IN (SELECT value FROM json_each(?)))",
      JSON.stringify(jobIds),
    ));
    return statements;
  }

  function withdrawalWriteStatements(
    context: WithdrawalContext,
    jobId: WithdrawErasureJobId,
    childJobIds: DisbandErasureJobId[],
    draftsPrefix: (groupId: string, userId: string, joinedAt: number) => string,
    timestamp: number,
  ) {
    const statements: GroupStatement[] = [];
    if (context.transfers.length > 0) {
      const transfers = JSON.stringify(context.transfers.map((transfer) => [transfer.groupId, transfer.nextOwnerUserId]));
      statements.push(query(
        `UPDATE groups_groups SET owner_user_id = (
          SELECT json_extract(je.value, '$[1]') FROM json_each(?) je
          WHERE json_extract(je.value, '$[0]') = groups_groups.id
        )
        WHERE id IN (SELECT json_extract(je.value, '$[0]') FROM json_each(?) je)`,
        transfers,
        transfers,
      ));
    }
    if (context.closingGroupIds.length > 0) {
      const closingIds = JSON.stringify(context.closingGroupIds);
      const childRows = JSON.stringify(context.closingGroupIds.map((groupId, index) => [childJobIds[index], groupId]));
      statements.push(
        query("UPDATE groups_groups SET status = 'disbanding' WHERE id IN (SELECT value FROM json_each(?))", closingIds),
        query(
          "UPDATE groups_invite_links SET revoked_at = ? WHERE revoked_at IS NULL AND group_id IN (SELECT value FROM json_each(?))",
          timestamp,
          closingIds,
        ),
        query(
          `UPDATE groups_recovery_links SET revoked_at = ?
          WHERE group_id IN (SELECT value FROM json_each(?)) AND used_at IS NULL AND revoked_at IS NULL`,
          timestamp,
          closingIds,
        ),
        query(
          `INSERT INTO groups_erasure_jobs
          (id, kind, group_id, user_id, drafts_prefixes, step, status, attempts, last_error, created_at, updated_at, queued_at)
          SELECT json_extract(je.value, '$[0]'), 'disband', json_extract(je.value, '$[1]'), NULL, NULL,
            'attendance', 'running', 0, NULL, ?, ?, ?
          FROM json_each(?) je`,
          timestamp,
          timestamp,
          timestamp,
          childRows,
        ),
      );
    }
    statements.push(
      query(`UPDATE groups_recovery_links SET revoked_at = ?
        WHERE user_id = ? AND used_at IS NULL AND revoked_at IS NULL`, timestamp, context.actorId),
      query("UPDATE groups_users SET status = 'withdrawing' WHERE id = ?", context.actorId),
      query("DELETE FROM auth_session WHERE userId = ?", context.authUserId),
      query(`INSERT INTO groups_erasure_jobs
        (id, kind, group_id, user_id, drafts_prefixes, step, status, attempts, last_error, created_at, updated_at, queued_at)
        VALUES (?, 'withdraw', NULL, ?, ?, 'attendance', 'running', 0, NULL, ?, ?, ?)`,
        jobId,
        context.actorId,
        JSON.stringify(context.memberships.map((member) => draftsPrefix(member.groupId, context.actorId, member.joinedAt))),
        timestamp,
        timestamp,
        timestamp),
    );
    return statements;
  }

  async function withdraw(
    authUserId: string | null,
    draftsPrefix: (groupId: string, userId: string, joinedAt: number) => string,
  ): Promise<WithdrawResult> {
    if (authUserId === null) throw new GroupError("unauthenticated");
    const accepted = await acceptedWithdrawal(authUserId);
    if (accepted !== null) return accepted;
    let context: WithdrawalContext;
    try {
      context = await readWithdrawal(authUserId);
    } catch (error) {
      if (error instanceof GroupError && (error.code === "account_closing" || error.code === "not_registered")) {
        const replay = await acceptedWithdrawal(authUserId);
        if (replay !== null) return replay;
      }
      throw error;
    }

    const jobId = withdrawErasureJobId(context.actorId);
    const childJobIds = context.closingGroupIds.map((groupId) => disbandErasureJobId(groupId));
    const timestamp = now();
    const statements = [
      ...withdrawalGuards(context, jobId, childJobIds),
      ...withdrawalWriteStatements(context, jobId, childJobIds, draftsPrefix, timestamp),
    ];
    try {
      await db.batch(statements);
    } catch (error) {
      const replay = await acceptedWithdrawal(authUserId);
      if (replay !== null) return replay;
      if (!isGuardFailure(error)) throw error;
      await readWithdrawal(authUserId);
      throw new GroupError("invalid_transition");
    }
    return { jobId, childJobIds };
  }

  function disbandInputName(input: unknown): string {
    if (input === null || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).some((key) => key !== "name")) throw new GroupError("invalid_input");
    const value = (input as { name?: unknown }).name;
    if (typeof value !== "string") {
      throw new GroupError("invalid_input", { errors: [{ path: "name", code: "invalid_type" }] });
    }
    return value.trim();
  }

  async function readDisband(authUserId: string | null, groupId: string, input: unknown) {
    const { actor, group } = await access.requireGroup(authUserId, groupId);
    if (group.kind !== "shared" || !group.isOwner) throw new GroupError("forbidden");
    if (group.status !== "active") throw new GroupError("group_closing");
    const name = disbandInputName(input);
    if (name !== group.name) throw new GroupError("stale_version");
    return { actorId: actor.id, groupId, name };
  }

  async function acceptedDisbandReplay(authUserId: string | null, groupId: string) {
    if (authUserId === null) return false;
    const jobId = disbandErasureJobId(groupId);
    const job = await query("SELECT id FROM groups_erasure_jobs WHERE id = ?", jobId).first<{ id: string }>();
    if (job === null) return false;
    const actor = await query("SELECT id FROM groups_users WHERE auth_user_id = ?", authUserId).first<{ id: string }>();
    if (actor === null) return false;
    const owner = await query(
      "SELECT owner_user_id AS ownerUserId FROM groups_groups WHERE id = ? AND kind = 'shared'",
      groupId,
    ).first<{ ownerUserId: string }>();
    return owner?.ownerUserId === actor.id;
  }

  /** 解散の受け付けだけを行う。Queuesへの送信は呼び出し側が行い、送れなくてもジョブは残る。 */
  async function disbandGroup(authUserId: string | null, groupId: string, input: unknown): Promise<DisbandGroupResult> {
    const jobId = disbandErasureJobId(groupId);
    if (await acceptedDisbandReplay(authUserId, groupId)) return { jobId };
    let context: Awaited<ReturnType<typeof readDisband>>;
    try {
      context = await readDisband(authUserId, groupId, input);
    } catch (error) {
      if (error instanceof GroupError && error.code === "group_closing" &&
        await acceptedDisbandReplay(authUserId, groupId)) return { jobId };
      throw error;
    }
    const timestamp = now();
    try {
      await db.batch([
        guard(`SELECT 1 FROM groups_groups g
          WHERE g.id = ? AND g.kind = 'shared' AND g.status = 'active' AND g.owner_user_id = ? AND g.name = ?
          AND EXISTS (
            SELECT 1 FROM groups_members am JOIN groups_users au ON au.id = am.user_id
            WHERE am.group_id = g.id AND am.user_id = ? AND am.status = 'active' AND au.status = 'active'
          )`,
          context.groupId,
          context.actorId,
          context.name,
          context.actorId),
        query("UPDATE groups_groups SET status = 'disbanding' WHERE id = ?", groupId),
        query("UPDATE groups_invite_links SET revoked_at = ? WHERE group_id = ? AND revoked_at IS NULL", timestamp, groupId),
        query(`UPDATE groups_recovery_links SET revoked_at = ?
          WHERE group_id = ? AND used_at IS NULL AND revoked_at IS NULL`, timestamp, groupId),
        query(`INSERT INTO groups_erasure_jobs
          (id, kind, group_id, user_id, drafts_prefixes, step, status, attempts, last_error, created_at, updated_at, queued_at)
          VALUES (?, 'disband', ?, NULL, NULL, 'attendance', 'running', 0, NULL, ?, ?, ?)`,
          jobId,
          groupId,
          timestamp,
          timestamp,
          timestamp),
      ]);
    } catch (error) {
      if (await acceptedDisbandReplay(authUserId, groupId)) return { jobId };
      if (!isGuardFailure(error)) throw error;
      await readDisband(authUserId, groupId, input);
      throw new GroupError("invalid_transition");
    }
    return { jobId };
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

  return { groupErasureReadiness, groupErasureFinalStatements, renameGroup, removeMember, disbandGroup, withdraw };
}
