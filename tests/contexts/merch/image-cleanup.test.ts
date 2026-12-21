import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import runFirstSlice from "../../../crons/first-slice.ts";
import {
  cleanupExpiredUploads,
  processImageConfirmations,
  processImageDeletions,
} from "../../../src/contexts/merch/image-cleanup.ts";
import type { MerchImageCleanupDependencies } from "../../../src/contexts/merch/image-cleanup.ts";
import { merchDraftObjectKey, merchItemObjectKey, merchR2UsageMonth } from "../../../src/contexts/merch/index.ts";
import type { MerchStorage, MerchStorageValue } from "../../../src/contexts/merch/storage.ts";
import type { GroupDatabase, GroupStatement } from "../../../src/contexts/group/index.ts";
import {
  insertConcert,
  insertGroup,
  insertMember,
  insertMerchDraft,
  insertMerchImageConfirmation,
  insertMerchItem,
  insertMerchObjectDeletion,
  insertMerchUploadGrant,
  insertUser,
  insertVenue,
} from "./write-test-utils.ts";

const migrations = "db/migrations";
const start = Date.UTC(2027, 0, 10, 12);
const month = merchR2UsageMonth(start);
const minute = 60_000;
const encoder = new TextEncoder();

function fixedId(value: number): string {
  return `00000000-0000-7000-8000-${String(value).padStart(12, "0")}`;
}

const ids = {
  userA: fixedId(1),
  userB: fixedId(2),
  group: fixedId(10),
  venue: fixedId(20),
  concert: fixedId(30),
  item: fixedId(40),
  draft: fixedId(50),
  upload: fixedId(60),
};

