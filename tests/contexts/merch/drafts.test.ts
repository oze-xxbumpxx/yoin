import fc from "fast-check";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GroupError } from "../../../src/contexts/group/index.ts";
import type {
  GroupDatabase,
  GroupStatement,
} from "../../../src/contexts/group/index.ts";
import {
  createMerchDraft,
  deleteMerchDraft,
  listMerchDrafts,
  updateMerchDraft,
} from "../../../src/contexts/merch/drafts.ts";
import {
  merchDraftObjectKey,
  merchUploadObjectKey,
} from "../../../src/contexts/merch/index.ts";
import type { MerchOwner } from "../../../src/contexts/merch/index.ts";
import type {
  MerchStorage,
  MerchStorageValue,
} from "../../../src/contexts/merch/storage.ts";
import {
  insertConcert,
  insertGroup,
  insertMember,
  insertMerchDraft,
  insertMerchUploadGrant,
  insertTour,
  insertUser,
  insertVenue,
} from "./write-test-utils.ts";

const migrations = "db/migrations";
const migrationFiles = readdirSync(migrations)
  .filter((file) => file.endsWith(".sql"))
  .sort();
const start = Date.UTC(2027, 0, 10, 12);
const joinedAtA = 1_711_111;
const joinedAtB = 1_711_112;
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
  otherVenue: fixedId(21),
  tour: fixedId(30),
  otherTour: fixedId(31),
  concert: fixedId(40),
  otherConcert: fixedId(41),
  draft1: fixedId(100),
  draft2: fixedId(101),
  draft3: fixedId(102),
  draft4: fixedId(103),
  draft5: fixedId(104),
  draft6: fixedId(105),
  draft7: fixedId(106),
  draft8: fixedId(107),
  draft9: fixedId(108),
  draft10: fixedId(109),
  upload1: fixedId(150),
  upload2: fixedId(151),
  upload3: fixedId(152),
  missing: fixedId(190),
};

