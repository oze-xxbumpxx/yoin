import fc from "fast-check";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  confirmImageCopy,
  merchImageCopyDestinationKey,
} from "../../../src/contexts/merch/image-copy.ts";
import { processImageDeletions } from "../../../src/contexts/merch/image-cleanup.ts";
import type {
  MerchImageCopyDependencies,
  MerchImageCopyFinalizeContext,
} from "../../../src/contexts/merch/image-copy.ts";
import {
  merchDraftObjectKey,
  merchItemObjectKey,
  merchR2ClassAMonthlyLimit,
  merchR2ClassBMonthlyLimit,
  merchR2ObjectLimit,
  merchR2UsageMonth,
  merchUploadObjectKey,
} from "../../../src/contexts/merch/index.ts";
import type { MerchStorage, MerchStorageValue } from "../../../src/contexts/merch/storage.ts";
import { GroupError, isGuardFailure } from "../../../src/contexts/group/index.ts";
import type { GroupDatabase, GroupStatement } from "../../../src/contexts/group/index.ts";
import {
  insertConcert,
  insertGroup,
  insertMember,
  insertMerchDraft,
  insertMerchImageConfirmation,
  insertMerchItem,
  insertMerchObjectDeletion,
  insertMerchR2Usage,
  insertMerchUploadGrant,
  insertUser,
  insertVenue,
} from "./write-test-utils.ts";

const migrations = "db/migrations";
const migrationFiles = readdirSync(migrations).filter((file) => file.endsWith(".sql")).sort();
const start = Date.UTC(2027, 0, 10, 12);
const minute = 60_000;
const month = merchR2UsageMonth(start);
const joinedAtA = 1_711_111;
const encoder = new TextEncoder();

function fixedId(value: number): string {
  return `00000000-0000-7000-8000-${String(value).padStart(12, "0")}`;
}

const ids = {
  userA: fixedId(1),
  userB: fixedId(2),
  userC: fixedId(3),
  group: fixedId(10),
  otherGroup: fixedId(11),
  venue: fixedId(20),
  concert: fixedId(30),
  item: fixedId(40),
  item2: fixedId(41),
  draft: fixedId(50),
  draft2: fixedId(51),
  upload: fixedId(60),
  upload2: fixedId(61),
  upload3: fixedId(62),
  upload4: fixedId(63),
  oldUpload: fixedId(64),
};

const generations = {
  old: fixedId(999),
  first: fixedId(1_000),
  second: fixedId(1_001),
};

