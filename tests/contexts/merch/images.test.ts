import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createImageUpload, readMerchImage } from "../../../src/contexts/merch/images.ts";
import type { MerchImageDependencies } from "../../../src/contexts/merch/images.ts";
import {
  merchDraftObjectKey,
  merchImageMaxBytes,
  merchItemObjectKey,
  merchR2ClassAMonthlyLimit,
  merchR2ClassBMonthlyLimit,
  merchR2ObjectLimit,
  merchR2UsageMonth,
} from "../../../src/contexts/merch/index.ts";
import { GroupError, isUuid7 } from "../../../src/contexts/group/index.ts";
import type { GroupDatabase, GroupStatement } from "../../../src/contexts/group/index.ts";
import type { MerchStorage, MerchStorageValue } from "../../../src/contexts/merch/storage.ts";
import {
  insertConcert,
  insertGroup,
  insertMember,
  insertMerchDraft,
  insertMerchItem,
  insertMerchR2Usage,
  insertMerchUploadGrant,
  insertUser,
  insertVenue,
} from "./write-test-utils.ts";

const migrations = "db/migrations";
const start = Date.UTC(2027, 0, 10, 12);
const month = merchR2UsageMonth(start);
const encoder = new TextEncoder();

const ids = {
  userA: "00000000-0000-7000-8000-000000000001",
  userB: "00000000-0000-7000-8000-000000000002",
  userC: "00000000-0000-7000-8000-000000000003",
  group: "00000000-0000-7000-8000-000000000010",
  otherGroup: "00000000-0000-7000-8000-000000000011",
  venue: "00000000-0000-7000-8000-000000000020",
  concert: "00000000-0000-7000-8000-000000000030",
  item: "00000000-0000-7000-8000-000000000040",
  draft: "00000000-0000-7000-8000-000000000050",
  upload: "00000000-0000-7000-8000-000000000060",
};

function sqliteDatabase(sqliteDatabaseSync: DatabaseSync): GroupDatabase {
  class Statement implements GroupStatement {
    constructor(readonly sql: string, readonly values: (string | number | null)[] = []) {}
    bind(...values: (string | number | null)[]): Statement { return new Statement(this.sql, values); }
    async first<T>(): Promise<T | null> {
      return (sqliteDatabaseSync.prepare(this.sql).get(...this.values) as T | undefined) ?? null;
    }
    async all<T>(): Promise<{ results: T[] }> { return this.execute<T>(); }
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

function streamOf(bytes: Uint8Array, chunkSize = Math.max(1, bytes.length)): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        controller.enqueue(bytes.slice(offset, offset + chunkSize));
      }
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
  let putError: Error | null = null;
  let getError: Error | null = null;
  const storage: MerchStorage = {
    async put(key, value, options) {
      puts.push(key);
      if (putError !== null) throw putError;
      objects.set(key, {
        bytes: await valueBytes(value),
        contentType: options?.httpMetadata?.contentType ?? "application/octet-stream",
      });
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
      for (const key of Array.isArray(keys) ? keys : [keys]) objects.delete(key);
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
    seed(key: string, bytes: Uint8Array, contentType: string) {
      objects.set(key, { bytes: new Uint8Array(bytes), contentType });
    },
    failPut(error: Error) { putError = error; },
    failGet(error: Error) { getError = error; },
  };
}

function createFixture() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync(migrations).filter((file) => file.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(join(migrations, file), "utf8"));
  }
  const db = sqliteDatabase(sqlite);
  const storage = createMemoryStorage();
  insertUser(sqlite, { id: ids.userA, authUserId: "auth-a", displayName: "Aya" });
  insertUser(sqlite, { id: ids.userB, authUserId: "auth-b", displayName: "Ben" });
  insertUser(sqlite, { id: ids.userC, authUserId: "auth-c", displayName: "Coco" });
  insertGroup(sqlite, { id: ids.group, name: "G", ownerUserId: ids.userA });
  insertGroup(sqlite, { id: ids.otherGroup, name: "J", ownerUserId: ids.userC });
  insertMember(sqlite, { groupId: ids.group, userId: ids.userA });
  insertMember(sqlite, { groupId: ids.group, userId: ids.userB });
  insertMember(sqlite, { groupId: ids.otherGroup, userId: ids.userC });
  insertVenue(sqlite, { id: ids.venue, groupId: ids.group, name: "Hall" });
  insertConcert(sqlite, {
    id: ids.concert,
    groupId: ids.group,
    venueId: ids.venue,
    title: "Concert",
    date: "2027-01-20",
  });
  return {
    sqlite,
    db,
    storage,
    dependencies(): MerchImageDependencies {
      return { db, storage: storage.storage, now: () => start };
    },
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
const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x10, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0, 0]);
const heic = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0, 0]);

