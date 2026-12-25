import { attendanceErasure } from "./contexts/attendance/index.ts";
import { catalogErasure } from "./contexts/catalog/index.ts";
import { groupManagement, groupQueries, isGuardFailure } from "./contexts/group/index.ts";
import type { GroupDatabase, GroupStatement } from "./contexts/group/index.ts";
import { merchErasure } from "./contexts/merch/index.ts";
import type { MerchStorage } from "./contexts/merch/index.ts";
import { notificationErasure } from "./contexts/notification/index.ts";
import { ticketErasure } from "./contexts/ticket/index.ts";
import { D1QueryBudget, meteredDatabase } from "./d1-query-budget.ts";
import type { ErasureJob, ErasureJobId, ErasureKind, ErasureStep, ErasureTarget } from "./erasure-types.ts";

export const erasureRunnerQueryLimit = 40;
export const erasureRetryDelaySeconds = 60;
export const erasureSweepDelayMilliseconds = 12 * 60 * 60_000;

export type ErasureAdvanceOutcome = "missing" | "active" | "completed" | "continue" | "wait" | "retry" | "failed";
export type ErasureAdvanceResult = {
  outcome: ErasureAdvanceOutcome;
  requeue: boolean;
  delaySeconds: number;
  step: ErasureStep | null;
  queries: number;
};

type ErasureRunnerDependencies = {
  db: GroupDatabase;
  sendLogDb: GroupDatabase;
  storage: MerchStorage;
  now?: () => number;
  queryLimit?: number;
};

type JobRow = {
  id: string; kind: ErasureKind; group_id: string | null; user_id: string | null; drafts_prefixes: string | null;
  step: ErasureStep; status: "running" | "failed"; attempts: number; last_error: string | null;
  created_at: number; updated_at: number; queued_at: number;
};

const jobColumns = `id, kind, group_id, user_id, drafts_prefixes, step, status, attempts,
  last_error, created_at, updated_at, queued_at`;

function parseDraftsPrefixes(value: string | null): string[] | null {
  if (value === null) return null;
  const parsed: unknown = JSON.parse(value);
  if (!Array.isArray(parsed) || parsed.some((prefix) => typeof prefix !== "string")) {
    throw new Error("erasure_job_payload_invalid");
  }
  return parsed;
}

function jobFromRow(row: JobRow): ErasureJob {
  return {
    id: row.id as ErasureJobId,
    kind: row.kind,
    groupId: row.group_id,
    userId: row.user_id,
    draftsPrefixes: parseDraftsPrefixes(row.drafts_prefixes),
    step: row.step,
    status: row.status,
    attempts: row.attempts,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    queuedAt: row.queued_at,
  };
}

function nextStep(step: ErasureStep): ErasureStep {
  const order: Record<Exclude<ErasureStep, "group">, ErasureStep> = {
    attendance: "ticket",
    ticket: "merch",
    merch: "catalog",
    catalog: "notification",
    notification: "objects",
    objects: "group",
  };
  if (step === "group") throw new Error("erasure_step_invalid");
  return order[step];
}

function errorKind(error: unknown): string {
  const name = error instanceof Error ? error.name : "Unknown";
  return /^[A-Za-z0-9]+$/.test(name) ? name : "Error";
}

function stepCost(step: ErasureStep): number {
  if (step === "group") return 6;
  if (step === "objects") return 4;
  if (step === "ticket") return 3;
  return 2;
}

function result(outcome: ErasureAdvanceOutcome, step: ErasureStep | null, queries: number): ErasureAdvanceResult {
  const delayed = outcome === "wait" || outcome === "retry";
  return { outcome, requeue: outcome === "continue" || delayed, delaySeconds: delayed ? erasureRetryDelaySeconds : 0, step, queries };
}

/**
 * 片づけのジョブを1回進める。`continue`はすぐ、`wait`と`retry`は60秒後に、呼び出し側が同じjobIdを送り直す。
 * `active`は別の実行が引き受けたので、この配信では続きを送らない。
 * 失敗の詳細は`last_error`へ段とエラーの種類だけを残し、例外のmessageは書かない。
 */
