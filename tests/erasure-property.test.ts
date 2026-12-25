import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { erasureRunner } from "../src/erasure.ts";
import {
  disbandErasureJobId,
  leaveErasureJobId,
  withdrawErasureJobId,
} from "../src/erasure-types.ts";
import type { ErasureJobId, ErasureKind, ErasureStep } from "../src/erasure-types.ts";
import {
  merchDraftObjectKey,
  merchDraftObjectsPrefix,
  merchGroupObjectsPrefix,
  merchItemObjectKey,
} from "../src/contexts/merch/index.ts";
import type { MerchStorage } from "../src/contexts/merch/index.ts";
import {
  createAttendanceFixture,
  insertAttendanceRecord,
  insertCompanion,
  insertConcert,
  sqliteDatabase,
  start,
} from "./contexts/attendance/write-test-utils.ts";
import {
  insertMerchBuyer,
  insertMerchDraft,
  insertMerchImageConfirmation,
  insertMerchItem,
  insertMerchList,
  insertMerchRequest,
} from "./contexts/merch/write-test-utils.ts";

type GeneratedCase = {
  kind: ErasureKind;
  step: ErasureStep;
  objectCount: number;
  concerts: number;
  ticketApplications: number;
  merchDrafts: number;
  catalogDrafts: number;
  reminders: number;
};

const joinedAt = start + 1;
const encoder = new TextEncoder();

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
  let listFailures = 0;
  const storage: MerchStorage = {
    async put(key, value) {
      objects.set(key, typeof value === "string" ? encoder.encode(value) : new Uint8Array(value as Uint8Array));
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
      if (listFailures > 0) {
        listFailures -= 1;
        throw new Error("property list failure");
      }
      const keys = [...objects.keys()].filter((key) => key.startsWith(options?.prefix ?? "")).sort();
      const startIndex = options?.cursor === undefined ? 0 : Number(options.cursor);
      const limit = options?.limit ?? 1_000;
      const selected = keys.slice(startIndex, startIndex + limit);
      const end = startIndex + selected.length;
      return {
        objects: selected.map((key) => ({ key })),
        truncated: end < keys.length,
        ...(end < keys.length ? { cursor: String(end) } : {}),
      };
    },
  };
  return {
    storage,
    objects,
    put(key: string) { objects.set(key, encoder.encode("image")); },
    failNextList() { listFailures += 1; },
  };
}

type PropertyFixture = ReturnType<typeof createPropertyFixture>;

function createPropertyFixture(input: GeneratedCase) {
  let randomClock = 0;
  const random = vi.spyOn(crypto, "getRandomValues").mockImplementation(<T extends ArrayBufferView>(array: T) => {
    const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
    for (let index = 0; index < bytes.length; index += 1) {
      randomClock += 1;
      bytes[index] = (randomClock * 31 + index * 17) % 256;
    }
    return array;
  });
  try {
    const base = createAttendanceFixture();
    const sendSqlite = new DatabaseSync(":memory:");
    applyMigrations(sendSqlite, "db/migrations/send-log");
    const memory = createMemoryStorage();
    const runner = erasureRunner({
      db: base.db,
      sendLogDb: sqliteDatabase(sendSqlite),
      storage: memory.storage,
      now: () => start,
    });
    const fixture = {
      ...base,
      sendSqlite,
      memory,
      runner,
      close() {
        base.close();
        sendSqlite.close();
      },
    };
    seedRichData(fixture, input);
    return fixture;
  } finally {
    random.mockRestore();
  }
}

