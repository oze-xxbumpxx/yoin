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
  insertArtist,
  insertAttendanceRecord,
  insertCompanion,
  insertConcert,
  insertVenue,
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
  fx.insertSnapshotAttendance(fx.id(), "a");
  fx.sqlite.prepare(`INSERT INTO groups_recovery_links
    (id, user_id, group_id, created_by, token_hash, expires_at, recovery_attempts, created_at)
    VALUES ('recovery-for-b', ?, ?, ?, 'hash-recovery-for-b', ?, '{}', ?)`)
    .run(userB, fx.groupId, userA, start + 60_000, start);
  fx.sqlite.prepare(`INSERT INTO groups_recovery_links
    (id, user_id, group_id, created_by, token_hash, expires_at, recovery_attempts, created_at)
    VALUES ('recovery-created-by-b', ?, ?, ?, 'hash-recovery-created-by-b', ?, '{}', ?)`)
    .run(userA, fx.groupId, userB, start + 60_000, start);
  fx.sqlite.prepare(`INSERT INTO groups_invite_links
    (id, group_id, created_by, token_hash, expires_at, max_uses, used_count)
    VALUES ('invite-property', ?, ?, 'hash-invite-property', ?, 1, 0)`)
    .run(fx.groupId, userA, start + 60_000);

  fx.sqlite.prepare("INSERT INTO catalog_setlists (concert_id, version, updated_by, updated_at) VALUES (?, 1, ?, ?)")
    .run(fx.concertId, userB, start);
  fx.sqlite.prepare("INSERT INTO catalog_concert_change_notices (concert_id, user_id, group_id, changed, changed_at) VALUES (?, ?, ?, 2, ?)")
    .run(fx.concertId, userA, fx.groupId, start);
  fx.sqlite.prepare("INSERT INTO catalog_setlist_items (id, concert_id, position, title, artist_id, note) VALUES (?, ?, 1, 'Song', ?, NULL)")
    .run(fx.id(), fx.concertId, fx.artistId);
  fx.sqlite.prepare("INSERT INTO catalog_concert_change_notices (concert_id, user_id, group_id, changed, changed_at) VALUES (?, ?, ?, 1, ?)")
    .run(fx.concertId, userB, fx.groupId, start);
  for (let index = 0; index < input.catalogDrafts + 1; index += 1) {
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
  const stableApplicationId = fx.id();
  fx.sqlite.prepare(`INSERT INTO ticket_ticket_applications
    (id, group_id, concert_id, applicant_user_id, sale_name, quantity, pickup_method, status, result_announced_at,
     payment_deadline, pickup_starts_at, seat_or_entry_number, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'stable', 1, 'smart', 'paid', NULL, NULL, ?, NULL, ?, ?)`)
    .run(stableApplicationId, fx.groupId, fx.concertId, userA, start + 60_000, start, start);
  fx.sqlite.prepare("INSERT INTO ticket_distributions (ticket_application_id, seq, user_id, guest_name, distributed_at) VALUES (?, 1, ?, NULL, ?)")
    .run(stableApplicationId, userA, start);
  fx.sqlite.prepare("INSERT INTO catalog_drafts (id, group_id, created_by, source, payload, created_at) VALUES (?, ?, ?, 'manual', '{}', ?)")
    .run(fx.id(), fx.groupId, userA, start);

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
  fx.sqlite.prepare(`INSERT INTO notification_reminders
    (id, user_id, dedupe_key, send_at, attempts, retry_at, recover_until, title, body, url, status, claimed_at, sent_at)
    VALUES (?, ?, 'user-a-reminder', ?, 0, NULL, ?, 'title', 'body', NULL, 'scheduled', NULL, NULL)`)
    .run(fx.id(), userA, start, start + 60_000);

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
  const userAItemId = fx.id();
  insertMerchItem(fx.sqlite, { id: userAItemId, groupId: fx.groupId, concertId: fx.concertId, name: "UserA item", position: 2 });
  insertMerchBuyer(fx.sqlite, { merchListId, merchItemId: userAItemId, userId: userA, purchaseStatus: "bought" });
  insertMerchRequest(fx.sqlite, { id: fx.id(), merchListId, merchItemId: userAItemId, requestedBy: userA, quantity: 1 });
  insertMerchDraft(fx.sqlite, {
    id: fx.id(),
    groupId: fx.groupId,
    createdBy: userA,
    payload: { name: "UserA draft", price: null, owner: { kind: "concert", id: fx.concertId }, imageKey: null },
    createdAt: start,
  });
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
  const userC = fx.users.c.user;
  const otherVenueId = fx.id();
  insertVenue(fx.sqlite, { id: otherVenueId, groupId: fx.otherGroupId, name: "Other venue" });
  const otherArtistId = fx.id();
  insertArtist(fx.sqlite, { id: otherArtistId, groupId: fx.otherGroupId, name: "Other artist", nameKey: "otherartist" });
  const otherConcertId = fx.id();
  insertConcert(fx.sqlite, { id: otherConcertId, groupId: fx.otherGroupId, venueId: otherVenueId, title: "Other Live", date: "2027-02-01" });
  fx.sqlite.prepare("INSERT INTO catalog_concert_artists (concert_id, artist_id, position) VALUES (?, ?, 1)").run(otherConcertId, otherArtistId);
  const otherAttendanceId = fx.insertNormalAttendance(fx.id(), "c", otherConcertId, fx.otherGroupId);
  insertAttendanceRecord(fx.sqlite, { attendanceId: otherAttendanceId, seat: "other-seat", recordedAt: start });
  insertCompanion(fx.sqlite, { id: fx.id(), attendanceId: otherAttendanceId, name: "other guest" });
  const otherGroupApplicationId = fx.id();
  fx.sqlite.prepare(`INSERT INTO ticket_ticket_applications
    (id, group_id, concert_id, applicant_user_id, sale_name, quantity, pickup_method, status, result_announced_at,
     payment_deadline, pickup_starts_at, seat_or_entry_number, created_at, updated_at)
    VALUES (?, ?, ?, ?, NULL, 1, 'smart', 'paid', NULL, NULL, ?, NULL, ?, ?)`)
    .run(otherGroupApplicationId, fx.otherGroupId, otherConcertId, userC, start + 60_000, start, start);
  fx.sqlite.prepare("INSERT INTO ticket_distributions (ticket_application_id, seq, user_id, guest_name, distributed_at) VALUES (?, 1, NULL, ?, ?)")
    .run(otherGroupApplicationId, "other guest", start);
  fx.sqlite.prepare(`INSERT INTO notification_reminders
    (id, user_id, dedupe_key, send_at, attempts, retry_at, recover_until, title, body, url, status, claimed_at, sent_at)
    VALUES (?, ?, 'other-group-reminder', ?, 0, NULL, ?, 'title', 'body', NULL, 'scheduled', NULL, NULL)`)
    .run(fx.id(), userC, start, start + 60_000);
  const otherItemId = fx.id();
  insertMerchItem(fx.sqlite, { id: otherItemId, groupId: fx.otherGroupId, concertId: otherConcertId, name: "Other item", position: 1 });
  const otherMerchListId = fx.id();
  insertMerchList(fx.sqlite, { id: otherMerchListId, groupId: fx.otherGroupId, concertId: otherConcertId });
  insertMerchBuyer(fx.sqlite, { merchListId: otherMerchListId, merchItemId: otherItemId, userId: userC, purchaseStatus: "bought" });
  insertMerchRequest(fx.sqlite, { id: fx.id(), merchListId: otherMerchListId, merchItemId: otherItemId, requestedBy: userC, quantity: 1 });
  insertMerchDraft(fx.sqlite, {
    id: fx.id(),
    groupId: fx.otherGroupId,
    createdBy: userC,
    payload: { name: "Other draft", price: null, owner: { kind: "concert", id: otherConcertId }, imageKey: null },
    createdAt: start,
  });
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
        const readRows = (sql: string, ...values: (string | number)[]) => fx.sqlite.prepare(sql).all(...values);
        const userA = fx.users.a.user;
        const userB = fx.users.b.user;
        const userC = fx.users.c.user;
        const keepTargetGroupRows = input.kind !== "disband";
        const unchangedChecks = ([
          ["other group", "SELECT * FROM groups_groups WHERE id = ?", [fx.otherGroupId], true],
          ["other members", "SELECT * FROM groups_members WHERE group_id = ? ORDER BY user_id", [fx.otherGroupId], true],
          ["other concerts", "SELECT * FROM catalog_concerts WHERE group_id = ? ORDER BY id", [fx.otherGroupId], true],
          ["other attendances", "SELECT * FROM attendance_attendances WHERE group_id = ? ORDER BY id", [fx.otherGroupId], true],
          ["other ticket applications", "SELECT * FROM ticket_ticket_applications WHERE group_id = ? ORDER BY id", [fx.otherGroupId], true],
          ["other merch drafts", "SELECT * FROM merch_drafts WHERE group_id = ? ORDER BY id", [fx.otherGroupId], true],
          ["other merch items", "SELECT * FROM merch_items WHERE group_id = ? ORDER BY id", [fx.otherGroupId], true],
          ["other merch requests", `SELECT r.* FROM merch_requests r JOIN merch_lists l ON l.id = r.merch_list_id
            WHERE l.group_id = ? ORDER BY r.id`, [fx.otherGroupId], true],
          ["other merch buyers", `SELECT b.* FROM merch_buyers b JOIN merch_lists l ON l.id = b.merch_list_id
            WHERE l.group_id = ? ORDER BY b.merch_item_id`, [fx.otherGroupId], true],
          ["other reminders", "SELECT * FROM notification_reminders WHERE user_id = ? ORDER BY id", [userC], true],
          ["userA groups_users", "SELECT * FROM groups_users WHERE id = ?", [userA], true],
          ["userA auth_user", "SELECT * FROM auth_user WHERE id = ?", [fx.users.a.auth], true],
          ["userA auth_session", "SELECT * FROM auth_session WHERE userId = ? ORDER BY id", [fx.users.a.auth], true],
          ["userA snapshot attendances", "SELECT * FROM attendance_attendances WHERE user_id = ? AND group_id IS NULL ORDER BY id", [userA], true],
          ["userA snapshots", `SELECT s.* FROM attendance_concert_snapshots s
            JOIN attendance_attendances a ON a.id = s.attendance_id
            WHERE a.user_id = ? AND a.group_id IS NULL ORDER BY s.attendance_id`, [userA], true],
          ["userA membership", "SELECT * FROM groups_members WHERE group_id = ? AND user_id = ?", [fx.groupId, userA], keepTargetGroupRows],
          ["userA catalog drafts", "SELECT * FROM catalog_drafts WHERE group_id = ? AND created_by = ? ORDER BY id", [fx.groupId, userA], keepTargetGroupRows],
          ["userA change notices", "SELECT * FROM catalog_concert_change_notices WHERE group_id = ? AND user_id = ? ORDER BY concert_id", [fx.groupId, userA], keepTargetGroupRows],
          ["userA merch drafts", "SELECT * FROM merch_drafts WHERE group_id = ? AND created_by = ? ORDER BY id", [fx.groupId, userA], keepTargetGroupRows],
          ["userA merch items", "SELECT * FROM merch_items WHERE group_id = ? AND position = 2 ORDER BY id", [fx.groupId], keepTargetGroupRows],
          ["userA merch requests", `SELECT r.* FROM merch_requests r JOIN merch_lists l ON l.id = r.merch_list_id
            WHERE l.group_id = ? AND r.requested_by = ? ORDER BY r.id`, [fx.groupId, userA], keepTargetGroupRows],
          ["userA merch buyers", `SELECT b.* FROM merch_buyers b JOIN merch_lists l ON l.id = b.merch_list_id
            WHERE l.group_id = ? AND b.user_id = ? ORDER BY b.merch_item_id`, [fx.groupId, userA], keepTargetGroupRows],
          ["userA stable ticket applications", `SELECT a.* FROM ticket_ticket_applications a
            WHERE a.group_id = ? AND a.applicant_user_id = ? AND a.sale_name = 'stable'
            ORDER BY a.id`, [fx.groupId, userA], keepTargetGroupRows],
          ["userA stable ticket distributions", `SELECT d.* FROM ticket_distributions d
            JOIN ticket_ticket_applications a ON a.id = d.ticket_application_id
            WHERE a.group_id = ? AND a.applicant_user_id = ? AND a.sale_name = 'stable' AND d.user_id = ?
            ORDER BY d.ticket_application_id, d.seq`, [fx.groupId, userA, userA], keepTargetGroupRows],
          ["userA reminders", "SELECT * FROM notification_reminders WHERE user_id = ? ORDER BY id", [userA], true],
        ] as [string, string, (string | number)[], boolean][]).filter((check) => check[3]);
        const before = new Map(unchangedChecks.map(([label, sql, values]) => [label, readRows(sql, ...values)]));
        const targetSnapshotBefore = readRows(
          "SELECT * FROM attendance_attendances WHERE user_id = ? AND group_id IS NULL ORDER BY id",
          userB,
        );
        const targetSnapshotRowsBefore = readRows(
          `SELECT s.* FROM attendance_concert_snapshots s
          JOIN attendance_attendances a ON a.id = s.attendance_id
          WHERE a.user_id = ? AND a.group_id IS NULL ORDER BY s.attendance_id`,
          userB,
        );
        const jobId = insertJob(fx, input.kind);
        await runUntilGone(fx, jobId);
        const scalar = (sql: string, ...values: (string | number)[]) => Number(fx.sqlite.prepare(sql).get(...values)?.n ?? 0);

        const zeroChecks: [string, string, (string | number)[]][] = [];
        if (input.kind === "disband") {
          zeroChecks.push(
            ["groups", "SELECT count(*) AS n FROM groups_groups WHERE id = ?", [fx.groupId]],
            ["members", "SELECT count(*) AS n FROM groups_members WHERE group_id = ?", [fx.groupId]],
            ["invite links", "SELECT count(*) AS n FROM groups_invite_links WHERE group_id = ?", [fx.groupId]],
            ["recovery links", "SELECT count(*) AS n FROM groups_recovery_links WHERE group_id = ?", [fx.groupId]],
            ["attendances", "SELECT count(*) AS n FROM attendance_attendances WHERE group_id = ?", [fx.groupId]],
            ["concerts", "SELECT count(*) AS n FROM catalog_concerts WHERE group_id = ?", [fx.groupId]],
            ["artists", "SELECT count(*) AS n FROM catalog_artists WHERE group_id = ?", [fx.groupId]],
            ["tours", "SELECT count(*) AS n FROM catalog_tours WHERE group_id = ?", [fx.groupId]],
            ["venues", "SELECT count(*) AS n FROM catalog_venues WHERE group_id = ?", [fx.groupId]],
            ["catalog drafts", "SELECT count(*) AS n FROM catalog_drafts WHERE group_id = ?", [fx.groupId]],
            ["change notices", "SELECT count(*) AS n FROM catalog_concert_change_notices WHERE group_id = ?", [fx.groupId]],
            ["ticket applications", "SELECT count(*) AS n FROM ticket_ticket_applications WHERE group_id = ?", [fx.groupId]],
            ["ticket distributions", `SELECT count(*) AS n FROM ticket_distributions d
              JOIN ticket_ticket_applications a ON a.id = d.ticket_application_id WHERE a.group_id = ?`, [fx.groupId]],
            ["companions", `SELECT count(*) AS n FROM attendance_companions c
              JOIN attendance_attendances owner ON owner.id = c.attendance_id WHERE owner.group_id = ?`, [fx.groupId]],
            ["merch drafts", "SELECT count(*) AS n FROM merch_drafts WHERE group_id = ?", [fx.groupId]],
            ["image confirmations", "SELECT count(*) AS n FROM merch_image_confirmations WHERE group_id = ?", [fx.groupId]],
            ["merch items", "SELECT count(*) AS n FROM merch_items WHERE group_id = ?", [fx.groupId]],
            ["merch lists", "SELECT count(*) AS n FROM merch_lists WHERE group_id = ?", [fx.groupId]],
            ["merch requests", `SELECT count(*) AS n FROM merch_requests r
              JOIN merch_lists l ON l.id = r.merch_list_id WHERE l.group_id = ?`, [fx.groupId]],
            ["merch buyers", `SELECT count(*) AS n FROM merch_buyers b
              JOIN merch_lists l ON l.id = b.merch_list_id WHERE l.group_id = ?`, [fx.groupId]],
          );
        } else if (input.kind === "leave") {
          zeroChecks.push(
            ["members", "SELECT count(*) AS n FROM groups_members WHERE group_id = ? AND user_id = ?", [fx.groupId, fx.users.b.user]],
            ["recovery links", "SELECT count(*) AS n FROM groups_recovery_links WHERE group_id = ? AND user_id = ?", [fx.groupId, fx.users.b.user]],
            ["attendances", "SELECT count(*) AS n FROM attendance_attendances WHERE group_id = ? AND user_id = ?", [fx.groupId, fx.users.b.user]],
            ["companions", `SELECT count(*) AS n FROM attendance_companions c
              JOIN attendance_attendances owner ON owner.id = c.attendance_id
              WHERE c.user_id = ? AND owner.group_id = ?`, [fx.users.b.user, fx.groupId]],
            ["ticket applications", "SELECT count(*) AS n FROM ticket_ticket_applications WHERE group_id = ? AND applicant_user_id = ?", [fx.groupId, fx.users.b.user]],
            ["ticket distributions", `SELECT count(*) AS n FROM ticket_distributions d
              JOIN ticket_ticket_applications a ON a.id = d.ticket_application_id
              WHERE d.user_id = ? AND a.group_id = ?`, [fx.users.b.user, fx.groupId]],
            ["merch drafts", "SELECT count(*) AS n FROM merch_drafts WHERE group_id = ? AND created_by = ?", [fx.groupId, fx.users.b.user]],
            ["image confirmations", "SELECT count(*) AS n FROM merch_image_confirmations WHERE group_id = ? AND user_id = ?", [fx.groupId, fx.users.b.user]],
            ["merch requests", `SELECT count(*) AS n FROM merch_requests r
              JOIN merch_lists l ON l.id = r.merch_list_id
              WHERE r.requested_by = ? AND l.group_id = ?`, [fx.users.b.user, fx.groupId]],
            ["merch buyers", `SELECT count(*) AS n FROM merch_buyers b
              JOIN merch_lists l ON l.id = b.merch_list_id
              WHERE b.user_id = ? AND l.group_id = ?`, [fx.users.b.user, fx.groupId]],
            ["catalog drafts", "SELECT count(*) AS n FROM catalog_drafts WHERE group_id = ? AND created_by = ?", [fx.groupId, fx.users.b.user]],
            ["change notices", "SELECT count(*) AS n FROM catalog_concert_change_notices WHERE group_id = ? AND user_id = ?", [fx.groupId, fx.users.b.user]],
          );
        } else {
          zeroChecks.push(
            ["users", "SELECT count(*) AS n FROM groups_users WHERE id = ?", [fx.users.b.user]],
            ["auth users", "SELECT count(*) AS n FROM auth_user WHERE id = ?", [fx.users.b.auth]],
            ["auth sessions", "SELECT count(*) AS n FROM auth_session WHERE userId = ?", [fx.users.b.auth]],
            ["auth accounts", "SELECT count(*) AS n FROM auth_account WHERE userId = ?", [fx.users.b.auth]],
            ["auth passkeys", "SELECT count(*) AS n FROM auth_passkey WHERE userId = ?", [fx.users.b.auth]],
            ["members", "SELECT count(*) AS n FROM groups_members WHERE user_id = ?", [fx.users.b.user]],
            ["owned groups", "SELECT count(*) AS n FROM groups_groups WHERE owner_user_id = ?", [fx.users.b.user]],
            ["setup state", "SELECT count(*) AS n FROM groups_setup_state WHERE owner_user_id = ?", [fx.users.b.user]],
            ["recovery links", "SELECT count(*) AS n FROM groups_recovery_links WHERE user_id = ? OR created_by = ?", [fx.users.b.user, fx.users.b.user]],
            ["attendances", "SELECT count(*) AS n FROM attendance_attendances WHERE user_id = ?", [fx.users.b.user]],
            ["companions", "SELECT count(*) AS n FROM attendance_companions WHERE user_id = ?", [fx.users.b.user]],
            ["ticket applications", "SELECT count(*) AS n FROM ticket_ticket_applications WHERE applicant_user_id = ?", [fx.users.b.user]],
            ["ticket distributions", "SELECT count(*) AS n FROM ticket_distributions WHERE user_id = ?", [fx.users.b.user]],
            ["merch drafts", "SELECT count(*) AS n FROM merch_drafts WHERE created_by = ?", [fx.users.b.user]],
            ["image confirmations", "SELECT count(*) AS n FROM merch_image_confirmations WHERE user_id = ?", [fx.users.b.user]],
            ["merch requests", "SELECT count(*) AS n FROM merch_requests WHERE requested_by = ?", [fx.users.b.user]],
            ["merch buyers", "SELECT count(*) AS n FROM merch_buyers WHERE user_id = ?", [fx.users.b.user]],
            ["catalog drafts", "SELECT count(*) AS n FROM catalog_drafts WHERE created_by = ?", [fx.users.b.user]],
            ["change notices", "SELECT count(*) AS n FROM catalog_concert_change_notices WHERE user_id = ?", [fx.users.b.user]],
            ["setlist editors", "SELECT count(*) AS n FROM catalog_setlists WHERE updated_by = ?", [fx.users.b.user]],
            ["reminders", "SELECT count(*) AS n FROM notification_reminders WHERE user_id = ?", [fx.users.b.user]],
            ["reminder deliveries", `SELECT count(*) AS n FROM notification_reminder_deliveries d
              WHERE EXISTS (SELECT 1 FROM notification_reminders r WHERE r.id = d.reminder_id AND r.user_id = ?)
                 OR EXISTS (SELECT 1 FROM notification_push_subscriptions p WHERE p.id = d.push_subscription_id AND p.user_id = ?)`, [fx.users.b.user, fx.users.b.user]],
            ["push subscriptions", "SELECT count(*) AS n FROM notification_push_subscriptions WHERE user_id = ?", [fx.users.b.user]],
          );
        }
        for (const [label, sql, values] of zeroChecks) {
          expect(scalar(sql, ...values), label).toBe(0);
        }
        if (input.kind !== "disband") {
          expect(scalar("SELECT count(*) AS n FROM groups_groups WHERE id = ?", fx.groupId)).toBe(1);
        }
        if (input.kind !== "withdraw") {
          expect(scalar("SELECT count(*) AS n FROM groups_users WHERE id = ?", fx.users.b.user)).toBe(1);
        }
        for (const prefix of targetPrefixes(fx, input.kind)) {
          expect([...fx.memory.objects.keys()].filter((key) => key.startsWith(prefix))).toEqual([]);
        }
        expect(fx.memory.objects.has(`${merchGroupObjectsPrefix(fx.otherGroupId)}other-group-object`)).toBe(true);
        for (const [label, sql, values] of unchangedChecks) {
          expect(readRows(sql, ...values), label).toEqual(before.get(label));
        }
        if (input.kind === "withdraw") {
          expect(readRows("SELECT * FROM attendance_attendances WHERE user_id = ? AND group_id IS NULL ORDER BY id", userB)).toEqual([]);
        } else {
          expect(readRows("SELECT * FROM attendance_attendances WHERE user_id = ? AND group_id IS NULL ORDER BY id", userB))
            .toEqual(targetSnapshotBefore);
          expect(readRows(
            `SELECT s.* FROM attendance_concert_snapshots s
            JOIN attendance_attendances a ON a.id = s.attendance_id
            WHERE a.user_id = ? AND a.group_id IS NULL ORDER BY s.attendance_id`,
            userB,
          )).toEqual(targetSnapshotRowsBefore);
        }
      } finally {
        fx.close();
      }
    }), { numRuns: 12 });
  });
});
