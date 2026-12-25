import { groupQueries } from "./contexts/group/index.ts";
import type { GroupDatabase, GroupStatement } from "./contexts/group/index.ts";
import { merchDraftObjectsPrefix } from "./contexts/merch/index.ts";
import {
  disbandErasureJobId,
  leaveErasureJobId,
  withdrawErasureJobId,
} from "./erasure-types.ts";
import type { ErasureJobId, ErasureKind } from "./erasure-types.ts";

export type ErasureQueueProducer = {
  send(message: { jobId: ErasureJobId }, options?: { delaySeconds?: number }): Promise<unknown>;
};

export type ErasureRestoreSummary = {
  scanned: number;
  recreated: number;
  skipped: number;
  remaining: number;
  queued: number;
  queueFailed: number;
};

type ReconciliationQueryBudget = {
  remaining: () => number;
};

type ErasureLogRow = {
  jobId: string;
  acceptedAt: number;
  groupId: string | null;
  userId: string | null;
  joinedAt: number | null;
};

type ClassifiedLogRow = ErasureLogRow & {
  kind: ErasureKind | "unknown";
  existingJobId: string | null;
  targetPresent: number;
  authUserId: string | null;
};

type InsertedJobRow = { id: string };

type InsertionTracker = {
  statementIndex: number;
  jobId: ErasureJobId;
};

const classificationChunkSize = 200;

function kindFromJobId(jobId: string): ErasureKind | "unknown" {
  if (jobId.startsWith("disband:")) return "disband";
  if (jobId.startsWith("leave:")) return "leave";
  if (jobId.startsWith("withdraw:")) return "withdraw";
  return "unknown";
}

function expectedJobId(row: ClassifiedLogRow): ErasureJobId | null {
  if (row.kind === "disband" && row.groupId !== null) return disbandErasureJobId(row.groupId);
  if (row.kind === "leave" && row.groupId !== null && row.userId !== null) return leaveErasureJobId(row.groupId, row.userId);
  if (row.kind === "withdraw" && row.userId !== null) return withdrawErasureJobId(row.userId);
  return null;
}

function validLogTarget(row: ClassifiedLogRow): boolean {
  const expected = expectedJobId(row);
  if (expected === null || expected !== row.jobId) return false;
  if (row.kind === "leave") return row.joinedAt !== null;
  return row.kind !== "unknown";
}

function actionQueryCost(row: ClassifiedLogRow): number {
  if (row.kind === "disband") return 1;
  if (row.kind === "leave") return 2;
  return 4;
}

