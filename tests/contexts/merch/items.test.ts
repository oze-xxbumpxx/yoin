import fc from "fast-check";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GroupError } from "../../../src/contexts/group/index.ts";
import type { GroupDatabase, GroupStatement } from "../../../src/contexts/group/index.ts";
import {
  deleteMerchItem,
  getMerchItemDeletionImpact,
  updateMerchItem,
} from "../../../src/contexts/merch/items.ts";
import type { MerchItemWriteOptions } from "../../../src/contexts/merch/items.ts";
import { readMerchImage } from "../../../src/contexts/merch/images.ts";
import {
  merchItemObjectKey,
  merchR2UsageMonth,
  merchUploadObjectKey,
} from "../../../src/contexts/merch/index.ts";
import { deleteMerchBuyer, putMerchBuyer } from "../../../src/contexts/merch/buyers.ts";
import { deleteMerchRequest, putMerchRequest } from "../../../src/contexts/merch/requests.ts";
import type { MerchStorage, MerchStorageValue } from "../../../src/contexts/merch/storage.ts";
import {
  insertConcert,
  insertGroup,
  insertMember,
  insertMerchBuyer,
  insertMerchItem,
  insertMerchList,
  insertMerchRequest,
  insertMerchUploadGrant,
  insertTour,
  insertUser,
  insertVenue,
} from "./write-test-utils.ts";

