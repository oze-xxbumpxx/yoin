import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { erasureRunner, erasureSweepDelayMilliseconds } from "../src/erasure.ts";
import {
  disbandErasureJobId,
  leaveErasureJobId,
  withdrawErasureJobId,
} from "../src/erasure-types.ts";
import type { ErasureJobId, ErasureStep } from "../src/erasure-types.ts";
import type { GroupDatabase, GroupStatement } from "../src/contexts/group/index.ts";
import {
  merchDraftObjectsPrefix,
  merchGroupObjectsPrefix,
  merchR2ClassAMonthlyLimit,
  merchR2UsageMonth,
} from "../src/contexts/merch/index.ts";
import type { MerchStorage } from "../src/contexts/merch/index.ts";
import {
  createAttendanceFixture,
  insertGroup,
  insertMember,
  sqliteDatabase,
  start,
} from "./contexts/attendance/write-test-utils.ts";

type StoredJob = {
  id: string;
  kind: string;
  group_id: string | null;
  user_id: string | null;
  drafts_prefixes: string | null;
  step: ErasureStep;
  status: "running" | "failed";
  attempts: number;
  last_error: string | null;
  created_at: number;
  updated_at: number;
  queued_at: number;
};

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
    seed(key: string, count = 1) {
      for (let index = 0; index < count; index += 1) objects.set(`${key}${String(index).padStart(4, "0")}`, encoder.encode("image"));
    },
  };
}

function createRunnerFixture(options: { queryLimit?: number; db?: GroupDatabase } = {}) {
  const base = createAttendanceFixture();
  const sendSqlite = new DatabaseSync(":memory:");
  applyMigrations(sendSqlite, "db/migrations/send-log");
  const sendDb = sqliteDatabase(sendSqlite);
  const memoryStorage = createMemoryStorage();
  let clock = start;
  const runner = erasureRunner({
    db: options.db ?? base.db,
    sendLogDb: sendDb,
    storage: memoryStorage.storage,
    now: () => clock,
    queryLimit: options.queryLimit,
  });
  return {
    ...base,
    sendSqlite,
    sendDb,
    storage: memoryStorage,
    runner,
    setRunnerNow(value: number) { clock = value; },
    close() {
      base.close();
      sendSqlite.close();
    },
  };
}

type RunnerFixture = ReturnType<typeof createRunnerFixture>;
const fixtures: RunnerFixture[] = [];

function fixture(options: { queryLimit?: number } = {}) {
  const created = createRunnerFixture(options);
  fixtures.push(created);
  return created;
}

afterEach(() => {
  while (fixtures.length > 0) fixtures.pop()?.close();
});

function insertJob(
  fx: RunnerFixture,
  input: {
    id: ErasureJobId;
    kind: "disband" | "leave" | "withdraw";
    groupId: string | null;
    userId: string | null;
    draftsPrefixes?: string[] | null;
    step?: ErasureStep;
    status?: "running" | "failed";
    attempts?: number;
    lastError?: string | null;
    createdAt?: number;
    updatedAt?: number;
    queuedAt?: number;
  },
) {
  fx.sqlite.prepare(`INSERT INTO groups_erasure_jobs
    (id, kind, group_id, user_id, drafts_prefixes, step, status, attempts, last_error, created_at, updated_at, queued_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(
      input.id,
      input.kind,
      input.groupId,
      input.userId,
      input.draftsPrefixes === undefined || input.draftsPrefixes === null ? null : JSON.stringify(input.draftsPrefixes),
      input.step ?? "attendance",
      input.status ?? "running",
      input.attempts ?? 0,
      input.lastError ?? null,
      input.createdAt ?? start,
      input.updatedAt ?? start,
      input.queuedAt ?? start,
    );
}

function insertDisbandJob(fx: RunnerFixture, options: Partial<Parameters<typeof insertJob>[1]> = {}) {
  insertJob(fx, {
    id: disbandErasureJobId(fx.groupId),
    kind: "disband",
    groupId: fx.groupId,
    userId: null,
    ...options,
  });
  return disbandErasureJobId(fx.groupId);
}

function leaveDraftPrefix(fx: RunnerFixture) {
  return merchDraftObjectsPrefix(fx.groupId, fx.users.b.user, start + 1);
}

function insertLeaveJob(fx: RunnerFixture, options: Partial<Parameters<typeof insertJob>[1]> = {}) {
  insertJob(fx, {
    id: leaveErasureJobId(fx.groupId, fx.users.b.user),
    kind: "leave",
    groupId: fx.groupId,
    userId: fx.users.b.user,
    draftsPrefixes: [leaveDraftPrefix(fx)],
    ...options,
  });
  return leaveErasureJobId(fx.groupId, fx.users.b.user);
}

function insertWithdrawJob(fx: RunnerFixture, options: Partial<Parameters<typeof insertJob>[1]> = {}) {
  insertJob(fx, {
    id: withdrawErasureJobId(fx.users.b.user),
    kind: "withdraw",
    groupId: null,
    userId: fx.users.b.user,
    draftsPrefixes: [leaveDraftPrefix(fx)],
    ...options,
  });
  return withdrawErasureJobId(fx.users.b.user);
}

function storedJob(fx: RunnerFixture, id: ErasureJobId): StoredJob | null {
  return (fx.sqlite.prepare("SELECT * FROM groups_erasure_jobs WHERE id = ?").get(id) as StoredJob | undefined) ?? null;
}

function countRows(fx: RunnerFixture, table: string, where = "1 = 1", values: (string | number)[] = []) {
  return Number(fx.sqlite.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${where}`).get(...values)?.n);
}

