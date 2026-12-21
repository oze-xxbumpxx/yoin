import fc from "fast-check";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import {
  cleanupExpiredUploads,
  processImageConfirmations,
  processImageDeletions,
} from "../../../src/contexts/merch/image-cleanup.ts";
import type { MerchImageCleanupDependencies } from "../../../src/contexts/merch/image-cleanup.ts";
import { confirmImageCopy } from "../../../src/contexts/merch/image-copy.ts";
import { createImageUpload } from "../../../src/contexts/merch/images.ts";
import { merchImageObjectCountSql, merchR2ObjectLimit, merchR2UsageMonth } from "../../../src/contexts/merch/index.ts";
import type { MerchStorage, MerchStorageValue } from "../../../src/contexts/merch/storage.ts";
import { GroupError, groupQueries } from "../../../src/contexts/group/index.ts";
import type { GroupDatabase, GroupStatement } from "../../../src/contexts/group/index.ts";
import {
  insertConcert,
  insertGroup,
  insertMember,
  insertMerchImageConfirmation,
  insertMerchObjectDeletion,
  insertMerchUploadGrant,
  insertUser,
  insertVenue,
} from "./write-test-utils.ts";

const migrations = "db/migrations";
const start = Date.UTC(2027, 0, 10, 12);
const minute = 60_000;
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const encoder = new TextEncoder();

function fixedId(value: number): string {
  return `00000000-0000-7000-8000-${String(value).padStart(12, "0")}`;
}

const ids = {
  userA: fixedId(1),
  group: fixedId(10),
  venue: fixedId(20),
  concert: fixedId(30),
};

function sqliteDatabase(sqlite: DatabaseSync): GroupDatabase {
  class Statement implements GroupStatement {
    constructor(readonly sql: string, readonly values: (string | number | null)[] = []) {}
    bind(...values: (string | number | null)[]): Statement { return new Statement(this.sql, values); }
    async first<T>(): Promise<T | null> {
      return (sqlite.prepare(this.sql).get(...this.values) as T | undefined) ?? null;
    }
    async all<T>(): Promise<{ results: T[] }> { return this.execute<T>(); }
    execute<T>(): { results: T[] } {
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
  let remainingDeleteFailures = 0;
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
        if (remainingDeleteFailures > 0) {
          remainingDeleteFailures -= 1;
          throw new Error("property delete failure");
        }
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
      objects.set(key, { bytes: new Uint8Array(jpeg), contentType: "image/jpeg" });
    },
    failNextDeletes(count: number) {
      remainingDeleteFailures = count;
    },
  };
}

function applyMigrations(sqlite: DatabaseSync) {
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync(migrations).filter((name) => name.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(join(migrations, file), "utf8"));
  }
}

function createFixture() {
  const sqlite = new DatabaseSync(":memory:");
  applyMigrations(sqlite);
  const db = sqliteDatabase(sqlite);
  const storage = createMemoryStorage();
  insertUser(sqlite, { id: ids.userA, authUserId: "auth-a", displayName: "Aya" });
  insertGroup(sqlite, { id: ids.group, name: "G", ownerUserId: ids.userA });
  insertMember(sqlite, { groupId: ids.group, userId: ids.userA });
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
    db,
    storage,
    tick() {
      clock += 1;
      return clock;
    },
    close() { sqlite.close(); },
  };
}

function countRows(sqlite: DatabaseSync, table: string): number {
  return Number(sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n);
}

function objectCount(sqlite: DatabaseSync): number {
  return Number(sqlite.prepare(merchImageObjectCountSql).get()?.objectCount);
}

function classA(sqlite: DatabaseSync): number {
  const row = sqlite.prepare("SELECT class_a AS classA FROM merch_r2_usage WHERE month = ?")
    .get(merchR2UsageMonth(start)) as { classA: number } | undefined;
  return row?.classA ?? 0;
}

function insertConfirmation(sqlite: DatabaseSync, key: string, startedAt: number) {
  insertMerchImageConfirmation(sqlite, {
    objectKey: key,
    groupId: ids.group,
    userId: ids.userA,
    joinedAt: 0,
    startedAt,
  });
}

async function runCleanup(dependencies: MerchImageCleanupDependencies) {
  await processImageDeletions(dependencies);
  await processImageConfirmations(dependencies);
  await cleanupExpiredUploads({ db: dependencies.db, now: dependencies.now });
}

function cleanupSnapshot(sqlite: DatabaseSync) {
  const read = (table: string) => sqlite.prepare(`SELECT * FROM ${table} ORDER BY 1`).all();
  return JSON.stringify({
    deletions: read("merch_object_deletions"),
    confirmations: read("merch_image_confirmations"),
    grants: read("merch_upload_grants"),
  });
}

function uploadInput() {
  return { contentType: "image/jpeg", contentLength: jpeg.byteLength, body: streamOf(jpeg) };
}