function seedRichData(fx: PropertyFixture, input: GeneratedCase) {
  const userB = fx.users.b.user;
  const userA = fx.users.a.user;
  const draftPrefix = merchDraftObjectsPrefix(fx.groupId, userB, joinedAt);
  const concertIds = [fx.concertId];

  for (let index = 0; index < input.concerts; index += 1) {
    const concertId = fx.id();
    insertConcert(fx.sqlite, {
      id: concertId,
      groupId: fx.groupId,
      venueId: index % 2 === 0 ? fx.venueId : fx.secondVenueId,
      title: `Property Live ${index}`,
      date: `2027-01-${String(11 + index).padStart(2, "0")}`,
    });
    fx.sqlite.prepare("INSERT INTO catalog_concert_artists (concert_id, artist_id, position) VALUES (?, ?, 1)")
      .run(concertId, index % 2 === 0 ? fx.artistId : fx.secondArtistId);
    concertIds.push(concertId);
  }

  concertIds.forEach((concertId, index) => {
    const attendanceId = fx.insertNormalAttendance(fx.id(), "b", concertId, fx.groupId);
    insertAttendanceRecord(fx.sqlite, { attendanceId, seat: `seat-${index}`, recordedAt: start });
    insertCompanion(fx.sqlite, { id: fx.id(), attendanceId, userId: userB });
  });
  fx.insertSnapshotAttendance(fx.id(), "b");

  fx.sqlite.prepare("INSERT INTO catalog_setlists (concert_id, version, updated_by, updated_at) VALUES (?, 1, ?, ?)")
    .run(fx.concertId, userB, start);
  fx.sqlite.prepare("INSERT INTO catalog_setlist_items (id, concert_id, position, title, artist_id, note) VALUES (?, ?, 1, 'Song', ?, NULL)")
    .run(fx.id(), fx.concertId, fx.artistId);
  fx.sqlite.prepare("INSERT INTO catalog_concert_change_notices (concert_id, user_id, group_id, changed, changed_at) VALUES (?, ?, ?, 1, ?)")
    .run(fx.concertId, userB, fx.groupId, start);
  for (let index = 0; index < input.catalogDrafts; index += 1) {
    fx.sqlite.prepare("INSERT INTO catalog_drafts (id, group_id, created_by, source, payload, created_at) VALUES (?, ?, ?, 'manual', '{}', ?)")
      .run(fx.id(), fx.groupId, userB, start);
  }

  const applicationIds: string[] = [];
  for (let index = 0; index < input.ticketApplications + 1; index += 1) {
    const applicationId = fx.id();
    applicationIds.push(applicationId);
    fx.sqlite.prepare(`INSERT INTO ticket_ticket_applications
      (id, group_id, concert_id, applicant_user_id, sale_name, quantity, pickup_method, status, result_announced_at,
       payment_deadline, pickup_starts_at, seat_or_entry_number, created_at, updated_at)
      VALUES (?, ?, ?, ?, NULL, 2, 'smart', 'paid', NULL, NULL, ?, NULL, ?, ?)`)
      .run(applicationId, fx.groupId, concertIds[index % concertIds.length], userB, start + 60_000, start, start);
    fx.sqlite.prepare("INSERT INTO ticket_distributions (ticket_application_id, seq, user_id, guest_name, distributed_at) VALUES (?, 1, ?, NULL, ?)")
      .run(applicationId, userB, start);
  }
  const otherApplicationId = fx.id();
  fx.sqlite.prepare(`INSERT INTO ticket_ticket_applications
    (id, group_id, concert_id, applicant_user_id, sale_name, quantity, pickup_method, status, result_announced_at,
     payment_deadline, pickup_starts_at, seat_or_entry_number, created_at, updated_at)
    VALUES (?, ?, ?, ?, NULL, 1, 'smart', 'paid', NULL, NULL, ?, NULL, ?, ?)`)
    .run(otherApplicationId, fx.groupId, fx.concertId, userA, start + 60_000, start, start);
  fx.sqlite.prepare("INSERT INTO ticket_distributions (ticket_application_id, seq, user_id, guest_name, distributed_at) VALUES (?, 1, ?, NULL, ?)")
    .run(otherApplicationId, userB, start);

  const pushSubscriptionId = fx.id();
  fx.sqlite.prepare(`INSERT INTO notification_push_subscriptions
    (id, user_id, endpoint, p256dh, auth, label, created_at, last_failed_at, expires_at)
    VALUES (?, ?, ?, 'p256dh', 'auth', 'phone', ?, NULL, NULL)`)
    .run(pushSubscriptionId, userB, `https://push.example.invalid/${pushSubscriptionId}`, start);
  const ticketReminderId = fx.id();
  fx.sqlite.prepare(`INSERT INTO notification_reminders
    (id, user_id, dedupe_key, send_at, attempts, retry_at, recover_until, title, body, url, status, claimed_at, sent_at)
    VALUES (?, ?, ?, ?, 0, NULL, ?, 'title', 'body', NULL, 'scheduled', NULL, NULL)`)
    .run(ticketReminderId, userB, `ticket:${applicationIds[0]}:result`, start, start + 60_000);
  fx.sqlite.prepare("INSERT INTO notification_reminder_deliveries (reminder_id, push_subscription_id, attempt_no, status, attempted_at) VALUES (?, ?, 1, 'sent', ?)")
    .run(ticketReminderId, pushSubscriptionId, start);
  for (let index = 0; index < input.reminders; index += 1) {
    fx.sqlite.prepare(`INSERT INTO notification_reminders
      (id, user_id, dedupe_key, send_at, attempts, retry_at, recover_until, title, body, url, status, claimed_at, sent_at)
      VALUES (?, ?, ?, ?, 0, NULL, ?, 'title', 'body', NULL, 'scheduled', NULL, NULL)`)
      .run(fx.id(), userB, `standalone:${index}`, start, start + 60_000);
  }

  const itemId = fx.id();
  const itemImageKey = merchItemObjectKey(fx.groupId, itemId, "upload-item");
  insertMerchItem(fx.sqlite, {
    id: itemId,
    groupId: fx.groupId,
    concertId: fx.concertId,
    name: "T-shirt",
    price: 3_000,
    imageKey: itemImageKey,
    position: 1,
  });
  const merchListId = fx.id();
  insertMerchList(fx.sqlite, { id: merchListId, groupId: fx.groupId, concertId: fx.concertId });
  insertMerchBuyer(fx.sqlite, { merchListId, merchItemId: itemId, userId: userB, purchaseStatus: "bought" });
  insertMerchRequest(fx.sqlite, { id: fx.id(), merchListId, merchItemId: itemId, requestedBy: userB, quantity: 1 });
  fx.memory.put(itemImageKey);

  for (let index = 0; index < input.merchDrafts + 1; index += 1) {
    const draftId = fx.id();
    const imageKey = merchDraftObjectKey(fx.groupId, userB, joinedAt, draftId, `upload-${index}`);
    insertMerchDraft(fx.sqlite, {
      id: draftId,
      groupId: fx.groupId,
      createdBy: userB,
      payload: {
        name: `Draft ${index}`,
        price: null,
        owner: { kind: "concert", id: fx.concertId },
        imageKey,
      },
      createdAt: start,
    });
    fx.memory.put(imageKey);
  }
  const confirmationKey = `${draftPrefix}confirmation`;
  insertMerchImageConfirmation(fx.sqlite, { objectKey: confirmationKey, groupId: fx.groupId, userId: userB, joinedAt, startedAt: start });
  fx.memory.put(confirmationKey);
  fx.memory.put(`${merchDraftObjectsPrefix(fx.groupId, userA, start)}other-user-draft`);
  fx.memory.put(`${merchGroupObjectsPrefix(fx.otherGroupId)}other-group-object`);
  for (let index = 0; index < input.objectCount; index += 1) {
    const prefix = input.kind === "disband" ? merchGroupObjectsPrefix(fx.groupId) : draftPrefix;
    fx.memory.put(`${prefix}extra/${String(index).padStart(3, "0")}`);
  }
}

