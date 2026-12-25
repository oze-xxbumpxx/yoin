import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import runFirstSlice from "../crons/first-slice.ts";
import {
  cleanupErasureLogs,
  logFailedErasureJobs,
  processDueMerchPrefixSweep,
  requeueStuckErasureJobs,
  runErasureCron,
  stuckErasureJobAgeMilliseconds,
} from "../src/erasure-cron.ts";
import type { ErasureCronDependencies, ErasureQueueProducer } from "../src/erasure-cron.ts";
import type { ErasureJobId, ErasureKind, ErasureStep } from "../src/erasure-types.ts";
import type { GroupDatabase, GroupStatement } from "../src/contexts/group/index.ts";
import { merchR2UsageMonth } from "../src/contexts/merch/index.ts";
import type { MerchStorage } from "../src/contexts/merch/index.ts";
import { notificationSender } from "../src/contexts/notification/index.ts";
import { sqliteDatabase } from "./contexts/attendance/write-test-utils.ts";

const start = Date.UTC(2027, 0, 1);
const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

function applyMigrations(sqlite: DatabaseSync, directory: string) {
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync(directory).filter((name) => name.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(join(directory, file), "utf8"));
  }
}

function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

function createMemoryStorage() {
  const objects = new Map<string, Uint8Array>();
  const deletes: string[] = [];
  const encoder = new TextEncoder();
  const storage: MerchStorage = {
    async put(key, value) {
      if (typeof value === "string") objects.set(key, encoder.encode(value));
      else if (value instanceof Uint8Array) objects.set(key, new Uint8Array(value));
      else throw new Error("unsupported test storage value");
      return null;
    },
    async get(key) {
      const bytes = objects.get(key) ?? null;
      if (bytes === null) return null;
      return {
        body: streamOf(bytes),
        size: bytes.byteLength,
        etag: `etag-${bytes.byteLength}`,
        httpEtag: `"etag-${bytes.byteLength}"`,
        writeHttpMetadata(headers: Headers) { headers.set("content-type", "application/octet-stream"); },
      };
    },
    async delete(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) {
        deletes.push(key);
        objects.delete(key);
      }
    },
    async list(options) {
      const prefix = options?.prefix ?? "";
      const limit = options?.limit ?? 1_000;
      const keys = [...objects.keys()].filter((key) => key.startsWith(prefix)).sort();
      const startIndex = options?.cursor === undefined ? 0 : Number(options.cursor);
      const selected = keys.slice(startIndex, startIndex + limit);
      const end = startIndex + selected.length;
      const truncated = end < keys.length;
      return {
        objects: selected.map((key) => ({ key })),
        truncated,
        ...(truncated ? { cursor: String(end) } : {}),
      };
    },
  };
  return {
    storage,
    objects,
    deletes,
    seed(prefix: string, count: number) {
      for (let index = 0; index < count; index += 1) {
        objects.set(`${prefix}${String(index).padStart(4, "0")}`, encoder.encode("image"));
      }
    },
  };
}

function createQueue(fail = false) {
  const messages: { jobId: ErasureJobId }[] = [];
  const queue: ErasureQueueProducer = {
    async send(message) {
      if (fail) throw new Error("queue unavailable");
      messages.push(message);
      return null;
    },
  };
  return { queue, messages };
}