const migrations = "db/migrations";
const migrationFiles = readdirSync(migrations).filter((file) => file.endsWith(".sql")).sort();
const start = Date.UTC(2027, 0, 10, 12);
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
  outsider: fixedId(4),
  group: fixedId(10),
  otherGroup: fixedId(11),
  venue: fixedId(20),
  otherVenue: fixedId(21),
  tour: fixedId(30),
  osaka: fixedId(40),
  nagoya: fixedId(41),
  otherConcert: fixedId(42),
  item: fixedId(50),
  item2: fixedId(51),
  controlItem: fixedId(52),
  otherGroupItem: fixedId(53),
  osakaList: fixedId(60),
  nagoyaList: fixedId(61),
  upload: fixedId(70),
  upload2: fixedId(71),
  upload3: fixedId(72),
  upload4: fixedId(73),
  oldUpload: fixedId(74),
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
  let putHook: ((key: string) => void) | null = null;
  const storage: MerchStorage = {
    async put(key, value, options) {
      puts.push(key);
      objects.set(key, {
        bytes: await valueBytes(value),
        contentType: options?.httpMetadata?.contentType ?? "application/octet-stream",
      });
      if (putHook !== null) putHook(key);
    },
    async get(key) {
      gets.push(key);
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
    onPut(hook: ((key: string) => void) | null) {
      putHook = hook;
    },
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
  insertUser(sqlite, { id: ids.outsider, authUserId: "auth-out", displayName: "Out" });
  insertGroup(sqlite, { id: ids.group, name: "G", ownerUserId: ids.userA });
  insertGroup(sqlite, { id: ids.otherGroup, name: "J", ownerUserId: ids.outsider });
  insertMember(sqlite, { groupId: ids.group, userId: ids.userA, joinedAt: joinedAtA });
  insertMember(sqlite, { groupId: ids.group, userId: ids.userB, joinedAt: joinedAtA + 1 });
  insertMember(sqlite, { groupId: ids.group, userId: ids.userC, joinedAt: joinedAtA + 2 });
  insertMember(sqlite, { groupId: ids.otherGroup, userId: ids.outsider, joinedAt: joinedAtA });
  insertVenue(sqlite, { id: ids.venue, groupId: ids.group, name: "Hall" });
  insertVenue(sqlite, { id: ids.otherVenue, groupId: ids.otherGroup, name: "Other hall" });
  insertTour(sqlite, { id: ids.tour, groupId: ids.group, name: "Tour" });
  insertConcert(sqlite, {
    id: ids.osaka,
    groupId: ids.group,
    venueId: ids.venue,
    title: "Osaka",
    date: "2027-01-20",
    tourId: ids.tour,
  });
  insertConcert(sqlite, {
    id: ids.nagoya,
    groupId: ids.group,
    venueId: ids.venue,
    title: "Nagoya",
    date: "2027-01-22",
    tourId: ids.tour,
  });
  insertConcert(sqlite, {
    id: ids.otherConcert,
    groupId: ids.otherGroup,
    venueId: ids.otherVenue,
    title: "Other concert",
    date: "2027-01-20",
  });
  insertMerchList(sqlite, { id: ids.osakaList, groupId: ids.group, concertId: ids.osaka });
  insertMerchList(sqlite, { id: ids.nagoyaList, groupId: ids.group, concertId: ids.nagoya });
  let clock = start;
  let generationIndex = 0;
  return {
    sqlite,
    db,
    storage,
    dependencies(): MerchItemWriteOptions {
      return {
        db,
        storage: storage.storage,
        now: () => clock,
        newGeneration: () => fixedId(1_000 + generationIndex++),
      };
    },
    deleteOptions() {
      return { db, now: () => clock };
    },
    readOptions() {
      return { db };
    },
    imageDependencies() {
      return { db, storage: storage.storage, now: () => clock };
    },
    close() {
      sqlite.close();
    },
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

function addItem(itemId = ids.item, imageKey: string | null = null) {
  insertMerchItem(fixture.sqlite, {
    id: itemId,
    groupId: ids.group,
    tourId: ids.tour,
    name: "Tシャツ",
    price: 5_000,
    imageKey,
    position: 1,
  });
}

function addControlRows() {
  insertMerchItem(fixture.sqlite, {
    id: ids.controlItem,
    groupId: ids.group,
    concertId: ids.osaka,
    name: "大阪限定タオル",
    price: 2_000,
    position: 2,
  });
  insertMerchRequest(fixture.sqlite, {
    id: fixedId(90),
    merchListId: ids.osakaList,
    merchItemId: ids.controlItem,
    requestedBy: ids.userC,
    quantity: 1,
  });
}

function uploadKey(uploadId = ids.upload, userId = ids.userB, groupId = ids.group): string {
  return merchUploadObjectKey(groupId, userId, uploadId);
}

function itemImageKey(uploadId = ids.upload, itemId = ids.item): string {
  return merchItemObjectKey(ids.group, itemId, uploadId);
}

function generatedItemKey(uploadId = ids.upload, itemId = ids.item, generationIndex = 0): string {
  return `${itemImageKey(uploadId, itemId)}/${fixedId(1_000 + generationIndex)}`;
}

function seedUpload(uploadId = ids.upload, bytes = png, userId = ids.userB, groupId = ids.group): string {
  const key = uploadKey(uploadId, userId, groupId);
  insertMerchUploadGrant(fixture.sqlite, { objectKey: key, expiresAt: start + 60_000 });
  fixture.storage.seed(key, bytes, "image/png");
  return key;
}

function count(table: string, where = "1 = 1", ...values: (string | number)[]): number {
  return Number(fixture.sqlite.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${where}`).get(...values)?.n);
}

async function expectGroupError(promise: Promise<unknown>, code: string): Promise<GroupError> {
  const error = await promise.then(() => null).catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(GroupError);
  if (!(error instanceof GroupError)) throw new Error("Expected a GroupError");
  expect(error.code).toBe(code);
  return error;
}

function objectDeletionPresent(key: string): boolean {
  return fixture.sqlite.prepare("SELECT 1 AS present FROM merch_object_deletions WHERE object_key = ?").get(key) !== undefined;
}

describe("MC07 merch item update and delete", () => {
  it("MP-07 lets a member update name, price and image, then treats the same PATCH as the same image without another copy", async () => {
    const oldKey = itemImageKey(ids.oldUpload);
    addItem(ids.item, oldKey);
    fixture.storage.seed(oldKey, jpeg, "image/jpeg");
    const source = seedUpload();
    const input = { name: "新しいTシャツ", price: 0, uploadKey: source };

    const result = await updateMerchItem(fixture.dependencies(), "auth-b", ids.group, ids.item, input);
    const newKey = generatedItemKey(ids.upload);
    expect(result).toEqual({
      id: ids.item,
      name: "新しいTシャツ",
      price: 0,
      imageKey: newKey,
      owner: { kind: "tour", id: ids.tour },
      position: 1,
    });
    expect(fixture.storage.objects.get(newKey)).toMatchObject({ bytes: png, contentType: "image/png" });
    expect(fixture.storage.puts).toEqual([newKey]);
    expect(objectDeletionPresent(oldKey)).toBe(true);
    expect(objectDeletionPresent(newKey)).toBe(false);
    expect(fixture.sqlite.prepare("SELECT tour_id AS tourId, concert_id AS concertId FROM merch_items WHERE id = ?").get(ids.item))
      .toMatchObject({ tourId: ids.tour, concertId: null });

    fixture.sqlite.prepare("DELETE FROM merch_upload_grants WHERE object_key = ?").run(source);
    const repeated = await updateMerchItem(fixture.dependencies(), "auth-b", ids.group, ids.item, input);
    expect(repeated).toEqual(result);
    expect(fixture.storage.puts).toEqual([newKey]);
    expect(objectDeletionPresent(newKey)).toBe(false);
    expect(count("merch_object_deletions", "object_key = ?", oldKey)).toBe(1);
    expect(count("merch_image_confirmations")).toBe(0);
  });

  it("clears an image with uploadKey null and queues only the old key in the same write", async () => {
    const oldKey = itemImageKey(ids.oldUpload);
    addItem(ids.item, oldKey);
    const result = await updateMerchItem(fixture.dependencies(), "auth-c", ids.group, ids.item, { uploadKey: null });
    expect(result.imageKey).toBeNull();
    expect(fixture.sqlite.prepare("SELECT image_key AS imageKey FROM merch_items WHERE id = ?").get(ids.item))
      .toMatchObject({ imageKey: null });
    expect(objectDeletionPresent(oldKey)).toBe(true);
    expect(fixture.storage.puts).toEqual([]);
    expect(fixture.storage.gets).toEqual([]);

    await updateMerchItem(fixture.dependencies(), "auth-c", ids.group, ids.item, { uploadKey: null });
    expect(count("merch_object_deletions", "object_key = ?", oldKey)).toBe(1);
  });

  it("MB-01 accepts one to 200 code points and rejects empty and 201-code-point names", async () => {
    addItem();
    for (const name of ["", "あ".repeat(201)]) {
      const error = await expectGroupError(
        updateMerchItem(fixture.dependencies(), "auth-b", ids.group, ids.item, { name }),
        "invalid_input",
      );
      expect(error.details.errors?.[0]?.path).toBe("name");
    }
    expect(fixture.sqlite.prepare("SELECT name FROM merch_items WHERE id = ?").get(ids.item)).toMatchObject({ name: "Tシャツ" });

    const one = "🙂";
    const long = `🙂${"e\u0301".repeat(99)}あ`;
    await expect(updateMerchItem(fixture.dependencies(), "auth-b", ids.group, ids.item, { name: one })).resolves.toMatchObject({ name: one });
    expect([...long]).toHaveLength(200);
    await expect(updateMerchItem(fixture.dependencies(), "auth-b", ids.group, ids.item, { name: long })).resolves.toMatchObject({ name: long });
  });

  it("MB-02 accepts null, zero and 999,999 yen, and rejects negative, fractional and 1,000,000 yen prices", async () => {
    addItem();
    for (const price of [-1, 1.5, 1_000_000]) {
      await expectGroupError(updateMerchItem(fixture.dependencies(), "auth-b", ids.group, ids.item, { price }), "invalid_input");
    }
    for (const price of [null, 0, 999_999]) {
      await expect(updateMerchItem(fixture.dependencies(), "auth-b", ids.group, ids.item, { price })).resolves.toMatchObject({ price });
      expect(fixture.sqlite.prepare("SELECT price FROM merch_items WHERE id = ?").get(ids.item)).toMatchObject({ price });
    }
  });

  it("MI-26 rejects upload keys without a live grant for this member and group before copying", async () => {
    addItem();
    const missing = uploadKey(ids.upload);
    const expired = seedUpload(ids.upload2);
    fixture.sqlite.prepare("UPDATE merch_upload_grants SET expires_at = ? WHERE object_key = ?").run(start - 1, expired);
    const otherUser = uploadKey(ids.upload3, ids.userA, ids.group);
    const otherGroup = uploadKey(ids.upload4, ids.userB, ids.otherGroup);
    insertMerchUploadGrant(fixture.sqlite, { objectKey: otherUser, expiresAt: start + 60_000 });
    insertMerchUploadGrant(fixture.sqlite, { objectKey: otherGroup, expiresAt: start + 60_000 });

    for (const key of [missing, expired, otherUser, otherGroup, "uploads/not-a-key"]) {
      await expectGroupError(
        updateMerchItem(fixture.dependencies(), "auth-b", ids.group, ids.item, { uploadKey: key }),
        "not_found",
      );
    }
    expect(count("merch_image_confirmations")).toBe(0);
    expect(fixture.storage.puts).toEqual([]);
    expect(fixture.storage.gets).toEqual([]);
    expect(fixture.sqlite.prepare("SELECT 1 AS present FROM merch_r2_usage WHERE month = ?").get(month)).toBeUndefined();
  });

  it("does not overwrite an image that changed between copy start and the final batch", async () => {
    const oldKey = itemImageKey(ids.oldUpload);
    addItem(ids.item, oldKey);
    const source = seedUpload();
    const destination = generatedItemKey(ids.upload);
    fixture.storage.onPut((key) => {
      if (key === destination) {
        fixture.sqlite.prepare("UPDATE merch_items SET image_key = ? WHERE id = ?").run("groups/changed-image", ids.item);
      }
    });
    await expectGroupError(
      updateMerchItem(fixture.dependencies(), "auth-b", ids.group, ids.item, { name: "競合", uploadKey: source }),
      "not_found",
    );
    fixture.storage.onPut(null);
    expect(fixture.sqlite.prepare("SELECT name, image_key AS imageKey FROM merch_items WHERE id = ?").get(ids.item))
      .toMatchObject({ name: "Tシャツ", imageKey: "groups/changed-image" });
    expect(fixture.storage.objects.has(destination)).toBe(false);
    expect(objectDeletionPresent(oldKey)).toBe(false);
  });

  it("MP-08 returns requester names, quantities and buyer names only for concerts with impact", async () => {
    addItem();
    addControlRows();
    insertMerchRequest(fixture.sqlite, {
      id: fixedId(91),
      merchListId: ids.osakaList,
      merchItemId: ids.item,
      requestedBy: ids.userC,
      quantity: 1,
    });
    insertMerchRequest(fixture.sqlite, {
      id: fixedId(92),
      merchListId: ids.osakaList,
      merchItemId: ids.item,
      requestedBy: ids.userB,
      quantity: 2,
    });
    insertMerchBuyer(fixture.sqlite, {
      merchListId: ids.osakaList,
      merchItemId: ids.item,
      userId: ids.userA,
      purchaseStatus: "bought",
    });
    const result = await getMerchItemDeletionImpact(fixture.readOptions(), "auth-c", ids.group, ids.item);
    expect(result).toEqual({
      impacts: [
        {
          concertId: ids.osaka,
          requests: [
            { userId: ids.userB, displayName: "Ben", quantity: 2 },
            { userId: ids.userC, displayName: "Coco", quantity: 1 },
          ],
          buyer: { userId: ids.userA, displayName: "Aya" },
        },
      ],
    });
  });

  it("keeps requests and buyers in the deletion impact while member cleanup is still running", async () => {
    addItem();
    insertMerchRequest(fixture.sqlite, {
      id: fixedId(95),
      merchListId: ids.osakaList,
      merchItemId: ids.item,
      requestedBy: ids.userC,
      quantity: 3,
    });
    insertMerchBuyer(fixture.sqlite, {
      merchListId: ids.osakaList,
      merchItemId: ids.item,
      userId: ids.userC,
    });
    fixture.sqlite.prepare("UPDATE groups_members SET status = 'leaving' WHERE group_id = ? AND user_id = ?")
      .run(ids.group, ids.userC);
    fixture.sqlite.prepare("UPDATE groups_users SET status = 'withdrawing' WHERE id = ?").run(ids.userC);

    const result = await getMerchItemDeletionImpact(fixture.readOptions(), "auth-b", ids.group, ids.item);
    expect(result).toEqual({
      impacts: [
        {
          concertId: ids.osaka,
          requests: [{ userId: ids.userC, displayName: "Coco", quantity: 3 }],
          buyer: { userId: ids.userC, displayName: "Coco" },
        },
      ],
    });
  });

  it("MP-09 deletes an item without requests or buyers, and a repeated delete is not_found", async () => {
    addItem();
    await expect(getMerchItemDeletionImpact(fixture.readOptions(), "auth-b", ids.group, ids.item)).resolves.toEqual({ impacts: [] });
    await expect(deleteMerchItem(fixture.deleteOptions(), "auth-b", ids.group, ids.item)).resolves.toBeUndefined();
    expect(count("merch_items", "id = ?", ids.item)).toBe(0);
    await expectGroupError(deleteMerchItem(fixture.deleteOptions(), "auth-b", ids.group, ids.item), "not_found");
    await expectGroupError(getMerchItemDeletionImpact(fixture.readOptions(), "auth-b", ids.group, ids.item), "not_found");
  });

  it("MP-10 cascades requests, buyers and purchase status in every concert and makes the image unreadable before R2 cleanup", async () => {
    const imageKey = itemImageKey(ids.oldUpload);
    addItem(ids.item, imageKey);
    addControlRows();
    fixture.storage.seed(imageKey, jpeg, "image/jpeg");
    for (const listId of [ids.osakaList, ids.nagoyaList]) {
      insertMerchRequest(fixture.sqlite, {
        id: fixedId(listId === ids.osakaList ? 93 : 94),
        merchListId: listId,
        merchItemId: ids.item,
        requestedBy: ids.userB,
        quantity: 2,
      });
      insertMerchBuyer(fixture.sqlite, {
        merchListId: listId,
        merchItemId: ids.item,
        userId: ids.userA,
        purchaseStatus: "bought",
      });
    }

    await deleteMerchItem(fixture.deleteOptions(), "auth-b", ids.group, ids.item);
    expect(count("merch_items", "id = ?", ids.item)).toBe(0);
    expect(count("merch_requests", "merch_item_id = ?", ids.item)).toBe(0);
    expect(count("merch_buyers", "merch_item_id = ?", ids.item)).toBe(0);
    expect(count("merch_requests", "merch_item_id = ?", ids.controlItem)).toBe(1);
    expect(objectDeletionPresent(imageKey)).toBe(true);
    expect(fixture.storage.objects.has(imageKey)).toBe(true);
    await expectGroupError(readMerchImage(fixture.imageDependencies(), "auth-b", ids.group, imageKey), "not_found");
  });

  it("ME-08 leaves no rows whether a write or the item deletion is ordered first", async () => {
    addItem();
    await deleteMerchItem(fixture.deleteOptions(), "auth-b", ids.group, ids.item);
    await expectGroupError(
      putMerchRequest({ db: fixture.db, now: () => start }, "auth-b", ids.group, ids.osaka, ids.item, { quantity: 2 }),
      "not_found",
    );
    expect(count("merch_requests", "merch_item_id = ?", ids.item)).toBe(0);

    insertMerchItem(fixture.sqlite, {
      id: ids.item2,
      groupId: ids.group,
      tourId: ids.tour,
      name: "タオル",
      price: 2_000,
      position: 2,
    });
    await putMerchRequest({ db: fixture.db, now: () => start }, "auth-b", ids.group, ids.osaka, ids.item2, { quantity: 2 });
    await putMerchBuyer({ db: fixture.db, now: () => start }, "auth-b", ids.group, ids.osaka, ids.item2, { userId: ids.userA });
    expect(count("merch_requests", "merch_item_id = ?", ids.item2)).toBe(1);
    expect(count("merch_buyers", "merch_item_id = ?", ids.item2)).toBe(1);
    await deleteMerchItem(fixture.deleteOptions(), "auth-b", ids.group, ids.item2);
    expect(count("merch_requests", "merch_item_id = ?", ids.item2)).toBe(0);
    expect(count("merch_buyers", "merch_item_id = ?", ids.item2)).toBe(0);
  });

  it("rejects non-members and items in another group without side effects", async () => {
    addItem();
    insertMerchItem(fixture.sqlite, {
      id: ids.otherGroupItem,
      groupId: ids.otherGroup,
      concertId: ids.otherConcert,
      name: "別グループ",
      price: 1_000,
      position: 1,
    });
    await expectGroupError(updateMerchItem(fixture.dependencies(), null, ids.group, ids.item, { name: "x" }), "unauthenticated");
    await expectGroupError(updateMerchItem(fixture.dependencies(), "auth-out", ids.group, ids.item, { name: "x" }), "not_found");
    await expectGroupError(deleteMerchItem(fixture.deleteOptions(), "auth-out", ids.group, ids.item), "not_found");
    await expectGroupError(getMerchItemDeletionImpact(fixture.readOptions(), "auth-b", ids.group, ids.otherGroupItem), "not_found");
    expect(fixture.sqlite.prepare("SELECT name FROM merch_items WHERE id = ?").get(ids.item)).toMatchObject({ name: "Tシャツ" });
    expect(count("merch_object_deletions")).toBe(0);
  });

  it("MF-01 never leaves requests or buyers pointing at a deleted item", async () => {
    const operation = fc.constantFrom("request", "buyer", "deleteRequest", "deleteBuyer", "deleteItem");
    await fc.assert(
      fc.asyncProperty(fc.array(operation, { minLength: 1, maxLength: 12 }), async (operations) => {
        const local = createFixture();
        try {
          insertMerchItem(local.sqlite, {
            id: ids.item,
            groupId: ids.group,
            tourId: ids.tour,
            name: "Tシャツ",
            price: 5_000,
            position: 1,
          });
          const writeOptions = { db: local.db, now: () => start };
          let itemDeleted = false;
          let requestOpen = false;
          let buyerOpen = false;
          const call = async (action: () => Promise<unknown>) => action().then(() => true).catch(() => false);
          for (const next of operations) {
            if (next === "request") {
              const ok = await call(() => putMerchRequest(writeOptions, "auth-b", ids.group, ids.osaka, ids.item, { quantity: 2 }));
              expect(ok).toBe(!itemDeleted);
              if (ok) requestOpen = true;
            } else if (next === "buyer") {
              const ok = await call(() => putMerchBuyer(writeOptions, "auth-b", ids.group, ids.osaka, ids.item, { userId: ids.userA }));
              expect(ok).toBe(!itemDeleted);
              if (ok) buyerOpen = true;
            } else if (next === "deleteRequest") {
              const ok = await call(() => deleteMerchRequest(writeOptions, "auth-b", ids.group, ids.osaka, ids.item));
              if (ok) requestOpen = false;
            } else if (next === "deleteBuyer") {
              const ok = await call(() => deleteMerchBuyer(writeOptions, "auth-b", ids.group, ids.osaka, ids.item));
              if (ok) buyerOpen = false;
            } else {
              const ok = await call(() => deleteMerchItem({ db: local.db, now: () => start }, "auth-b", ids.group, ids.item));
              expect(ok).toBe(!itemDeleted);
              if (ok) {
                itemDeleted = true;
                requestOpen = false;
                buyerOpen = false;
              }
            }
          }
          const requestCount = Number(local.sqlite.prepare("SELECT count(*) AS n FROM merch_requests WHERE merch_item_id = ?").get(ids.item)?.n);
          const buyerCount = Number(local.sqlite.prepare("SELECT count(*) AS n FROM merch_buyers WHERE merch_item_id = ?").get(ids.item)?.n);
          if (itemDeleted) {
            expect(requestCount).toBe(0);
            expect(buyerCount).toBe(0);
          } else {
            expect(requestCount > 0).toBe(requestOpen);
            expect(buyerCount > 0).toBe(buyerOpen);
          }
        } finally {
          local.close();
        }
      }),
      { numRuns: 25 },
    );
  });
});