function insertJob(fx: PropertyFixture, kind: ErasureKind): ErasureJobId {
  const userB = fx.users.b.user;
  const draftPrefix = merchDraftObjectsPrefix(fx.groupId, userB, joinedAt);
  const job = kind === "disband"
    ? { id: disbandErasureJobId(fx.groupId), groupId: fx.groupId, userId: null, drafts: null }
    : kind === "leave"
      ? { id: leaveErasureJobId(fx.groupId, userB), groupId: fx.groupId, userId: userB, drafts: [draftPrefix] }
      : { id: withdrawErasureJobId(userB), groupId: null, userId: userB, drafts: [draftPrefix] };
  fx.sqlite.prepare(`INSERT INTO groups_erasure_jobs
    (id, kind, group_id, user_id, drafts_prefixes, step, status, attempts, last_error, created_at, updated_at, queued_at)
    VALUES (?, ?, ?, ?, ?, 'attendance', 'running', 0, NULL, ?, ?, ?)`)
    .run(
      job.id,
      kind,
      job.groupId,
      job.userId,
      job.drafts === null ? null : JSON.stringify(job.drafts),
      start,
      start,
      start,
    );
  return job.id;
}

function storedJob(fx: PropertyFixture, jobId: ErasureJobId) {
  return fx.sqlite.prepare("SELECT step, status FROM groups_erasure_jobs WHERE id = ?").get(jobId) as
    | { step: ErasureStep; status: string }
    | undefined;
}