function sqliteDatabase(sqliteDatabaseSync: DatabaseSync): GroupDatabase {
  class Statement implements GroupStatement {
    constructor(
      readonly sql: string,
      readonly values: (string | number | null)[] = [],
    ) {}
    bind(...values: (string | number | null)[]): Statement {
      return new Statement(this.sql, values);
    }
    async first<T>(): Promise<T | null> {
      return (
        (sqliteDatabaseSync.prepare(this.sql).get(...this.values) as
          | T
          | undefined) ?? null
      );
    }
    async all<T>(): Promise<{ results: T[] }> {
      return this.execute<T>();
    }
    execute<T>(): { results: T[] } {
      return {
        results: sqliteDatabaseSync
          .prepare(this.sql)
          .all(...this.values) as T[],
      };
    }
  }
  return {
    prepare: (sql) => new Statement(sql),
    async batch<T>(statements: GroupStatement[]) {
      sqliteDatabaseSync.exec("BEGIN");
      try {
        const results = statements.map((stmt) =>
          (stmt as Statement).execute<T>(),
        );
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

async function streamBytes(
  stream: ReadableStream<Uint8Array>,
): Promise<Uint8Array> {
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
        contentType: options?.httpMetadata?.contentType ??
          "application/octet-stream",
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
  for (const file of migrationFiles) {
    sqlite.exec(readFileSync(join(migrations, file), "utf8"));
  }
  const db = sqliteDatabase(sqlite);
  const memory = createMemoryStorage();
  insertUser(sqlite, {
    id: ids.userA,
    authUserId: "auth-a",
    displayName: "Aya",
  });
  insertUser(sqlite, {
    id: ids.userB,
    authUserId: "auth-b",
    displayName: "Ben",
  });
  insertUser(sqlite, {
    id: ids.userC,
    authUserId: "auth-c",
    displayName: "Coco",
  });
  insertGroup(sqlite, { id: ids.group, name: "G", ownerUserId: ids.userA });
  insertGroup(sqlite, {
    id: ids.otherGroup,
    name: "J",
    ownerUserId: ids.userC,
  });
  insertMember(sqlite, {
    groupId: ids.group,
    userId: ids.userA,
    joinedAt: joinedAtA,
  });
  insertMember(sqlite, {
    groupId: ids.group,
    userId: ids.userB,
    joinedAt: joinedAtB,
  });
  insertMember(sqlite, {
    groupId: ids.otherGroup,
    userId: ids.userB,
    joinedAt: joinedAtB,
  });
  insertMember(sqlite, {
    groupId: ids.otherGroup,
    userId: ids.userC,
    joinedAt: joinedAtA,
  });
  insertVenue(sqlite, { id: ids.venue, groupId: ids.group, name: "Hall" });
  insertVenue(sqlite, {
    id: ids.otherVenue,
    groupId: ids.otherGroup,
    name: "Other hall",
  });
  insertTour(sqlite, { id: ids.tour, groupId: ids.group, name: "Tour" });
  insertTour(sqlite, {
    id: ids.otherTour,
    groupId: ids.otherGroup,
    name: "Other tour",
  });
  insertConcert(sqlite, {
    id: ids.concert,
    groupId: ids.group,
    venueId: ids.venue,
    title: "Concert",
    date: "2027-01-20",
    tourId: ids.tour,
  });
  insertConcert(sqlite, {
    id: ids.otherConcert,
    groupId: ids.otherGroup,
    venueId: ids.otherVenue,
    title: "Other concert",
    date: "2027-01-21",
    tourId: ids.otherTour,
  });
  let clock = start;
  let generationIndex = 0;
  return {
    sqlite,
    db,
    memory,
    dependencies() {
      return {
        db,
        storage: memory.storage,
        now: () => clock,
        newGeneration: () => fixedId(1_000 + generationIndex++),
      };
    },
    setNow(value: number) {
      clock = value;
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
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0, 0]);

function count(table: string, where = "", values: string[] = []): number {
  const row = fixture.sqlite
    .prepare(`SELECT count(*) AS n FROM ${table} ${where}`)
    .get(...values) as { n: number };
  return row.n;
}

function uploadKey(
  uploadId = ids.upload1,
  userId = ids.userA,
  groupId = ids.group,
): string {
  return merchUploadObjectKey(groupId, userId, uploadId);
}

function seedUpload(
  uploadId = ids.upload1,
  bytes = jpeg,
  contentType = "image/jpeg",
  expiresAt = start + 60_000,
  userId = ids.userA,
  groupId = ids.group,
): string {
  const key = uploadKey(uploadId, userId, groupId);
  insertMerchUploadGrant(fixture.sqlite, { objectKey: key, expiresAt });
  fixture.memory.seed(key, bytes, contentType);
  return key;
}

function draftKey(
  uploadId = ids.upload1,
  draftId = ids.draft1,
  userId = ids.userA,
  joinedAt = joinedAtA,
): string {
  return merchDraftObjectKey(ids.group, userId, joinedAt, draftId, uploadId);
}

function generatedDraftKey(
  uploadId = ids.upload1,
  draftId = ids.draft1,
  generationIndex = 0,
): string {
  return `${draftKey(uploadId, draftId)}/${fixedId(1_000 + generationIndex)}`;
}

function ownerTour(): MerchOwner {
  return { kind: "tour", id: ids.tour };
}

function createInput(id = ids.draft1, overrides: Record<string, unknown> = {}) {
  return {
    id,
    name: "ペンライト",
    price: null,
    owner: ownerTour(),
    ...overrides,
  };
}

function draftPayload(overrides: Record<string, unknown> = {}) {
  return {
    name: "ペンライト",
    price: null,
    owner: ownerTour(),
    imageKey: null,
    ...overrides,
  };
}

function deleteOwner(owner: MerchOwner): void {
  if (owner.kind === "concert") {
    fixture.sqlite.prepare("DELETE FROM catalog_concerts WHERE id = ?").run(owner.id);
    return;
  }
  fixture.sqlite.prepare("DELETE FROM catalog_concerts WHERE tour_id = ?").run(owner.id);
  fixture.sqlite.prepare("DELETE FROM catalog_tours WHERE id = ?").run(owner.id);
}

function storedPayload(id: string): Record<string, unknown> {
  const row = fixture.sqlite
    .prepare("SELECT payload FROM merch_drafts WHERE id = ?")
    .get(id) as { payload: string } | undefined;
  if (row === undefined) throw new Error("draft row is missing");
  return JSON.parse(row.payload) as Record<string, unknown>;
}

async function expectGroupError(
  promise: Promise<unknown>,
  code: string,
): Promise<GroupError> {
  const error = await promise.then(() => null).catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(GroupError);
  if (!(error instanceof GroupError)) throw new Error("Expected a GroupError");
  expect(error.code).toBe(code);
  return error;
}

describe("merch draft CRUD", () => {
  it("MP-01: 写真なしの下書きを201で作り、payloadに登録先を入れる", async () => {
    const result = await createMerchDraft(
      fixture.dependencies(),
      "auth-a",
      ids.group,
      createInput(),
    );

    expect(result.status).toBe(201);
    expect(result.draft).toEqual({
      id: ids.draft1,
      name: "ペンライト",
      price: null,
      owner: ownerTour(),
      imageKey: null,
      createdAt: start,
    });
    const row = fixture.sqlite
      .prepare("SELECT source, payload, created_at AS createdAt FROM merch_drafts WHERE id = ?")
      .get(ids.draft1) as { source: string; payload: string; createdAt: number };
    expect(row.source).toBe("manual");
    expect(row.createdAt).toBe(start);
    expect(JSON.parse(row.payload)).toEqual(draftPayload());
  });

  it("MP-02: 画像つきで作るとdrafts/へコピーし、一覧には自分の下書きだけ出る", async () => {
    const key = seedUpload();
    const result = await createMerchDraft(
      fixture.dependencies(),
      "auth-a",
      ids.group,
      createInput(ids.draft1, { uploadKey: key, price: 3_000 }),
    );
    const imageKey = generatedDraftKey();

    expect(result.status).toBe(201);
    expect(result.draft.imageKey).toBe(imageKey);
    expect(fixture.memory.objects.has(imageKey)).toBe(true);
    expect(fixture.memory.gets).toEqual([key]);
    expect(fixture.memory.puts).toEqual([imageKey]);
    expect(count("merch_image_confirmations")).toBe(0);
    expect(storedPayload(ids.draft1)).toEqual(
      draftPayload({ price: 3_000, imageKey }),
    );

    insertMerchDraft(fixture.sqlite, {
      id: ids.draft2,
      groupId: ids.group,
      createdBy: ids.userB,
      payload: draftPayload({ name: "Bの下書き" }),
    });
    const mine = await listMerchDrafts(fixture.dependencies(), "auth-a", ids.group);
    expect(mine.map((draft) => draft.id)).toEqual([ids.draft1]);
    const others = await listMerchDrafts(fixture.dependencies(), "auth-b", ids.group);
    expect(others.map((draft) => draft.id)).toEqual([ids.draft2]);
  });

  it("MP-03: 内容と画像を更新し、同じPATCHの再送ではコピーと削除待ちを増やさない", async () => {
    const firstUpload = seedUpload(ids.upload1);
    await createMerchDraft(
      fixture.dependencies(),
      "auth-a",
      ids.group,
      createInput(ids.draft1, { uploadKey: firstUpload }),
    );
    const firstImageKey = generatedDraftKey(ids.upload1);
    const secondUpload = seedUpload(ids.upload2, png, "image/png");
    const patch = {
      name: "新しいタオル",
      price: 4_500,
      owner: { kind: "concert", id: ids.concert },
      uploadKey: secondUpload,
    };

    const updated = await updateMerchDraft(
      fixture.dependencies(),
      "auth-a",
      ids.group,
      ids.draft1,
      patch,
    );
    const secondImageKey = generatedDraftKey(ids.upload2, ids.draft1, 1);
    expect(updated).toMatchObject({
      name: "新しいタオル",
      price: 4_500,
      owner: { kind: "concert", id: ids.concert },
      imageKey: secondImageKey,
    });
    expect(count("merch_object_deletions", "WHERE object_key = ?", [firstImageKey])).toBe(1);
    expect(count("merch_object_deletions", "WHERE object_key = ?", [secondImageKey])).toBe(0);
    expect(fixture.memory.objects.has(secondImageKey)).toBe(true);

    fixture.sqlite.prepare("DELETE FROM merch_upload_grants WHERE object_key = ?").run(secondUpload);
    const putsBeforeRetry = fixture.memory.puts.length;
    const retried = await updateMerchDraft(
      fixture.dependencies(),
      "auth-a",
      ids.group,
      ids.draft1,
      patch,
    );
    expect(retried.imageKey).toBe(secondImageKey);
    expect(fixture.memory.puts.length).toBe(putsBeforeRetry);
    expect(count("merch_object_deletions", "WHERE object_key = ?", [secondImageKey])).toBe(0);
    expect(count("merch_object_deletions")).toBe(1);
  });

  it("MP-04: 自分の下書きだけを消し、画像を削除待ちへ入れる", async () => {
    const key = seedUpload();
    await createMerchDraft(
      fixture.dependencies(),
      "auth-a",
      ids.group,
      createInput(ids.draft1, { uploadKey: key }),
    );
    await createMerchDraft(
      fixture.dependencies(),
      "auth-b",
      ids.group,
      createInput(ids.draft2, { name: "Bの下書き" }),
    );
    const imageKey = generatedDraftKey();

    await expect(
      deleteMerchDraft(fixture.dependencies(), "auth-a", ids.group, ids.draft1),
    ).resolves.toBeUndefined();
    expect(count("merch_drafts", "WHERE id = ?", [ids.draft1])).toBe(0);
    expect(count("merch_drafts", "WHERE id = ?", [ids.draft2])).toBe(1);
    expect(count("merch_object_deletions", "WHERE object_key = ?", [imageKey])).toBe(1);
    const remaining = await listMerchDrafts(fixture.dependencies(), "auth-b", ids.group);
    expect(remaining.map((draft) => draft.id)).toEqual([ids.draft2]);
  });

  it("MP-05: 同じIDと中身の作成は200で1件のまま、違う中身はid_conflict", async () => {
    const input = createInput();
    const created = await createMerchDraft(fixture.dependencies(), "auth-a", ids.group, input);
    expect(created.status).toBe(201);

    const repeated = await createMerchDraft(fixture.dependencies(), "auth-a", ids.group, input);
    expect(repeated.status).toBe(200);
    expect(repeated.draft.id).toBe(ids.draft1);
    expect(count("merch_drafts", "WHERE id = ?", [ids.draft1])).toBe(1);

    await expectGroupError(
      createMerchDraft(
        fixture.dependencies(),
        "auth-a",
        ids.group,
        createInput(ids.draft1, { name: "違う名前" }),
      ),
      "id_conflict",
    );
    expect(count("merch_drafts", "WHERE id = ?", [ids.draft1])).toBe(1);

    await expectGroupError(
      createMerchDraft(
        fixture.dependencies(),
        "auth-b",
        ids.otherGroup,
        createInput(ids.draft1, {
          owner: { kind: "tour", id: ids.otherTour },
        }),
      ),
      "id_conflict",
    );
    expect(count("merch_drafts")).toBe(1);
  });

  it("ME-01: 未ログイン、メンバーでない人、別グループのIDを404か401で断り副作用を残さない", async () => {
    insertMerchDraft(fixture.sqlite, {
      id: ids.draft1,
      groupId: ids.group,
      createdBy: ids.userA,
      payload: draftPayload(),
    });
    const beforePayload = fixture.sqlite
      .prepare("SELECT payload FROM merch_drafts WHERE id = ?")
      .get(ids.draft1) as { payload: string };

    await expectGroupError(
      createMerchDraft(fixture.dependencies(), null, ids.group, createInput(ids.draft2)),
      "unauthenticated",
    );
    await expectGroupError(
      listMerchDrafts(fixture.dependencies(), null, ids.group),
      "unauthenticated",
    );
    await expectGroupError(
      updateMerchDraft(fixture.dependencies(), null, ids.group, ids.draft1, { name: "x" }),
      "unauthenticated",
    );
    await expectGroupError(
      deleteMerchDraft(fixture.dependencies(), null, ids.group, ids.draft1),
      "unauthenticated",
    );
    await expectGroupError(
      createMerchDraft(fixture.dependencies(), "auth-c", ids.group, createInput(ids.draft2)),
      "not_found",
    );
    await expectGroupError(
      listMerchDrafts(fixture.dependencies(), "auth-c", ids.group),
      "not_found",
    );
    await expectGroupError(
      listMerchDrafts(fixture.dependencies(), "auth-a", ids.otherGroup),
      "not_found",
    );

    expect(count("merch_drafts")).toBe(1);
    expect(fixture.sqlite.prepare("SELECT payload FROM merch_drafts WHERE id = ?").get(ids.draft1))
      .toEqual(beforePayload);
    expect(fixture.memory.puts).toEqual([]);
    expect(fixture.memory.gets).toEqual([]);
  });

  it("ME-02: 他人の下書きは一覧に出ず、更新と削除を404で断る", async () => {
    const key = seedUpload(ids.upload1, jpeg, "image/jpeg", start + 60_000, ids.userB);
    await createMerchDraft(
      fixture.dependencies(),
      "auth-b",
      ids.group,
      createInput(ids.draft1, { uploadKey: key }),
    );
    const beforePayload = storedPayload(ids.draft1);
    const objectCount = fixture.memory.objects.size;
    const puts = fixture.memory.puts.length;

    await expectGroupError(
      updateMerchDraft(fixture.dependencies(), "auth-a", ids.group, ids.draft1, { name: "乗っ取り" }),
      "not_found",
    );
    await expectGroupError(
      deleteMerchDraft(fixture.dependencies(), "auth-a", ids.group, ids.draft1),
      "not_found",
    );
    const mine = await listMerchDrafts(fixture.dependencies(), "auth-a", ids.group);
    expect(mine).toEqual([]);
    expect(storedPayload(ids.draft1)).toEqual(beforePayload);
    expect(fixture.memory.objects.size).toBe(objectCount);
    expect(fixture.memory.puts.length).toBe(puts);
    expect(count("merch_object_deletions")).toBe(0);
  });

  it("ME-13: 別グループか存在しない登録先では作成も更新もできない", async () => {
    for (const [index, owner] of [
      { kind: "tour", id: ids.otherTour },
      { kind: "concert", id: ids.otherConcert },
      { kind: "tour", id: ids.missing },
    ].entries()) {
      await expectGroupError(
        createMerchDraft(
          fixture.dependencies(),
          "auth-a",
          ids.group,
          createInput(fixedId(200 + index), { owner }),
        ),
        "not_found",
      );
    }
    expect(count("merch_drafts")).toBe(0);

    await createMerchDraft(fixture.dependencies(), "auth-a", ids.group, createInput());
    const before = storedPayload(ids.draft1);
    for (const owner of [
      { kind: "tour", id: ids.otherTour },
      { kind: "concert", id: ids.otherConcert },
      { kind: "concert", id: ids.missing },
    ]) {
      await expectGroupError(
        updateMerchDraft(fixture.dependencies(), "auth-a", ids.group, ids.draft1, { owner }),
        "not_found",
      );
    }
    expect(storedPayload(ids.draft1)).toEqual(before);
  });

  it("MB-01: 品名は1字からコードポイント200字まで入り、空と201字を断る", async () => {
    const validNames = [
      "あ",
      "あ".repeat(200),
      "🙂".repeat(200),
      "e\u0301".repeat(100),
    ];
    for (const [index, name] of validNames.entries()) {
      const result = await createMerchDraft(
        fixture.dependencies(),
        "auth-a",
        ids.group,
        createInput(fixedId(210 + index), { name }),
      );
      expect(result.draft.name).toBe(name);
    }

    for (const name of ["", "   ", "あ".repeat(201), "🙂".repeat(201)]) {
      const error = await expectGroupError(
        createMerchDraft(
          fixture.dependencies(),
          "auth-a",
          ids.group,
          createInput(ids.draft9, { name }),
        ),
        "invalid_input",
      );
      expect(error.details.errors?.[0]?.path).toBe("name");
    }
    expect(count("merch_drafts")).toBe(validNames.length);
  });

  it("MB-02: 価格はnull・0・999999まで入り、範囲外と小数を断る", async () => {
    await createMerchDraft(fixture.dependencies(), "auth-a", ids.group, createInput());
    for (const price of [0, 999_999]) {
      const updated = await updateMerchDraft(
        fixture.dependencies(),
        "auth-a",
        ids.group,
        ids.draft1,
        { price },
      );
      expect(updated.price).toBe(price);
    }
    const cleared = await updateMerchDraft(
      fixture.dependencies(),
      "auth-a",
      ids.group,
      ids.draft1,
      { price: null },
    );
    expect(cleared.price).toBeNull();

    for (const price of [1_000_000, -1, 1.5, Number.NaN]) {
      const error = await expectGroupError(
        updateMerchDraft(fixture.dependencies(), "auth-a", ids.group, ids.draft1, { price }),
        "invalid_input",
      );
      expect(error.details.errors?.[0]?.path).toBe("price");
    }
    expect(storedPayload(ids.draft1).price).toBeNull();
  });

  it("MI-26: upload_grantsが無いか期限切れのuploadKeyではコピーを始めない", async () => {
    const missingGrant = uploadKey(ids.upload1);
    fixture.memory.seed(missingGrant, jpeg, "image/jpeg");
    const expired = seedUpload(ids.upload2, jpeg, "image/jpeg", start - 1);
    const wrongUser = seedUpload(
      ids.upload3,
      jpeg,
      "image/jpeg",
      start + 60_000,
      ids.userB,
    );
    const wrongGroup = uploadKey(fixedId(153), ids.userA, ids.otherGroup);
    insertMerchUploadGrant(fixture.sqlite, { objectKey: wrongGroup, expiresAt: start + 60_000 });
    fixture.memory.seed(wrongGroup, jpeg, "image/jpeg");
    const deepKey = `uploads/${ids.group}/${ids.userA}/a/b`;
    insertMerchUploadGrant(fixture.sqlite, { objectKey: deepKey, expiresAt: start + 60_000 });
    fixture.memory.seed(deepKey, jpeg, "image/jpeg");

    for (const [index, key] of [missingGrant, expired, wrongUser, wrongGroup, deepKey].entries()) {
      await expectGroupError(
        createMerchDraft(
          fixture.dependencies(),
          "auth-a",
          ids.group,
          createInput(fixedId(230 + index), { uploadKey: key }),
        ),
        "not_found",
      );
    }
    expect(count("merch_drafts")).toBe(0);
    expect(count("merch_image_confirmations")).toBe(0);
    expect(fixture.memory.gets).toEqual([]);
    expect(fixture.memory.puts).toEqual([]);
  });

  it("同じIDが既にある画像つき作成は中身を正規化して比べ、コピーしない", async () => {
    const key = seedUpload();
    const imageKey = generatedDraftKey();
    insertMerchDraft(fixture.sqlite, {
      id: ids.draft1,
      groupId: ids.group,
      createdBy: ids.userA,
      payload: draftPayload({ imageKey, price: 3_000 }),
      createdAt: start - 1,
    });

    const repeated = await createMerchDraft(
      fixture.dependencies(),
      "auth-a",
      ids.group,
      createInput(ids.draft1, { uploadKey: key, price: 3_000 }),
    );
    expect(repeated.status).toBe(200);
    expect(fixture.memory.gets).toEqual([]);
    expect(fixture.memory.puts).toEqual([]);
    expect(count("merch_image_confirmations")).toBe(0);

    await expectGroupError(
      createMerchDraft(
        fixture.dependencies(),
        "auth-a",
        ids.group,
        createInput(ids.draft1, { uploadKey: key, price: 3_001 }),
      ),
      "id_conflict",
    );
    expect(fixture.memory.gets).toEqual([]);
    expect(fixture.memory.puts).toEqual([]);
  });

  it("写真なし作成の最終batchで同じ中身を見つけたら200と保存済みの時刻を返す", async () => {
    const db: GroupDatabase = {
      prepare: (sql) => fixture.db.prepare(sql),
      batch: (statements) => {
        insertMerchDraft(fixture.sqlite, {
          id: ids.draft1,
          groupId: ids.group,
          createdBy: ids.userA,
          payload: draftPayload(),
          createdAt: start - 1,
        });
        return fixture.db.batch(statements);
      },
    };

    const result = await createMerchDraft(
      { db, storage: fixture.memory.storage, now: () => start },
      "auth-a",
      ids.group,
      createInput(),
    );
    expect(result.status).toBe(200);
    expect(result.draft.createdAt).toBe(start - 1);
    expect(count("merch_drafts", "WHERE id = ?", [ids.draft1])).toBe(1);
  });

  it("画像つき作成の最終batchで同じ中身を見つけたら200と保存済みの時刻を返す", async () => {
    const key = seedUpload();
    const imageKey = generatedDraftKey();
    const winningImageKey = `${draftKey()}/${fixedId(1_999)}`;
    fixture.memory.seed(winningImageKey, jpeg, "image/jpeg");
    fixture.memory.onPut((copiedKey) => {
      if (copiedKey !== imageKey) return;
      insertMerchDraft(fixture.sqlite, {
        id: ids.draft1,
        groupId: ids.group,
        createdBy: ids.userA,
        payload: draftPayload({ imageKey: winningImageKey }),
        createdAt: start - 1,
      });
    });

    const result = await createMerchDraft(
      fixture.dependencies(),
      "auth-a",
      ids.group,
      createInput(ids.draft1, { uploadKey: key }),
    );
    fixture.memory.onPut(null);
    expect(result.status).toBe(200);
    expect(result.draft.createdAt).toBe(start - 1);
    expect(result.draft.imageKey).toBe(winningImageKey);
    expect(count("merch_drafts", "WHERE id = ?", [ids.draft1])).toBe(1);
    expect(count("merch_image_confirmations")).toBe(0);
    expect(fixture.memory.objects.has(imageKey)).toBe(false);
    expect(fixture.memory.objects.has(winningImageKey)).toBe(true);
  });

  it("写真なし作成の最終batchでownerのツアーが消えたらnot_foundにし下書きを残さない", async () => {
    const db: GroupDatabase = {
      prepare: (sql) => fixture.db.prepare(sql),
      batch: (statements) => {
        deleteOwner(ownerTour());
        return fixture.db.batch(statements);
      },
    };

    await expectGroupError(
      createMerchDraft(
        { db, storage: fixture.memory.storage, now: () => start },
        "auth-a",
        ids.group,
        createInput(),
      ),
      "not_found",
    );
    expect(count("merch_drafts", "WHERE id = ?", [ids.draft1])).toBe(0);
  });

  it("画像つき作成の最終batchでownerの公演が消えたらnot_foundにしコピーを片づける", async () => {
    const key = seedUpload();
    const imageKey = generatedDraftKey();
    const owner: MerchOwner = { kind: "concert", id: ids.concert };
    fixture.memory.onPut((copiedKey) => {
      if (copiedKey === imageKey) deleteOwner(owner);
    });

    await expectGroupError(
      createMerchDraft(
        fixture.dependencies(),
        "auth-a",
        ids.group,
        createInput(ids.draft1, { owner, uploadKey: key }),
      ),
      "not_found",
    );
    fixture.memory.onPut(null);
    expect(count("merch_drafts", "WHERE id = ?", [ids.draft1])).toBe(0);
    expect(fixture.memory.objects.has(imageKey)).toBe(false);
    expect(count("merch_object_deletions", "WHERE object_key = ?", [imageKey])).toBe(0);
  });

  it("画像の無い保存先変更の最終batchでownerが消えたらnot_foundにし元の下書きを残す", async () => {
    await createMerchDraft(fixture.dependencies(), "auth-a", ids.group, createInput());
    const owner: MerchOwner = { kind: "concert", id: ids.concert };
    const db: GroupDatabase = {
      prepare: (sql) => fixture.db.prepare(sql),
      batch: (statements) => {
        deleteOwner(owner);
        return fixture.db.batch(statements);
      },
    };

    await expectGroupError(
      updateMerchDraft(
        { db, storage: fixture.memory.storage, now: () => start },
        "auth-a",
        ids.group,
        ids.draft1,
        { owner },
      ),
      "not_found",
    );
    expect(storedPayload(ids.draft1).owner).toEqual(ownerTour());
  });

  it("画像つき保存先変更の最終batchでownerが消えたらnot_foundにしコピーを片づける", async () => {
    await createMerchDraft(fixture.dependencies(), "auth-a", ids.group, createInput());
    const owner: MerchOwner = { kind: "concert", id: ids.concert };
    const key = seedUpload(ids.upload2, png, "image/png");
    const imageKey = generatedDraftKey(ids.upload2);
    fixture.memory.onPut((copiedKey) => {
      if (copiedKey === imageKey) deleteOwner(owner);
    });

    await expectGroupError(
      updateMerchDraft(
        fixture.dependencies(),
        "auth-a",
        ids.group,
        ids.draft1,
        { owner, uploadKey: key },
      ),
      "not_found",
    );
    fixture.memory.onPut(null);
    expect(storedPayload(ids.draft1).owner).toEqual(ownerTour());
    expect(storedPayload(ids.draft1).imageKey).toBeNull();
    expect(fixture.memory.objects.has(imageKey)).toBe(false);
    expect(count("merch_object_deletions", "WHERE object_key = ?", [imageKey])).toBe(0);
  });

  it("画像つき作成の最終batchで違う中身を見つけたらid_conflictにし、コピーを片づける", async () => {
    const key = seedUpload();
    const imageKey = generatedDraftKey();
    fixture.memory.onPut((copiedKey) => {
      if (copiedKey !== imageKey) return;
      insertMerchDraft(fixture.sqlite, {
        id: ids.draft1,
        groupId: ids.group,
        createdBy: ids.userA,
        payload: draftPayload({ name: "先に入った違う中身" }),
        createdAt: start - 1,
      });
    });

    await expectGroupError(
      createMerchDraft(
        fixture.dependencies(),
        "auth-a",
        ids.group,
        createInput(ids.draft1, { uploadKey: key }),
      ),
      "id_conflict",
    );
    fixture.memory.onPut(null);
    expect(count("merch_drafts", "WHERE id = ?", [ids.draft1])).toBe(1);
    expect(storedPayload(ids.draft1).name).toBe("先に入った違う中身");
    expect(fixture.memory.objects.has(imageKey)).toBe(false);
    expect(count("merch_object_deletions", "WHERE object_key = ?", [imageKey])).toBe(0);
  });

  it("削除の最終batchでpayloadが変わっていたらnot_foundにし、新しい画像を取りこぼさない", async () => {
    await createMerchDraft(fixture.dependencies(), "auth-a", ids.group, createInput());
    const newImageKey = generatedDraftKey(ids.upload2);
    const db: GroupDatabase = {
      prepare: (sql) => fixture.db.prepare(sql),
      batch: (statements) => {
        fixture.sqlite.prepare("UPDATE merch_drafts SET payload = ? WHERE id = ?")
          .run(JSON.stringify(draftPayload({ imageKey: newImageKey })), ids.draft1);
        return fixture.db.batch(statements);
      },
    };

    await expectGroupError(
      deleteMerchDraft(
        { db, storage: fixture.memory.storage, now: () => start },
        "auth-a",
        ids.group,
        ids.draft1,
      ),
      "not_found",
    );
    expect(count("merch_drafts", "WHERE id = ?", [ids.draft1])).toBe(1);
    expect(count("merch_object_deletions", "WHERE object_key = ?", [newImageKey])).toBe(0);

    await deleteMerchDraft(fixture.dependencies(), "auth-a", ids.group, ids.draft1);
    expect(count("merch_drafts", "WHERE id = ?", [ids.draft1])).toBe(0);
    expect(count("merch_object_deletions", "WHERE object_key = ?", [newImageKey])).toBe(1);
  });

  it("uploadKeyにnullを送ると画像だけを外し、前の画像を削除待ちへ入れる", async () => {
    const key = seedUpload();
    await createMerchDraft(
      fixture.dependencies(),
      "auth-a",
      ids.group,
      createInput(ids.draft1, { uploadKey: key }),
    );
    const imageKey = generatedDraftKey();

    const updated = await updateMerchDraft(
      fixture.dependencies(),
      "auth-a",
      ids.group,
      ids.draft1,
      { uploadKey: null },
    );
    expect(updated.imageKey).toBeNull();
    expect(storedPayload(ids.draft1).imageKey).toBeNull();
    expect(count("merch_object_deletions", "WHERE object_key = ?", [imageKey])).toBe(1);
  });

  it("更新の最終batchでpayloadが変わっていたらnot_foundにし、新しいコピーを残さない", async () => {
    const firstUpload = seedUpload(ids.upload1);
    await createMerchDraft(
      fixture.dependencies(),
      "auth-a",
      ids.group,
      createInput(ids.draft1, { uploadKey: firstUpload }),
    );
    const secondUpload = seedUpload(ids.upload2, png, "image/png");
    const secondImageKey = generatedDraftKey(ids.upload2, ids.draft1, 1);
    fixture.memory.onPut((copiedKey) => {
      if (copiedKey !== secondImageKey) return;
      fixture.sqlite.prepare("UPDATE merch_drafts SET payload = ? WHERE id = ?")
        .run(JSON.stringify(draftPayload({ name: "同時に直された" })), ids.draft1);
    });

    await expectGroupError(
      updateMerchDraft(
        fixture.dependencies(),
        "auth-a",
        ids.group,
        ids.draft1,
        { uploadKey: secondUpload },
      ),
      "not_found",
    );
    fixture.memory.onPut(null);
    expect(storedPayload(ids.draft1).name).toBe("同時に直された");
    expect(fixture.memory.objects.has(secondImageKey)).toBe(false);
    expect(count("merch_object_deletions", "WHERE object_key = ?", [secondImageKey])).toBe(0);
  });

  it("MF-08: 生成した中身で同じ作成の再送は1件のまま、違う中身は衝突になる", async () => {
    const name = fc.array(fc.constantFrom("a", "b", "あ", "🙂", "e\u0301"), {
      minLength: 1,
      maxLength: 20,
    }).map((parts) => parts.join(""));
    const inputShape = fc.record({
      name,
      price: fc.oneof(fc.constant(null), fc.integer({ min: 0, max: 999_999 })),
      image: fc.boolean(),
      repeats: fc.integer({ min: 1, max: 3 }),
    });

    await fc.assert(
      fc.asyncProperty(inputShape, async (generated) => {
        const local = createFixture();
        try {
          const input: Record<string, unknown> = {
            id: ids.draft1,
            name: generated.name,
            price: generated.price,
            owner: ownerTour(),
          };
          if (generated.image) {
            const key = merchUploadObjectKey(ids.group, ids.userA, ids.upload1);
            insertMerchUploadGrant(local.sqlite, {
              objectKey: key,
              expiresAt: start + 60_000,
            });
            local.memory.seed(key, jpeg, "image/jpeg");
            input.uploadKey = key;
          }
          const first = await createMerchDraft(local.dependencies(), "auth-a", ids.group, input);
          expect(first.status).toBe(201);
          for (let index = 0; index < generated.repeats; index += 1) {
            const repeated = await createMerchDraft(local.dependencies(), "auth-a", ids.group, input);
            expect(repeated.status).toBe(200);
          }
          expect(
            Number(local.sqlite.prepare("SELECT count(*) AS n FROM merch_drafts WHERE id = ?").get(ids.draft1)?.n),
          ).toBe(1);
          await expectGroupError(
            createMerchDraft(
              local.dependencies(),
              "auth-a",
              ids.group,
              { ...input, name: `${generated.name}X` },
            ),
            "id_conflict",
          );
          expect(
            Number(local.sqlite.prepare("SELECT count(*) AS n FROM merch_drafts WHERE id = ?").get(ids.draft1)?.n),
          ).toBe(1);
        } finally {
          local.close();
        }
      }),
      { numRuns: 12 },
    );
  });
});
