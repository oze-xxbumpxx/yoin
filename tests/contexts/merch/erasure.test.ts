import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { leaveErasureJobId } from "../../../src/erasure-types.ts";
import type { ErasureJob, ErasureTarget } from "../../../src/erasure-types.ts";
import type { GroupDatabase, GroupStatement } from "../../../src/contexts/group/index.ts";
import {
  merchDraftObjectKey,
  merchDraftObjectsPrefix,
  merchErasure,
  merchGroupObjectsPrefix,
  merchItemObjectKey,
  merchObjectsChunkSize,
  merchR2UsageMonth,
} from "../../../src/contexts/merch/index.ts";
import type { MerchStorage, MerchStorageObject, MerchStorageValue } from "../../../src/contexts/merch/storage.ts";
import {
  insertGroup,
  insertMember,
  insertMerchBuyer,
  insertMerchDraft,
  insertMerchImageConfirmation,
  insertMerchItem,
  insertMerchList,
  insertMerchRequest,
  insertConcert,
  insertUser,
  insertVenue,
} from "./write-test-utils.ts";

const migrations = "db/migrations";
const start = Date.UTC(2027, 0, 10, 12);
const month = merchR2UsageMonth(start);
const oldJoinedAt = 1_000;
const newJoinedAt = 2_000;

function fixedId(value: number): string {
  return `00000000-0000-7000-8000-${String(value).padStart(12, "0")}`;
}