async function runUntilGone(fx: PropertyFixture, jobId: ErasureJobId, maxInvocations = 30) {
  for (let index = 0; index < maxInvocations && storedJob(fx, jobId) !== undefined; index += 1) {
    const result = await fx.runner.advance(jobId);
    if (result.outcome === "retry" || result.outcome === "failed" || result.outcome === "wait") {
      throw new Error(`runner stopped at ${result.step ?? "unknown"}: ${result.outcome}`);
    }
  }
  if (storedJob(fx, jobId) !== undefined) throw new Error("runner did not finish");
}

function sortedRows(sqlite: DatabaseSync, table: string) {
  const rows = sqlite.prepare(`SELECT * FROM ${table}`).all() as Record<string, unknown>[];
  return rows.map((row) => JSON.stringify(row)).sort();
}

function snapshot(fx: PropertyFixture) {
  const tables = fx.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all() as { name: string }[];
  return JSON.stringify({
    db: Object.fromEntries(tables.map(({ name }) => [name, sortedRows(fx.sqlite, name)])),
    send: sortedRows(fx.sendSqlite, "erasure_log"),
    objects: [...fx.memory.objects.keys()].sort(),
  });
}

const next: Record<Exclude<ErasureStep, "group">, ErasureStep> = {
  attendance: "ticket",
  ticket: "merch",
  merch: "catalog",
  catalog: "notification",
  notification: "objects",
  objects: "group",
};

function installInterruption(fx: PropertyFixture, step: ErasureStep) {
  if (step === "objects") {
    fx.memory.failNextList();
    return () => undefined;
  }
  if (step === "group") {
    fx.sqlite.exec(`CREATE TRIGGER interrupt_group_step
      BEFORE DELETE ON groups_erasure_jobs
      WHEN OLD.step = 'group'
      BEGIN SELECT RAISE(FAIL, 'property interruption'); END`);
    return () => fx.sqlite.exec("DROP TRIGGER interrupt_group_step");
  }
  fx.sqlite.exec(`CREATE TRIGGER interrupt_erasure_step
    BEFORE UPDATE ON groups_erasure_jobs
    WHEN OLD.step = '${step}' AND NEW.step = '${next[step]}'
    BEGIN SELECT RAISE(FAIL, 'property interruption'); END`);
  return () => fx.sqlite.exec("DROP TRIGGER interrupt_erasure_step");
}

async function runWithInterruption(fx: PropertyFixture, jobId: ErasureJobId, step: ErasureStep) {
  const remove = installInterruption(fx, step);
  try {
    await fx.runner.advance(jobId);
  } finally {
    remove();
  }
  await runUntilGone(fx, jobId);
}

function targetPrefixes(fx: PropertyFixture, kind: ErasureKind) {
  if (kind === "disband") return [merchGroupObjectsPrefix(fx.groupId)];
  return [merchDraftObjectsPrefix(fx.groupId, fx.users.b.user, joinedAt)];
}

const caseArbitrary = fc.record({
  kind: fc.constantFrom("disband", "leave", "withdraw"),
  step: fc.constantFrom("attendance", "ticket", "merch", "catalog", "notification", "objects", "group"),
  objectCount: fc.integer({ min: 0, max: 120 }),
  concerts: fc.integer({ min: 0, max: 2 }),
  ticketApplications: fc.integer({ min: 0, max: 2 }),
  merchDrafts: fc.integer({ min: 0, max: 2 }),
  catalogDrafts: fc.integer({ min: 0, max: 2 }),
  reminders: fc.integer({ min: 0, max: 2 }),
}) as fc.Arbitrary<GeneratedCase>;