function seedFillerGrants(sqlite: DatabaseSync, count: number, prefix = "uploads/fill") {
  if (count <= 0) return;
  sqlite.exec(`WITH RECURSIVE seq(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM seq WHERE x < ${count})
    INSERT INTO merch_upload_grants (object_key, expires_at)
    SELECT '${prefix}/' || x, ${start - 1} FROM seq`);
}

describe("MC04 R2 cleanup properties", () => {
  it("MF-07 keeps cleanup idempotent across deletion failures, confirmation ages and expiries", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          deletionCount: fc.integer({ min: 0, max: 2 }),
          confirmationAges: fc.array(fc.constantFrom(14, 15, 16), { minLength: 0, maxLength: 2 }),
          uploadOffsets: fc.array(fc.constantFrom(-1, 0, 1), { minLength: 0, maxLength: 2 }),
          failures: fc.integer({ min: 0, max: 2 }),
          duplicateConfirmationDeletion: fc.boolean(),
          duplicateUploadDeletion: fc.boolean(),
        }),
        async (input) => {
          const local = createFixture();
          try {
            local.storage.failNextDeletes(input.failures);
            const expectedConfirmationKeys = new Map<string, number>();
            const expectedUploadKeys = new Map<string, number>();
            for (let index = 0; index < input.deletionCount; index += 1) {
              const key = `groups/g/items/delete-${index}`;
              insertMerchObjectDeletion(local.sqlite, { objectKey: key, requestedAt: start - minute });
              local.storage.seed(key);
            }
            input.confirmationAges.forEach((age, index) => {
              const key = `groups/g/items/confirm-${index}`;
              const startedAt = start - age * minute;
              insertConfirmation(local.sqlite, key, startedAt);
              expectedConfirmationKeys.set(key, age);
              local.storage.seed(key);
              if (input.duplicateConfirmationDeletion) {
                insertMerchObjectDeletion(local.sqlite, { objectKey: key, requestedAt: start - minute });
              }
            });
            input.uploadOffsets.forEach((offset, index) => {
              const key = `uploads/g/u/expire-${index}`;
              insertMerchUploadGrant(local.sqlite, { objectKey: key, expiresAt: start + offset });
              expectedUploadKeys.set(key, offset);
              local.storage.seed(key);
              if (input.duplicateUploadDeletion) {
                insertMerchObjectDeletion(local.sqlite, { objectKey: key, requestedAt: start - minute });
              }
            });

            const rounds = input.failures + 2;
            for (let round = 0; round < rounds; round += 1) {
              await runCleanup({ db: local.db, storage: local.storage.storage, now: () => start });
              const deletionKeys = new Set(
                (local.sqlite.prepare("SELECT object_key AS objectKey FROM merch_object_deletions").all() as { objectKey: string }[])
                  .map((row) => row.objectKey),
              );
              expect(deletionKeys.size).toBe(countRows(local.sqlite, "merch_object_deletions"));
            }

            for (const [key, age] of expectedConfirmationKeys) {
              const row = local.sqlite.prepare("SELECT 1 AS present FROM merch_image_confirmations WHERE object_key = ?").get(key);
              if (age <= 15) expect(row).toMatchObject({ present: 1 });
              else expect(row).toBeUndefined();
            }
            for (const [key, offset] of expectedUploadKeys) {
              const row = local.sqlite.prepare("SELECT 1 AS present FROM merch_upload_grants WHERE object_key = ?").get(key);
              if (offset >= 0) expect(row).toMatchObject({ present: 1 });
              else expect(row).toBeUndefined();
            }
            expect(countRows(local.sqlite, "merch_object_deletions")).toBe(0);
            expect(classA(local.sqlite)).toBe(local.storage.deletes.length);
            const settled = cleanupSnapshot(local.sqlite);
            const objectsSettled = [...local.storage.objects.keys()].sort();
            await runCleanup({ db: local.db, storage: local.storage.storage, now: () => start });
            expect(cleanupSnapshot(local.sqlite)).toBe(settled);
            expect([...local.storage.objects.keys()].sort()).toEqual(objectsSettled);
          } finally {
            local.close();
          }
        },
      ),
      { numRuns: 20 },
    );
  });

  it("MF-03 never lets uploads, confirmation, deletion and cleanup push the counted objects over 4,000", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          initialCount: fc.integer({ min: merchR2ObjectLimit - 5, max: merchR2ObjectLimit - 1 }),
          operations: fc.array(
            fc.oneof(
              fc.record({ type: fc.constant("upload") }),
              fc.record({ type: fc.constant("confirm"), uploadIndex: fc.integer({ min: 0, max: 20 }) }),
              fc.record({ type: fc.constant("delete"), itemIndex: fc.integer({ min: 0, max: 20 }) }),
              fc.record({ type: fc.constant("cleanup") }),
            ),
            { minLength: 4, maxLength: 12 },
          ),
        }),
        async ({ initialCount, operations }) => {
          const local = createFixture();
          try {
            const confirmationKey = "groups/g/items/property-confirmation";
            const deletionKey = "groups/g/items/property-deletion";
            seedFillerGrants(local.sqlite, initialCount - 2);
            insertConfirmation(local.sqlite, confirmationKey, start - 16 * minute);
            insertMerchObjectDeletion(local.sqlite, { objectKey: deletionKey, requestedAt: start - minute });
            expect(objectCount(local.sqlite)).toBe(initialCount);
            const { query } = groupQueries(local.db);
            const uploadKeys: string[] = [];
            const items: { id: string; imageKey: string }[] = [];
            const cleanup = async () => {
              await processImageDeletions({ db: local.db, storage: local.storage.storage, now: () => start });
              await processImageConfirmations({ db: local.db, storage: local.storage.storage, now: () => start });
              await cleanupExpiredUploads({ db: local.db, now: () => start });
            };
            const upload = async () => {
              const before = objectCount(local.sqlite);
              const timestamp = local.tick();
              try {
                const result = await createImageUpload({
                  db: local.db,
                  storage: local.storage.storage,
                  now: () => timestamp,
                }, "auth-a", ids.group, uploadInput());
                expect(before).toBeLessThan(merchR2ObjectLimit);
                uploadKeys.push(result.uploadKey);
              } catch (error) {
                expect(error).toBeInstanceOf(GroupError);
                if (!(error instanceof GroupError)) throw error;
                expect(error.code).toBe("limit_reached");
                expect(before).toBeGreaterThanOrEqual(merchR2ObjectLimit);
              }
            };
            const confirm = async (uploadIndex: number, operationIndex: number) => {
              if (uploadKeys.length === 0) return;
              const sourceKey = uploadKeys[uploadIndex % uploadKeys.length];
              const itemId = fixedId(1000 + operationIndex);
              const before = objectCount(local.sqlite);
              const timestamp = local.tick();
              try {
                const result = await confirmImageCopy({
                  db: local.db,
                  storage: local.storage.storage,
                  now: () => timestamp,
                }, "auth-a", ids.group, {
                  source: { kind: "upload", key: sourceKey },
                  target: { kind: "item", itemId },
                  finalizeStatements: (copy) => [
                    query(`INSERT INTO merch_items (id, group_id, tour_id, concert_id, name, price, image_key, position)
                      VALUES (?, ?, NULL, ?, ?, NULL, ?, ?)`,
                    itemId, ids.group, ids.concert, `Item ${operationIndex}`, copy.destinationKey, operationIndex),
                  ],
                });
                items.push({ id: itemId, imageKey: result.imageKey });
              } catch (error) {
                expect(error).toBeInstanceOf(GroupError);
                if (!(error instanceof GroupError)) throw error;
                expect(error.code).toBe("limit_reached");
                expect(before).toBeGreaterThanOrEqual(merchR2ObjectLimit);
              }
            };
            const deleteItem = async (itemIndex: number) => {
              if (items.length === 0) return;
              const item = items.splice(itemIndex % items.length, 1)[0];
              await local.db.batch([
                query("DELETE FROM merch_items WHERE id = ?", item.id),
                query(`INSERT INTO merch_object_deletions (object_key, requested_at, attempts) VALUES (?, ?, 0)
                  ON CONFLICT(object_key) DO NOTHING`, item.imageKey, start),
              ]);
            };

            for (const [operationIndex, operation] of operations.entries()) {
              if (operation.type === "upload") await upload();
              else if (operation.type === "confirm") await confirm(operation.uploadIndex, operationIndex);
              else if (operation.type === "delete") await deleteItem(operation.itemIndex);
              else await cleanup();
              expect(objectCount(local.sqlite)).toBeLessThanOrEqual(merchR2ObjectLimit);
            }

            seedFillerGrants(local.sqlite, merchR2ObjectLimit - objectCount(local.sqlite), "uploads/final-fill");
            expect(objectCount(local.sqlite)).toBe(merchR2ObjectLimit);
            local.sqlite.prepare(`INSERT INTO merch_drafts (id, group_id, created_by, source, payload, created_at)
              VALUES (?, ?, ?, 'manual', ?, 0)`).run(
              fixedId(2000),
              ids.group,
              ids.userA,
              JSON.stringify({ name: "Imageless draft", price: null, owner: { kind: "concert", id: ids.concert }, imageKey: null }),
            );
            expect(objectCount(local.sqlite)).toBe(merchR2ObjectLimit);
            await upload();
            expect(objectCount(local.sqlite)).toBe(merchR2ObjectLimit);
          } finally {
            local.close();
          }
        },
      ),
      { numRuns: 10 },
    );
  });
});