const ids = {
  userU: fixedId(1),
  userV: fixedId(2),
  group1: fixedId(10),
  group2: fixedId(11),
  venue1: fixedId(20),
  venue2: fixedId(21),
  concert1: fixedId(30),
  concert2: fixedId(31),
  list1: fixedId(40),
  list2: fixedId(41),
  item1: fixedId(50),
  item2: fixedId(51),
  item3: fixedId(52),
  item4: fixedId(53),
  draft1: fixedId(60),
  draft2: fixedId(61),
  upload1: fixedId(70),
  upload2: fixedId(71),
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
        const results = statements.map((statement) => (statement as Statement).execute<T>());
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

function createMemoryStorage() {
  const objects = new Map<string, Uint8Array>();
  const deletes: string[] = [];
  const encoder = new TextEncoder();
  const storage: MerchStorage = {
    async put(key, value: MerchStorageValue) {
      if (typeof value === "string") {
        objects.set(key, encoder.encode(value));
      } else if (value instanceof Uint8Array) {
        objects.set(key, new Uint8Array(value));
      } else {
        throw new Error("unsupported test storage value");
      }
      return null;
    },
    async get(key): Promise<MerchStorageObject | null> {
      const bytes = objects.get(key) ?? null;
      if (bytes === null) return null;
      return {
        body: streamOf(bytes),
        size: bytes.byteLength,
        etag: `etag-${bytes.byteLength}`,
        httpEtag: `"etag-${bytes.byteLength}"`,
        writeHttpMetadata(headers: Headers) {
          headers.set("content-type", "application/octet-stream");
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
    seed(key: string) {
      objects.set(key, encoder.encode("image"));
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
  const db = sqliteDatabase(sqlite);
  const memoryStorage = createMemoryStorage();
  insertUser(sqlite, { id: ids.userU, authUserId: "auth-u", displayName: "Uta" });
  insertUser(sqlite, { id: ids.userV, authUserId: "auth-v", displayName: "Vera" });
  insertGroup(sqlite, { id: ids.group1, name: "G1", ownerUserId: ids.userV });
  insertGroup(sqlite, { id: ids.group2, name: "G2", ownerUserId: ids.userV });
  for (const groupId of [ids.group1, ids.group2]) {
    insertMember(sqlite, { groupId, userId: ids.userU, joinedAt: oldJoinedAt });
    insertMember(sqlite, { groupId, userId: ids.userV, joinedAt: oldJoinedAt });
  }
  insertVenue(sqlite, { id: ids.venue1, groupId: ids.group1, name: "Hall 1" });
  insertVenue(sqlite, { id: ids.venue2, groupId: ids.group2, name: "Hall 2" });
  insertConcert(sqlite, {
    id: ids.concert1,
    groupId: ids.group1,
    venueId: ids.venue1,
    title: "Concert 1",
    date: "2027-01-20",
  });
  insertConcert(sqlite, {
    id: ids.concert2,
    groupId: ids.group2,
    venueId: ids.venue2,
    title: "Concert 2",
    date: "2027-01-21",
  });
  insertMerchList(sqlite, { id: ids.list1, groupId: ids.group1, concertId: ids.concert1 });
  insertMerchList(sqlite, { id: ids.list2, groupId: ids.group2, concertId: ids.concert2 });
  let clock = start;
  return {
    sqlite,
    db,
    storage: memoryStorage,
    erasure: merchErasure({ db, now: () => clock }),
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

function disbandTarget(groupId = ids.group1): ErasureTarget {
  return { kind: "disband", groupId, userId: null, joinedAt: null, acceptedAt: start };
}

function leaveTarget(groupId = ids.group1, userId = ids.userU, joinedAt = oldJoinedAt): ErasureTarget {
  return { kind: "leave", groupId, userId, joinedAt, acceptedAt: start };
}

function withdrawTarget(userId = ids.userU): ErasureTarget {
  return { kind: "withdraw", groupId: null, userId, joinedAt: null, acceptedAt: start };
}

async function runStatements(target: ErasureTarget): Promise<void> {
  await fixture.db.batch(fixture.erasure.statements(target));
}

function count(table: string): number {
  return Number(fixture.sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n);
}

function deletionKeys(): string[] {
  return fixture.sqlite.prepare("SELECT object_key AS objectKey FROM merch_object_deletions ORDER BY object_key")
    .all().map((row) => String(row.objectKey));
}

function usage() {
  const row = fixture.sqlite.prepare("SELECT class_a AS classA, class_b AS classB FROM merch_r2_usage WHERE month = ?")
    .get(month) as { classA: number; classB: number } | undefined;
  return row ?? null;
}

function insertItem(values: {
  id: string;
  groupId?: string;
  concertId?: string;
  imageKey?: string | null;
  position?: number;
}) {
  const groupId = values.groupId ?? ids.group1;
  insertMerchItem(fixture.sqlite, {
    id: values.id,
    groupId,
    concertId: values.concertId ?? (groupId === ids.group1 ? ids.concert1 : ids.concert2),
    name: `Item ${values.id}`,
    imageKey: values.imageKey ?? null,
    position: values.position ?? 1,
  });
}

function insertDraft(values: {
  id: string;
  groupId?: string;
  createdBy?: string;
  imageKey?: string | null;
}) {
  const groupId = values.groupId ?? ids.group1;
  insertMerchDraft(fixture.sqlite, {
    id: values.id,
    groupId,
    createdBy: values.createdBy ?? ids.userU,
    payload: {
      name: `Draft ${values.id}`,
      price: null,
      owner: { kind: "concert", id: groupId === ids.group1 ? ids.concert1 : ids.concert2 },
      imageKey: values.imageKey ?? null,
    },
  });
}

function insertRequest(values: {
  id: string;
  groupId?: string;
  itemId?: string;
  requestedBy?: string;
}) {
  const groupId = values.groupId ?? ids.group1;
  insertMerchRequest(fixture.sqlite, {
    id: values.id,
    merchListId: groupId === ids.group1 ? ids.list1 : ids.list2,
    merchItemId: values.itemId ?? ids.item1,
    requestedBy: values.requestedBy ?? ids.userU,
    quantity: 1,
  });
}

function insertBuyer(values: {
  groupId?: string;
  itemId?: string;
  userId?: string;
  purchaseStatus?: "bought" | "sold_out" | null;
}) {
  const groupId = values.groupId ?? ids.group1;
  insertMerchBuyer(fixture.sqlite, {
    merchListId: groupId === ids.group1 ? ids.list1 : ids.list2,
    merchItemId: values.itemId ?? ids.item1,
    userId: values.userId ?? ids.userU,
    purchaseStatus: values.purchaseStatus ?? null,
  });
}

function insertConfirmation(values: {
  objectKey: string;
  groupId?: string;
  userId?: string;
  joinedAt?: number;
}) {
  insertMerchImageConfirmation(fixture.sqlite, {
    objectKey: values.objectKey,
    groupId: values.groupId ?? ids.group1,
    userId: values.userId ?? ids.userU,
    joinedAt: values.joinedAt ?? oldJoinedAt,
    startedAt: start - 60_000,
  });
}

function requestIds(groupId: string): string[] {
  return fixture.sqlite.prepare(`SELECT r.id FROM merch_requests r
    JOIN merch_lists l ON l.id = r.merch_list_id
    WHERE l.group_id = ? ORDER BY r.id`).all(groupId).map((row) => String(row.id));
}

function buyerKeys(groupId: string): string[] {
  return fixture.sqlite.prepare(`SELECT b.merch_item_id AS itemId, b.user_id AS userId FROM merch_buyers b
    JOIN merch_lists l ON l.id = b.merch_list_id
    WHERE l.group_id = ? ORDER BY b.merch_item_id, b.user_id`).all(groupId)
    .map((row) => `${String(row.itemId)}:${String(row.userId)}`);
}

function draftIds(groupId: string): string[] {
  return fixture.sqlite.prepare("SELECT id FROM merch_drafts WHERE group_id = ? ORDER BY id")
    .all(groupId).map((row) => String(row.id));
}

describe("GM05 merch erasure", () => {
  it("GME-01 moves image keys of confirmed items to the deletion queue before deleting them in a disband", async () => {
    const key1 = merchItemObjectKey(ids.group1, ids.item1, ids.upload1);
    const key2 = merchItemObjectKey(ids.group1, ids.item2, ids.upload2);
    insertItem({ id: ids.item1, imageKey: key1, position: 1 });
    insertItem({ id: ids.item2, imageKey: key2, position: 2 });

    const preview = await fixture.erasure.preview(disbandTarget());
    await runStatements(disbandTarget());

    expect(preview.lost.merchItems).toBe(2);
    expect(deletionKeys()).toEqual([key1, key2].sort());
    expect(count("merch_items")).toBe(0);
  });

  it("GME-02 deletes drafts and confirmations in a disband after moving their image keys", async () => {
    const draftKey = merchDraftObjectKey(ids.group1, ids.userU, oldJoinedAt, ids.draft1, ids.upload1);
    const confirmationKey = merchDraftObjectKey(ids.group1, ids.userU, oldJoinedAt, ids.draft1, ids.upload2);
    insertDraft({ id: ids.draft1, imageKey: draftKey });
    insertConfirmation({ objectKey: confirmationKey });

    await runStatements(disbandTarget());

    expect(count("merch_drafts")).toBe(0);
    expect(count("merch_image_confirmations")).toBe(0);
    expect(deletionKeys()).toEqual([confirmationKey, draftKey].sort());
  });

  it("GME-03 removes lists, items, requests and buyers in a disband", async () => {
    insertItem({ id: ids.item1 });
    insertRequest({ id: "request-1", requestedBy: ids.userU });
    insertBuyer({ userId: ids.userV });

    await runStatements(disbandTarget());

    expect(Number(fixture.sqlite.prepare("SELECT count(*) AS n FROM merch_lists WHERE group_id = ?").get(ids.group1)?.n)).toBe(0);
    expect(Number(fixture.sqlite.prepare("SELECT count(*) AS n FROM merch_lists WHERE group_id = ?").get(ids.group2)?.n)).toBe(1);
    expect(count("merch_items")).toBe(0);
    expect(count("merch_requests")).toBe(0);
    expect(count("merch_buyers")).toBe(0);
  });

  it("GME-04 removes a leaving user's requests, draft and confirmation without removing confirmed items", async () => {
    const draftKey = merchDraftObjectKey(ids.group1, ids.userU, oldJoinedAt, ids.draft1, ids.upload1);
    const confirmationKey = merchDraftObjectKey(ids.group1, ids.userU, oldJoinedAt, ids.draft1, ids.upload2);
    insertItem({ id: ids.item1, position: 1 });
    insertItem({ id: ids.item2, position: 2 });
    insertRequest({ id: "request-u-1", itemId: ids.item1, requestedBy: ids.userU });
    insertRequest({ id: "request-u-2", itemId: ids.item2, requestedBy: ids.userU });
    insertRequest({ id: "request-v", itemId: ids.item1, requestedBy: ids.userV });
    insertDraft({ id: ids.draft1, imageKey: draftKey });
    insertConfirmation({ objectKey: confirmationKey });

    await runStatements(leaveTarget());

    expect(requestIds(ids.group1)).toEqual(["request-v"]);
    expect(count("merch_drafts")).toBe(0);
    expect(count("merch_image_confirmations")).toBe(0);
    expect(deletionKeys()).toEqual([confirmationKey, draftKey].sort());
    expect(count("merch_items")).toBe(2);
  });

  it("GME-05 deletes buyer assignment rows and leaves the items unassigned", async () => {
    insertItem({ id: ids.item1, position: 1 });
    insertItem({ id: ids.item2, position: 2 });
    insertBuyer({ itemId: ids.item1, userId: ids.userU, purchaseStatus: "bought" });
    insertBuyer({ itemId: ids.item2, userId: ids.userU, purchaseStatus: "sold_out" });

    await runStatements(leaveTarget());

    expect(count("merch_buyers")).toBe(0);
    expect(count("merch_items")).toBe(2);
  });

  it("GME-06 applies a withdrawal to every group while confirmed item images remain", async () => {
    const keys = {
      item1: merchItemObjectKey(ids.group1, ids.item1, ids.upload1),
      item2: merchItemObjectKey(ids.group2, ids.item2, ids.upload2),
      draft1: merchDraftObjectKey(ids.group1, ids.userU, oldJoinedAt, ids.draft1, ids.upload1),
      draft2: merchDraftObjectKey(ids.group2, ids.userU, oldJoinedAt, ids.draft2, ids.upload2),
      confirmation1: `confirm-1-${ids.upload1}`,
      confirmation2: `confirm-2-${ids.upload2}`,
    };
    insertItem({ id: ids.item1, groupId: ids.group1, imageKey: keys.item1, position: 1 });
    insertItem({ id: ids.item2, groupId: ids.group2, imageKey: keys.item2, position: 1 });
    insertRequest({ id: "request-g1", groupId: ids.group1, itemId: ids.item1 });
    insertRequest({ id: "request-g2", groupId: ids.group2, itemId: ids.item2 });
    insertBuyer({ groupId: ids.group1, itemId: ids.item1 });
    insertBuyer({ groupId: ids.group2, itemId: ids.item2 });
    insertDraft({ id: ids.draft1, groupId: ids.group1, imageKey: keys.draft1 });
    insertDraft({ id: ids.draft2, groupId: ids.group2, imageKey: keys.draft2 });
    insertConfirmation({ objectKey: keys.confirmation1, groupId: ids.group1 });
    insertConfirmation({ objectKey: keys.confirmation2, groupId: ids.group2 });

    await runStatements(withdrawTarget());

    expect(count("merch_requests")).toBe(0);
    expect(count("merch_buyers")).toBe(0);
    expect(count("merch_drafts")).toBe(0);
    expect(count("merch_image_confirmations")).toBe(0);
    expect(deletionKeys()).toEqual([
      keys.confirmation1,
      keys.confirmation2,
      keys.draft1,
      keys.draft2,
    ].sort());
    expect(count("merch_items")).toBe(2);
    const imageKeys = fixture.sqlite.prepare("SELECT image_key AS imageKey FROM merch_items ORDER BY image_key")
      .all().map((row) => String(row.imageKey));
    expect(imageKeys).toEqual([keys.item1, keys.item2].sort());
    expect(deletionKeys()).not.toContain(keys.item1);
    expect(deletionKeys()).not.toContain(keys.item2);
  });

  it("GME-07 counts preview rows with the same conditions used by the deletion statements", async () => {
    insertItem({ id: ids.item1, position: 1 });
    insertItem({ id: ids.item2, position: 2 });
    insertRequest({ id: "request-1", itemId: ids.item1 });
    insertDraft({ id: ids.draft1 });
    insertBuyer({ itemId: ids.item1 });
    insertBuyer({ itemId: ids.item2 });

    const preview = await fixture.erasure.preview(leaveTarget());

    expect(preview.lost.merchRequests).toBe(1);
    expect(preview.lost.merchDrafts).toBe(1);
    expect(preview.lost.merchBuyerAssignments).toBe(2);
    expect(preview.lost.merchItems).toBe(0);
    await runStatements(leaveTarget());
    expect(count("merch_requests")).toBe(0);
    expect(count("merch_drafts")).toBe(0);
    expect(count("merch_buyers")).toBe(0);
    expect(count("merch_items")).toBe(2);
  });

  it("GME-08 moves image keys idempotently when the same statements run twice", async () => {
    const itemKey = merchItemObjectKey(ids.group1, ids.item1, ids.upload1);
    const draftKey = merchDraftObjectKey(ids.group1, ids.userU, oldJoinedAt, ids.draft1, ids.upload1);
    const confirmationKey = `confirmation-${ids.upload1}`;
    insertItem({ id: ids.item1, imageKey: itemKey });
    insertDraft({ id: ids.draft1, imageKey: draftKey });
    insertConfirmation({ objectKey: confirmationKey });
    const statements = fixture.erasure.statements(disbandTarget());

    await fixture.db.batch(statements);
    const first = fixture.sqlite.prepare("SELECT * FROM merch_object_deletions ORDER BY object_key").all();
    await fixture.db.batch(statements);
    const second = fixture.sqlite.prepare("SELECT * FROM merch_object_deletions ORDER BY object_key").all();

    expect(second).toEqual(first);
    expect(deletionKeys()).toEqual([confirmationKey, draftKey, itemKey].sort());
    expect(new Set(deletionKeys()).size).toBe(deletionKeys().length);
  });

  it("GME-09 does not change another group or another person", async () => {
    insertItem({ id: ids.item1, groupId: ids.group1, position: 1 });
    insertItem({ id: ids.item2, groupId: ids.group2, position: 1 });
    insertItem({ id: ids.item3, groupId: ids.group2, position: 2 });
    insertRequest({ id: "request-g1-u", groupId: ids.group1, itemId: ids.item1, requestedBy: ids.userU });
    insertRequest({ id: "request-g2-u", groupId: ids.group2, itemId: ids.item2, requestedBy: ids.userU });
    insertRequest({ id: "request-g2-v", groupId: ids.group2, itemId: ids.item2, requestedBy: ids.userV });
    insertBuyer({ groupId: ids.group2, itemId: ids.item2, userId: ids.userU });
    insertBuyer({ groupId: ids.group2, itemId: ids.item3, userId: ids.userV });
    insertDraft({ id: ids.draft1, groupId: ids.group2, createdBy: ids.userU });
    insertDraft({ id: ids.draft2, groupId: ids.group2, createdBy: ids.userV });
    const before = {
      requests: requestIds(ids.group2),
      buyers: buyerKeys(ids.group2),
      drafts: draftIds(ids.group2),
    };

    await runStatements(leaveTarget(ids.group1, ids.userU));

    expect(requestIds(ids.group1)).toEqual([]);
    expect(requestIds(ids.group2)).toEqual(before.requests);
    expect(buyerKeys(ids.group2)).toEqual(before.buyers);
    expect(draftIds(ids.group2)).toEqual(before.drafts);
  });

  it("GME-10 uses only the old joined_at prefixes and keeps objects from a rejoined membership", async () => {
    const oldPrefix = merchDraftObjectsPrefix(ids.group1, ids.userU, oldJoinedAt);
    const newPrefix = merchDraftObjectsPrefix(ids.group1, ids.userU, newJoinedAt);
    const oldKey = `${oldPrefix}draft/upload`;
    const lateOldKey = `${oldPrefix}draft/late-upload`;
    const newKey = `${newPrefix}draft/upload`;
    fixture.storage.seed(oldKey);
    fixture.storage.seed(newKey);
    const job: ErasureJob = {
      id: leaveErasureJobId(ids.group1, ids.userU),
      kind: "leave",
      groupId: ids.group1,
      userId: ids.userU,
      draftsPrefixes: [oldPrefix],
      step: "objects",
      status: "running",
      attempts: 0,
      lastError: null,
      createdAt: start,
      updatedAt: start,
      queuedAt: start,
    };

    expect(fixture.erasure.objectPrefixes(job)).toEqual([oldPrefix]);
    const first = await fixture.erasure.deleteObjectsChunk({ storage: fixture.storage.storage, prefix: oldPrefix });
    expect(first).toMatchObject({ listed: 1, deleted: 1 });
    expect(fixture.storage.objects.has(oldKey)).toBe(false);
    expect(fixture.storage.objects.has(newKey)).toBe(true);

    fixture.storage.seed(lateOldKey);
    fixture.setNow(start + 12 * 60 * 60_000);
    const sweep = await fixture.erasure.deleteObjectsChunk({ storage: fixture.storage.storage, prefix: oldPrefix });

    expect(sweep).toMatchObject({ listed: 1, deleted: 1 });
    expect(fixture.storage.objects.has(lateOldKey)).toBe(false);
    expect(fixture.storage.objects.has(newKey)).toBe(true);
  });

  it("returns the group prefix for a disband and removes duplicate draft prefixes", () => {
    const disbandJob: ErasureJob = {
      id: `disband:${ids.group1}`,
      kind: "disband",
      groupId: ids.group1,
      userId: null,
      draftsPrefixes: null,
      step: "objects",
      status: "running",
      attempts: 0,
      lastError: null,
      createdAt: start,
      updatedAt: start,
      queuedAt: start,
    };
    expect(fixture.erasure.objectPrefixes(disbandJob)).toEqual([merchGroupObjectsPrefix(ids.group1)]);
    const prefix = merchDraftObjectsPrefix(ids.group1, ids.userU, oldJoinedAt);
    const leaveJob: ErasureJob = { ...disbandJob, id: leaveErasureJobId(ids.group1, ids.userU), kind: "leave", userId: ids.userU, draftsPrefixes: [prefix, prefix] };
    expect(fixture.erasure.objectPrefixes(leaveJob)).toEqual([prefix]);
  });

  it("processes at most 100 objects in one chunk and counts list and delete operations", async () => {
    const prefix = merchDraftObjectsPrefix(ids.group1, ids.userU, oldJoinedAt);
    for (let index = 0; index < merchObjectsChunkSize + 1; index += 1) {
      fixture.storage.seed(`${prefix}object-${String(index).padStart(3, "0")}`);
    }

    const first = await fixture.erasure.deleteObjectsChunk({ storage: fixture.storage.storage, prefix });

    expect(first).toEqual({ listed: 100, deleted: 100, truncated: true });
    expect(fixture.storage.objects.size).toBe(1);
    expect(usage()).toMatchObject({ classA: 101, classB: 0 });

    await fixture.erasure.deleteObjectsChunk({ storage: fixture.storage.storage, prefix });
    await fixture.erasure.deleteObjectsChunk({ storage: fixture.storage.storage, prefix });

    expect(fixture.storage.objects.size).toBe(0);
    expect(usage()).toMatchObject({ classA: 104, classB: 0 });
  });
});
