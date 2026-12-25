import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runErasureQueueMessage } from "../queues/erasure.ts";
import { erasureRunner } from "../src/erasure.ts";
import { disbandErasureJobId } from "../src/erasure-types.ts";
import type { ErasureJobId } from "../src/erasure-types.ts";
import type { GroupDatabase } from "../src/contexts/group/index.ts";
import { merchGroupObjectsPrefix } from "../src/contexts/merch/index.ts";
import type { MerchStorage } from "../src/contexts/merch/index.ts";
import {
  insertArtist,
  insertAttendance,
  insertAttendanceRecord,
  insertCompanion,
  insertConcert,
  insertGroup,
  insertMember,
  insertUser,
  insertVenue,
  sqliteDatabase,
  start,
} from "./contexts/attendance/write-test-utils.ts";

type StoredJob = {
  step: string;
  status: string;
  attempts: number;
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
  const encoder = new TextEncoder();
  const storage: MerchStorage = {
    async put(key, value) {
      if (typeof value === "string") objects.set(key, encoder.encode(value));
      else if (value instanceof Uint8Array) objects.set(key, new Uint8Array(value));
      else throw new Error("unsupported performance storage value");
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
      for (const key of Array.isArray(keys) ? keys : [keys]) objects.delete(key);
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
    seed(key: string, count: number) {
      for (let index = 0; index < count; index += 1) objects.set(`${key}${String(index).padStart(4, "0")}`, encoder.encode("image"));
    },
  };
}

function createPerformanceFixture() {
  const sqlite = new DatabaseSync(":memory:");
  applyMigrations(sqlite, "db/migrations");
  const db = sqliteDatabase(sqlite);
  const sendSqlite = new DatabaseSync(":memory:");
  applyMigrations(sendSqlite, "db/migrations/send-log");
  const memoryStorage = createMemoryStorage();
  let idClock = 0;
  const id = () => {
    idClock += 1;
    return `performance-${idClock}`;
  };
  const userIds = [
    "performance-user-0", "performance-user-1", "performance-user-2", "performance-user-3", "performance-user-4",
    "performance-user-5", "performance-user-6", "performance-user-7", "performance-user-8", "performance-user-9",
  ] as const;
  for (const [index, userId] of userIds.entries()) {
    insertUser(sqlite, {
      id: userId,
      authUserId: `performance-auth-${index}`,
      displayName: `Performance ${index}`,
      createdAt: start,
    });
  }
  const groupId = "performance-group-main";
  insertGroup(sqlite, { id: groupId, name: "Performance main", ownerUserId: userIds[0], createdAt: start });
  insertGroup(sqlite, { id: "performance-group-second", name: "Performance second", ownerUserId: userIds[1], createdAt: start });
  insertGroup(sqlite, { id: "performance-group-third", name: "Performance third", ownerUserId: userIds[2], createdAt: start });
  for (const [index, userId] of userIds.entries()) {
    insertMember(sqlite, { groupId, userId, joinedAt: start + index });
  }
  insertMember(sqlite, { groupId: "performance-group-second", userId: userIds[1], joinedAt: start });
  insertMember(sqlite, { groupId: "performance-group-third", userId: userIds[2], joinedAt: start });

  const concertDates = [
    "2026-12-20", "2026-12-21", "2026-12-22",
    "2027-01-10", "2027-01-11", "2027-01-12",
  ] as const;
  const concertIds: string[] = [];
  for (const [concertIndex, date] of concertDates.entries()) {
    const venueId = `performance-venue-${concertIndex}`;
    const artistId = `performance-artist-${concertIndex}`;
    const concertId = `performance-concert-${concertIndex}`;
    concertIds.push(concertId);
    insertVenue(sqlite, { id: venueId, groupId, name: `Performance venue ${concertIndex}` });
    insertArtist(sqlite, {
      id: artistId,
      groupId,
      name: `Performance artist ${concertIndex}`,
      nameKey: `performanceartist${concertIndex}`,
    });
    insertConcert(sqlite, {
      id: concertId,
      groupId,
      venueId,
      title: `Performance concert ${concertIndex}`,
      date,
    });
    sqlite.prepare("INSERT INTO catalog_concert_artists (concert_id, artist_id, position) VALUES (?, ?, 1)")
      .run(concertId, artistId);
    sqlite.prepare("INSERT INTO catalog_setlists (concert_id, version, updated_by, updated_at) VALUES (?, 1, ?, ?)")
      .run(concertId, userIds[0], start);
    for (let itemIndex = 1; itemIndex <= 5; itemIndex += 1) {
      sqlite.prepare(`INSERT INTO catalog_setlist_items (id, concert_id, position, title, artist_id, note)
        VALUES (?, ?, ?, ?, ?, NULL)`)
        .run(`performance-setlist-item-${concertIndex}-${itemIndex}`, concertId, itemIndex, `Song ${itemIndex}`, artistId);
    }
    for (const [userIndex, userId] of userIds.entries()) {
      sqlite.prepare(`INSERT INTO catalog_concert_change_notices (concert_id, user_id, group_id, changed, changed_at)
        VALUES (?, ?, ?, 1, ?)`)
        .run(concertId, userId, groupId, start);
      const attendanceId = `performance-attendance-${concertIndex}-${userIndex}`;
      insertAttendance(sqlite, { id: attendanceId, userId, groupId, concertId, createdAt: start });
      insertAttendanceRecord(sqlite, { attendanceId, recordedAt: start });
      insertCompanion(sqlite, { id: `${attendanceId}-companion-0`, attendanceId, name: "Companion 0" });
      insertCompanion(sqlite, { id: `${attendanceId}-companion-1`, attendanceId, name: "Companion 1" });
    }
  }

  for (let index = 0; index < 20; index += 1) {
    sqlite.prepare(`INSERT INTO catalog_drafts (id, group_id, created_by, source, payload, created_at)
      VALUES (?, ?, ?, 'manual', '{}', ?)`)
      .run(`performance-catalog-draft-${index}`, groupId, userIds[index % userIds.length], start);
  }

  const applicationIds: string[] = [];
  for (let concertIndex = 0; concertIndex < 3; concertIndex += 1) {
    for (const [userIndex, userId] of userIds.entries()) {
      const applicationId = `performance-application-${concertIndex}-${userIndex}`;
      applicationIds.push(applicationId);
      sqlite.prepare(`INSERT INTO ticket_ticket_applications
        (id, group_id, concert_id, applicant_user_id, sale_name, quantity, pickup_method, status,
          result_announced_at, payment_deadline, pickup_starts_at, seat_or_entry_number, created_at, updated_at)
        VALUES (?, ?, ?, ?, NULL, 2, 'smart', ?, ?, ?, ?, NULL, ?, ?)`)
        .run(
          applicationId,
          groupId,
          concertIds[concertIndex],
          userId,
          userIndex % 3 === 0 ? "applied" : userIndex % 3 === 1 ? "won" : "paid",
          start + 10_000,
          start + 20_000,
          start + 30_000,
          start,
          start,
        );
      for (let seq = 1; seq <= 2; seq += 1) {
        sqlite.prepare(`INSERT INTO ticket_distributions (ticket_application_id, seq, user_id, guest_name, distributed_at)
          VALUES (?, ?, ?, NULL, ?)`)
          .run(applicationId, seq, userIds[(userIndex + seq) % userIds.length], start);
      }
      for (const kind of ["result", "payment:eve"]) {
        sqlite.prepare(`INSERT INTO notification_reminders
          (id, user_id, dedupe_key, send_at, attempts, retry_at, recover_until, title, body, url, status, claimed_at, sent_at)
          VALUES (?, ?, ?, ?, 0, NULL, ?, 'Reminder', 'Reminder body', NULL, 'scheduled', NULL, NULL)`)
          .run(
            `performance-reminder-${applicationId}-${kind}`,
            userId,
            `ticket:${applicationId}:${kind}`,
            start + 40_000,
            start + 50_000,
          );
      }
    }
  }

  for (let concertIndex = 0; concertIndex < concertIds.length; concertIndex += 1) {
    const listId = `performance-merch-list-${concertIndex}`;
    sqlite.prepare("INSERT INTO merch_lists (id, group_id, concert_id) VALUES (?, ?, ?)")
      .run(listId, groupId, concertIds[concertIndex]);
    for (let itemIndex = 0; itemIndex < 5; itemIndex += 1) {
      const itemId = `performance-merch-item-${concertIndex}-${itemIndex}`;
      sqlite.prepare(`INSERT INTO merch_items (id, group_id, tour_id, concert_id, name, price, image_key, position)
        VALUES (?, ?, NULL, ?, ?, 100, ?, ?)`)
        .run(
          itemId,
          groupId,
          concertIds[concertIndex],
          `Performance item ${concertIndex}-${itemIndex}`,
          `${merchGroupObjectsPrefix(groupId)}items/${itemIndex}`,
          itemIndex + 1,
        );
      sqlite.prepare(`INSERT INTO merch_requests (id, merch_list_id, merch_item_id, requested_by, quantity)
        VALUES (?, ?, ?, ?, 1)`)
        .run(
          `performance-merch-request-${concertIndex}-${itemIndex}`,
          listId,
          itemId,
          userIds[(concertIndex + itemIndex) % userIds.length],
        );
      sqlite.prepare(`INSERT INTO merch_buyers (merch_list_id, merch_item_id, user_id, purchase_status)
        VALUES (?, ?, ?, NULL)`)
        .run(listId, itemId, userIds[(concertIndex + itemIndex + 1) % userIds.length]);
    }
  }
  for (let index = 0; index < 20; index += 1) {
    sqlite.prepare(`INSERT INTO merch_drafts (id, group_id, created_by, source, payload, created_at)
      VALUES (?, ?, ?, 'manual', ?, ?)`)
      .run(
        `performance-merch-draft-${index}`,
        groupId,
        userIds[index % userIds.length],
        JSON.stringify({ imageKey: `${merchGroupObjectsPrefix(groupId)}drafts/${index}` }),
        start,
      );
  }
  for (let index = 0; index < 10; index += 1) {
    sqlite.prepare(`INSERT INTO merch_image_confirmations (object_key, group_id, user_id, joined_at, started_at)
      VALUES (?, ?, ?, ?, ?)`)
      .run(
        `${merchGroupObjectsPrefix(groupId)}confirmations/${index}`,
        groupId,
        userIds[index],
        start,
        start,
      );
  }

  memoryStorage.seed(`${merchGroupObjectsPrefix(groupId)}items/`, 600);
  const jobId = disbandErasureJobId(groupId);
  sqlite.prepare(`INSERT INTO groups_erasure_jobs
    (id, kind, group_id, user_id, drafts_prefixes, step, status, attempts, last_error, created_at, updated_at, queued_at)
    VALUES (?, 'disband', ?, NULL, NULL, 'attendance', 'running', 0, NULL, ?, ?, ?)`)
    .run(jobId, groupId, start, start, start);
  const fixture = {
    sqlite,
    db,
    sendSqlite,
    storage: memoryStorage,
    groupId,
    jobId,
    users: { a: { user: userIds[0] }, b: { user: userIds[1] } },
    counts: {
      users: userIds.length,
      groups: 3,
      objects: 600,
      attendances: 60,
      companions: 120,
      ticketApplications: applicationIds.length,
      ticketDistributions: applicationIds.length * 2,
      merchItems: 30,
      merchRequests: 30,
      merchDrafts: 20,
      catalogDrafts: 20,
      changeNotices: 60,
      concerts: concertIds.length,
      setlistItems: 30,
      reminders: applicationIds.length * 2,
      pastAttendances: 30,
    },
    id,
    close() {
      sqlite.close();
      sendSqlite.close();
    },
  };
  return fixture;
}

type PerformanceFixture = ReturnType<typeof createPerformanceFixture>;
const fixtures: PerformanceFixture[] = [];

function fixture() {
  const created = createPerformanceFixture();
  fixtures.push(created);
  return created;
}

afterEach(() => {
  while (fixtures.length > 0) fixtures.pop()?.close();
  vi.restoreAllMocks();
});

function recordingQueue() {
  const sends: { jobId: ErasureJobId; options: { delaySeconds?: number } | null }[] = [];
  return {
    sends,
    queue: {
      async send(message: { jobId: ErasureJobId }, options?: { delaySeconds?: number }) {
        sends.push({ jobId: message.jobId, options: options ?? null });
      },
    },
  };
}

function queueDependencies(fx: PerformanceFixture, queue: ReturnType<typeof recordingQueue>["queue"]) {
  return {
    db: fx.db,
    sendLogDb: sqliteDatabase(fx.sendSqlite),
    storage: fx.storage.storage,
    queue,
    now: () => start + 1,
  };
}

function storedJob(fx: PerformanceFixture): StoredJob {
  return fx.sqlite.prepare("SELECT step, status, attempts, queued_at FROM groups_erasure_jobs WHERE id = ?")
    .get(fx.jobId) as StoredJob;
}

function countRows(fx: PerformanceFixture, sql: string, ...values: (string | number | null)[]): number {
  const row = fx.sqlite.prepare(sql).get(...values) as { count: number } | undefined;
  return Number(row?.count ?? 0);
}

function expectHeavyFixtureSeeded(fx: PerformanceFixture) {
  expect(countRows(fx, "SELECT count(*) AS count FROM groups_users")).toBe(fx.counts.users);
  expect(countRows(fx, "SELECT count(*) AS count FROM groups_groups")).toBe(fx.counts.groups);
  expect(countRows(fx, "SELECT count(*) AS count FROM attendance_attendances")).toBe(fx.counts.attendances);
  expect(countRows(fx, "SELECT count(*) AS count FROM attendance_companions")).toBe(fx.counts.companions);
  expect(countRows(fx, "SELECT count(*) AS count FROM ticket_ticket_applications")).toBe(fx.counts.ticketApplications);
  expect(countRows(fx, "SELECT count(*) AS count FROM ticket_distributions")).toBe(fx.counts.ticketDistributions);
  expect(countRows(fx, "SELECT count(*) AS count FROM merch_items")).toBe(fx.counts.merchItems);
  expect(countRows(fx, "SELECT count(*) AS count FROM catalog_setlist_items")).toBe(fx.counts.setlistItems);
  expect(countRows(fx, "SELECT count(*) AS count FROM notification_reminders")).toBe(fx.counts.reminders);
  expect(fx.storage.objects.size).toBe(fx.counts.objects);
}

function expectHeavyFixtureAdvanced(fx: PerformanceFixture) {
  expect(countRows(fx, "SELECT count(*) AS count FROM attendance_attendances")).toBe(fx.counts.pastAttendances);
  expect(countRows(fx, "SELECT count(*) AS count FROM attendance_concert_snapshots")).toBe(fx.counts.pastAttendances);
  expect(countRows(fx, "SELECT count(*) AS count FROM attendance_companions")).toBe(0);
  expect(countRows(fx, "SELECT count(*) AS count FROM ticket_ticket_applications")).toBe(0);
  expect(countRows(fx, "SELECT count(*) AS count FROM ticket_distributions")).toBe(0);
  expect(countRows(fx, "SELECT count(*) AS count FROM merch_items")).toBe(0);
  expect(countRows(fx, "SELECT count(*) AS count FROM merch_requests")).toBe(0);
  expect(countRows(fx, "SELECT count(*) AS count FROM merch_drafts")).toBe(0);
  expect(countRows(fx, "SELECT count(*) AS count FROM catalog_concerts")).toBe(0);
  expect(countRows(fx, "SELECT count(*) AS count FROM catalog_setlist_items")).toBe(0);
  expect(countRows(fx, "SELECT count(*) AS count FROM catalog_drafts")).toBe(0);
  expect(countRows(fx, "SELECT count(*) AS count FROM catalog_concert_change_notices")).toBe(0);
  expect(countRows(fx, "SELECT count(*) AS count FROM notification_reminders WHERE status = 'canceled'"))
    .toBe(fx.counts.reminders);
}

function insertEmptyGroupDisbandJob(fx: PerformanceFixture): ErasureJobId {
  const groupId = fx.id();
  insertGroup(fx.sqlite, { id: groupId, name: "Terminal", ownerUserId: fx.users.a.user, createdAt: start });
  insertMember(fx.sqlite, { groupId, userId: fx.users.a.user, joinedAt: start });
  const jobId = disbandErasureJobId(groupId);
  fx.sqlite.prepare(`INSERT INTO groups_erasure_jobs
    (id, kind, group_id, user_id, drafts_prefixes, step, status, attempts, last_error, created_at, updated_at, queued_at)
    VALUES (?, 'disband', ?, NULL, NULL, 'group', 'running', 0, NULL, ?, ?, ?)`)
    .run(jobId, groupId, start, start, start);
  return jobId;
}

async function measure<T>(run: () => Promise<T>): Promise<{ result: T; elapsedMs: number; cpuMs: number }> {
  const started = performance.now();
  const startedCpu = process.cpuUsage();
  const result = await run();
  const cpu = process.cpuUsage(startedCpu);
  return { result, elapsedMs: performance.now() - started, cpuMs: (cpu.user + cpu.system) / 1_000 };
}

describe("GE-25: 受け手の処理時間", () => {
  it("10人・600画像・複数グループのfixtureでrunnerと受け手1回を計測する", async () => {
    const runnerFixture = fixture();
    expectHeavyFixtureSeeded(runnerFixture);
    const runner = erasureRunner({
      db: runnerFixture.db,
      sendLogDb: sqliteDatabase(runnerFixture.sendSqlite),
      storage: runnerFixture.storage.storage,
      now: () => start,
    });
    const runnerMeasurement = await measure(() => runner.advance(runnerFixture.jobId));
    expect(runnerMeasurement.result).toMatchObject({ outcome: "continue", step: "objects", requeue: true });
    expect(runnerMeasurement.result.queries).toBeLessThanOrEqual(40);
    expect(runnerFixture.storage.objects.size).toBe(500);
    expectHeavyFixtureAdvanced(runnerFixture);

    const queueFixture = fixture();
    expectHeavyFixtureSeeded(queueFixture);
    const producer = recordingQueue();
    const queueMeasurement = await measure(() => runErasureQueueMessage(
      queueFixture.jobId,
      queueDependencies(queueFixture, producer.queue),
    ));
    expect(queueMeasurement.result).toMatchObject({ action: "ack", outcome: "continue", requeued: true });
    expect(queueMeasurement.result.queries).toBeLessThanOrEqual(41);
    expect(producer.sends).toHaveLength(1);
    expect(producer.sends[0]?.options).toBeNull();
    expect(storedJob(queueFixture)).toMatchObject({ step: "objects", status: "running", attempts: 0, queued_at: start + 1 });
    expect(queueFixture.storage.objects.size).toBe(500);
    expectHeavyFixtureAdvanced(queueFixture);

    console.info(
      `GE-25 measurement runner queries=${runnerMeasurement.result.queries} elapsedMs=${runnerMeasurement.elapsedMs.toFixed(2)} ` +
        `cpuMs=${runnerMeasurement.cpuMs.toFixed(2)}; consumer queries=${queueMeasurement.result.queries} ` +
        `elapsedMs=${queueMeasurement.elapsedMs.toFixed(2)} cpuMs=${queueMeasurement.cpuMs.toFixed(2)}`,
    );
  });

  it("waitは60秒後に送り直し、retryではメッセージだけをやり直す", async () => {
    const waitingFixture = fixture();
    waitingFixture.sqlite.prepare("UPDATE groups_erasure_jobs SET step = 'group', attempts = 2 WHERE id = ?")
      .run(waitingFixture.jobId);
    waitingFixture.sqlite.prepare(`INSERT INTO groups_recovery_links
      (id, user_id, group_id, created_by, token_hash, expires_at, recovery_attempts, created_at)
      VALUES (?, ?, ?, ?, 'performance-recovery-hash', ?, '{"pending":1}', ?)`)
      .run(
        waitingFixture.id(),
        waitingFixture.users.b.user,
        waitingFixture.groupId,
        waitingFixture.users.a.user,
        start + 60_000,
        start,
      );
    const waitingProducer = recordingQueue();
    const waiting = await runErasureQueueMessage(
      waitingFixture.jobId,
      queueDependencies(waitingFixture, waitingProducer.queue),
    );
    expect(waiting).toMatchObject({ action: "ack", outcome: "wait", requeued: true });
    expect(waitingProducer.sends).toHaveLength(1);
    expect(waitingProducer.sends[0]?.options).toEqual({ delaySeconds: 60 });

    const retryFixture = fixture();
    retryFixture.sqlite.prepare("UPDATE groups_erasure_jobs SET drafts_prefixes = '[' WHERE id = ?")
      .run(retryFixture.jobId);
    const retryProducer = recordingQueue();
    const retry = await runErasureQueueMessage(
      retryFixture.jobId,
      queueDependencies(retryFixture, retryProducer.queue),
    );
    expect(retry).toMatchObject({ action: "retry", outcome: "retry", requeued: false });
    expect(retryProducer.sends).toHaveLength(0);
  });

  it.each([
    {
      outcome: "completed",
      prepare(fx: PerformanceFixture) {
        return insertEmptyGroupDisbandJob(fx);
      },
    },
    {
      outcome: "failed",
      prepare(fx: PerformanceFixture) {
        fx.sqlite.prepare("UPDATE groups_erasure_jobs SET status = 'failed' WHERE id = ?").run(fx.jobId);
        return fx.jobId;
      },
    },
    {
      outcome: "missing",
      prepare(fx: PerformanceFixture) {
        return disbandErasureJobId(fx.id());
      },
    },
  ] as const)("$outcomeでは送り直さずackする", async ({ outcome, prepare }) => {
    const terminalFixture = fixture();
    const jobId = prepare(terminalFixture);
    const producer = recordingQueue();
    const result = await runErasureQueueMessage(jobId, queueDependencies(terminalFixture, producer.queue));
    expect(result).toMatchObject({ action: "ack", outcome, requeued: false });
    expect(producer.sends).toHaveLength(0);
  });

  it("重なった配信でactiveになった側は送り直さずackする", async () => {
    const duplicateFixture = fixture();
    const producers = [recordingQueue(), recordingQueue()];
    const results = await Promise.all(producers.map((producer) => runErasureQueueMessage(
      duplicateFixture.jobId,
      queueDependencies(duplicateFixture, producer.queue),
    )));
    expect(results.filter((result) => result.outcome === "active")).toHaveLength(1);
    expect(results.filter((result) => result.outcome === "continue")).toHaveLength(1);
    const activeIndex = results.findIndex((result) => result.outcome === "active");
    const continueIndex = 1 - activeIndex;
    expect(results[activeIndex]).toMatchObject({ action: "ack", requeued: false });
    expect(producers[activeIndex]?.sends).toHaveLength(0);
    expect(results[continueIndex]).toMatchObject({ action: "ack", requeued: true });
    expect(producers[continueIndex]?.sends).toHaveLength(1);
  });

  it("送り直しに失敗したときはqueued_atを進めず、終わったジョブはackする", async () => {
    const failureFixture = fixture();
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    const failingQueue = {
      async send(_message: { jobId: ErasureJobId }): Promise<never> {
        throw new Error("queue send failed");
      },
    };
    const failedSend = await runErasureQueueMessage(failureFixture.jobId, {
      db: failureFixture.db,
      sendLogDb: sqliteDatabase(failureFixture.sendSqlite),
      storage: failureFixture.storage.storage,
      queue: failingQueue,
      now: () => start + 1,
    });
    expect(failedSend).toMatchObject({ action: "retry", outcome: "continue", requeued: false });
    expect(storedJob(failureFixture).queued_at).toBe(start);
    expect(errorLog).toHaveBeenCalledWith("erasure_queue_requeue_failed");

    const missingProducer = recordingQueue();
    const missing = await runErasureQueueMessage(
      disbandErasureJobId(failureFixture.id()),
      queueDependencies(failureFixture, missingProducer.queue),
    );
    expect(missing).toMatchObject({ action: "ack", outcome: "missing", requeued: false });
    expect(missingProducer.sends).toHaveLength(0);
  });

});