describe("erasure runner properties", () => {
  it("GP-01: どの段で止めても、続きを進めた最終結果は止めない実行と同じ", async () => {
    await fc.assert(fc.asyncProperty(caseArbitrary, async (input) => {
      const uninterrupted = createPropertyFixture(input);
      const interrupted = createPropertyFixture(input);
      try {
        const uninterruptedJob = insertJob(uninterrupted, input.kind);
        const interruptedJob = insertJob(interrupted, input.kind);
        await runUntilGone(uninterrupted, uninterruptedJob);
        await runWithInterruption(interrupted, interruptedJob, input.step);
        expect(snapshot(interrupted)).toBe(snapshot(uninterrupted));
      } finally {
        uninterrupted.close();
        interrupted.close();
      }
    }), { numRuns: 12 });
  });

  it("GP-02: 同じjobIdを重ねて配信しても、最終結果は1回の実行と同じ", async () => {
    await fc.assert(fc.asyncProperty(caseArbitrary, async (input) => {
      const once = createPropertyFixture(input);
      const duplicated = createPropertyFixture(input);
      try {
        const onceJob = insertJob(once, input.kind);
        const duplicatedJob = insertJob(duplicated, input.kind);
        await runUntilGone(once, onceJob);

        const remove = installInterruption(duplicated, input.step);
        try {
          await duplicated.runner.advance(duplicatedJob);
        } finally {
          remove();
        }
        await Promise.all([
          duplicated.runner.advance(duplicatedJob),
          duplicated.runner.advance(duplicatedJob),
        ]);
        await runUntilGone(duplicated, duplicatedJob);
        expect(snapshot(duplicated)).toBe(snapshot(once));
      } finally {
        once.close();
        duplicated.close();
      }
    }), { numRuns: 12 });
  });

  it("GP-03: 完了後は対象の行とR2 prefixが残らず、無関係なグループと人を残す", async () => {
    await fc.assert(fc.asyncProperty(caseArbitrary, async (input) => {
      const fx = createPropertyFixture(input);
      try {
        const before = {
          otherGroup: fx.sqlite.prepare("SELECT * FROM groups_groups WHERE id = ?").get(fx.otherGroupId),
          otherMembers: fx.sqlite.prepare("SELECT * FROM groups_members WHERE group_id = ?").all(),
          userA: fx.sqlite.prepare("SELECT * FROM groups_users WHERE id = ?").get(fx.users.a.user),
        };
        const jobId = insertJob(fx, input.kind);
        await runUntilGone(fx, jobId);
        const scalar = (sql: string, ...values: (string | number)[]) => Number(fx.sqlite.prepare(sql).get(...values)?.n ?? 0);

        if (input.kind === "disband") {
          expect(scalar("SELECT count(*) AS n FROM groups_groups WHERE id = ?", fx.groupId)).toBe(0);
          expect(scalar("SELECT count(*) AS n FROM groups_members WHERE group_id = ?", fx.groupId)).toBe(0);
          expect(scalar("SELECT count(*) AS n FROM catalog_concerts WHERE group_id = ?", fx.groupId)).toBe(0);
          expect(scalar("SELECT count(*) AS n FROM ticket_ticket_applications WHERE group_id = ?", fx.groupId)).toBe(0);
        } else {
          expect(scalar("SELECT count(*) AS n FROM groups_members WHERE group_id = ? AND user_id = ?", fx.groupId, fx.users.b.user)).toBe(0);
          expect(scalar("SELECT count(*) AS n FROM groups_groups WHERE id = ?", fx.groupId)).toBe(1);
        }
        if (input.kind === "withdraw") {
          expect(scalar("SELECT count(*) AS n FROM groups_users WHERE id = ?", fx.users.b.user)).toBe(0);
          expect(scalar("SELECT count(*) AS n FROM attendance_attendances WHERE user_id = ?", fx.users.b.user)).toBe(0);
          expect(scalar("SELECT count(*) AS n FROM notification_push_subscriptions WHERE user_id = ?", fx.users.b.user)).toBe(0);
        } else {
          expect(scalar("SELECT count(*) AS n FROM groups_users WHERE id = ?", fx.users.b.user)).toBe(1);
        }
        for (const prefix of targetPrefixes(fx, input.kind)) {
          expect([...fx.memory.objects.keys()].filter((key) => key.startsWith(prefix))).toEqual([]);
        }
        expect(fx.memory.objects.has(`${merchGroupObjectsPrefix(fx.otherGroupId)}other-group-object`)).toBe(true);
        expect(fx.sqlite.prepare("SELECT * FROM groups_groups WHERE id = ?").get(fx.otherGroupId)).toEqual(before.otherGroup);
        expect(fx.sqlite.prepare("SELECT * FROM groups_members WHERE group_id = ?").all()).toEqual(before.otherMembers);
        expect(fx.sqlite.prepare("SELECT * FROM groups_users WHERE id = ?").get(fx.users.a.user)).toEqual(before.userA);
      } finally {
        fx.close();
      }
    }), { numRuns: 12 });
  });
});
