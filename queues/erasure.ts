import "../src/install-error-log-redaction.ts";
import { defineQueue } from "void";
import { primaryDatabase } from "../src/contexts/group/index.ts";
import type { GroupDatabase } from "../src/contexts/group/index.ts";
import type { MerchStorage } from "../src/contexts/merch/index.ts";
import { erasureRetryDelaySeconds, erasureRunner } from "../src/erasure.ts";
import type { ErasureAdvanceOutcome } from "../src/erasure.ts";
import type { ErasureJobId } from "../src/erasure-types.ts";

type ErasureQueueMessage = { jobId: ErasureJobId };

type ErasureQueueProducer = {
  send(message: ErasureQueueMessage, options?: { delaySeconds?: number }): Promise<unknown>;
};

export type ErasureQueueDependencies = {
  db: GroupDatabase;
  sendLogDb: GroupDatabase;
  storage: MerchStorage;
  queue: ErasureQueueProducer;
  now?: () => number;
};

export type ErasureQueueRunResult = {
  action: "ack" | "retry";
  outcome: ErasureAdvanceOutcome;
  requeued: boolean;
  queries: number;
};

export const maxBatchSize = 1;
export const maxConcurrency = 1;
export const maxRetries = 14;
export const retryDelay = 60;

export async function runErasureQueueMessage(
  jobId: ErasureJobId,
  dependencies: ErasureQueueDependencies,
): Promise<ErasureQueueRunResult> {
  const now = dependencies.now ?? Date.now;
  const result = await erasureRunner({
    db: dependencies.db,
    sendLogDb: dependencies.sendLogDb,
    storage: dependencies.storage,
    now,
  }).advance(jobId);

  if (result.outcome === "retry") {
    return { action: "retry", outcome: result.outcome, requeued: false, queries: result.queries };
  }
  if (!result.requeue) {
    return { action: "ack", outcome: result.outcome, requeued: false, queries: result.queries };
  }

  try {
    await dependencies.queue.send(
      { jobId },
      result.outcome === "wait" ? { delaySeconds: erasureRetryDelaySeconds } : undefined,
    );
    await dependencies.db.prepare(
      "UPDATE groups_erasure_jobs SET queued_at = max(?, queued_at + 1) WHERE id = ? AND status = 'running'",
    ).bind(now(), jobId).all();
  } catch {
    console.error("erasure_queue_requeue_failed");
    return { action: "retry", outcome: result.outcome, requeued: false, queries: result.queries };
  }

  return { action: "ack", outcome: result.outcome, requeued: true, queries: result.queries + 1 };
}

export default defineQueue<ErasureQueueMessage>(async (batch, env) => {
  const dependencies = {
    db: primaryDatabase(env.DB as GroupDatabase),
    sendLogDb: primaryDatabase(env.SEND_LOG_DB as GroupDatabase),
    storage: env.STORAGE as MerchStorage,
    queue: env.QUEUE_ERASURE as ErasureQueueProducer,
  };
  for (const message of batch.messages) {
    const result = await runErasureQueueMessage(message.body.jobId, dependencies);
    if (result.action === "ack") message.ack();
    else message.retry({ delaySeconds: retryDelay });
  }
});