function sqliteDatabase(sqlite: DatabaseSync, counter = { count: 0 }): GroupDatabase {
  class Statement implements GroupStatement {
    constructor(readonly sql: string, readonly values: (string | number | null)[] = []) {}
    bind(...values: (string | number | null)[]): Statement { return new Statement(this.sql, values); }
    async first<T>(): Promise<T | null> {
      counter.count += 1;
      return (sqlite.prepare(this.sql).get(...this.values) as T | undefined) ?? null;
    }
    async all<T>(): Promise<{ results: T[] }> { return this.execute<T>(); }
    execute<T>(): { results: T[] } {
      counter.count += 1;
      return { results: sqlite.prepare(this.sql).all(...this.values) as T[] };
    }
  }
  return {
    prepare: (sql) => new Statement(sql),
    async batch<T>(statements: GroupStatement[]) {
      sqlite.exec("BEGIN");
      try {
        const results = statements.map((stmt) => (stmt as Statement).execute<T>());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

async function streamBytes(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value === undefined) continue;
    chunks.push(value);
    total += value.byteLength;
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

async function valueBytes(value: MerchStorageValue): Promise<Uint8Array> {
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
  if (ArrayBuffer.isView(value)) {
    const bytes = new Uint8Array(value.byteLength);
    bytes.set(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
    return bytes;
  }
  if (typeof value === "string") return encoder.encode(value);
  if (value instanceof Blob) return new Uint8Array(await value.arrayBuffer());
  return streamBytes(value);
}

function createMemoryStorage() {
  type Stored = { bytes: Uint8Array; contentType: string };
  const objects = new Map<string, Stored>();
  const deletes: string[] = [];
  const failingDeleteKeys = new Set<string>();
  let deleteError: Error | null = null;
  const storage: MerchStorage = {
    async put(key, value, options) {
      objects.set(key, {
        bytes: await valueBytes(value),
        contentType: options?.httpMetadata?.contentType ?? "application/octet-stream",
      });
    },
    async get(key) {
      const stored = objects.get(key) ?? null;
      if (stored === null) return null;
      return {
        body: streamOf(stored.bytes),
        size: stored.bytes.byteLength,
        etag: `etag-${stored.bytes.byteLength}`,
        httpEtag: `"etag-${stored.bytes.byteLength}"`,
        writeHttpMetadata(headers: Headers) {
          headers.set("content-type", stored.contentType);
        },
      };
    },
    async delete(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) {
        deletes.push(key);
        if (deleteError !== null || failingDeleteKeys.has(key)) throw deleteError ?? new Error("delete failed");
        objects.delete(key);
      }
    },
    async list(options) {
      const prefix = options?.prefix ?? "";
      return {
        objects: [...objects.keys()].filter((key) => key.startsWith(prefix)).sort().map((key) => ({ key })),
        truncated: false,
      };
    },
  };
  return {
    storage,
    objects,
    deletes,
    seed(key: string) {
      objects.set(key, { bytes: encoder.encode("image"), contentType: "image/jpeg" });
    },
    failDelete(error: Error) { deleteError = error; },
    failDeleteKeys(keys: string[]) {
      for (const key of keys) failingDeleteKeys.add(key);
    },
    clearFailures() {
      deleteError = null;
      failingDeleteKeys.clear();
    },
  };
}

function applyMigrations(sqlite: DatabaseSync, directory: string) {
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync(directory).filter((name) => name.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(join(directory, file), "utf8"));
  }
}

function createFixture() {
  const sqlite = new DatabaseSync(":memory:");
  applyMigrations(sqlite, migrations);
  const sendSqlite = new DatabaseSync(":memory:");
  applyMigrations(sendSqlite, join(migrations, "send-log"));
  const queryCount = { count: 0 };
  const db = sqliteDatabase(sqlite, queryCount);
  const sendDb = sqliteDatabase(sendSqlite, queryCount);
  const storage = createMemoryStorage();
  insertUser(sqlite, { id: ids.userA, authUserId: "auth-a", displayName: "Aya" });
  insertUser(sqlite, { id: ids.userB, authUserId: "auth-b", displayName: "Ben" });
  insertGroup(sqlite, { id: ids.group, name: "G", ownerUserId: ids.userA });
  insertMember(sqlite, { groupId: ids.group, userId: ids.userA });
  insertMember(sqlite, { groupId: ids.group, userId: ids.userB });
  insertVenue(sqlite, { id: ids.venue, groupId: ids.group, name: "Hall" });
  insertConcert(sqlite, {
    id: ids.concert,
    groupId: ids.group,
    venueId: ids.venue,
    title: "Concert",
    date: "2027-01-20",
  });
  let clock = start;
  return {
    sqlite,
    sendSqlite,
    db,
    sendDb,
    storage,
    queryCount,
    dependencies(): MerchImageCleanupDependencies {
      return { db, storage: storage.storage, now: () => clock };
    },
    setNow(value: number) { clock = value; },
    close() {
      sqlite.close();
      sendSqlite.close();
    },
  };
}

type Fixture = ReturnType<typeof createFixture>;
let fixture: Fixture;

beforeEach(() => {
  fixture = createFixture();
});

afterEach(() => {
  vi.restoreAllMocks();
  fixture.close();
});

function count(table: string): number {
  return Number(fixture.sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n);
}

function usage() {
  const row = fixture.sqlite.prepare("SELECT class_a AS classA, class_b AS classB FROM merch_r2_usage WHERE month = ?")
    .get(month) as { classA: number; classB: number } | undefined;
  return row ?? null;
}

function deletion(key: string) {
  return fixture.sqlite.prepare(`SELECT object_key AS objectKey, requested_at AS requestedAt, attempts,
      claim_token AS claimToken, claim_expires_at AS claimExpiresAt
    FROM merch_object_deletions WHERE object_key = ?`).get(key) as
    { objectKey: string; requestedAt: number; attempts: number; claimToken: string | null; claimExpiresAt: number | null } | undefined;
}

function gatedDeleteStorage(key: string) {
  let markStarted!: () => void;
  let releaseDelete!: () => void;
  const started = new Promise<void>((resolve) => { markStarted = resolve; });
  const gate = new Promise<void>((resolve) => { releaseDelete = resolve; });
  const base = fixture.storage.storage;
  const storage: MerchStorage = {
    ...base,
    async delete(keys) {
      for (const deleteKey of Array.isArray(keys) ? keys : [keys]) {
        if (deleteKey === key) {
          markStarted();
          await gate;
        }
      }
      await base.delete(keys);
    },
  };
  return { storage, started, release: () => releaseDelete() };
}

function confirmation(key: string) {
  return fixture.sqlite.prepare("SELECT object_key AS objectKey FROM merch_image_confirmations WHERE object_key = ?")
    .get(key) as { objectKey: string } | undefined;
}

function grant(key: string) {
  return fixture.sqlite.prepare("SELECT object_key AS objectKey FROM merch_upload_grants WHERE object_key = ?")
    .get(key) as { objectKey: string } | undefined;
}

function itemImageKey(uploadId = ids.upload): string {
  return merchItemObjectKey(ids.group, ids.item, uploadId);
}

function draftImageKey(uploadId = ids.upload): string {
  return merchDraftObjectKey(ids.group, ids.userA, 0, ids.draft, uploadId);
}

function insertImageItem(imageKey: string) {
  insertMerchItem(fixture.sqlite, {
    id: ids.item,
    groupId: ids.group,
    concertId: ids.concert,
    name: "T-shirt",
    imageKey,
    position: 1,
  });
}

function insertImageDraft(imageKey: string) {
  insertMerchDraft(fixture.sqlite, {
    id: ids.draft,
    groupId: ids.group,
    createdBy: ids.userA,
    payload: {
      name: "Draft shirt",
      price: null,
      owner: { kind: "concert", id: ids.concert },
      imageKey,
    },
  });
}

function insertConfirmation(key: string, startedAt: number) {
  insertMerchImageConfirmation(fixture.sqlite, {
    objectKey: key,
    groupId: ids.group,
    userId: ids.userA,
    joinedAt: 0,
    startedAt,
  });
}

async function runFirstSliceCron() {
  await runFirstSlice(
    {} as Parameters<typeof runFirstSlice>[0],
    {
      DB: fixture.db,
      SEND_LOG_DB: fixture.sendDb,
      BETTER_AUTH_SECRET: "fixture-auth",
      RECOVERY_TOKEN_SECRET: "fixture-recovery",
      VAPID_PRIVATE_KEY: "broken-vapid-fixture",
      VAPID_PUBLIC_KEY: "",
      VAPID_SUBJECT: "mailto:fixture@example.invalid",
      MAINTENANCE: "0",
      STORAGE: fixture.storage.storage,
    } as unknown as Parameters<typeof runFirstSlice>[1],
    {} as Parameters<typeof runFirstSlice>[2],
  );
}

function cleanupSnapshot() {
  const read = (table: string) => fixture.sqlite.prepare(`SELECT * FROM ${table} ORDER BY 1`).all();
  return JSON.stringify({
    deletions: read("merch_object_deletions"),
    confirmations: read("merch_image_confirmations"),
    grants: read("merch_upload_grants"),
  });
}

describe("MC04 image cleanup", () => {
  it("MI-19 deletes only the rows whose objects were deleted from R2 and counts class A", async () => {
    const keys = ["groups/g/items/one", "groups/g/items/two"];
    for (const key of keys) {
      insertMerchObjectDeletion(fixture.sqlite, { objectKey: key, requestedAt: start - minute });
      fixture.storage.seed(key);
    }

    const result = await processImageDeletions(fixture.dependencies());

    expect(result).toEqual({ processed: 2, deleted: 2, failed: 0 });
    expect(fixture.storage.deletes).toEqual(keys);
    expect(fixture.storage.objects.size).toBe(0);
    expect(count("merch_object_deletions")).toBe(0);
    expect(usage()).toMatchObject({ classA: 2, classB: 0 });
  });

  it("MI-20 keeps failed deletions with attempts incremented and retries them later", async () => {
    const key = "groups/g/items/retry";
    insertMerchObjectDeletion(fixture.sqlite, { objectKey: key, requestedAt: start - minute });
    fixture.storage.seed(key);
    fixture.storage.failDelete(new Error("delete failed"));

    const failed = await processImageDeletions(fixture.dependencies());

    expect(failed).toEqual({ processed: 1, deleted: 0, failed: 1 });
    expect(deletion(key)).toMatchObject({ objectKey: key, attempts: 1 });
    expect(fixture.storage.objects.has(key)).toBe(true);

    fixture.storage.clearFailures();
    const retried = await processImageDeletions(fixture.dependencies());

    expect(retried).toEqual({ processed: 1, deleted: 1, failed: 0 });
    expect(deletion(key)).toBeUndefined();
    expect(fixture.storage.objects.has(key)).toBe(false);
    expect(usage()).toMatchObject({ classA: 2, classB: 0 });
  });

  it("retries failed deletions without letting the first ten block later rows", async () => {
    const failingKeys = Array.from({ length: 10 }, (_, index) => `groups/g/items/stuck-${String(index).padStart(2, "0")}`);
    const laterKey = "groups/g/items/stuck-10";
    for (const key of [...failingKeys, laterKey]) {
      insertMerchObjectDeletion(fixture.sqlite, { objectKey: key, requestedAt: start - minute });
      fixture.storage.seed(key);
    }
    fixture.storage.failDeleteKeys(failingKeys);
    vi.spyOn(Date, "now").mockReturnValue(start);

    for (let invocation = 0; invocation < 3; invocation += 1) {
      await runFirstSliceCron();
    }

    expect(deletion(laterKey)).toBeUndefined();
    expect(fixture.storage.objects.has(laterKey)).toBe(false);
    expect(fixture.storage.deletes.filter((key) => key === laterKey)).toHaveLength(1);
    for (const key of failingKeys) {
      expect(deletion(key)).toMatchObject({ objectKey: key });
      expect(deletion(key)?.attempts).toBeGreaterThanOrEqual(1);
      expect(fixture.storage.objects.has(key)).toBe(true);
      expect(fixture.storage.deletes.filter((deletedKey) => deletedKey === key).length).toBeGreaterThanOrEqual(2);
    }
    expect(usage()).toMatchObject({ classA: 30, classB: 0 });
  });

  it("claims deletion rows so overlapping cleanup does not delete the same key twice", async () => {
    const key = "groups/g/items/claimed";
    insertMerchObjectDeletion(fixture.sqlite, { objectKey: key, requestedAt: start - minute });
    fixture.storage.seed(key);
    const gated = gatedDeleteStorage(key);

    const first = processImageDeletions({ ...fixture.dependencies(), storage: gated.storage });
    await gated.started;
    const overlapping = await processImageDeletions(fixture.dependencies());

    expect(overlapping).toEqual({ processed: 0, deleted: 0, failed: 0 });
    gated.release();
    await expect(first).resolves.toEqual({ processed: 1, deleted: 1, failed: 0 });
    expect(fixture.storage.deletes.filter((deletedKey) => deletedKey === key)).toHaveLength(1);
    expect(deletion(key)).toBeUndefined();
    expect(fixture.storage.objects.has(key)).toBe(false);
  });

  it("takes over an expired claim after a stopped cleanup without reviving the row", async () => {
    const key = "groups/g/items/expired-claim";
    insertMerchObjectDeletion(fixture.sqlite, { objectKey: key, requestedAt: start - minute });
    fixture.storage.seed(key);
    const gated = gatedDeleteStorage(key);

    const stopped = processImageDeletions({ ...fixture.dependencies(), storage: gated.storage });
    await gated.started;
    expect(await processImageDeletions(fixture.dependencies())).toEqual({ processed: 0, deleted: 0, failed: 0 });
    fixture.setNow(start + 20 * minute + 1);

    const takeover = await processImageDeletions(fixture.dependencies());

    expect(takeover).toEqual({ processed: 1, deleted: 1, failed: 0 });
    expect(deletion(key)).toBeUndefined();
    expect(fixture.storage.objects.has(key)).toBe(false);
    gated.release();
    await expect(stopped).resolves.toMatchObject({ deleted: 1, failed: 0 });
    expect(deletion(key)).toBeUndefined();
  });

  it("does not let an expired claimant record its result over a newer claim", async () => {
    const key = "groups/g/items/stale-result";
    insertMerchObjectDeletion(fixture.sqlite, { objectKey: key, requestedAt: start - minute });
    fixture.storage.seed(key);
    const gated = gatedDeleteStorage(key);

    const stale = processImageDeletions({ ...fixture.dependencies(), storage: gated.storage });
    await gated.started;
    fixture.setNow(start + 20 * minute + 1);
    const failingStorage: MerchStorage = {
      ...fixture.storage.storage,
      async delete() { throw new Error("delete failed"); },
    };
    const takeover = await processImageDeletions({ ...fixture.dependencies(), storage: failingStorage });

    expect(takeover).toEqual({ processed: 1, deleted: 0, failed: 1 });
    expect(deletion(key)).toMatchObject({ objectKey: key, attempts: 1, claimToken: null, claimExpiresAt: null });
    gated.release();
    await expect(stale).resolves.toMatchObject({ deleted: 1, failed: 0 });
    expect(deletion(key)).toMatchObject({ objectKey: key, attempts: 1, claimToken: null, claimExpiresAt: null });
  });

  it("MI-21 moves only confirmations started more than 15 minutes ago", async () => {
    const young = "groups/g/items/young";
    const exact = "groups/g/items/exact";
    const old = "groups/g/items/old";
    insertConfirmation(young, start - 14 * minute);
    insertConfirmation(exact, start - 15 * minute);
    insertConfirmation(old, start - 16 * minute);
    for (const key of [young, exact, old]) fixture.storage.seed(key);

    const result = await processImageConfirmations(fixture.dependencies());

    expect(result).toEqual({ processed: 1, moved: 1, skipped: 0, deleted: 1, failed: 0 });
    expect(confirmation(young)).toMatchObject({ objectKey: young });
    expect(confirmation(exact)).toMatchObject({ objectKey: exact });
    expect(confirmation(old)).toBeUndefined();
    expect(deletion(old)).toBeUndefined();
    expect(fixture.storage.objects.has(old)).toBe(false);
    expect(fixture.storage.objects.has(young)).toBe(true);
    expect(fixture.storage.objects.has(exact)).toBe(true);
    expect(usage()).toMatchObject({ classA: 1, classB: 0 });
  });

  it("keeps a confirmation whose key is used by an item or a draft", async () => {
    const itemKey = itemImageKey();
    const draftKey = draftImageKey();
    insertImageItem(itemKey);
    insertImageDraft(draftKey);
    insertConfirmation(itemKey, start - 16 * minute);
    insertConfirmation(draftKey, start - 16 * minute);
    fixture.storage.seed(itemKey);
    fixture.storage.seed(draftKey);

    const result = await processImageConfirmations(fixture.dependencies());

    expect(result).toEqual({ processed: 0, moved: 0, skipped: 0, deleted: 0, failed: 0 });
    expect(confirmation(itemKey)).toMatchObject({ objectKey: itemKey });
    expect(confirmation(draftKey)).toMatchObject({ objectKey: draftKey });
    expect(count("merch_object_deletions")).toBe(0);
    expect(fixture.storage.objects.has(itemKey)).toBe(true);
    expect(fixture.storage.objects.has(draftKey)).toBe(true);
    expect(usage()).toBeNull();
  });

  it("does not let confirmations used by items or drafts block later orphaned confirmations", async () => {
    const usedKeys: string[] = [];
    for (let index = 0; index < 5; index += 1) {
      const key = `groups/g/items/used-${index}`;
      usedKeys.push(key);
      insertConfirmation(key, start - (20 + index) * minute);
      fixture.storage.seed(key);
    }
    insertImageItem(usedKeys[0]);
    insertImageDraft(usedKeys[1]);
    for (const key of usedKeys.slice(2)) {
      insertMerchItem(fixture.sqlite, {
        id: `${key}-item`,
        groupId: ids.group,
        concertId: ids.concert,
        name: "Fixture",
        imageKey: key,
        position: 100 + usedKeys.indexOf(key),
      });
    }
    const orphan = "groups/g/items/orphan-after-used";
    insertConfirmation(orphan, start - 16 * minute);
    fixture.storage.seed(orphan);

    const result = await processImageConfirmations(fixture.dependencies());

    expect(result).toEqual({ processed: 1, moved: 1, skipped: 0, deleted: 1, failed: 0 });
    expect(confirmation(orphan)).toBeUndefined();
    expect(deletion(orphan)).toBeUndefined();
    expect(fixture.storage.objects.has(orphan)).toBe(false);
    for (const key of usedKeys) {
      expect(confirmation(key)).toMatchObject({ objectKey: key });
      expect(fixture.storage.objects.has(key)).toBe(true);
    }
    expect(count("merch_object_deletions")).toBe(0);
  });

  it("keeps the deletion row when R2 deletion fails after moving a confirmation", async () => {
    const key = "groups/g/items/failing-confirmation";
    insertConfirmation(key, start - 16 * minute);
    fixture.storage.seed(key);
    fixture.storage.failDelete(new Error("delete failed"));

    const result = await processImageConfirmations(fixture.dependencies());

    expect(result).toEqual({ processed: 1, moved: 1, skipped: 0, deleted: 0, failed: 1 });
    expect(confirmation(key)).toBeUndefined();
    expect(deletion(key)).toMatchObject({ objectKey: key, attempts: 1 });
    expect(fixture.storage.objects.has(key)).toBe(true);

    fixture.storage.clearFailures();
    await processImageDeletions(fixture.dependencies());
    expect(deletion(key)).toBeUndefined();
    expect(fixture.storage.objects.has(key)).toBe(false);
    expect(usage()).toMatchObject({ classA: 2, classB: 0 });
  });

  it("MI-22 moves only expired upload grants and leaves R2 deletion to the deletion step", async () => {
    const expired = "uploads/g/u/expired";
    const exact = "uploads/g/u/exact";
    const live = "uploads/g/u/live";
    insertMerchUploadGrant(fixture.sqlite, { objectKey: expired, expiresAt: start - 1 });
    insertMerchUploadGrant(fixture.sqlite, { objectKey: exact, expiresAt: start });
    insertMerchUploadGrant(fixture.sqlite, { objectKey: live, expiresAt: start + 1 });
    for (const key of [expired, exact, live]) fixture.storage.seed(key);

    const result = await cleanupExpiredUploads({ db: fixture.db, now: () => start });

    expect(result).toEqual({ processed: 1, moved: 1, skipped: 0 });
    expect(grant(expired)).toBeUndefined();
    expect(grant(exact)).toMatchObject({ objectKey: exact });
    expect(grant(live)).toMatchObject({ objectKey: live });
    expect(deletion(expired)).toMatchObject({ objectKey: expired, attempts: 0 });
    expect(fixture.storage.objects.has(expired)).toBe(true);
    expect(usage()).toBeNull();

    await processImageDeletions(fixture.dependencies());
    expect(fixture.storage.objects.has(expired)).toBe(false);
    expect(fixture.storage.objects.has(exact)).toBe(true);
    expect(fixture.storage.objects.has(live)).toBe(true);
  });

  it("MI-23 processes only the first deletion, confirmation and expired-upload batches in the cron", async () => {
    for (let index = 0; index < 11; index += 1) {
      const key = `groups/g/items/delete-${index}`;
      insertMerchObjectDeletion(fixture.sqlite, { objectKey: key, requestedAt: start - minute });
      fixture.storage.seed(key);
    }
    for (let index = 0; index < 6; index += 1) {
      const key = `groups/g/items/confirm-${index}`;
      insertConfirmation(key, start - 16 * minute);
      fixture.storage.seed(key);
    }
    for (let index = 0; index < 11; index += 1) {
      const key = `uploads/g/u/expired-${index}`;
      insertMerchUploadGrant(fixture.sqlite, { objectKey: key, expiresAt: start - 1 });
      fixture.storage.seed(key);
    }
    vi.spyOn(Date, "now").mockReturnValue(start);
    fixture.queryCount.count = 0;

    await runFirstSliceCron();

    expect(count("merch_object_deletions")).toBe(11);
    expect(count("merch_image_confirmations")).toBe(1);
    expect(count("merch_upload_grants")).toBe(1);
    expect(fixture.storage.deletes).toHaveLength(15);
    expect(usage()).toMatchObject({ classA: 15, classB: 0 });
    expect(fixture.queryCount.count).toBeLessThanOrEqual(50);
    for (let index = 0; index < 11; index += 1) {
      expect(fixture.storage.objects.has(`uploads/g/u/expired-${index}`)).toBe(true);
    }
  });

  it("MI-24 remains idempotent when the same cleanup runs twice", async () => {
    const deletionKey = "groups/g/items/delete-idempotent";
    const confirmationKey = "groups/g/items/confirm-idempotent";
    const uploadKey = "uploads/g/u/expired-idempotent";
    insertMerchObjectDeletion(fixture.sqlite, { objectKey: deletionKey, requestedAt: start - minute });
    insertMerchObjectDeletion(fixture.sqlite, { objectKey: confirmationKey, requestedAt: start - minute });
    insertMerchObjectDeletion(fixture.sqlite, { objectKey: uploadKey, requestedAt: start - minute });
    insertConfirmation(confirmationKey, start - 16 * minute);
    insertMerchUploadGrant(fixture.sqlite, { objectKey: uploadKey, expiresAt: start - 1 });
    for (const key of [deletionKey, confirmationKey, uploadKey]) fixture.storage.seed(key);

    const run = async () => {
      await processImageDeletions(fixture.dependencies());
      await processImageConfirmations(fixture.dependencies());
      await cleanupExpiredUploads({ db: fixture.db, now: () => start });
    };
    await run();
    await run();
    const second = cleanupSnapshot();
    const objectsAfterSecond = [...fixture.storage.objects.keys()].sort();
    await run();

    expect(cleanupSnapshot()).toBe(second);
    expect([...fixture.storage.objects.keys()].sort()).toEqual(objectsAfterSecond);
    expect(count("merch_object_deletions")).toBe(0);
    expect(deletion(uploadKey)).toBeUndefined();
    expect(count("merch_image_confirmations")).toBe(0);
    expect(count("merch_upload_grants")).toBe(0);
    expect(fixture.storage.deletes.filter((key) => key === confirmationKey)).toHaveLength(2);
    expect(fixture.storage.objects.size).toBe(0);
  });
});