function failStepAdvanceTrigger(fx: RunnerFixture) {
  fx.sqlite.exec(`CREATE TRIGGER fail_erasure_step_advance
    BEFORE UPDATE ON groups_erasure_jobs
    WHEN NEW.step <> OLD.step
    BEGIN SELECT RAISE(FAIL, 'forced failure with secret personal text'); END`);
}

function failingBatchDatabase(db: GroupDatabase): GroupDatabase {
  return {
    prepare: (sql) => db.prepare(sql),
    async batch() { throw new Error("forced batch failure with personal text"); },
  };
}

function countingDatabase(db: GroupDatabase) {
  let count = 0;
  function wrap(statement: GroupStatement): GroupStatement {
    const executable = statement as GroupStatement & { execute<T>(): { results: T[] } };
    return {
      bind: (...values) => wrap(statement.bind(...values)),
      async first<T>() { count += 1; return statement.first<T>(); },
      async all<T>() { count += 1; return statement.all<T>(); },
      execute<T>() { return executable.execute<T>(); },
    } as GroupStatement;
  }
  return {
    db: {
      prepare: (sql: string) => wrap(db.prepare(sql)),
      async batch<T>(statements: GroupStatement[]) { count += 1; return db.batch<T>(statements); },
    } satisfies GroupDatabase,
    count: () => count,
  };
}

async function runUntilGone(
  runner: ReturnType<typeof erasureRunner>,
  fx: RunnerFixture,
  jobId: ErasureJobId,
  maxInvocations = 20,
) {
  let last = null as Awaited<ReturnType<typeof runner.advance>> | null;
  for (let index = 0; index < maxInvocations && storedJob(fx, jobId) !== null; index += 1) {
    last = await runner.advance(jobId);
    if (last.outcome === "retry" || last.outcome === "failed") throw new Error(`runner stopped at ${last.step ?? "unknown"}: ${last.outcome}`);
  }
  if (storedJob(fx, jobId) !== null) throw new Error("runner did not finish");
  return last;
}

