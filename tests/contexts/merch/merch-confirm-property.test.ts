import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { GroupError } from "../../../src/contexts/group/index.ts";
import type { GroupStatement } from "../../../src/contexts/group/index.ts";
import { confirmMerchDraft } from "../../../src/contexts/merch/draft-confirm.ts";
import type { MerchDraftConfirmResult } from "../../../src/contexts/merch/draft-confirm.ts";
import { merchDraftObjectKey } from "../../../src/contexts/merch/index.ts";
import type { MerchOwner } from "../../../src/contexts/merch/index.ts";
import type { MerchStorage, MerchStorageValue } from "../../../src/contexts/merch/storage.ts";
import { createCatalogFixture } from "../catalog/write-test-utils.ts";
import {
  insertConcert,
  insertMerchDraft,
  insertTour,
} from "./write-test-utils.ts";

const encoder = new TextEncoder();
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);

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
  let failNextPut = false;
  const storage: MerchStorage = {
    async put(key, value, options) {
      if (failNextPut) {
        failNextPut = false;
        throw new Error("storage put failed");
      }
      puts.push(key);
      objects.set(key, {
        bytes: await valueBytes(value),
        contentType: options?.httpMetadata?.contentType ?? "application/octet-stream",
      });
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
        objects: [...objects.keys()]
          .filter((key) => key.startsWith(prefix))
          .sort()
          .map((key) => ({ key })),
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
    seed(key: string, bytes: Uint8Array, contentType = "image/jpeg") {
      objects.set(key, { bytes: new Uint8Array(bytes), contentType });
    },
    failNextPut() {
      failNextPut = true;
    },
  };
}

function createFixture() {
  const catalog = createCatalogFixture();
  const memory = createMemoryStorage();
  const tourId = catalog.id();
  insertTour(catalog.sqlite, { id: tourId, groupId: catalog.groupId, name: "Tour" });
  catalog.sqlite.prepare("UPDATE catalog_concerts SET tour_id = ? WHERE id = ?").run(tourId, catalog.concertId);
  const nagoyaId = catalog.id();
  insertConcert(catalog.sqlite, {
    id: nagoyaId,
    groupId: catalog.groupId,
    venueId: catalog.secondVenueId,
    title: "Nagoya",
    date: "2027-01-12",
    tourId,
  });
  return {
    catalog,
    memory,
    tourId,
    dependencies() {
      return { db: catalog.db, storage: memory.storage, now: () => catalog.now };
    },
    close() {
      catalog.close();
    },
  };
}

type Fixture = ReturnType<typeof createFixture>;
type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

function owner(fixture: Fixture): MerchOwner {
  return { kind: "tour", id: fixture.tourId };
}

function insertDraft(fixture: Fixture, imageKey: string | null = null, name = "Property item"): string {
  const id = fixture.catalog.id();
  insertMerchDraft(fixture.catalog.sqlite, {
    id,
    groupId: fixture.catalog.groupId,
    createdBy: fixture.catalog.users.a.user,
    payload: { name, price: null, owner: owner(fixture), imageKey },
    createdAt: fixture.catalog.now,
  });
  return id;
}

function imageKey(fixture: Fixture, draftId: string, uploadId: string): string {
  return merchDraftObjectKey(
    fixture.catalog.groupId,
    fixture.catalog.users.a.user,
    fixture.catalog.now,
    draftId,
    uploadId,
  );
}

function count(fixture: Fixture, table: string, where = "", values: (string | number)[] = []): number {
  const row = fixture.catalog.sqlite.prepare(`SELECT count(*) AS n FROM ${table} ${where}`)
    .get(...values) as { n: number };
  return row.n;
}

async function settled<T>(promise: Promise<T>): Promise<Settled<T>> {
  return promise.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
}

