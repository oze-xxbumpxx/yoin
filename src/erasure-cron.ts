import { groupQueries } from "./contexts/group/index.ts";
import type { GroupDatabase } from "./contexts/group/index.ts";
import { merchErasure } from "./contexts/merch/index.ts";
import type { MerchStorage } from "./contexts/merch/index.ts";
import type { ErasureJobId, ErasureKind, ErasureStep } from "./erasure-types.ts";

export const stuckErasureJobAgeMilliseconds = 15 * 60_000;
export const erasurePrefixSweepContinueDelayMilliseconds = 60_000;
export const erasureLogRetentionMilliseconds = 90 * 24 * 60 * 60_000;

const stuckErasureJobLimit = 5;

type ErasureQueueMessage = { jobId: ErasureJobId };

export type ErasureQueueProducer = {
  send(message: ErasureQueueMessage, options?: { delaySeconds?: number }): Promise<unknown>;
};

export type ErasureCronDependencies = {
  db: GroupDatabase;
  sendLogDb: GroupDatabase;
  storage: MerchStorage;
  queue: ErasureQueueProducer;
  now?: () => number;
  logFailedJobs?: boolean;
};

export type RequeueStuckErasureJobsResult = {
  candidates: number;
  requeued: number;
};

export type ProcessDueMerchPrefixSweepResult = {
  found: boolean;
  listed: number;
  deleted: number;
  completed: boolean;
};

export type FailedErasureJobLogResult = {
  groups: number;
  count: number;
};

type StuckJobRow = {
  id: string;
};

type PrefixSweepRow = {
  prefix: string;
  sweepAt: number;
};

type FailedCountRow = {
  kind: ErasureKind;
  step: ErasureStep;
  count: number;
};

function clockOf(dependencies: { now?: () => number }): () => number {
  return dependencies.now ?? Date.now;
}

/** 送れたジョブだけ`queued_at`を進める。送信か更新に失敗したときは残りを次のCronへ残す。 */
export async function requeueStuckErasureJobs(
  dependencies: ErasureCronDependencies,
  limit = stuckErasureJobLimit,
): Promise<RequeueStuckErasureJobsResult> {
  const now = clockOf(dependencies);
  const timestamp = now();
  const cutoff = timestamp - stuckErasureJobAgeMilliseconds;
  const { query } = groupQueries(dependencies.db);
  const rows = await query(`SELECT id FROM groups_erasure_jobs
    WHERE status = 'running' AND queued_at < ? AND updated_at < ?
    ORDER BY queued_at ASC, id ASC LIMIT ?`, cutoff, cutoff, limit).all<StuckJobRow>();
  const sentIds: string[] = [];
  let sendFailed = false;
  for (const row of rows.results) {
    try {
      await dependencies.queue.send({ jobId: row.id as ErasureJobId });
      sentIds.push(row.id);
    } catch {
      sendFailed = true;
      break;
    }
  }
  let requeued = 0;
  if (sentIds.length > 0) {
    const placeholders = sentIds.map(() => "?").join(", ");
    const updated = await query(
      `UPDATE groups_erasure_jobs SET queued_at = max(?, queued_at + 1) WHERE id IN (${placeholders}) AND status = 'running'
      RETURNING id`,
      timestamp,
      ...sentIds,
    ).all<{ id: string }>();
    requeued = updated.results.length;
  }
  if (sendFailed) throw new Error("erasure_requeue_failed");
  return { candidates: rows.results.length, requeued };
}

/** 期限の来た置き場を1件だけ100件まで消す。残るときは次の分へ進め、空になったときだけ予定の行を消す。 */
export async function processDueMerchPrefixSweep(
  dependencies: Pick<ErasureCronDependencies, "db" | "storage" | "now">,
): Promise<ProcessDueMerchPrefixSweepResult> {
  const now = clockOf(dependencies);
  const timestamp = now();
  const { query } = groupQueries(dependencies.db);
  const row = await query(`SELECT prefix, sweep_at AS sweepAt FROM merch_prefix_sweeps
    WHERE sweep_at <= ?
    ORDER BY sweep_at ASC, prefix ASC LIMIT 1`, timestamp).first<PrefixSweepRow>();
  if (row === null) return { found: false, listed: 0, deleted: 0, completed: false };

  const chunk = await merchErasure({ db: dependencies.db, now }).deleteObjectsChunk({
    storage: dependencies.storage,
    prefix: row.prefix,
  });
  const completed = chunk.deleted === 0 || !chunk.truncated;
  if (completed) {
    await query("DELETE FROM merch_prefix_sweeps WHERE prefix = ?", row.prefix).all();
  } else {
    await query(
      "UPDATE merch_prefix_sweeps SET sweep_at = ? WHERE prefix = ?",
      timestamp + erasurePrefixSweepContinueDelayMilliseconds,
      row.prefix,
    ).all();
  }
  return { found: true, listed: chunk.listed, deleted: chunk.deleted, completed };
}

/** 復元用の記録だけを90日で消す。`send_log`の保存期間はnotification senderが別に処理する。 */
export async function cleanupErasureLogs(
  dependencies: Pick<ErasureCronDependencies, "sendLogDb" | "now">,
): Promise<number> {
  const now = clockOf(dependencies);
  const cutoff = now() - erasureLogRetentionMilliseconds;
  const rows = await dependencies.sendLogDb.prepare("DELETE FROM erasure_log WHERE accepted_at < ? RETURNING 1 AS done")
    .bind(cutoff).all<{ done: number }>();
  return rows.results.length;
}

/** 毎時の処理をするCronの1回だけ、止まった片づけの種類・段・件数を出す。IDと例外のmessageは出さない。 */
export async function logFailedErasureJobs(
  dependencies: Pick<ErasureCronDependencies, "db" | "now" | "logFailedJobs">,
): Promise<FailedErasureJobLogResult> {
  const now = clockOf(dependencies);
  const timestamp = now();
  const shouldLog = dependencies.logFailedJobs ?? new Date(timestamp).getUTCMinutes() === 0;
  if (!shouldLog) return { groups: 0, count: 0 };
  const rows = await dependencies.db.prepare(`SELECT kind, step, count(*) AS count FROM groups_erasure_jobs
    WHERE status = 'failed'
    GROUP BY kind, step
    ORDER BY kind ASC, step ASC`).all<FailedCountRow>();
  let count = 0;
  for (const row of rows.results) {
    const rowCount = Number(row.count);
    count += rowCount;
    console.error("erasure_failed_jobs", { kind: row.kind, step: row.step, count: rowCount });
  }
  return { groups: rows.results.length, count };
}

/** 片づけのCron処理をまとめて動かす。1つの処理が失敗しても、残りの独立した処理は動かす。 */
export async function runErasureCron(dependencies: ErasureCronDependencies): Promise<void> {
  const failures: string[] = [];
  async function part(label: string, run: () => Promise<unknown>) {
    try {
      await run();
    } catch {
      failures.push(label);
      console.error(label);
    }
  }
  await part("erasure_requeue_failed", () => requeueStuckErasureJobs(dependencies));
  await part("erasure_prefix_sweep_failed", () => processDueMerchPrefixSweep(dependencies));
  await part("erasure_log_cleanup_failed", () => cleanupErasureLogs(dependencies));
  await part("erasure_failed_log_failed", () => logFailedErasureJobs(dependencies));
  if (failures.length > 0) throw new Error("erasure_cron_failed");
}