function countingDatabase(sqlite: DatabaseSync, counter: { count: number }): GroupDatabase {
  class Statement implements GroupStatement {
    constructor(readonly sql: string, readonly values: (string | number | null)[] = []) {}
    bind(...values: (string | number | null)[]): Statement { return new Statement(this.sql, values); }
    async first<T>(): Promise<T | null> {
      counter.count += 1;
      return (sqlite.prepare(this.sql).get(...this.values) as T | undefined) ?? null;
    }
    async all<T>(): Promise<{ results: T[] }> { return this.execute<T>(); }
    execute<T>(): { results: T[] } { return this.executeCounted<T>(true); }
    executeCounted<T>(countQuery: boolean): { results: T[] } {
      if (countQuery) counter.count += 1;
      return { results: sqlite.prepare(this.sql).all(...this.values) as T[] };
    }
  }
  return {
    prepare: (sql: string) => new Statement(sql),
    async batch<T>(statements: GroupStatement[]) {
      counter.count += 1;
      sqlite.exec("BEGIN");
      try {
        const results = statements.map((statement) => (statement as unknown as Statement).executeCounted<T>(false));
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

function createFixture(options: { queueFails?: boolean } = {}) {
  const sqlite = new DatabaseSync(":memory:");
  applyMigrations(sqlite, "db/migrations");
  const sendSqlite = new DatabaseSync(":memory:");
  applyMigrations(sendSqlite, join("db/migrations", "send-log"));
  const db = sqliteDatabase(sqlite);
  const sendDb = sqliteDatabase(sendSqlite);
  const memoryStorage = createMemoryStorage();
  const outbox = createQueue(options.queueFails ?? false);
  let clock = start;
  const dependencies: ErasureCronDependencies = {
    db,
    sendLogDb: sendDb,
    storage: memoryStorage.storage,
    queue: outbox.queue,
    now: () => clock,
  };
  return {
    sqlite,
    sendSqlite,
    db,
    sendDb,
    storage: memoryStorage,
    queue: outbox.queue,
    messages: outbox.messages,
    dependencies,
    setNow(value: number) { clock = value; },
    close() {
      sqlite.close();
      sendSqlite.close();
    },
  };
}

type Fixture = ReturnType<typeof createFixture>;
const fixtures: Fixture[] = [];

function fixture(options: { queueFails?: boolean } = {}) {
  const created = createFixture(options);
  fixtures.push(created);
  return created;
}

afterEach(() => {
  while (fixtures.length > 0) fixtures.pop()?.close();
});

function insertJob(
  fx: Fixture,
  input: {
    id: string;
    kind?: ErasureKind;
    step?: ErasureStep;
    status?: "running" | "failed";
    updatedAt?: number;
    queuedAt?: number;
    attempts?: number;
  },
) {
  fx.sqlite.prepare(`INSERT INTO groups_erasure_jobs
    (id, kind, group_id, user_id, drafts_prefixes, step, status, attempts, last_error, created_at, updated_at, queued_at)
    VALUES (?, ?, NULL, NULL, NULL, ?, ?, ?, NULL, ?, ?, ?)`)
    .run(
      input.id,
      input.kind ?? "disband",
      input.step ?? "attendance",
      input.status ?? "running",
      input.attempts ?? 0,
      start - 30 * minute,
      input.updatedAt ?? start - 30 * minute,
      input.queuedAt ?? start - 30 * minute,
    );
}

function jobRow(fx: Fixture, id: string) {
  return fx.sqlite.prepare("SELECT status, queued_at AS queuedAt, updated_at AS updatedAt FROM groups_erasure_jobs WHERE id = ?")
    .get(id) as { status: string; queuedAt: number; updatedAt: number } | undefined;
}

describe("erasure cron", () => {
  it("GE-13: 15分より前に止まったrunningを5件まで送り直し、送る前にはqueued_atを進めない", async () => {
    const fx = fixture();
    const stuckAt = start - stuckErasureJobAgeMilliseconds - 1;
    for (let index = 0; index < 6; index += 1) {
      insertJob(fx, {
        id: `disband:stuck-${index}`,
        updatedAt: stuckAt - index,
        queuedAt: stuckAt - index,
      });
    }
    insertJob(fx, { id: "disband:new", updatedAt: start - 10 * minute, queuedAt: start - 10 * minute });
    insertJob(fx, { id: "disband:failed", status: "failed", updatedAt: stuckAt, queuedAt: stuckAt });
    const queuedAtAtSend = new Map<string, number>();
    fx.queue.send = async (message) => {
      const row = fx.sqlite.prepare("SELECT queued_at AS queuedAt FROM groups_erasure_jobs WHERE id = ?")
        .get(message.jobId) as { queuedAt: number } | undefined;
      queuedAtAtSend.set(message.jobId, row?.queuedAt ?? -1);
      fx.messages.push(message);
      return null;
    };

    const result = await requeueStuckErasureJobs(fx.dependencies);

    expect(result).toEqual({ candidates: 5, requeued: 5 });
    expect(fx.messages.map((message) => message.jobId)).toEqual([
      "disband:stuck-5",
      "disband:stuck-4",
      "disband:stuck-3",
      "disband:stuck-2",
      "disband:stuck-1",
    ]);
    for (const message of fx.messages) {
      expect(jobRow(fx, message.jobId)).toMatchObject({ queuedAt: start });
      expect(queuedAtAtSend.get(message.jobId)).toBeLessThan(start);
    }
    expect(jobRow(fx, "disband:stuck-0")).toMatchObject({ queuedAt: stuckAt });
    expect(jobRow(fx, "disband:new")).toMatchObject({ queuedAt: start - 10 * minute });
    expect(jobRow(fx, "disband:failed")).toMatchObject({ status: "failed", queuedAt: stuckAt });
  });

  it("cronの中でも止まったジョブをQueuesへ入れ直す", async () => {
    const fx = fixture();
    insertJob(fx, { id: "disband:cron-stuck" });
    const env = {
      DB: fx.db,
      SEND_LOG_DB: fx.sendDb,
      BETTER_AUTH_SECRET: "fixture-auth",
      RECOVERY_TOKEN_SECRET: "fixture-recovery",
      STORAGE: fx.storage.storage,
      QUEUE_ERASURE: fx.queue,
    };
    const clock = vi.spyOn(Date, "now").mockReturnValue(start);
    try {
      await runFirstSlice(
        {} as Parameters<typeof runFirstSlice>[0],
        env as unknown as Parameters<typeof runFirstSlice>[1],
        {} as Parameters<typeof runFirstSlice>[2],
      );
    } finally {
      clock.mockRestore();
    }
    expect(fx.messages).toEqual([{ jobId: "disband:cron-stuck" }]);
    expect(jobRow(fx, "disband:cron-stuck")).toMatchObject({ queuedAt: start });
  });

  it("Cronの起動が0分なら、片づけの実行が1分になってもfailed集計を出す", async () => {
    const fx = fixture();
    insertJob(fx, { id: "disband:delayed-stuck" });
    insertJob(fx, { id: "disband:delayed-failed", status: "failed" });
    let clock = start;
    fx.queue.send = async (message) => {
      clock = start + minute;
      fx.messages.push(message);
      return null;
    };
    const env = {
      DB: fx.db,
      SEND_LOG_DB: fx.sendDb,
      BETTER_AUTH_SECRET: "fixture-auth",
      RECOVERY_TOKEN_SECRET: "fixture-recovery",
      STORAGE: fx.storage.storage,
      QUEUE_ERASURE: fx.queue,
    };
    const dateNow = vi.spyOn(Date, "now").mockImplementation(() => clock);
    const calls: unknown[][] = [];
    const errorLog = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => { calls.push(args); });
    try {
      await runFirstSlice(
        {} as Parameters<typeof runFirstSlice>[0],
        env as unknown as Parameters<typeof runFirstSlice>[1],
        {} as Parameters<typeof runFirstSlice>[2],
      );
    } finally {
      dateNow.mockRestore();
      errorLog.mockRestore();
    }
    expect(fx.messages).toEqual([{ jobId: "disband:delayed-stuck" }]);
    expect(calls).toContainEqual(["erasure_failed_jobs", { kind: "disband", step: "attendance", count: 1 }]);
  });

  it("GE-15: 期限の来たprefixを1回に100件まで消し、空になったら予定の行を消す", async () => {
    const fx = fixture();
    const prefix = "groups/g/objects/";
    fx.storage.seed(prefix, 250);
    fx.sqlite.prepare("INSERT INTO merch_prefix_sweeps (prefix, sweep_at) VALUES (?, ?)").run(prefix, start - 1);

    const first = await processDueMerchPrefixSweep(fx.dependencies);
    expect(first).toMatchObject({ found: true, listed: 100, deleted: 100, completed: false });
    expect(fx.sqlite.prepare("SELECT sweep_at AS sweepAt FROM merch_prefix_sweeps WHERE prefix = ?").get(prefix))
      .toMatchObject({ sweepAt: start + minute });

    fx.setNow(start + minute);
    const second = await processDueMerchPrefixSweep(fx.dependencies);
    expect(second).toMatchObject({ found: true, listed: 100, deleted: 100, completed: false });

    fx.setNow(start + 2 * minute);
    const third = await processDueMerchPrefixSweep(fx.dependencies);
    expect(third).toMatchObject({ found: true, listed: 50, deleted: 50, completed: true });
    expect(fx.sqlite.prepare("SELECT count(*) AS count FROM merch_prefix_sweeps WHERE prefix = ?").get(prefix)?.count).toBe(0);
    expect(fx.storage.deletes).toHaveLength(250);
    expect(fx.storage.objects.size).toBe(0);
    const usage = fx.sqlite.prepare("SELECT class_a AS classA, class_b AS classB FROM merch_r2_usage WHERE month = ?")
      .get(merchR2UsageMonth(start)) as { classA: number; classB: number } | undefined;
    expect(usage).toEqual({ classA: 253, classB: 0 });

    const fourth = await processDueMerchPrefixSweep(fx.dependencies);
    expect(fourth).toEqual({ found: false, listed: 0, deleted: 0, completed: false });
    expect(fx.storage.deletes).toHaveLength(250);
  });

  it("GE-16: failedの集計は種類・段・件数だけを出し、同じ時間に2回出ない", async () => {
    const fx = fixture();
    insertJob(fx, { id: "disband:secret-group-a", kind: "disband", step: "attendance", status: "failed" });
    insertJob(fx, { id: "leave:secret-group-b:secret-user", kind: "leave", step: "ticket", status: "failed" });
    insertJob(fx, { id: "leave:secret-group-c:secret-user", kind: "leave", step: "ticket", status: "failed" });
    insertJob(fx, { id: "withdraw:secret-user", kind: "withdraw", step: "group", status: "failed" });
    const calls: unknown[][] = [];
    const info = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => { calls.push(args); });
    try {
      const first = await logFailedErasureJobs(fx.dependencies);
      expect(first).toEqual({ groups: 3, count: 4 });
      fx.setNow(start + minute);
      const second = await logFailedErasureJobs(fx.dependencies);
      expect(second).toEqual({ groups: 0, count: 0 });
    } finally {
      info.mockRestore();
    }
    expect(calls).toEqual([
      ["erasure_failed_jobs", { kind: "disband", step: "attendance", count: 1 }],
      ["erasure_failed_jobs", { kind: "leave", step: "ticket", count: 2 }],
      ["erasure_failed_jobs", { kind: "withdraw", step: "group", count: 1 }],
    ]);
    expect(JSON.stringify(calls)).not.toContain("secret");
  });

  it("GE-23: erasure_logはerasure Cronが、send_logは既存senderが90日で消す", async () => {
    const fx = fixture();
    for (const [label, age] of [["new", 89], ["old", 91]] as const) {
      fx.sendSqlite.prepare(`INSERT INTO erasure_log (job_id, accepted_at, group_id, user_id, joined_at)
        VALUES (?, ?, NULL, ?, NULL)`).run(`withdraw:${label}-user`, start - age * day, `${label}-user`);
      fx.sendSqlite.prepare(`INSERT INTO send_log (reminder_id, push_subscription_id, attempt_no, sent_at, send_at)
        VALUES (?, ?, 1, ?, ?)`).run(`${label}-reminder`, `${label}-device`, start - age * day, start - age * day);
    }

    expect(await cleanupErasureLogs(fx.dependencies)).toBe(1);
    const fetcher = (() => Promise.resolve(new Response(null, { status: 201 }))) as typeof fetch;
    const summary = await notificationSender({
      db: fx.db,
      sendLogDb: fx.sendDb,
      vapid: { privateKey: "unused", publicKey: "unused", subject: "mailto:fixture@example.invalid" },
      now: () => start,
      fetchImplementation: fetcher,
    }).sendDueReminders({ cleanup: true });

    expect(summary.deletedSendLogs).toBe(1);
    expect(fx.sendSqlite.prepare("SELECT job_id AS jobId FROM erasure_log ORDER BY job_id").all())
      .toEqual([{ jobId: "withdraw:new-user" }]);
    expect(fx.sendSqlite.prepare("SELECT reminder_id AS reminderId FROM send_log ORDER BY reminder_id").all())
      .toEqual([{ reminderId: "new-reminder" }]);
  });

  it("1回のerasure CronのD1問い合わせは空で4回、最大で7回に収まる", async () => {
    const fx = fixture();
    const counter = { count: 0 };
    const countedDependencies: ErasureCronDependencies = {
      ...fx.dependencies,
      db: countingDatabase(fx.sqlite, counter),
      sendLogDb: countingDatabase(fx.sendSqlite, counter),
    };

    await runErasureCron(countedDependencies);
    expect(counter.count).toBe(4);

    for (let index = 0; index < 5; index += 1) insertJob(fx, { id: `disband:measured-${index}` });
    const prefix = "groups/g/objects/";
    fx.storage.seed(prefix, 250);
    fx.sqlite.prepare("INSERT INTO merch_prefix_sweeps (prefix, sweep_at) VALUES (?, ?)").run(prefix, start - 1);
    fx.sendSqlite.prepare("INSERT INTO erasure_log (job_id, accepted_at) VALUES ('withdraw:measured', ?)")
      .run(start - 91 * day);
    insertJob(fx, { id: "withdraw:failed-measured", kind: "withdraw", status: "failed" });
    counter.count = 0;
    const info = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await runErasureCron(countedDependencies);
    } finally {
      info.mockRestore();
    }

    expect(counter.count).toBe(7);
  });

  it("キューが失敗してもprefixの片づけは続け、Cron全体は失敗を返す", async () => {
    const fx = fixture({ queueFails: true });
    insertJob(fx, { id: "disband:queue-failure" });
    const prefix = "groups/g/objects/";
    fx.storage.seed(prefix, 1);
    fx.sqlite.prepare("INSERT INTO merch_prefix_sweeps (prefix, sweep_at) VALUES (?, ?)").run(prefix, start - 1);

    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(runErasureCron(fx.dependencies)).rejects.toThrow("erasure_cron_failed");
      expect(errorLog).toHaveBeenCalledWith("erasure_requeue_failed");
    } finally {
      errorLog.mockRestore();
    }

    expect(fx.storage.deletes).toHaveLength(1);
    expect(fx.storage.objects.size).toBe(0);
    expect(fx.sqlite.prepare("SELECT count(*) AS count FROM merch_prefix_sweeps").get()?.count).toBe(0);
    expect(jobRow(fx, "disband:queue-failure")).toMatchObject({ queuedAt: start - 30 * minute });
  });
});