export function erasureRunner(dependencies: ErasureRunnerDependencies) {
  const now = dependencies.now ?? Date.now;
  const queryLimit = dependencies.queryLimit ?? erasureRunnerQueryLimit;

  async function advance(jobId: ErasureJobId): Promise<ErasureAdvanceResult> {
    const timestamp = now();
    const budget = new D1QueryBudget(queryLimit);
    if (!budget.hold(1)) return result("continue", null, budget.used);
    let failureHeld = true;
    const db = meteredDatabase(dependencies.db, budget);
    const sendLogDb = meteredDatabase(dependencies.sendLogDb, budget);
    const { query, guard } = groupQueries(db);
    const releaseFailureHold = () => {
      if (failureHeld) {
        budget.release(1);
        failureHeld = false;
      }
    };
    const finish = (outcome: ErasureAdvanceOutcome, step: ErasureStep | null) => {
      releaseFailureHold();
      return result(outcome, step, budget.used);
    };
    let claimed: { job: ErasureJob; step: ErasureStep } | null = null;

    async function readTarget(job: ErasureJob): Promise<ErasureTarget | null> {
      if (job.kind === "disband") {
        if (job.groupId === null) throw new Error("erasure_target_invalid");
        return { kind: "disband", groupId: job.groupId, userId: null, joinedAt: null, acceptedAt: job.createdAt };
      }
      if (job.kind === "withdraw") {
        if (job.userId === null) throw new Error("erasure_target_invalid");
        return { kind: "withdraw", groupId: null, userId: job.userId, joinedAt: null, acceptedAt: job.createdAt };
      }
      if (job.groupId === null || job.userId === null) throw new Error("erasure_target_invalid");
      const member = await query(
        "SELECT joined_at AS joinedAt FROM groups_members WHERE group_id = ? AND user_id = ?",
        job.groupId,
        job.userId,
      ).first<{ joinedAt: number }>();
      if (member === null) return null;
      return { kind: "leave", groupId: job.groupId, userId: job.userId, joinedAt: member.joinedAt, acceptedAt: job.createdAt };
    }

    async function recordFailure(job: ErasureJob, step: ErasureStep, error: unknown) {
      await query(
        `UPDATE groups_erasure_jobs
        SET last_error = ?, updated_at = max(?, updated_at + 1)
        WHERE id = ? AND status = 'running' AND step = ?`,
        `${step}:${errorKind(error)}`,
        now(),
        job.id,
        step,
      ).all();
    }

    const jobGuard = (job: ErasureJob, step: ErasureStep = job.step) => guard(
      "SELECT 1 FROM groups_erasure_jobs WHERE id = ? AND step = ? AND status = 'running'", job.id, step,
    );
    const resetJob = (job: ErasureJob) => query(
      "UPDATE groups_erasure_jobs SET attempts = 0, last_error = NULL, updated_at = max(?, updated_at + 1) WHERE id = ?", now(), job.id,
    );

    async function advanceStep(job: ErasureJob, statements: GroupStatement[]) {
      const next = nextStep(job.step);
      await db.batch([
        jobGuard(job), ...statements,
        query("UPDATE groups_erasure_jobs SET step = ?, attempts = 0, last_error = NULL, updated_at = max(?, updated_at + 1) WHERE id = ?", next, now(), job.id),
      ]);
      job.step = next;
    }

    async function recordErasureLog(job: ErasureJob, target: ErasureTarget) {
      await sendLogDb.prepare(
        `INSERT OR IGNORE INTO erasure_log (job_id, accepted_at, group_id, user_id, joined_at)
        VALUES (?, ?, ?, ?, ?)`,
      ).bind(job.id, target.acceptedAt, target.groupId, target.userId, target.joinedAt).all();
    }

    try {
      const existing = await query(`SELECT ${jobColumns} FROM groups_erasure_jobs WHERE id = ?`, jobId).first<JobRow>();
      if (existing === null) return finish("missing", null);
      if (existing.status === "failed") return finish("failed", existing.step);
      if (existing.attempts >= 5) {
        await query(
          `UPDATE groups_erasure_jobs
          SET status = 'failed', last_error = step || ':attempts_exceeded', updated_at = max(?, updated_at + 1)
          WHERE id = ? AND status = 'running' AND attempts = ?`,
          now(),
          jobId,
          existing.attempts,
        ).all();
        return finish("failed", existing.step);
      }
      const claimedRows = await query(
        `UPDATE groups_erasure_jobs
        SET attempts = attempts + 1, updated_at = max(?, updated_at + 1)
        WHERE id = ? AND status = 'running' AND attempts = ? AND step = ? AND updated_at = ?
        RETURNING ${jobColumns}`,
        timestamp,
        jobId,
        existing.attempts,
        existing.step,
        existing.updated_at,
      ).all<JobRow>();
      const claimedRow = claimedRows.results[0] ?? null;
      if (claimedRow === null) return finish("active", existing.step);

      const job = jobFromRow(claimedRow);
      claimed = { job, step: job.step };
      const target = await readTarget(job);
      if (target === null) {
        const statements = [jobGuard(job)];
        for (const prefix of [...new Set(job.draftsPrefixes ?? [])]) {
          statements.push(query("INSERT OR IGNORE INTO merch_prefix_sweeps (prefix, sweep_at) VALUES (?, ?)", prefix, timestamp + erasureSweepDelayMilliseconds));
        }
        statements.push(query("DELETE FROM groups_erasure_jobs WHERE id = ?", job.id));
        await db.batch(statements);
        return finish("completed", job.step);
      }
      if (job.step === "attendance") await recordErasureLog(job, target);

      const attendance = attendanceErasure({ db });
      const ticket = ticketErasure({ db });
      const merch = merchErasure({ db, now });
      const catalog = catalogErasure({ db });
      const notification = notificationErasure({ db });
      const group = groupManagement({ db });

      while (true) {
        if (budget.remaining() < stepCost(job.step)) return finish("continue", job.step);
        claimed.step = job.step;

        if (job.step === "objects") {
          const prefixes = merch.objectPrefixes(job);
          const emptyPrefixes = new Set<string>();
          const emptyProgress = () => [
            ...[...emptyPrefixes].map((prefix) => query(
              "INSERT OR IGNORE INTO merch_prefix_sweeps (prefix, sweep_at) VALUES (?, ?)", prefix, timestamp + erasureSweepDelayMilliseconds,
            )),
            query(
              "UPDATE groups_erasure_jobs SET drafts_prefixes = ?, updated_at = max(?, updated_at + 1) WHERE id = ?",
              JSON.stringify(prefixes.filter((prefix) => !emptyPrefixes.has(prefix))),
              now(),
              job.id,
            ),
          ];
          for (const prefix of prefixes) {
            if (budget.remaining() < 2) {
              if (emptyPrefixes.size > 0) await db.batch([jobGuard(job, "objects"), ...emptyProgress(), resetJob(job)]);
              return finish("continue", job.step);
            }
            const chunk = await merch.deleteObjectsChunk({ storage: dependencies.storage, prefix });
            if (chunk.deleted > 0) {
              const statements = [jobGuard(job, "objects")];
              if (emptyPrefixes.size > 0) statements.push(...emptyProgress());
              statements.push(resetJob(job));
              await db.batch(statements);
              return finish("continue", job.step);
            }
            emptyPrefixes.add(prefix);
          }
          await advanceStep(job, []);
          continue;
        }

        if (job.step === "group") {
          const readiness = await group.groupErasureReadiness(target);
          if (readiness.state === "failed") {
            await db.batch([
              jobGuard(job, "group"),
              query("UPDATE groups_erasure_jobs SET status = 'failed', last_error = 'group:waited_job_failed', updated_at = max(?, updated_at + 1) WHERE id = ?", now(), job.id),
            ]);
            return finish("failed", job.step);
          }
          if (readiness.state === "waiting") {
            await db.batch([jobGuard(job, "group"), resetJob(job)]);
            return finish("wait", job.step);
          }
          const finalStatements = group.groupErasureFinalStatements(
            target,
            merch.objectPrefixes(job),
            timestamp + erasureSweepDelayMilliseconds,
          );
          await db.batch([jobGuard(job, "group"), ...finalStatements, query("DELETE FROM groups_erasure_jobs WHERE id = ?", job.id)]);
          return finish("completed", job.step);
        }

        const statements = job.step === "attendance"
          ? attendance.statements(target)
          : job.step === "ticket"
            ? await ticket.statements(target)
            : job.step === "merch"
              ? merch.statements(target)
              : job.step === "catalog"
                ? catalog.statements(target)
                : notification.statements(target);
        await advanceStep(job, statements);
      }
    } catch (error) {
      if (isGuardFailure(error)) return finish("continue", claimed?.step ?? null);
      if (claimed !== null) {
        releaseFailureHold();
        try {
          await recordFailure(claimed.job, claimed.step, error);
        } catch {
          // 書けないときはQueuesの再試行とCronの入れ直しに任せる。
        }
      }
      return finish("retry", claimed?.step ?? null);
    }
  }

  return { advance };
}