function createErasureRestore({ db, sendLogDb, queue, now = Date.now }: {
  db: GroupDatabase;
  sendLogDb: GroupDatabase;
  queue?: ErasureQueueProducer;
  now?: () => number;
}) {
  const { query } = groupQueries(db);

  function guard(condition: string, ...values: (string | number | null)[]): GroupStatement {
    return query(`INSERT INTO write_guards (ok) SELECT 0 WHERE NOT EXISTS (${condition})`, ...values);
  }

  function insertJobStatement(input: {
    id: ErasureJobId;
    kind: ErasureKind;
    groupId: string | null;
    userId: string | null;
    draftsPrefixes: string[] | null;
    acceptedAt: number;
    timestamp: number;
    existsSql: string;
    existsValues: (string | number | null)[];
  }): GroupStatement {
    return query(
      `INSERT OR IGNORE INTO groups_erasure_jobs
        (id, kind, group_id, user_id, drafts_prefixes, step, status, attempts, last_error, created_at, updated_at, queued_at)
      SELECT ?, ?, ?, ?, ?, 'attendance', 'running', 0, NULL, ?, ?, ?
      WHERE EXISTS (${input.existsSql})
      RETURNING id`,
      input.id,
      input.kind,
      input.groupId,
      input.userId,
      input.draftsPrefixes === null ? null : JSON.stringify(input.draftsPrefixes),
      input.acceptedAt,
      input.timestamp,
      input.timestamp,
      ...input.existsValues,
    );
  }

  function trackInsertion(trackers: InsertionTracker[], statements: GroupStatement[], jobId: ErasureJobId) {
    trackers.push({ statementIndex: statements.length - 1, jobId });
  }

  function insertedJobs(results: { results: InsertedJobRow[] }[], trackers: InsertionTracker[]): ErasureJobId[] {
    const inserted: ErasureJobId[] = [];
    for (const tracker of trackers) {
      if (results[tracker.statementIndex]?.results.some((row) => row.id === tracker.jobId)) inserted.push(tracker.jobId);
    }
    return inserted;
  }

  async function restoreDisband(row: ClassifiedLogRow, timestamp: number): Promise<ErasureJobId[]> {
    if (row.groupId === null) return [];
    const jobId = row.jobId as ErasureJobId;
    const statements: GroupStatement[] = [
      guard("SELECT 1 FROM groups_groups WHERE id = ?", row.groupId),
      query("UPDATE groups_groups SET status = 'disbanding' WHERE id = ? AND status = 'active'", row.groupId),
      query("UPDATE groups_invite_links SET revoked_at = ? WHERE group_id = ? AND revoked_at IS NULL", row.acceptedAt, row.groupId),
      query(`UPDATE groups_recovery_links SET revoked_at = ?
        WHERE group_id = ? AND revoked_at IS NULL AND used_at IS NULL`, row.acceptedAt, row.groupId),
    ];
    const trackers: InsertionTracker[] = [];
    statements.push(insertJobStatement({
      id: jobId,
      kind: "disband",
      groupId: row.groupId,
      userId: null,
      draftsPrefixes: null,
      acceptedAt: row.acceptedAt,
      timestamp,
      existsSql: "SELECT 1 FROM groups_groups WHERE id = ?",
      existsValues: [row.groupId],
    }));
    trackInsertion(trackers, statements, jobId);
    const results = await db.batch<InsertedJobRow>(statements);
    return insertedJobs(results, trackers);
  }

  async function restoreLeave(row: ClassifiedLogRow, timestamp: number): Promise<ErasureJobId[]> {
    if (row.groupId === null || row.userId === null || row.joinedAt === null) return [];
    const ownership = await query(
      `SELECT g.owner_user_id AS ownerUserId,
        (SELECT m.user_id
        FROM groups_members m
        JOIN groups_users u ON u.id = m.user_id
        WHERE m.group_id = g.id AND m.user_id <> ? AND m.status = 'active' AND u.status = 'active'
        ORDER BY m.joined_at, m.user_id LIMIT 1) AS nextOwnerUserId
      FROM groups_groups g WHERE g.id = ?`,
      row.userId,
      row.groupId,
    ).first<{ ownerUserId: string; nextOwnerUserId: string | null }>();
    if (ownership === null) return [];

    const jobId = row.jobId as ErasureJobId;
    const ownerIsTarget = ownership.ownerUserId === row.userId;
    const nextOwner = ownerIsTarget ? ownership.nextOwnerUserId : null;
    const statements: GroupStatement[] = [
      guard(
        "SELECT 1 FROM groups_members WHERE group_id = ? AND user_id = ? AND joined_at = ?",
        row.groupId,
        row.userId,
        row.joinedAt,
      ),
    ];
    const trackers: InsertionTracker[] = [];
    if (ownerIsTarget && nextOwner !== null) {
      statements.push(
        guard(
          `SELECT 1 FROM groups_groups g
          JOIN groups_members m ON m.group_id = g.id AND m.user_id = ? AND m.status = 'active'
          JOIN groups_users u ON u.id = m.user_id AND u.status = 'active'
          WHERE g.id = ? AND g.owner_user_id = ?`,
          nextOwner,
          row.groupId,
          row.userId,
        ),
        query("UPDATE groups_groups SET owner_user_id = ? WHERE id = ? AND owner_user_id = ?", nextOwner, row.groupId, row.userId),
      );
    } else if (ownerIsTarget) {
      statements.push(
        guard("SELECT 1 FROM groups_groups WHERE id = ? AND owner_user_id = ?", row.groupId, row.userId),
        query("UPDATE groups_groups SET status = 'disbanding' WHERE id = ?", row.groupId),
      );
    }
    statements.push(
      query("UPDATE groups_members SET status = 'leaving' WHERE group_id = ? AND user_id = ? AND joined_at = ?", row.groupId, row.userId, row.joinedAt),
      query(`UPDATE groups_recovery_links SET revoked_at = ?
        WHERE group_id = ? AND user_id = ? AND revoked_at IS NULL AND used_at IS NULL`, row.acceptedAt, row.groupId, row.userId),
      query("UPDATE groups_invite_links SET revoked_at = ? WHERE group_id = ? AND revoked_at IS NULL", row.acceptedAt, row.groupId),
      insertJobStatement({
        id: jobId,
        kind: "leave",
        groupId: row.groupId,
        userId: row.userId,
        draftsPrefixes: [merchDraftObjectsPrefix(row.groupId, row.userId, row.joinedAt)],
        acceptedAt: row.acceptedAt,
        timestamp,
        existsSql: "SELECT 1 FROM groups_members WHERE group_id = ? AND user_id = ? AND joined_at = ?",
        existsValues: [row.groupId, row.userId, row.joinedAt],
      }),
    );
    trackInsertion(trackers, statements, jobId);
    if (ownerIsTarget && nextOwner === null) {
      const childJobId = disbandErasureJobId(row.groupId);
      statements.push(insertJobStatement({
        id: childJobId,
        kind: "disband",
        groupId: row.groupId,
        userId: null,
        draftsPrefixes: null,
        acceptedAt: row.acceptedAt,
        timestamp,
        existsSql: "SELECT 1 FROM groups_groups WHERE id = ?",
        existsValues: [row.groupId],
      }));
      trackInsertion(trackers, statements, childJobId);
    }
    const results = await db.batch<InsertedJobRow>(statements);
    return insertedJobs(results, trackers);
  }

  async function restoreWithdraw(row: ClassifiedLogRow, timestamp: number): Promise<ErasureJobId[]> {
    if (row.userId === null || row.authUserId === null) return [];
    const memberships = await query(
      "SELECT group_id AS groupId, joined_at AS joinedAt FROM groups_members WHERE user_id = ? ORDER BY group_id",
      row.userId,
    ).all<{ groupId: string; joinedAt: number }>();
    const ownedGroups = await query(
      "SELECT id FROM groups_groups WHERE owner_user_id = ? ORDER BY id",
      row.userId,
    ).all<{ id: string }>();
    const ownedGroupIds = ownedGroups.results.map((group) => group.id);
    const candidates = ownedGroupIds.length === 0 ? { results: [] as { groupId: string; userId: string }[] } : await query(
      `SELECT m.group_id AS groupId, m.user_id AS userId
      FROM groups_members m
      JOIN groups_users u ON u.id = m.user_id
      WHERE m.group_id IN (SELECT value FROM json_each(?))
        AND m.user_id <> ? AND m.status = 'active' AND u.status = 'active'
      ORDER BY m.group_id, m.joined_at, m.user_id`,
      JSON.stringify(ownedGroupIds),
      row.userId,
    ).all<{ groupId: string; userId: string }>();
    const nextOwnerByGroup = new Map<string, string>();
    for (const candidate of candidates.results) {
      if (!nextOwnerByGroup.has(candidate.groupId)) nextOwnerByGroup.set(candidate.groupId, candidate.userId);
    }

    const statements: GroupStatement[] = [
      guard("SELECT 1 FROM groups_users WHERE id = ?", row.userId),
    ];
    const trackers: InsertionTracker[] = [];
    for (const groupId of ownedGroupIds) {
      const nextOwner = nextOwnerByGroup.get(groupId) ?? null;
      if (nextOwner !== null) {
        statements.push(
          guard(
            `SELECT 1 FROM groups_groups g
            JOIN groups_members m ON m.group_id = g.id AND m.user_id = ? AND m.status = 'active'
            JOIN groups_users u ON u.id = m.user_id AND u.status = 'active'
            WHERE g.id = ? AND g.owner_user_id = ?`,
            nextOwner,
            groupId,
            row.userId,
          ),
          query("UPDATE groups_groups SET owner_user_id = ? WHERE id = ? AND owner_user_id = ?", nextOwner, groupId, row.userId),
        );
      } else {
        const childJobId = disbandErasureJobId(groupId);
        statements.push(
          query("UPDATE groups_groups SET status = 'disbanding' WHERE id = ?", groupId),
          insertJobStatement({
            id: childJobId,
            kind: "disband",
            groupId,
            userId: null,
            draftsPrefixes: null,
            acceptedAt: row.acceptedAt,
            timestamp,
            existsSql: "SELECT 1 FROM groups_groups WHERE id = ?",
            existsValues: [groupId],
          }),
        );
        trackInsertion(trackers, statements, childJobId);
      }
    }
    const draftsPrefixes = [...new Set(memberships.results.map((membership) =>
      merchDraftObjectsPrefix(membership.groupId, row.userId as string, membership.joinedAt)))];
    const jobId = row.jobId as ErasureJobId;
    statements.push(
      query(`UPDATE groups_recovery_links SET revoked_at = ?
        WHERE user_id = ? AND revoked_at IS NULL AND used_at IS NULL`, row.acceptedAt, row.userId),
      query("UPDATE groups_users SET status = 'withdrawing' WHERE id = ?", row.userId),
      query("DELETE FROM auth_session WHERE userId = ?", row.authUserId),
      insertJobStatement({
        id: jobId,
        kind: "withdraw",
        groupId: null,
        userId: row.userId,
        draftsPrefixes,
        acceptedAt: row.acceptedAt,
        timestamp,
        existsSql: "SELECT 1 FROM groups_users WHERE id = ?",
        existsValues: [row.userId],
      }),
    );
    trackInsertion(trackers, statements, jobId);
    const results = await db.batch<InsertedJobRow>(statements);
    return insertedJobs(results, trackers);
  }

  async function sendRecreated(jobIds: readonly ErasureJobId[]): Promise<{ queued: number; queueFailed: number }> {
    let queued = 0;
    let queueFailed = 0;
    for (const jobId of jobIds) {
      if (queue === undefined) {
        queueFailed += 1;
        continue;
      }
      try {
        await queue.send({ jobId });
        queued += 1;
      } catch {
        queueFailed += 1;
      }
    }
    return { queued, queueFailed };
  }

  async function classifyChunk(chunk: ErasureLogRow[]): Promise<ClassifiedLogRow[]> {
    const input = chunk.map((row) => ({ ...row, kind: kindFromJobId(row.jobId) }));
    const rows = await db.prepare(
      `WITH input AS (
        SELECT je.key AS position,
          json_extract(je.value, '$.jobId') AS job_id,
          json_extract(je.value, '$.acceptedAt') AS accepted_at,
          json_extract(je.value, '$.groupId') AS group_id,
          json_extract(je.value, '$.userId') AS user_id,
          json_extract(je.value, '$.joinedAt') AS joined_at,
          json_extract(je.value, '$.kind') AS kind
        FROM json_each(?) je
      )
      SELECT input.position,
        input.job_id AS jobId,
        input.accepted_at AS acceptedAt,
        input.group_id AS groupId,
        input.user_id AS userId,
        input.joined_at AS joinedAt,
        input.kind,
        existing.id AS existingJobId,
        u.auth_user_id AS authUserId,
        CASE
          WHEN input.kind = 'disband' AND g.id IS NOT NULL THEN 1
          WHEN input.kind = 'leave' AND m.group_id IS NOT NULL THEN 1
          WHEN input.kind = 'withdraw' AND u.id IS NOT NULL THEN 1
          ELSE 0
        END AS targetPresent
      FROM input
      LEFT JOIN groups_erasure_jobs existing ON existing.id = input.job_id
      LEFT JOIN groups_groups g ON input.kind IN ('disband', 'leave') AND g.id = input.group_id
      LEFT JOIN groups_members m ON input.kind = 'leave'
        AND m.group_id = input.group_id AND m.user_id = input.user_id AND m.joined_at = input.joined_at
      LEFT JOIN groups_users u ON input.user_id IS NOT NULL AND u.id = input.user_id
      ORDER BY input.position`,
    ).bind(JSON.stringify(input)).all<ClassifiedLogRow & { position: number }>();
    return rows.results;
  }

  async function reconcileAfterRollback({ pausedAt, queryBudget }: {
    pausedAt: number;
    queryBudget?: ReconciliationQueryBudget;
  }): Promise<ErasureRestoreSummary> {
    const summary: ErasureRestoreSummary = {
      scanned: 0,
      recreated: 0,
      skipped: 0,
      remaining: 0,
      queued: 0,
      queueFailed: 0,
    };
    if (queryBudget !== undefined && queryBudget.remaining() < 1) {
      summary.remaining = 1;
      return summary;
    }
    const logs = await sendLogDb.prepare(
      `SELECT job_id AS jobId, accepted_at AS acceptedAt, group_id AS groupId, user_id AS userId, joined_at AS joinedAt
      FROM erasure_log WHERE accepted_at <= ? ORDER BY accepted_at, job_id`,
    ).bind(pausedAt).all<ErasureLogRow>();
    if (logs.results.length === 0) return summary;

    const classified: ClassifiedLogRow[] = [];
    for (let offset = 0; offset < logs.results.length; offset += classificationChunkSize) {
      if (queryBudget !== undefined && queryBudget.remaining() < 1) {
        summary.remaining += logs.results.length - offset;
        break;
      }
      const chunk = logs.results.slice(offset, offset + classificationChunkSize);
      classified.push(...await classifyChunk(chunk));
      summary.scanned += chunk.length;
    }

    const actionable: ClassifiedLogRow[] = [];
    for (const row of classified) {
      if (row.targetPresent === 1 && row.existingJobId === null && validLogTarget(row)) actionable.push(row);
      else summary.skipped += 1;
    }

    const timestamp = now();
    const jobsToSend: ErasureJobId[] = [];
    for (let index = 0; index < actionable.length; index += 1) {
      const row = actionable[index];
      if (queryBudget !== undefined && queryBudget.remaining() < actionQueryCost(row)) {
        summary.remaining += actionable.length - index;
        break;
      }
      const recreated = row.kind === "disband"
        ? await restoreDisband(row, timestamp)
        : row.kind === "leave"
          ? await restoreLeave(row, timestamp)
          : await restoreWithdraw(row, timestamp);
      if (recreated.includes(row.jobId as ErasureJobId)) summary.recreated += 1;
      jobsToSend.push(...recreated);
    }
    const sent = await sendRecreated(jobsToSend);
    summary.queued += sent.queued;
    summary.queueFailed += sent.queueFailed;
    return summary;
  }

  return { reconcileAfterRollback };
}

/** D1を過去へ戻したあと、送信記録用D1に残る片づけを本体へ冪等に作り直す。 */
export async function replayErasureAfterRollback({ db, sendLogDb, queue, now = Date.now, pausedAt, queryBudget }: {
  db: GroupDatabase;
  sendLogDb: GroupDatabase;
  queue?: ErasureQueueProducer;
  now?: () => number;
  pausedAt: number;
  queryBudget?: ReconciliationQueryBudget;
}): Promise<ErasureRestoreSummary> {
  const restore = createErasureRestore({ db, sendLogDb, queue, now });
  return restore.reconcileAfterRollback({ pausedAt, queryBudget });
}
