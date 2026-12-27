import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { queryLocalDatabase } from "../../../scripts/local-void.ts";

const root = resolve(import.meta.dirname, "../../..");
const infoPath = join(root, "node_modules", ".cache", "void-e2e-server.json");

type VoidServerInfo = {
  ready: boolean;
  pid: number;
  port: number;
  origin: string;
  persistRoot: string;
  setupPassphrase: string;
  authSecret: string;
};

export type D1Output = { results: Record<string, unknown>[]; success?: boolean }[];

export function voidServerInfo(): VoidServerInfo {
  const parsed = JSON.parse(readFileSync(infoPath, "utf8")) as Partial<VoidServerInfo>;
  if (parsed.ready !== true || typeof parsed.origin !== "string" || typeof parsed.persistRoot !== "string" ||
    typeof parsed.setupPassphrase !== "string" || typeof parsed.authSecret !== "string" || typeof parsed.port !== "number") {
    throw new Error("Void E2E server is not ready");
  }
  const portFromOutput = process.env.YOIN_E2E_PORT;
  if (portFromOutput !== undefined && Number(portFromOutput) !== parsed.port) {
    throw new Error("Void E2E server information does not match this run");
  }
  return parsed as VoidServerInfo;
}

export function sqlText(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

export function executeD1(binding: "DB" | "SEND_LOG_DB", sql: string): D1Output {
  const previous = process.env.YOIN_VOID_PERSIST_TO;
  process.env.YOIN_VOID_PERSIST_TO = voidServerInfo().persistRoot;
  try {
    const output = queryLocalDatabase(root, binding, sql) as D1Output;
    for (const result of output) {
      if (result.success === false) throw new Error(`local D1 query failed for ${binding}`);
    }
    return output;
  } finally {
    if (previous === undefined) delete process.env.YOIN_VOID_PERSIST_TO;
    else process.env.YOIN_VOID_PERSIST_TO = previous;
  }
}

export async function triggerFirstSliceCron(): Promise<void> {
  const { origin } = voidServerInfo();
  const devTriggerToken = readFileSync(join(root, ".void", "dev-trigger-token"), "utf8").trim();
  const response = await fetch(`${origin}/__void/scheduled`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-void-dev-trigger": devTriggerToken },
    body: JSON.stringify({ cron: "* * * * *", scheduledTime: Date.now() }),
  });
  if (response.status !== 200) throw new Error(`cron trigger failed with HTTP ${response.status}`);
  const body = await response.json() as { ok?: boolean };
  if (body.ok !== true) throw new Error("cron trigger was not accepted");
}

export function rows<T extends Record<string, unknown>>(output: D1Output, index = 0): T[] {
  return (output[index]?.results ?? []) as T[];
}

type ErasureJobState = {
  step: string;
  status: string;
  attempts: number;
  lastError: string | null;
  updatedAt: number;
  queuedAt: number;
};

function readErasureJob(jobId: string): ErasureJobState | null {
  const row = rows<{
    step: string;
    status: string;
    attempts: number;
    last_error: string | null;
    updated_at: number;
    queued_at: number;
  }>(executeD1(
    "DB",
    `SELECT step, status, attempts, last_error, updated_at, queued_at FROM groups_erasure_jobs WHERE id = ${sqlText(jobId)}`,
  ))[0] ?? null;
  if (row === null) return null;
  return {
    step: row.step,
    status: row.status,
    attempts: Number(row.attempts),
    lastError: row.last_error,
    updatedAt: Number(row.updated_at),
    queuedAt: Number(row.queued_at),
  };
}

export async function waitForErasureJobs(jobIds: readonly string[], timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    const pending: string[] = [];
    for (const jobId of jobIds) {
      const job = readErasureJob(jobId);
      if (job?.status === "failed") throw new Error(`erasure job failed: ${jobId} ${job.lastError ?? "unknown"}`);
      if (job !== null) pending.push(`${jobId}:${job.step}`);
    }
    if (pending.length === 0) return;
    if (Date.now() >= deadline) throw new Error(`erasure jobs did not finish: ${pending.join(", ")}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