function paddedJpeg(size: number) {
  const bytes = new Uint8Array(size);
  bytes.set(jpeg);
  return bytes;
}

function uploadInput(bytes: Uint8Array, contentType: string, contentLength: number | null = bytes.byteLength) {
  return { contentType, contentLength, body: streamOf(bytes, 64 * 1024) };
}

async function expectGroupError(promise: Promise<unknown>, code: string): Promise<GroupError> {
  const error = await promise.then(() => null).catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(GroupError);
  if (!(error instanceof GroupError)) throw new Error("Expected a GroupError");
  expect(error.code).toBe(code);
  return error;
}

function count(table: string) {
  return Number(fixture.sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n);
}

function usage() {
  const row = fixture.sqlite.prepare("SELECT class_a AS classA, class_b AS classB FROM merch_r2_usage WHERE month = ?")
    .get(month) as { classA: number; classB: number } | undefined;
  return row ?? null;
}

async function bodyBytes(body: ReadableStream | ArrayBuffer) {
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  return streamBytes(body as ReadableStream<Uint8Array>);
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

function itemImageKey() {
  return merchItemObjectKey(ids.group, ids.item, ids.upload);
}

describe("MC02 image upload and read context", () => {
  it("MI-01 accepts JPEG, PNG, WebP and HEIC and creates upload keys on the server side", async () => {
    const cases = [
      { bytes: jpeg, contentType: "image/jpeg" },
      { bytes: png, contentType: "image/png" },
      { bytes: webp, contentType: "image/webp" },
      { bytes: heic, contentType: "image/heic" },
    ];
    for (const image of cases) {
      const result = await createImageUpload(
        fixture.dependencies(),
        "auth-a",
        ids.group,
        uploadInput(image.bytes, image.contentType),
      );
      expect(result.uploadKey.startsWith(`uploads/${ids.group}/${ids.userA}/`)).toBe(true);
      const uploadId = result.uploadKey.split("/").at(-1) ?? "";
      expect(isUuid7(uploadId)).toBe(true);
      const stored = fixture.storage.objects.get(result.uploadKey);
      expect(stored?.contentType).toBe(image.contentType);
      expect(stored?.bytes).toEqual(image.bytes);
    }
    expect(count("merch_upload_grants")).toBe(4);
  });

  it("rejects unauthenticated and non-member uploads before writing D1 or storage", async () => {
    await expectGroupError(
      createImageUpload(fixture.dependencies(), null, ids.group, uploadInput(jpeg, "image/jpeg")),
      "unauthenticated",
    );
    await expectGroupError(
      createImageUpload(fixture.dependencies(), "auth-c", ids.group, uploadInput(jpeg, "image/jpeg")),
      "not_found",
    );
    expect(count("merch_upload_grants")).toBe(0);
    expect(fixture.storage.objects.size).toBe(0);
    expect(usage()).toBeNull();
  });

  it("MI-02 and ME-06 reject SVG, HTML and content-type mismatches before writing D1 or storage", async () => {
    const cases = [
      { bytes: encoder.encode("<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>"), contentType: "image/jpeg" },
      { bytes: encoder.encode("<!doctype html><html></html>"), contentType: "image/png" },
      { bytes: png, contentType: "image/jpeg" },
    ];
    for (const image of cases) {
      await expectGroupError(
        createImageUpload(fixture.dependencies(), "auth-a", ids.group, uploadInput(image.bytes, image.contentType)),
        "invalid_input",
      );
    }
    expect(count("merch_upload_grants")).toBe(0);
    expect(fixture.storage.objects.size).toBe(0);
    expect(usage()).toBeNull();
  });

  it("MI-03 and MB-05 accept exactly 2MB and reject either an overlarge Content-Length or body", async () => {
    const exact = paddedJpeg(merchImageMaxBytes);
    const created = await createImageUpload(
      fixture.dependencies(),
      "auth-a",
      ids.group,
      uploadInput(exact, "image/jpeg"),
    );
    expect(fixture.storage.objects.get(created.uploadKey)?.bytes.byteLength).toBe(merchImageMaxBytes);

    await expectGroupError(
      createImageUpload(
        fixture.dependencies(),
        "auth-a",
        ids.group,
        uploadInput(jpeg, "image/jpeg", merchImageMaxBytes + 1),
      ),
      "invalid_input",
    );
    const tooLarge = paddedJpeg(merchImageMaxBytes + 1);
    await expectGroupError(
      createImageUpload(
        fixture.dependencies(),
        "auth-a",
        ids.group,
        uploadInput(tooLarge, "image/jpeg", merchImageMaxBytes),
      ),
      "invalid_input",
    );
    expect(fixture.storage.objects.size).toBe(1);
    expect(count("merch_upload_grants")).toBe(1);

    const withoutLength = await createImageUpload(
      fixture.dependencies(),
      "auth-a",
      ids.group,
      uploadInput(jpeg, "image/jpeg", null),
    );
    expect(fixture.storage.objects.has(withoutLength.uploadKey)).toBe(true);
  });

  it("MI-04 writes a one-day grant and atomically increments class A before put, and hides put failures", async () => {
    const created = await createImageUpload(
      fixture.dependencies(),
      "auth-a",
      ids.group,
      uploadInput(jpeg, "image/jpeg"),
    );
    const grantRow = fixture.sqlite.prepare("SELECT expires_at AS expiresAt FROM merch_upload_grants WHERE object_key = ?")
      .get(created.uploadKey) as { expiresAt: number } | undefined;
    const grant = grantRow ?? null;
    expect(grant?.expiresAt).toBe(start + 24 * 60 * 60_000);
    expect(usage()).toMatchObject({ classA: 1, classB: 0 });

    const secret = "r2-secret-token-in-error";
    fixture.storage.failPut(new Error(`put failed with ${secret}`));
    const error = await expectGroupError(
      createImageUpload(fixture.dependencies(), "auth-a", ids.group, uploadInput(png, "image/png")),
      "unavailable",
    );
    expect(error.message).toBe("unavailable");
    expect(String(error)).not.toContain(secret);
    expect("cause" in error).toBe(false);
    expect(count("merch_upload_grants")).toBe(2);
    expect(usage()).toMatchObject({ classA: 2, classB: 0 });
    expect(fixture.storage.objects.size).toBe(1);
  });

  it("reserves the 4,000th object and rejects the next upload at the object limit", async () => {
    for (let index = 0; index < merchR2ObjectLimit - 1; index += 1) {
      insertMerchUploadGrant(fixture.sqlite, { objectKey: `uploads/fill/${index}` });
    }
    const created = await createImageUpload(
      fixture.dependencies(),
      "auth-a",
      ids.group,
      uploadInput(jpeg, "image/jpeg"),
    );
    expect(fixture.storage.objects.has(created.uploadKey)).toBe(true);
    expect(count("merch_upload_grants")).toBe(merchR2ObjectLimit);

    await expectGroupError(
      createImageUpload(fixture.dependencies(), "auth-a", ids.group, uploadInput(png, "image/png")),
      "limit_reached",
    );
    expect(count("merch_upload_grants")).toBe(merchR2ObjectLimit);
    expect(fixture.storage.objects.size).toBe(1);
  });

  it("rejects new uploads when class A has reached the monthly stop", async () => {
    insertMerchR2Usage(fixture.sqlite, { month, classA: merchR2ClassAMonthlyLimit });
    await expectGroupError(
      createImageUpload(fixture.dependencies(), "auth-a", ids.group, uploadInput(jpeg, "image/jpeg")),
      "limit_reached",
    );
    expect(count("merch_upload_grants")).toBe(0);
    expect(fixture.storage.objects.size).toBe(0);
  });

  it("rejects new uploads when class B has reached the monthly stop", async () => {
    insertMerchR2Usage(fixture.sqlite, { month, classB: merchR2ClassBMonthlyLimit });
    await expectGroupError(
      createImageUpload(fixture.dependencies(), "auth-a", ids.group, uploadInput(jpeg, "image/jpeg")),
      "limit_reached",
    );
    expect(count("merch_upload_grants")).toBe(0);
    expect(fixture.storage.objects.size).toBe(0);
  });

  it("MI-05 reads an item image for a member, returns header material as binary data and counts class B", async () => {
    const key = itemImageKey();
    insertImageItem(key);
    fixture.storage.seed(key, png, "image/png");
    const image = await readMerchImage(fixture.dependencies(), "auth-b", ids.group, key);
    expect(image.contentType).toBe("image/png");
    expect(image.size).toBe(png.byteLength);
    expect(image.etag).toBe(`"etag-${png.byteLength}"`);
    expect(typeof image.body).not.toBe("string");
    expect(await bodyBytes(image.body)).toEqual(png);
    expect(usage()).toMatchObject({ classA: 0, classB: 1 });
  });

  it("MI-06 rejects unauthenticated and non-member reads before storage or class B accounting", async () => {
    const key = itemImageKey();
    insertImageItem(key);
    fixture.storage.seed(key, png, "image/png");
    await expectGroupError(readMerchImage(fixture.dependencies(), null, ids.group, key), "unauthenticated");
    await expectGroupError(readMerchImage(fixture.dependencies(), "auth-c", ids.group, key), "not_found");
    expect(fixture.storage.gets).toEqual([]);
    expect(usage()).toBeNull();
  });

  it("MI-07 rejects keys outside the group prefix and traversal after URL decoding", async () => {
    const keys = [
      `groups/${ids.otherGroup}/items/${ids.item}/${ids.upload}`,
      `groups/${ids.group}/items/../secret`,
      `groups/${ids.group}/items/%2e%2e/secret`,
      `groups/%2e%2e/${ids.group}/secret`,
      `groups/${ids.group}//secret`,
    ];
    for (const key of keys) {
      await expectGroupError(readMerchImage(fixture.dependencies(), "auth-a", ids.group, key), "not_found");
    }
    expect(fixture.storage.gets).toEqual([]);
    expect(usage()).toBeNull();
  });

  it("MI-08 rejects an object that exists only in R2", async () => {
    const key = itemImageKey();
    fixture.storage.seed(key, png, "image/png");
    await expectGroupError(readMerchImage(fixture.dependencies(), "auth-a", ids.group, key), "not_found");
    expect(fixture.storage.gets).toEqual([]);
    expect(usage()).toBeNull();
  });

  it("MI-09 lets only the draft owner read a draft image", async () => {
    const key = merchDraftObjectKey(ids.group, ids.userA, 0, ids.draft, ids.upload);
    insertMerchDraft(fixture.sqlite, {
      id: ids.draft,
      groupId: ids.group,
      createdBy: ids.userA,
      payload: {
        name: "Draft shirt",
        price: null,
        owner: { kind: "concert", id: ids.concert },
        imageKey: key,
      },
    });
    fixture.storage.seed(key, jpeg, "image/jpeg");
    const own = await readMerchImage(fixture.dependencies(), "auth-a", ids.group, key);
    expect(await bodyBytes(own.body)).toEqual(jpeg);
    await expectGroupError(readMerchImage(fixture.dependencies(), "auth-b", ids.group, key), "not_found");
    expect(fixture.storage.gets).toEqual([key]);
    expect(usage()).toMatchObject({ classA: 0, classB: 1 });
  });

  it("MI-10 returns not_found for a missing object and hides storage get failures", async () => {
    const key = itemImageKey();
    insertImageItem(key);
    await expectGroupError(readMerchImage(fixture.dependencies(), "auth-a", ids.group, key), "not_found");
    expect(fixture.storage.gets).toEqual([key]);
    expect(usage()).toMatchObject({ classA: 0, classB: 1 });

    const secret = "r2-get-secret";
    fixture.storage.failGet(new Error(`get failed with ${secret}`));
    const error = await expectGroupError(readMerchImage(fixture.dependencies(), "auth-a", ids.group, key), "unavailable");
    expect(error.message).toBe("unavailable");
    expect(String(error)).not.toContain(secret);
    expect("cause" in error).toBe(false);
    expect(usage()).toMatchObject({ classA: 0, classB: 2 });
  });

  it("stops image reads without storage access when class B has reached the monthly stop", async () => {
    const key = itemImageKey();
    insertImageItem(key);
    fixture.storage.seed(key, png, "image/png");
    insertMerchR2Usage(fixture.sqlite, { month, classB: merchR2ClassBMonthlyLimit });
    await expectGroupError(readMerchImage(fixture.dependencies(), "auth-a", ids.group, key), "not_found");
    expect(fixture.storage.gets).toEqual([]);
    expect(usage()).toMatchObject({ classA: 0, classB: merchR2ClassBMonthlyLimit });
  });
});