function insertRecoveryLink(
  fx: RunnerFixture,
  input: { id: string; userId: string; createdBy: string; groupId?: string; attempts?: string },
) {
  fx.sqlite.prepare(`INSERT INTO groups_recovery_links
    (id, user_id, group_id, created_by, token_hash, expires_at, recovery_attempts, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(
      input.id,
      input.userId,
      input.groupId ?? fx.groupId,
      input.createdBy,
      `hash-${input.id}`,
      start + 60_000,
      input.attempts ?? "{}",
      start,
    );
}

describe("erasure runner", () => {
  it("GE-01: 引き受けでattemptsを進め、無いジョブは何もしない", async () => {
    const fx = fixture();
    const jobId = insertDisbandJob(fx);
    const failingRunner = erasureRunner({
      db: failingBatchDatabase(fx.db),
      sendLogDb: fx.sendDb,
      storage: fx.storage.storage,
      now: () => start,
    });
    const result = await failingRunner.advance(jobId);
    expect(result).toMatchObject({ outcome: "retry", requeue: true, delaySeconds: 60, step: "attendance" });
    expect(storedJob(fx, jobId)).toMatchObject({ step: "attendance", attempts: 1 });
    expect(await fx.runner.advance(disbandErasureJobId(fx.id()))).toMatchObject({ outcome: "missing", requeue: false });
  });

  it("GE-02: 段の途中で失敗したら、その段の削除と進行をまとめて戻す", async () => {
    const fx = fixture();
    const attendanceId = fx.insertNormalAttendance(fx.id(), "b");
    const jobId = insertDisbandJob(fx);
    failStepAdvanceTrigger(fx);
    await fx.runner.advance(jobId);
    expect(countRows(fx, "attendance_attendances", "id = ?", [attendanceId])).toBe(1);
    expect(storedJob(fx, jobId)).toMatchObject({ step: "attendance", attempts: 1, status: "running" });
  });

  it("GE-03: 段が終わるとattemptsとlast_errorを消して次の段へ進める", async () => {
    const fx = fixture({ queryLimit: 6 });
    fx.setRunnerNow(start + 5_000);
    const jobId = insertDisbandJob(fx, { attempts: 2, lastError: "attendance:Error", updatedAt: start });
    const result = await fx.runner.advance(jobId);
    expect(result).toMatchObject({ outcome: "continue", step: "ticket" });
    expect(storedJob(fx, jobId)).toMatchObject({ step: "ticket", attempts: 0, last_error: null });
    expect(storedJob(fx, jobId)?.updated_at).toBeGreaterThanOrEqual(start + 5_000);
  });

  it("GE-04: D1QueryBudgetを超えず、足りなくなったら続きを再送する", async () => {
    const fx = fixture();
    const counting = countingDatabase(fx.db);
    const countingSend = countingDatabase(fx.sendDb);
    const runner = erasureRunner({
      db: counting.db,
      sendLogDb: countingSend.db,
      storage: fx.storage.storage,
      now: () => start,
      queryLimit: 6,
    });
    const jobId = insertDisbandJob(fx);
    const result = await runner.advance(jobId);
    expect(result).toMatchObject({ outcome: "continue", step: "ticket" });
    expect(result.queries).toBeLessThanOrEqual(6);
    expect(counting.count() + countingSend.count()).toBe(result.queries);
  });

  it("GE-05: 6回目の引き受けは実行せずfailedにする", async () => {
    const fx = fixture();
    const jobId = insertDisbandJob(fx);
    failStepAdvanceTrigger(fx);
    const counting = countingDatabase(fx.db);
    const runner = erasureRunner({ db: counting.db, sendLogDb: fx.sendDb, storage: fx.storage.storage, now: () => start });
    const queryCountBefore = counting.count();
    for (let index = 0; index < 5; index += 1) await runner.advance(jobId);
    const queryCountAfterFailures = counting.count();
    expect(queryCountAfterFailures).toBeGreaterThan(queryCountBefore);
    const result = await runner.advance(jobId);
    expect(result).toMatchObject({ outcome: "failed", requeue: false });
    expect(counting.count() - queryCountAfterFailures).toBeLessThanOrEqual(2);
    expect(storedJob(fx, jobId)).toMatchObject({ status: "failed", attempts: 5, last_error: "attendance:attempts_exceeded" });
  });

  it("GE-06: last_errorには段とエラーの種類だけを残す", async () => {
    const fx = fixture();
    const jobId = insertDisbandJob(fx);
    failStepAdvanceTrigger(fx);
    await fx.runner.advance(jobId);
    const error = storedJob(fx, jobId)?.last_error ?? "";
    expect(error).toMatch(/^attendance:[A-Za-z0-9]+$/);
    expect(error).not.toContain("forced failure");
    expect(error).not.toContain("secret personal text");
    expect(error).not.toContain("Spring Live");
  });

  it("GE-07: objectsは100件ずつ消し、消した回はattemptsを0にして続きを送る", async () => {
    const fx = fixture();
    const jobId = insertDisbandJob(fx, { step: "objects" });
    fx.storage.seed(`${merchGroupObjectsPrefix(fx.groupId)}items/`, 250);
    for (const remaining of [150, 50, 0]) {
      const result = await fx.runner.advance(jobId);
      expect(result).toMatchObject({ outcome: "continue", step: "objects", delaySeconds: 0 });
      expect(fx.storage.objects.size).toBe(remaining);
      expect(storedJob(fx, jobId)).toMatchObject({ step: "objects", attempts: 0, status: "running" });
    }
    expect(fx.storage.deletes).toHaveLength(250);
  });

  it("GE-08: 600枚でも消し切り、listとdeleteをclass Aとして記録する", async () => {
    const fx = fixture();
    const jobId = insertDisbandJob(fx);
    fx.storage.seed(`${merchGroupObjectsPrefix(fx.groupId)}items/`, 600);
    await runUntilGone(fx.runner, fx, jobId, 20);
    expect(fx.storage.objects.size).toBe(0);
    const usage = fx.sqlite.prepare("SELECT class_a AS classA FROM merch_r2_usage WHERE month = ?")
      .get(merchR2UsageMonth(start)) as { classA: number } | undefined;
    expect(Number(usage?.classA ?? 0)).toBeGreaterThanOrEqual(606);
  });

  it("GE-09: 月のclass Aが80%を超えていてもobjectsでは止まらない", async () => {
    const fx = fixture();
    const jobId = insertDisbandJob(fx, { step: "objects" });
    fx.storage.seed(`${merchGroupObjectsPrefix(fx.groupId)}items/`, 1);
    fx.sqlite.prepare("INSERT INTO merch_r2_usage (month, class_a, class_b) VALUES (?, ?, 0)")
      .run(merchR2UsageMonth(start), Math.floor(merchR2ClassAMonthlyLimit * 0.8));
    const result = await fx.runner.advance(jobId);
    expect(result.outcome).toBe("continue");
    expect(fx.storage.objects.size).toBe(0);
  });

  it("GE-10: withdrawはownerグループの解散を待ち、usersとmembersを消さない", async () => {
    const fx = fixture();
    const ownedGroupId = fx.id();
    insertGroup(fx.sqlite, { id: ownedGroupId, name: "Owned", ownerUserId: fx.users.b.user, createdAt: start });
    insertMember(fx.sqlite, { groupId: ownedGroupId, userId: fx.users.b.user, joinedAt: start });
    insertJob(fx, {
      id: disbandErasureJobId(ownedGroupId),
      kind: "disband",
      groupId: ownedGroupId,
      userId: null,
      step: "group",
    });
    const jobId = insertWithdrawJob(fx, { step: "group" });
    const result = await fx.runner.advance(jobId);
    expect(result).toMatchObject({ outcome: "wait", requeue: true, delaySeconds: 60 });
    expect(storedJob(fx, jobId)).toMatchObject({ status: "running", step: "group", attempts: 0 });
    expect(countRows(fx, "groups_users", "id = ?", [fx.users.b.user])).toBe(1);
    expect(countRows(fx, "groups_members", "user_id = ?", [fx.users.b.user])).toBe(2);
  });

  it("GE-11: 待っていた解散がfailedならwithdrawもfailedにする", async () => {
    const fx = fixture();
    const ownedGroupId = fx.id();
    insertGroup(fx.sqlite, { id: ownedGroupId, name: "Owned", ownerUserId: fx.users.b.user, createdAt: start });
    insertJob(fx, {
      id: disbandErasureJobId(ownedGroupId),
      kind: "disband",
      groupId: ownedGroupId,
      userId: null,
      step: "group",
      status: "failed",
    });
    const jobId = insertWithdrawJob(fx, { step: "group" });
    const result = await fx.runner.advance(jobId);
    expect(result).toMatchObject({ outcome: "failed", requeue: false });
    expect(storedJob(fx, jobId)).toMatchObject({ status: "failed", last_error: "group:waited_job_failed" });
    expect(countRows(fx, "groups_users", "id = ?", [fx.users.b.user])).toBe(1);
  });

  it("GE-12: groupの最後のbatchは本体削除とprefix掃除の予定をまとめて入れ、失敗では半分残さない", async () => {
    const fx = fixture();
    insertRecoveryLink(fx, { id: "recover-final", userId: fx.users.a.user, createdBy: fx.users.b.user });
    const jobId = insertDisbandJob(fx);
    fx.sqlite.exec(`CREATE TRIGGER fail_prefix_sweep_insert
      BEFORE INSERT ON merch_prefix_sweeps
      BEGIN SELECT RAISE(FAIL, 'forced sweep failure'); END`);
    await fx.runner.advance(jobId);
    expect(countRows(fx, "groups_groups", "id = ?", [fx.groupId])).toBe(1);
    expect(countRows(fx, "groups_members", "group_id = ?", [fx.groupId])).toBe(2);
    expect(countRows(fx, "groups_recovery_links", "group_id = ?", [fx.groupId])).toBe(1);
    expect(countRows(fx, "merch_prefix_sweeps")).toBe(0);
    expect(storedJob(fx, jobId)).toMatchObject({ step: "group", status: "running" });
    fx.sqlite.exec("DROP TRIGGER fail_prefix_sweep_insert");
    await fx.runner.advance(jobId);
    expect(storedJob(fx, jobId)).toBeNull();
    expect(countRows(fx, "groups_groups", "id = ?", [fx.groupId])).toBe(0);
    expect(countRows(fx, "merch_prefix_sweeps", "prefix = ? AND sweep_at = ?", [
      merchGroupObjectsPrefix(fx.groupId), start + erasureSweepDelayMilliseconds,
    ])).toBe(1);
  });

  it("GE-18: erasure_logを最初に入れ、重複しても1行で、書けなければ本体を消さない", async () => {
    const fx = fixture();
    fx.insertNormalAttendance(fx.id(), "b");
    const jobId = insertLeaveJob(fx);
    failStepAdvanceTrigger(fx);
    const first = await fx.runner.advance(jobId);
    expect(first.outcome).toBe("retry");
    expect(fx.sendSqlite.prepare("SELECT * FROM erasure_log").all()).toHaveLength(1);
    fx.sqlite.exec("DROP TRIGGER fail_erasure_step_advance");

    await runUntilGone(fx.runner, fx, jobId, 20);
    const rows = fx.sendSqlite.prepare("SELECT * FROM erasure_log").all() as Record<string, unknown>[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      job_id: jobId,
      accepted_at: start,
      group_id: fx.groupId,
      user_id: fx.users.b.user,
      joined_at: start + 1,
    });
    expect(Object.keys(rows[0]).sort()).toEqual(["accepted_at", "group_id", "job_id", "joined_at", "user_id"]);

    const blocked = fixture();
    const blockedAttendanceId = blocked.insertNormalAttendance(blocked.id(), "b");
    const blockedJobId = insertLeaveJob(blocked);
    blocked.sendSqlite.exec(`CREATE TRIGGER fail_erasure_log_insert
      BEFORE INSERT ON erasure_log
      BEGIN SELECT RAISE(FAIL, 'send log unavailable'); END`);
    const result = await blocked.runner.advance(blockedJobId);
    expect(result.outcome).toBe("retry");
    expect(storedJob(blocked, blockedJobId)).toMatchObject({ step: "attendance" });
    expect(countRows(blocked, "attendance_attendances", "id = ?", [blockedAttendanceId])).toBe(1);
  });

  it.each(["disband", "withdraw"] as const)("%sが先に終わって所属が消えたleaveは、予定を残して完了する", async (wideKind) => {
    const fx = fixture();
    const leavePrefix = `${leaveDraftPrefix(fx)}overlap/`;
    const leaveJobId = insertLeaveJob(fx, { draftsPrefixes: [leavePrefix] });
    fx.sqlite.exec(`CREATE TRIGGER stop_leave_midstep
      BEFORE UPDATE ON groups_erasure_jobs
      WHEN OLD.step = 'merch' AND NEW.step = 'catalog'
      BEGIN SELECT RAISE(FAIL, 'stop leave midstep'); END`);
    const stopped = await fx.runner.advance(leaveJobId);
    expect(stopped.outcome).toBe("retry");
    fx.sqlite.exec("DROP TRIGGER stop_leave_midstep");
    expect(storedJob(fx, leaveJobId)).toMatchObject({ step: "merch", status: "running" });
    const wideJobId = wideKind === "disband"
      ? insertDisbandJob(fx)
      : insertWithdrawJob(fx, { draftsPrefixes: [] });
    await runUntilGone(fx.runner, fx, wideJobId, 20);
    expect(storedJob(fx, leaveJobId)).toMatchObject({ step: "merch", status: "running" });

    const result = await fx.runner.advance(leaveJobId);
    expect(result).toMatchObject({ outcome: "completed", requeue: false });
    expect(storedJob(fx, leaveJobId)).toBeNull();
    expect(countRows(fx, "merch_prefix_sweeps", "prefix = ? AND sweep_at = ?", [
      leavePrefix,
      start + erasureSweepDelayMilliseconds,
    ])).toBe(1);
  });

  it("問い合わせ予算ぎりぎりの失敗でもlast_errorを書く", async () => {
    const fx = fixture({ queryLimit: 3 });
    const jobId = withdrawErasureJobId(fx.users.b.user);
    insertJob(fx, { id: jobId, kind: "withdraw", groupId: null, userId: null });

    const result = await fx.runner.advance(jobId);
    expect(result.outcome).toBe("retry");
    expect(storedJob(fx, jobId)).toMatchObject({ step: "attendance", last_error: "attendance:Error" });
  });

  it("objectsは空のprefixを予定へ移し、40個の後ろの画像まで進む", async () => {
    const fx = fixture();
    const prefixes = Array.from({ length: 41 }, (_, index) => `drafts:empty-${String(index).padStart(2, "0")}/`);
    fx.storage.seed(`${prefixes[40]}image`, 1);
    const jobId = insertWithdrawJob(fx, { draftsPrefixes: prefixes });

    await runUntilGone(fx.runner, fx, jobId, 12);
    expect(storedJob(fx, jobId)).toBeNull();
    expect(fx.storage.objects.size).toBe(0);
    expect(countRows(fx, "merch_prefix_sweeps")).toBe(41);
  });

  it("GE-26: disbandは未解決のrecovery attemptsを待ち、解消後に同じ段から進める", async () => {
    const fx = fixture();
    insertRecoveryLink(fx, {
      id: "recover-pending",
      userId: fx.users.a.user,
      createdBy: fx.users.b.user,
      attempts: JSON.stringify({ recovery: { status: "sent" } }),
    });
    const jobId = insertDisbandJob(fx);
    const result = await fx.runner.advance(jobId);
    expect(result).toMatchObject({ outcome: "wait", delaySeconds: 60 });
    expect(storedJob(fx, jobId)).toMatchObject({ attempts: 0, step: "group" });
    expect(countRows(fx, "groups_recovery_links", "id = 'recover-pending'")).toBe(1);
    fx.sqlite.prepare("UPDATE groups_recovery_links SET recovery_attempts = '{}' WHERE id = 'recover-pending'").run();
    await fx.runner.advance(jobId);
    expect(storedJob(fx, jobId)).toBeNull();
    expect(countRows(fx, "groups_groups", "id = ?", [fx.groupId])).toBe(0);
  });

  it("GE-26: withdrawは本人のrecoveryと初期設定のrecoveryを待つ", async () => {
    const fx = fixture();
    insertRecoveryLink(fx, {
      id: "recover-user",
      userId: fx.users.b.user,
      createdBy: fx.users.a.user,
      attempts: JSON.stringify({ recovery: { status: "sent" } }),
    });
    fx.sqlite.prepare("INSERT INTO groups_setup_state (id, owner_user_id, recovery_attempts) VALUES (1, ?, ?)")
      .run(fx.users.b.user, JSON.stringify({ setup: { status: "sent" } }));
    const jobId = insertWithdrawJob(fx, { step: "group" });
    expect(await fx.runner.advance(jobId)).toMatchObject({ outcome: "wait", delaySeconds: 60 });
    expect(countRows(fx, "groups_users", "id = ?", [fx.users.b.user])).toBe(1);
    fx.sqlite.prepare("UPDATE groups_recovery_links SET recovery_attempts = '{}' WHERE id = 'recover-user'").run();
    expect(await fx.runner.advance(jobId)).toMatchObject({ outcome: "wait", delaySeconds: 60 });
    fx.sqlite.prepare("UPDATE groups_setup_state SET recovery_attempts = '{}' WHERE id = 1").run();
    await fx.runner.advance(jobId);
    expect(storedJob(fx, jobId)).toBeNull();
    expect(countRows(fx, "groups_users", "id = ?", [fx.users.b.user])).toBe(0);
  });

  it("GE-27: disbandは招待・復旧・member・groupを同じ最後のbatchで消す", async () => {
    const fx = fixture();
    insertRecoveryLink(fx, { id: "recover-disband", userId: fx.users.a.user, createdBy: fx.users.b.user });
    fx.sqlite.prepare(`INSERT INTO groups_invite_links
      (id, group_id, created_by, token_hash, expires_at, max_uses, used_count) VALUES ('invite-disband', ?, ?, 'invite-hash', ?, 2, 0)`)
      .run(fx.groupId, fx.users.a.user, start + 60_000);
    const jobId = insertDisbandJob(fx);
    await fx.runner.advance(jobId);
    expect(countRows(fx, "groups_invite_links", "group_id = ?", [fx.groupId])).toBe(0);
    expect(countRows(fx, "groups_recovery_links", "group_id = ?", [fx.groupId])).toBe(0);
    expect(countRows(fx, "groups_members", "group_id = ?", [fx.groupId])).toBe(0);
    expect(countRows(fx, "groups_groups", "id = ?", [fx.groupId])).toBe(0);
    expect(storedJob(fx, jobId)).toBeNull();
  });

  it("GE-27: leaveは対象memberとその人宛てのrecoveryだけを消してgroupを残す", async () => {
    const fx = fixture();
    insertRecoveryLink(fx, { id: "recover-leave-target", userId: fx.users.b.user, createdBy: fx.users.a.user });
    insertRecoveryLink(fx, { id: "recover-leave-other", userId: fx.users.a.user, createdBy: fx.users.b.user });
    const jobId = insertLeaveJob(fx, { step: "group" });
    await fx.runner.advance(jobId);
    expect(countRows(fx, "groups_recovery_links", "id = 'recover-leave-target'")).toBe(0);
    expect(countRows(fx, "groups_recovery_links", "id = 'recover-leave-other'")).toBe(1);
    expect(countRows(fx, "groups_members", "group_id = ? AND user_id = ?", [fx.groupId, fx.users.b.user])).toBe(0);
    expect(countRows(fx, "groups_members", "group_id = ? AND user_id = ?", [fx.groupId, fx.users.a.user])).toBe(1);
    expect(countRows(fx, "groups_groups", "id = ?", [fx.groupId])).toBe(1);
  });

  it("GE-27: withdrawは往復のrecovery、member、auth_user、session、groups_usersを消す", async () => {
    const fx = fixture();
    insertRecoveryLink(fx, { id: "recover-withdraw-in", userId: fx.users.b.user, createdBy: fx.users.a.user });
    insertRecoveryLink(fx, { id: "recover-withdraw-out", userId: fx.users.a.user, createdBy: fx.users.b.user });
    const jobId = insertWithdrawJob(fx, { step: "group" });
    await fx.runner.advance(jobId);
    expect(countRows(fx, "groups_recovery_links", "id IN ('recover-withdraw-in', 'recover-withdraw-out')")).toBe(0);
    expect(countRows(fx, "groups_members", "user_id = ?", [fx.users.b.user])).toBe(0);
    expect(countRows(fx, "auth_user", "id = ?", [fx.users.b.auth])).toBe(0);
    expect(countRows(fx, "auth_session", "userId = ?", [fx.users.b.auth])).toBe(0);
    expect(countRows(fx, "groups_users", "id = ?", [fx.users.b.user])).toBe(0);
    expect(countRows(fx, "groups_users", "id = ?", [fx.users.a.user])).toBe(1);
    expect(storedJob(fx, jobId)).toBeNull();
  });
});