function controlItemInsertBatches(fixture: Fixture) {
  const entries: { release: () => void }[] = [];
  const originalBatch = fixture.catalog.db.batch.bind(fixture.catalog.db);
  let notifyOne: () => void = () => undefined;
  let notifyTwo: () => void = () => undefined;
  const oneBatch = new Promise<void>((resolve) => {
    notifyOne = resolve;
  });
  const twoBatches = new Promise<void>((resolve) => {
    notifyTwo = resolve;
  });
  fixture.catalog.db.batch = async <T,>(statements: GroupStatement[]) => {
    const sql = statements.map((statement) => (statement as { sql?: string }).sql ?? "");
    if (!sql.some((text) => text.includes("INSERT INTO merch_items"))) {
      return originalBatch<T>(statements);
    }
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    entries.push({ release });
    if (entries.length === 1) notifyOne();
    if (entries.length === 2) notifyTwo();
    await gate;
    return originalBatch<T>(statements);
  };
  return {
    oneBatch,
    twoBatches,
    count() {
      return entries.length;
    },
    release(index: number) {
      const entry = entries[index];
      if (entry === undefined) throw new Error(`batch ${index} is missing`);
      entry.release();
    },
    releaseAll() {
      for (const entry of entries) entry.release();
    },
  };
}

function expectGroupErrorCode(error: unknown, code: string): void {
  expect(error).toBeInstanceOf(GroupError);
  if (!(error instanceof GroupError)) throw new Error("Expected a GroupError");
  expect(error.code).toBe(code);
}