function sqliteDatabase(sqliteDatabaseSync: DatabaseSync): GroupDatabase {
  class Statement implements GroupStatement {
    constructor(readonly sql: string, readonly values: (string | number | null)[] = []) {}
    bind(...values: (string | number | null)[]): Statement {
      return new Statement(this.sql, values);
    }
    async first<T>(): Promise<T | null> {
      return (sqliteDatabaseSync.prepare(this.sql).get(...this.values) as T | undefined) ?? null;
    }
    async all<T>(): Promise<{ results: T[] }> {
      return this.execute<T>();
    }
    execute<T>(): { results: T[] } {
      return { results: sqliteDatabaseSync.prepare(this.sql).all(...this.values) as T[] };
    }
  }
  return {
    prepare: (sql) => new Statement(sql),
    async batch<T>(statements: GroupStatement[]) {
      sqliteDatabaseSync.exec("BEGIN");
      try {
        const results = statements.map((stmt) => (stmt as Statement).execute<T>());
        sqliteDatabaseSync.exec("COMMIT");
        return results;
      } catch (error) {
        sqliteDatabaseSync.exec("ROLLBACK");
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
  const puts: string[] = [];
  const gets: string[] = [];
  const deletes: string[] = [];
  let putError: Error | null = null;
  let getError: Error | null = null;
  let deleteError: Error | null = null;
  let putHook: ((key: string) => void) | null = null;
  const storage: MerchStorage = {
    async put(key, value, options) {
      puts.push(key);
      if (putError !== null) throw putError;
      objects.set(key, {
        bytes: await valueBytes(value),
        contentType: options?.httpMetadata?.contentType ?? "application/octet-stream",
      });
      if (putHook !== null) putHook(key);
    },
    async get(key) {
      gets.push(key);
      if (getError !== null) throw getError;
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
        if (deleteError !== null) throw deleteError;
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
    puts,
    gets,
    deletes,
    seed(key: string, bytes: Uint8Array, contentType: string) {
      objects.set(key, { bytes: new Uint8Array(bytes), contentType });
    },
    failPut(error: Error) { putError = error; },
    failGet(error: Error) { getError = error; },
    failDelete(error: Error) { deleteError = error; },
    clearFailures() {
      putError = null;
      getError = null;
      deleteError = null;
    },
    onPut(hook: ((key: string) => void) | null) { putHook = hook; },
  };
}

function createFixture() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const file of migrationFiles) sqlite.exec(readFileSync(join(migrations, file), "utf8"));
  const db = sqliteDatabase(sqlite);
  const storage = createMemoryStorage();
  insertUser(sqlite, { id: ids.userA, authUserId: "auth-a", displayName: "Aya" });
  insertUser(sqlite, { id: ids.userB, authUserId: "auth-b", displayName: "Ben" });
  insertUser(sqlite, { id: ids.userC, authUserId: "auth-c", displayName: "Coco" });
  insertGroup(sqlite, { id: ids.group, name: "G", ownerUserId: ids.userA });
  insertGroup(sqlite, { id: ids.otherGroup, name: "J", ownerUserId: ids.userC });
  insertMember(sqlite, { groupId: ids.group, userId: ids.userA, joinedAt: joinedAtA });
  insertMember(sqlite, { groupId: ids.group, userId: ids.userB, joinedAt: joinedAtA + 1 });
  insertMember(sqlite, { groupId: ids.otherGroup, userId: ids.userC, joinedAt: joinedAtA });
  insertVenue(sqlite, { id: ids.venue, groupId: ids.group, name: "Hall" });
  insertConcert(sqlite, {
    id: ids.concert,
    groupId: ids.group,
    venueId: ids.venue,
    title: "Concert",
    date: "2027-01-20",
  });
  let clock = start;
  let generationIndex = 0;
  return {
    sqlite,
    db,
    storage,
    ids,
    dependencies(): MerchImageCopyDependencies {
      return {
        db,
        storage: storage.storage,
        now: () => clock,
        newGeneration: () => fixedId(1_000 + generationIndex++),
      };
    },
    setNow(value: number) { clock = value; },
    close() { sqlite.close(); },
  };
}

type Fixture = ReturnType<typeof createFixture>;
let fixture: Fixture;

beforeEach(() => {
  fixture = createFixture();
});

afterEach(() => {
  fixture.close();
});

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);

function count(table: string): number {
  return Number(fixture.sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n);
}

function deletionCount(objectKey: string): number {
  return Number(fixture.sqlite.prepare("SELECT count(*) AS n FROM merch_object_deletions WHERE object_key = ?")
    .get(objectKey)?.n);
}

function usage() {
  const row = fixture.sqlite.prepare("SELECT class_a AS classA, class_b AS classB FROM merch_r2_usage WHERE month = ?")
    .get(month) as { classA: number; classB: number } | undefined;
  return row ?? null;
}

async function expectGroupError(promise: Promise<unknown>, code: string): Promise<GroupError> {
  const error = await promise.then(() => null).catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(GroupError);
  if (!(error instanceof GroupError)) throw new Error("Expected a GroupError");
  expect(error.code).toBe(code);
  return error;
}

function uploadKey(uploadId = ids.upload, userId = ids.userA, groupId = ids.group): string {
  return merchUploadObjectKey(groupId, userId, uploadId);
}

function seedUpload(
  uploadId = ids.upload,
  bytes = jpeg,
  contentType = "image/jpeg",
  expiresAt = start + 60_000,
  userId = ids.userA,
  groupId = ids.group,
): string {
  const key = uploadKey(uploadId, userId, groupId);
  insertMerchUploadGrant(fixture.sqlite, { objectKey: key, expiresAt });
  fixture.storage.seed(key, bytes, contentType);
  return key;
}

function draftDestination(uploadId = ids.upload, draftId = ids.draft, generation: string | null = null): string {
  const baseKey = merchDraftObjectKey(ids.group, ids.userA, joinedAtA, draftId, uploadId);
  return generation === null ? baseKey : `${baseKey}/${generation}`;
}

function itemDestination(uploadId = ids.upload, itemId = ids.item, generation: string | null = null): string {
  const baseKey = merchItemObjectKey(ids.group, itemId, uploadId);
  return generation === null ? baseKey : `${baseKey}/${generation}`;
}

function draftPayload(imageKey: string): string {
  return JSON.stringify({
    name: "Draft shirt",
    price: 3_000,
    owner: { kind: "concert", id: ids.concert },
    imageKey,
  });
}

function draftFinalizeStatements(draftId = ids.draft) {
  return ({ destinationKey }: MerchImageCopyFinalizeContext): GroupStatement[] => [
    fixture.db.prepare(`INSERT INTO merch_drafts (id, group_id, created_by, source, payload, created_at)
      VALUES (?, ?, ?, 'manual', ?, ?)
      ON CONFLICT(id) DO UPDATE SET payload = excluded.payload`)
      .bind(draftId, ids.group, ids.userA, draftPayload(destinationKey), start),
  ];
}

function itemFinalizeStatements(itemId = ids.item) {
  return ({ destinationKey }: MerchImageCopyFinalizeContext): GroupStatement[] => [
    fixture.db.prepare(`INSERT INTO merch_items (id, group_id, tour_id, concert_id, name, price, image_key, position)
      VALUES (?, ?, NULL, ?, 'T-shirt', 3000, ?, 1)
      ON CONFLICT(id) DO UPDATE SET image_key = excluded.image_key`)
      .bind(itemId, ids.group, ids.concert, destinationKey),
  ];
}

function copyUploadToDraft(
  sourceKey: string,
  finalizeStatements = draftFinalizeStatements(),
  draftId = ids.draft,
): Promise<{ imageKey: string }> {
  return confirmImageCopy(fixture.dependencies(), "auth-a", ids.group, {
    source: { kind: "upload", key: sourceKey },
    target: { kind: "draft", draftId },
    finalizeStatements,
  });
}

function copyUploadToItem(
  sourceKey: string,
  finalizeStatements = itemFinalizeStatements(),
  itemId = ids.item,
): Promise<{ imageKey: string }> {
  return confirmImageCopy(fixture.dependencies(), "auth-a", ids.group, {
    source: { kind: "upload", key: sourceKey },
    target: { kind: "item", itemId },
    finalizeStatements,
  });
}

function confirmation(objectKey: string): { startedAt: number; joinedAt: number } | null {
  const row = fixture.sqlite.prepare(`SELECT started_at AS startedAt, joined_at AS joinedAt
    FROM merch_image_confirmations WHERE object_key = ?`).get(objectKey) as
    | { startedAt: number; joinedAt: number }
    | undefined;
  return row ?? null;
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

function insertObjectCountFillers(total: number): void {
  fixture.sqlite.exec("BEGIN");
  try {
    const statement = fixture.sqlite.prepare("INSERT INTO merch_upload_grants (object_key, expires_at) VALUES (?, ?)");
    for (let index = 0; index < total; index += 1) {
      statement.run(`uploads/fill/${index}`, start + 60_000);
    }
    fixture.sqlite.exec("COMMIT");
  } catch (error) {
    fixture.sqlite.exec("ROLLBACK");
    throw error;
  }
}

describe("MC03 image copy confirmation", () => {
  it("MI-12 copies an upload to draft and item keys with the same bytes and content type", async () => {
    const draftSource = seedUpload(ids.upload, jpeg, "image/jpeg");
    const draftResult = await copyUploadToDraft(draftSource);
    const expectedDraftKey = draftDestination(ids.upload, ids.draft, generations.first);
    expect(draftResult.imageKey).toBe(expectedDraftKey);
    expect(fixture.storage.objects.get(expectedDraftKey)?.bytes).toEqual(jpeg);
    expect(fixture.storage.objects.get(expectedDraftKey)?.contentType).toBe("image/jpeg");
    expect(fixture.storage.objects.has(draftSource)).toBe(true);
    expect(
      fixture.sqlite.prepare("SELECT json_extract(payload, '$.imageKey') AS imageKey FROM merch_drafts WHERE id = ?")
        .get(ids.draft),
    ).toMatchObject({ imageKey: expectedDraftKey });

    const itemSource = seedUpload(ids.upload2, png, "image/png");
    const itemResult = await copyUploadToItem(itemSource);
    const expectedItemKey = itemDestination(ids.upload2, ids.item, generations.second);
    expect(itemResult.imageKey).toBe(expectedItemKey);
    expect(fixture.storage.objects.get(expectedItemKey)?.bytes).toEqual(png);
    expect(fixture.storage.objects.get(expectedItemKey)?.contentType).toBe("image/png");
    expect(fixture.storage.objects.has(itemSource)).toBe(true);
    expect(count("merch_image_confirmations")).toBe(0);
    expect(usage()).toMatchObject({ classA: 2, classB: 2 });
  });

  it("MI-13 returns the same destination and one stored copy when the same copy is repeated", async () => {
    const source = seedUpload();
    const first = await copyUploadToDraft(source);
    const second = await copyUploadToDraft(source);
    expect(second.imageKey).toBe(first.imageKey);
    expect(count("merch_drafts")).toBe(1);
    expect(count("merch_image_confirmations")).toBe(0);
    expect([...fixture.storage.objects.keys()].filter((key) => key === first.imageKey)).toHaveLength(1);
    expect(
      fixture.sqlite.prepare("SELECT json_extract(payload, '$.imageKey') AS imageKey FROM merch_drafts WHERE id = ?")
        .get(ids.draft),
    ).toMatchObject({ imageKey: first.imageKey });
  });

  it("MI-14 rejects a destination waiting for deletion without copying or accounting operations", async () => {
    const source = seedUpload();
    const destination = draftDestination(ids.upload, ids.draft, generations.first);
    insertMerchObjectDeletion(fixture.sqlite, { objectKey: destination });
    await expectGroupError(copyUploadToDraft(source), "retry_later");
    expect(count("merch_image_confirmations")).toBe(0);
    expect(fixture.storage.objects.has(destination)).toBe(false);
    expect(fixture.storage.puts).toEqual([]);
    expect(usage()).toBeNull();
  });

  it("returns retry_later when another execution writes the logical confirmation first", async () => {
    const source = seedUpload();
    const otherKey = draftDestination(ids.upload, ids.draft, generations.second);
    let inserted = false;
    const db: GroupDatabase = {
      prepare: (sql) => fixture.db.prepare(sql),
      batch: (statements) => {
        if (!inserted && statements.some((statement) => (statement as { sql?: string }).sql?.includes("INSERT INTO merch_image_confirmations") === true)) {
          insertMerchImageConfirmation(fixture.sqlite, {
            objectKey: otherKey,
            groupId: ids.group,
            userId: ids.userA,
            joinedAt: joinedAtA,
            startedAt: start + 1_000,
          });
          inserted = true;
        }
        return fixture.db.batch(statements);
      },
    };

    await expectGroupError(
      confirmImageCopy({ ...fixture.dependencies(), db }, "auth-a", ids.group, {
        source: { kind: "upload", key: source },
        target: { kind: "draft", draftId: ids.draft },
        finalizeStatements: draftFinalizeStatements(),
      }),
      "retry_later",
    );
    expect(confirmation(otherKey)).toMatchObject({ startedAt: start + 1_000 });
    expect(fixture.storage.puts).toEqual([]);
    expect(count("merch_drafts")).toBe(0);
  });

  it("MI-15 cleans a failed final batch only after the safety checks and can retry with the same confirmation row", async () => {
    const source = seedUpload();
    const destination = draftDestination(ids.upload, ids.draft, generations.first);
    const failingFinalize = (): GroupStatement[] => [
      fixture.db.prepare("INSERT INTO write_guards (ok) VALUES (0)").bind(),
    ];
    const failure = await copyUploadToDraft(source, failingFinalize).then(() => null).catch((error: unknown) => error);
    expect(isGuardFailure(failure)).toBe(true);
    const stopped = confirmation(destination);
    expect(stopped).toMatchObject({ startedAt: start, joinedAt: joinedAtA });
    expect(fixture.storage.objects.has(destination)).toBe(false);
    expect(count("merch_object_deletions")).toBe(0);
    expect(count("merch_drafts")).toBe(0);
    expect(usage()).toMatchObject({ classA: 2, classB: 1 });

    const retry = await copyUploadToDraft(source);
    const retryDestination = draftDestination(ids.upload, ids.draft, generations.second);
    expect(retry.imageKey).toBe(retryDestination);
    expect(fixture.storage.objects.get(retryDestination)?.bytes).toEqual(jpeg);
    expect(count("merch_drafts")).toBe(1);
    expect(count("merch_image_confirmations")).toBe(0);
  });

  it("MI-15 leaves the deletion row when R2 delete fails during cleanup", async () => {
    const source = seedUpload();
    const destination = draftDestination(ids.upload, ids.draft, generations.first);
    const failingFinalize = (): GroupStatement[] => [
      fixture.db.prepare("INSERT INTO write_guards (ok) VALUES (0)").bind(),
    ];
    fixture.storage.failDelete(new Error("delete failed"));
    await expectGroupError(copyUploadToDraft(source, failingFinalize), "retry_later");
    expect(fixture.storage.deletes).toEqual([destination]);
    expect(fixture.storage.objects.has(destination)).toBe(true);
    expect(
      fixture.sqlite.prepare("SELECT object_key AS objectKey FROM merch_object_deletions WHERE object_key = ?")
        .get(destination),
    ).toMatchObject({ objectKey: destination });
    expect(usage()).toMatchObject({ classA: 2, classB: 1 });
  });

  it("MI-15 does not delete a copied object that an item or draft has started using", async () => {
    const source = seedUpload();
    const destination = draftDestination(ids.upload, ids.draft, generations.first);
    fixture.storage.onPut((key) => {
      if (key !== destination) return;
      insertMerchItem(fixture.sqlite, {
        id: ids.item,
        groupId: ids.group,
        concertId: ids.concert,
        name: "T-shirt",
        imageKey: destination,
        position: 1,
      });
    });
    const failingFinalize = (): GroupStatement[] => [
      fixture.db.prepare("INSERT INTO write_guards (ok) VALUES (0)").bind(),
    ];
    const failure = await copyUploadToDraft(source, failingFinalize).then(() => null).catch((error: unknown) => error);
    expect(isGuardFailure(failure)).toBe(true);
    fixture.storage.onPut(null);
    expect(fixture.storage.objects.has(destination)).toBe(true);
    expect(fixture.storage.deletes).toEqual([]);
    expect(count("merch_object_deletions")).toBe(0);
  });

  it("MI-15 does not delete the copied object when another confirmation owns the key again", async () => {
    const source = seedUpload();
    const destination = draftDestination(ids.upload, ids.draft, generations.first);
    fixture.storage.onPut((key) => {
      if (key !== destination) return;
      fixture.sqlite.prepare("DELETE FROM merch_image_confirmations WHERE object_key = ?").run(destination);
      insertMerchImageConfirmation(fixture.sqlite, {
        objectKey: destination,
        groupId: ids.group,
        userId: ids.userA,
        joinedAt: joinedAtA,
        startedAt: start + 1_000,
      });
    });
    const failingFinalize = (): GroupStatement[] => [
      fixture.db.prepare("INSERT INTO write_guards (ok) VALUES (0)").bind(),
    ];
    await expectGroupError(copyUploadToDraft(source, failingFinalize), "retry_later");
    fixture.storage.onPut(null);
    expect(fixture.storage.objects.has(destination)).toBe(true);
    expect(fixture.storage.deletes).toEqual([]);
    expect(count("merch_object_deletions")).toBe(0);
    expect(confirmation(destination)).toMatchObject({ startedAt: start + 1_000 });
  });

  it("MI-16 counts class B and class A before copy, hides get and put failures, and leaves a retryable confirmation", async () => {
    const source = seedUpload();
    const destination = draftDestination(ids.upload, ids.draft, generations.first);
    const secret = "copy-get-secret";
    fixture.storage.failGet(new Error(`get failed with ${secret}`));
    const getFailure = await expectGroupError(copyUploadToDraft(source), "unavailable");
    expect(getFailure.message).toBe("unavailable");
    expect(String(getFailure)).not.toContain(secret);
    expect(usage()).toMatchObject({ classA: 1, classB: 1 });
    expect(confirmation(destination)).not.toBeNull();
    expect(count("merch_drafts")).toBe(0);
    expect(count("merch_object_deletions")).toBe(0);
    expect(fixture.storage.objects.has(destination)).toBe(false);

    fixture.storage.clearFailures();
    fixture.setNow(start + 5_000);
    fixture.storage.failPut(new Error("put failed with copy-put-secret"));
    const putFailure = await expectGroupError(copyUploadToDraft(source), "unavailable");
    expect(putFailure.message).toBe("unavailable");
    expect(String(putFailure)).not.toContain("copy-put-secret");
    expect(usage()).toMatchObject({ classA: 2, classB: 2 });
    const retryDestination = draftDestination(ids.upload, ids.draft, generations.second);
    expect(confirmation(destination)).toBeNull();
    expect(confirmation(retryDestination)).toMatchObject({ startedAt: start + 5_000 });
    expect(count("merch_drafts")).toBe(0);
    expect(
      fixture.sqlite.prepare("SELECT object_key AS objectKey FROM merch_object_deletions WHERE object_key = ?")
        .get(destination),
    ).toMatchObject({ objectKey: destination });
  });

  it("MI-17 allows the 4,000th object and still rejects the next new copy", async () => {
    insertObjectCountFillers(merchR2ObjectLimit - 2);
    const source = seedUpload();
    const result = await copyUploadToDraft(source);
    expect(fixture.storage.objects.has(result.imageKey)).toBe(true);
    expect(count("merch_drafts")).toBe(1);

    await expectGroupError(copyUploadToDraft(source, draftFinalizeStatements(ids.draft2), ids.draft2), "limit_reached");
    expect(count("merch_image_confirmations")).toBe(0);
  });

  it("MI-17 rejects a new copy at the object limit before writing a confirmation", async () => {
    insertObjectCountFillers(merchR2ObjectLimit - 1);
    const fullSource = seedUpload(ids.upload2);
    await expectGroupError(copyUploadToDraft(fullSource), "limit_reached");
    expect(count("merch_image_confirmations")).toBe(0);
    expect(usage()).toBeNull();
  });

  it("MI-17 lets a retry reuse its logical confirmation even when the object count has reached the limit", async () => {
    insertObjectCountFillers(merchR2ObjectLimit - 2);
    const source = seedUpload();
    fixture.storage.failGet(new Error("first get failed"));
    await expectGroupError(copyUploadToDraft(source), "unavailable");
    fixture.storage.clearFailures();

    const result = await copyUploadToDraft(source);
    expect(result.imageKey).toBe(draftDestination(ids.upload, ids.draft, generations.second));
    expect(count("merch_drafts")).toBe(1);
  });

  it("MI-17 rejects copies when either monthly operation count is at its stop", async () => {
    insertMerchR2Usage(fixture.sqlite, { month, classA: merchR2ClassAMonthlyLimit });
    await expectGroupError(copyUploadToDraft(seedUpload(ids.upload)), "limit_reached");
    expect(count("merch_image_confirmations")).toBe(0);
    expect(usage()).toMatchObject({ classA: merchR2ClassAMonthlyLimit, classB: 0 });
  });

  it("MI-17 rejects copies when class B is at its monthly stop", async () => {
    insertMerchR2Usage(fixture.sqlite, { month, classB: merchR2ClassBMonthlyLimit });
    await expectGroupError(copyUploadToDraft(seedUpload(ids.upload)), "limit_reached");
    expect(count("merch_image_confirmations")).toBe(0);
    expect(usage()).toMatchObject({ classA: 0, classB: merchR2ClassBMonthlyLimit });
  });

  it("MI-18 lets the caller replace an item image and queue only the old key for deletion", async () => {
    const oldKey = itemDestination(ids.oldUpload);
    insertMerchItem(fixture.sqlite, {
      id: ids.item,
      groupId: ids.group,
      concertId: ids.concert,
      name: "T-shirt",
      price: 3_000,
      imageKey: oldKey,
      position: 1,
    });
    fixture.storage.seed(oldKey, jpeg, "image/jpeg");
    const source = seedUpload(ids.upload2, png, "image/png");
    const finalize = ({ destinationKey }: MerchImageCopyFinalizeContext): GroupStatement[] => [
      fixture.db.prepare("UPDATE merch_items SET image_key = ? WHERE id = ?").bind(destinationKey, ids.item),
      fixture.db.prepare(`INSERT INTO merch_object_deletions (object_key, requested_at, attempts)
        VALUES (?, ?, 0) ON CONFLICT(object_key) DO NOTHING`).bind(oldKey, start),
    ];
    const result = await copyUploadToItem(source, finalize);
    expect(result.imageKey).toBe(itemDestination(ids.upload2, ids.item, generations.first));
    expect(result.imageKey).not.toBe(oldKey);
    expect(fixture.storage.objects.get(result.imageKey)?.contentType).toBe("image/png");
    expect(
      fixture.sqlite.prepare("SELECT image_key AS imageKey FROM merch_items WHERE id = ?").get(ids.item),
    ).toMatchObject({ imageKey: result.imageKey });
    expect(
      fixture.sqlite.prepare("SELECT 1 AS present FROM merch_object_deletions WHERE object_key = ?").get(oldKey),
    ).toMatchObject({ present: 1 });
    expect(
      fixture.sqlite.prepare("SELECT 1 AS present FROM merch_object_deletions WHERE object_key = ?").get(result.imageKey),
    ).toBeUndefined();
  });

  it("MI-25 does not delete again when the destination enters deletion wait before the final batch", async () => {
    const source = seedUpload();
    const destination = draftDestination(ids.upload, ids.draft, generations.first);
    fixture.storage.onPut((key) => {
      if (key !== destination) return;
      insertMerchObjectDeletion(fixture.sqlite, { objectKey: destination });
      fixture.sqlite.prepare(`UPDATE merch_object_deletions SET claim_token = ?, claim_expires_at = ?
        WHERE object_key = ?`).run("another-claimant", start + 20 * minute, destination);
    });
    await expectGroupError(copyUploadToDraft(source), "retry_later");
    fixture.storage.onPut(null);
    expect(fixture.storage.objects.has(destination)).toBe(true);
    expect(fixture.storage.deletes).toEqual([]);
    expect(
      fixture.sqlite.prepare("SELECT count(*) AS n FROM merch_object_deletions WHERE object_key = ?").get(destination),
    ).toMatchObject({ n: 1 });
  });

  it("MI-25 fails the final batch when joined_at changes after copying, then cleans only the unused copy", async () => {
    const source = seedUpload();
    const destination = draftDestination(ids.upload, ids.draft, generations.first);
    fixture.storage.onPut((key) => {
      if (key === destination) {
        fixture.sqlite.prepare("UPDATE groups_members SET joined_at = ? WHERE group_id = ? AND user_id = ?")
          .run(joinedAtA + 10_000, ids.group, ids.userA);
      }
    });
    await expectGroupError(copyUploadToDraft(source), "not_found");
    fixture.storage.onPut(null);
    expect(fixture.storage.objects.has(destination)).toBe(false);
    expect(count("merch_object_deletions")).toBe(0);
    expect(count("merch_drafts")).toBe(0);
    expect(confirmation(destination)).not.toBeNull();
  });

  it("MI-25 fails the final batch when the confirmation disappears after copying", async () => {
    const source = seedUpload();
    const destination = draftDestination(ids.upload, ids.draft, generations.first);
    fixture.storage.onPut((key) => {
      if (key === destination) {
        fixture.sqlite.prepare("DELETE FROM merch_image_confirmations WHERE object_key = ?").run(destination);
      }
    });
    await expectGroupError(copyUploadToDraft(source), "retry_later");
    fixture.storage.onPut(null);
    expect(fixture.storage.objects.has(destination)).toBe(false);
    expect(count("merch_object_deletions")).toBe(0);
    expect(count("merch_drafts")).toBe(0);
  });

  it("moves a legacy confirmation without a generation suffix to a new generation on retry", async () => {
    const source = seedUpload();
    const legacyKey = draftDestination(ids.upload);
    insertMerchImageConfirmation(fixture.sqlite, {
      objectKey: legacyKey,
      groupId: ids.group,
      userId: ids.userA,
      joinedAt: joinedAtA,
      startedAt: start - minute,
    });

    const result = await copyUploadToDraft(source);

    expect(result.imageKey).toBe(draftDestination(ids.upload, ids.draft, generations.first));
    expect(confirmation(legacyKey)).toBeNull();
    expect(deletionCount(legacyKey)).toBe(1);
    expect(fixture.storage.objects.get(result.imageKey)?.bytes).toEqual(jpeg);
  });

  it("keeps the reconfirmed generation when an expired claimant's delete finishes late", async () => {
    const source = seedUpload(ids.upload, jpeg, "image/jpeg", start + 30 * minute);
    const baseKey = itemDestination(ids.upload);
    const oldKey = `${baseKey}/${generations.old}`;
    insertMerchObjectDeletion(fixture.sqlite, { objectKey: oldKey, requestedAt: start - minute });
    fixture.storage.seed(oldKey, jpeg, "image/jpeg");
    const gated = gatedDeleteStorage(oldKey);

    const stopped = processImageDeletions({ ...fixture.dependencies(), storage: gated.storage });
    await gated.started;
    fixture.setNow(start + 20 * minute + 1);
    const takeover = await processImageDeletions(fixture.dependencies());
    expect(takeover).toEqual({ processed: 1, deleted: 1, failed: 0 });
    expect(deletionCount(oldKey)).toBe(0);

    const confirmed = await copyUploadToItem(source);
    expect(confirmed.imageKey).toBe(`${baseKey}/${generations.first}`);
    expect(confirmed.imageKey).not.toBe(oldKey);
    gated.release();
    await stopped;

    expect(fixture.storage.objects.has(oldKey)).toBe(false);
    expect(fixture.storage.objects.has(confirmed.imageKey)).toBe(true);
    expect(fixture.storage.objects.get(confirmed.imageKey)?.bytes).toEqual(jpeg);
  });

  it("MI-26 rejects upload keys without a live grant for the actor and group before copying", async () => {
    const cases = [
      uploadKey(ids.upload),
      seedUpload(ids.upload2, jpeg, "image/jpeg", start - 1),
      uploadKey(ids.upload3, ids.userB, ids.group),
      uploadKey(ids.upload4, ids.userA, ids.otherGroup),
    ];
    insertMerchUploadGrant(fixture.sqlite, {
      objectKey: cases[2],
      expiresAt: start + 60_000,
    });
    insertMerchUploadGrant(fixture.sqlite, {
      objectKey: cases[3],
      expiresAt: start + 60_000,
    });
    for (const source of cases) {
      await expectGroupError(copyUploadToDraft(source), "not_found");
    }
    expect(count("merch_image_confirmations")).toBe(0);
    expect(fixture.storage.puts).toEqual([]);
    expect(fixture.storage.gets).toEqual([]);
    expect(usage()).toBeNull();
  });

  it("MI-26 rejects an upload source that is already waiting for deletion", async () => {
    const source = seedUpload();
    insertMerchObjectDeletion(fixture.sqlite, { objectKey: source });
    await expectGroupError(copyUploadToDraft(source), "not_found");
    expect(count("merch_image_confirmations")).toBe(0);
    expect(fixture.storage.puts).toEqual([]);
    expect(usage()).toBeNull();
  });

  it("copies legacy and generated draft keys for item targets and rejects a draft source waiting for deletion", async () => {
    const legacySource = draftDestination(ids.upload, ids.draft);
    fixture.storage.seed(legacySource, jpeg, "image/jpeg");
    const legacyResult = await confirmImageCopy(fixture.dependencies(), "auth-a", ids.group, {
      source: { kind: "draft", key: legacySource },
      target: { kind: "item", itemId: ids.item },
      finalizeStatements: itemFinalizeStatements(),
    });
    expect(legacyResult.imageKey).toBe(itemDestination(ids.upload, ids.item, generations.first));
    expect(fixture.storage.objects.get(legacyResult.imageKey)?.bytes).toEqual(jpeg);

    const generatedSource = draftDestination(ids.upload2, ids.draft, generations.old);
    fixture.storage.seed(generatedSource, png, "image/png");
    insertMerchObjectDeletion(fixture.sqlite, { objectKey: generatedSource });
    await expectGroupError(confirmImageCopy(fixture.dependencies(), "auth-a", ids.group, {
      source: { kind: "draft", key: generatedSource },
      target: { kind: "item", itemId: ids.item2 },
      finalizeStatements: itemFinalizeStatements(ids.item2),
    }), "not_found");

    fixture.sqlite.prepare("DELETE FROM merch_object_deletions WHERE object_key = ?").run(generatedSource);
    const generatedResult = await confirmImageCopy(fixture.dependencies(), "auth-a", ids.group, {
      source: { kind: "draft", key: generatedSource },
      target: { kind: "item", itemId: ids.item2 },
      finalizeStatements: itemFinalizeStatements(ids.item2),
    });
    expect(generatedResult.imageKey.startsWith(`${itemDestination(ids.upload2, ids.item2)}/`)).toBe(true);
    expect(fixture.storage.objects.get(generatedResult.imageKey)?.bytes).toEqual(png);
  });

  it("MF-02/MF-05 keep one item and the same result for the same itemId across copy retries", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.constantFrom("none", "get", "put", "final"), { minLength: 1, maxLength: 5 }),
        async (modes) => {
          const local = createFixture();
          try {
            const source = draftDestination(ids.upload, ids.draft);
            const payload = draftPayload(source);
            insertMerchDraft(local.sqlite, {
              id: ids.draft,
              groupId: ids.group,
              createdBy: ids.userA,
              payload,
              createdAt: start,
            });
            local.storage.seed(source, jpeg, "image/jpeg");
            let failFinalBatch = false;
            const finalize = ({ destinationKey }: MerchImageCopyFinalizeContext): GroupStatement[] => [
              ...(failFinalBatch ? [local.db.prepare("INSERT INTO write_guards (ok) VALUES (0)").bind()] : []),
              local.db.prepare(`INSERT INTO merch_items (id, group_id, tour_id, concert_id, name, price, image_key, position)
                VALUES (?, ?, NULL, ?, 'T-shirt', 3000, ?, 1)
                ON CONFLICT(id) DO UPDATE SET image_key = excluded.image_key`)
                .bind(ids.item, ids.group, ids.concert, destinationKey),
              local.db.prepare("DELETE FROM merch_drafts WHERE id = ? AND payload = ?").bind(ids.draft, payload),
              local.db.prepare(`INSERT INTO merch_object_deletions (object_key, requested_at, attempts)
                VALUES (?, ?, 0) ON CONFLICT(object_key) DO NOTHING`).bind(source, start),
            ];
            const copy = () => confirmImageCopy(local.dependencies(), "auth-a", ids.group, {
              source: { kind: "draft", key: source },
              target: { kind: "item", itemId: ids.item },
              finalizeStatements: finalize,
            });
            const confirmOnce = async (): Promise<string> => {
              const existing = local.sqlite.prepare("SELECT image_key AS imageKey FROM merch_items WHERE id = ?")
                .get(ids.item) as { imageKey: string } | undefined;
              if (existing !== undefined) return existing.imageKey;
              const result = await copy();
              return result.imageKey;
            };
            let success = false;
            for (const mode of modes) {
              local.storage.clearFailures();
              failFinalBatch = mode === "final";
              if (mode === "get") local.storage.failGet(new Error("property get failure"));
              if (mode === "put") local.storage.failPut(new Error("property put failure"));
              try {
                await confirmOnce();
                success = true;
              } catch (error) {
                if (isGuardFailure(error)) {
                  expect(mode).toBe("final");
                } else {
                  expect(error).toBeInstanceOf(GroupError);
                  if (!(error instanceof GroupError)) throw error;
                  expect(["unavailable", "retry_later"]).toContain(error.code);
                }
              }
            }
            failFinalBatch = false;
            local.storage.clearFailures();
            if (!success) await confirmOnce();
            const firstResult = await confirmOnce();
            const secondResult = await confirmOnce();
            expect(secondResult).toBe(firstResult);
            expect(local.sqlite.prepare("SELECT count(*) AS n FROM merch_items").get()).toMatchObject({ n: 1 });
            expect(local.sqlite.prepare("SELECT count(*) AS n FROM merch_drafts").get()).toMatchObject({ n: 0 });
            expect(local.sqlite.prepare("SELECT count(*) AS n FROM merch_image_confirmations").get())
              .toMatchObject({ n: 0 });
            expect(local.sqlite.prepare("SELECT count(*) AS n FROM merch_object_deletions WHERE object_key = ?").get(source))
              .toMatchObject({ n: 1 });
            const imageKey = firstResult;
            expect(imageKey.startsWith(`${itemDestination(ids.upload)}/`)).toBe(true);
            expect(local.sqlite.prepare("SELECT image_key AS imageKey FROM merch_items WHERE id = ?").get(ids.item))
              .toMatchObject({ imageKey });
            expect([...local.storage.objects.keys()].sort()).toEqual([source, imageKey].sort());
            expect(local.storage.objects.get(imageKey)?.bytes).toEqual(jpeg);
          } finally {
            local.close();
          }
        },
      ),
      { numRuns: 20 },
    );
  });
});