describe("merch draft confirm properties", () => {
  it("MF-02: 同じitemIdの確定がどちらの順で終わっても品目は1つで、もう片方も同じ品目を返す", async () => {
    const imageBranches = { retryLater: 0, retried200: 0, sameItem200: 0 };
    const runScenario = async (hasImage: boolean, winnerIndex: 0 | 1): Promise<void> => {
      const fixture = createFixture();
      try {
        const draftId = insertDraft(fixture);
        const itemId = fixture.catalog.id();
        if (hasImage) {
          const uploadId = fixture.catalog.id();
          const key = imageKey(fixture, draftId, uploadId);
          fixture.memory.seed(key, jpeg);
          fixture.catalog.sqlite.prepare("UPDATE merch_drafts SET payload = ? WHERE id = ?")
            .run(JSON.stringify({ name: "Property item", price: null, owner: owner(fixture), imageKey: key }), draftId);
        }
        const controller = controlItemInsertBatches(fixture);
        const input = { itemId };
        const first = settled(confirmMerchDraft(
          fixture.dependencies(), "auth-a", fixture.catalog.groupId, draftId, input,
        ));
        const second = settled(confirmMerchDraft(
          fixture.dependencies(), "auth-a", fixture.catalog.groupId, draftId, input,
        ));
        const resultsPromise = Promise.all([first, second]);
        if (hasImage) {
          await Promise.race([
            controller.twoBatches,
            controller.oneBatch.then(() => Promise.race([first, second])),
            resultsPromise,
          ]);
          if (controller.count() === 2) {
            controller.release(winnerIndex);
            controller.release(winnerIndex === 0 ? 1 : 0);
          } else {
            controller.releaseAll();
          }
        } else {
          await controller.twoBatches;
          controller.release(winnerIndex);
          controller.release(winnerIndex === 0 ? 1 : 0);
        }
        const results = await resultsPromise;

        if (!hasImage) {
          expect(results.every((result) => result.ok)).toBe(true);
          if (!results[0].ok || !results[1].ok) return;
          const successes = [results[0].value, results[1].value];
          expect(successes.map((result) => result.status).sort()).toEqual([200, 201]);
          expect(successes[0].item).toEqual(successes[1].item);
        } else {
          const created = results.flatMap((result) =>
            result.ok && result.value.status === 201 ? [result.value] : []);
          expect(created).toHaveLength(1);
          const createdItem = created[0]?.item;
          if (createdItem === undefined) throw new Error("expected one created item");
          let sawRetryLater = false;
          for (const result of results) {
            if (!result.ok) {
              expectGroupErrorCode(result.error, "retry_later");
              sawRetryLater = true;
              imageBranches.retryLater += 1;
              continue;
            }
            expect(result.value.item).toEqual(createdItem);
            if (result.value.status === 200) imageBranches.sameItem200 += 1;
          }
          if (sawRetryLater) {
            const retried = await confirmMerchDraft(
              fixture.dependencies(),
              "auth-a",
              fixture.catalog.groupId,
              draftId,
              input,
            );
            expect(retried.status).toBe(200);
            expect(retried.item).toEqual(createdItem);
            imageBranches.retried200 += 1;
          }
        }
        expect(count(fixture, "merch_items", "WHERE id = ?", [itemId])).toBe(1);
        expect(count(fixture, "merch_drafts", "WHERE id = ?", [draftId])).toBe(0);
        expect(count(fixture, "merch_lists")).toBe(0);
      } finally {
        fixture.close();
      }
    };

    await runScenario(true, 0);
    await fc.assert(fc.asyncProperty(
      fc.boolean(),
      fc.constantFrom(0, 1),
      async (hasImage, winnerIndex) => {
        await runScenario(hasImage, winnerIndex);
      },
    ), { numRuns: 8 });
    console.log(
      `MF-02 image branches: retry_later=${imageBranches.retryLater}, `
      + `retried200=${imageBranches.retried200}, sameItem200=${imageBranches.sameItem200}`,
    );
  });

  it("MF-05: storageの失敗や他の確定を挟んでも、成功後の再送は同じ品目で状態を増やさない", async () => {
    await fc.assert(fc.asyncProperty(
      fc.boolean(),
      fc.boolean(),
      fc.array(fc.constantFrom("retry" as const, "other" as const), { minLength: 1, maxLength: 4 }),
      async (hasImage, failFirstPut, operations) => {
        const fixture = createFixture();
        try {
          const draftId = insertDraft(fixture);
          const itemId = fixture.catalog.id();
          let sourceKey: string | null = null;
          if (hasImage) {
            const uploadId = fixture.catalog.id();
            sourceKey = imageKey(fixture, draftId, uploadId);
            fixture.memory.seed(sourceKey, jpeg);
            fixture.catalog.sqlite.prepare("UPDATE merch_drafts SET payload = ? WHERE id = ?")
              .run(JSON.stringify({ name: "Property item", price: null, owner: owner(fixture), imageKey: sourceKey }), draftId);
          }
          if (failFirstPut && hasImage) fixture.memory.failNextPut();

          const first = await settled(confirmMerchDraft(
            fixture.dependencies(), "auth-a", fixture.catalog.groupId, draftId, { itemId },
          ));
          if (failFirstPut && hasImage) {
            expect(first.ok).toBe(false);
            if (!first.ok) expectGroupErrorCode(first.error, "unavailable");
            expect(count(fixture, "merch_items", "WHERE id = ?", [itemId])).toBe(0);
          } else {
            expect(first.ok).toBe(true);
          }

          let confirmed: MerchDraftConfirmResult | null = first.ok ? first.value : null;
          if (confirmed === null) {
            const retry = await settled(confirmMerchDraft(
              fixture.dependencies(), "auth-a", fixture.catalog.groupId, draftId, { itemId },
            ));
            expect(retry.ok).toBe(true);
            if (retry.ok) confirmed = retry.value;
          }
          if (confirmed === null) throw new Error("confirmation did not succeed");

          const imageKeyAfterSuccess = confirmed.item.imageKey;
          const objectDeletionsAfterSuccess = count(fixture, "merch_object_deletions");
          const putsAfterSuccess = fixture.memory.puts.length;
          for (const [index, operation] of operations.entries()) {
            if (operation === "other") {
              const otherDraftId = insertDraft(fixture, null, `Other ${index}`);
              const other = await confirmMerchDraft(
                fixture.dependencies(),
                "auth-a",
                fixture.catalog.groupId,
                otherDraftId,
                { itemId: fixture.catalog.id() },
              );
              expect(other.status).toBe(201);
            }
            const retried = await confirmMerchDraft(
              fixture.dependencies(),
              "auth-a",
              fixture.catalog.groupId,
              draftId,
              { itemId },
            );
            expect(retried.status).toBe(200);
            expect(retried.item).toEqual(confirmed.item);
          }

          expect(count(fixture, "merch_items", "WHERE id = ?", [itemId])).toBe(1);
          expect(count(fixture, "merch_lists")).toBe(0);
          expect(fixture.memory.puts.length).toBe(putsAfterSuccess);
          expect(count(fixture, "merch_object_deletions")).toBe(objectDeletionsAfterSuccess);
          if (sourceKey !== null) {
            expect(count(fixture, "merch_object_deletions", "WHERE object_key = ?", [sourceKey])).toBe(1);
            expect(imageKeyAfterSuccess).not.toBeNull();
          }
        } finally {
          fixture.close();
        }
      },
    ), { numRuns: 12 });
  });
});
