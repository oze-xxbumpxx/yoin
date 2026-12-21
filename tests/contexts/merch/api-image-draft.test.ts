import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { groupRequest } from "../../../routes/api/_group.ts";
import type { GroupDatabase, RegistrationSession } from "../../../src/contexts/group/index.ts";
import {
  merchImageMaxBytes,
  merchItemObjectKey,
  merchR2ClassAMonthlyLimit,
  merchR2ClassBMonthlyLimit,
  merchR2UsageMonth,
} from "../../../src/contexts/merch/index.ts";
import type { MerchOwner } from "../../../src/contexts/merch/index.ts";
import type { MerchStorage, MerchStorageValue } from "../../../src/contexts/merch/storage.ts";
import { createCatalogFixture, start, sqliteDatabase } from "../catalog/write-test-utils.ts";
import {
  insertMerchItem,
  insertMerchR2Usage,
  insertTour,
} from "./write-test-utils.ts";

const origin = "https://yoin.test";
const sendLogMigrations = "db/migrations/send-log";
const encoder = new TextEncoder();
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
const heic = new Uint8Array([0, 0, 0, 0x0c, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]);

const month = merchR2UsageMonth(start);

type UserKey = "a" | "b" | "c" | "d";
type Method = "GET" | "POST" | "PATCH" | "DELETE";
type Operation = Parameters<typeof groupRequest>[0];
type ApiResult = { status: number; body: unknown; headers: Headers };
type Problem = {
  code?: string;
  message?: string;
  errors?: { path: string; code: string }[];
};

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
  const gets: string[] = [];
  let putError: Error | null = null;
  let getError: Error | null = null;
  const storage: MerchStorage = {
    async put(key, value, options) {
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
    gets,
    seed(key: string, bytes: Uint8Array, contentType = "image/jpeg") {
      objects.set(key, { bytes: new Uint8Array(bytes), contentType });
    },
    failPut(error: Error | null) {
      putError = error;
    },
    failGet(error: Error | null) {
      getError = error;
    },
  };
}

function applyMigrations(sqlite: DatabaseSync, directory: string) {
  for (const file of readdirSync(directory).filter((name) => name.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(join(directory, file), "utf8"));
  }
}

function createFixture() {
  const catalog = createCatalogFixture();
  const memory = createMemoryStorage();
  const tourId = catalog.id();
  insertTour(catalog.sqlite, { id: tourId, groupId: catalog.groupId, name: "Tour" });
  catalog.sqlite.prepare("UPDATE catalog_concerts SET tour_id = ? WHERE id = ?").run(tourId, catalog.concertId);
  return { catalog, memory, tourId, close: () => catalog.close() };
}

type Fixture = ReturnType<typeof createFixture>;
let fixture: Fixture;
let sendSqlite: DatabaseSync;
let sendDb: GroupDatabase;

function session(user: UserKey): RegistrationSession {
  return {
    authSessionId: `session-${user}`,
    authUserId: `auth-${user}`,
    registrationTicketId: null,
    recoveryId: null,
  };
}

function env(): Parameters<typeof groupRequest>[2] {
  return {
    DB: fixture.catalog.db,
    SEND_LOG_DB: sendDb,
    BETTER_AUTH_SECRET: "fixture-auth",
    INVITE_TOKEN_SECRET: "fixture-invite",
    RECOVERY_TOKEN_SECRET: "fixture-recovery",
    SETUP_PASSPHRASE: "fixture-setup",
    MAINTENANCE: "0",
    STORAGE: fixture.memory.storage,
  };
}

async function rawApi(operation: Operation, options: {
  as?: UserKey | null;
  id?: string;
  resourceId?: string;
  input?: unknown;
  method?: Method;
  binary?: { bytes: Uint8Array; contentType: string; contentLength?: number | null };
  useStorage?: boolean;
} = {}): Promise<Response> {
  const method = options.method ?? (options.input === undefined && options.binary === undefined ? "GET" : "POST");
  const headers = new Headers({ Origin: origin });
  let body: string | ArrayBuffer | undefined;
  if (options.input !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(options.input);
  }
  if (options.binary !== undefined) {
    headers.set("Content-Type", options.binary.contentType);
    const contentLength = options.binary.contentLength === undefined
      ? options.binary.bytes.byteLength
      : options.binary.contentLength;
    if (contentLength !== null) headers.set("Content-Length", String(contentLength));
    const copy = new ArrayBuffer(options.binary.bytes.byteLength);
    new Uint8Array(copy).set(options.binary.bytes);
    body = copy;
  }
  const environment = env();
  if (options.useStorage === false) delete environment.STORAGE;
  return groupRequest(operation, new Request(`${origin}/api/test`, {
    method,
    headers,
    ...(body === undefined ? {} : { body }),
  }), environment, options.as === null ? null : session(options.as ?? "a"), options.id ?? fixture.catalog.groupId,
    options.resourceId ?? "");
}

async function api(operation: Operation, options: Parameters<typeof rawApi>[1] = {}): Promise<ApiResult> {
  const response = await rawApi(operation, options);
  return {
    status: response.status,
    body: response.status === 204 ? null : await response.json() as unknown,
    headers: response.headers,
  };
}

function objectBody(body: unknown) {
  expect(body).not.toBeNull();
  expect(typeof body).toBe("object");
  expect(Array.isArray(body)).toBe(false);
  return body as Record<string, unknown>;
}

function problemBody(body: unknown): Problem {
  const problem = objectBody(body) as Problem;
  expect(problem.message).toBeUndefined();
  return problem;
}

function expectProblem(result: ApiResult, status: number, code: string) {
  expect(result.status).toBe(status);
  expect(result.headers.get("Content-Type")).toContain("application/problem+json");
  expect(problemBody(result.body).code).toBe(code);
}

function count(table: string, where = "1 = 1", values: (string | number)[] = []) {
  return Number(fixture.catalog.sqlite.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${where}`).get(...values)?.n);
}

function tourOwner(): MerchOwner {
  return { kind: "tour", id: fixture.tourId };
}

function concertOwner(): MerchOwner {
  return { kind: "concert", id: fixture.catalog.concertId };
}

function draftInput(overrides: Record<string, unknown> = {}) {
  return {
    id: fixture.catalog.id(),
    name: "ペンライト",
    price: null,
    owner: tourOwner(),
    ...overrides,
  };
}

async function createDraft(overrides: Record<string, unknown> = {}, as: UserKey = "a") {
  return api("createMerchDraft", { as, input: draftInput(overrides) });
}

async function uploadImage(bytes = jpeg, contentType = "image/jpeg", as: UserKey = "a", contentLength?: number | null) {
  return api("createImageUpload", {
    as,
    binary: { bytes, contentType, ...(contentLength === undefined ? {} : { contentLength }) },
  });
}

async function uploadKey(bytes = jpeg, contentType = "image/jpeg") {
  const uploaded = await uploadImage(bytes, contentType);
  expect(uploaded.status).toBe(201);
  const key = objectBody(uploaded.body).uploadKey;
  expect(typeof key).toBe("string");
  return key as string;
}

function imageKeyFromUrl(value: unknown) {
  expect(typeof value).toBe("string");
  const prefix = `/api/groups/${fixture.catalog.groupId}/images/`;
  expect((value as string).startsWith(prefix)).toBe(true);
  return (value as string).slice(prefix.length);
}

async function readImage(key: string, as: UserKey | null = "a") {
  return rawApi("readMerchImage", { as, resourceId: key });
}

function expectInvalidPath(result: ApiResult, path: string) {
  expectProblem(result, 422, "invalid_input");
  const errors = problemBody(result.body).errors ?? [];
  expect(errors.some((error) => error.path === path)).toBe(true);
}

function seedItems(owner: MerchOwner, itemCount: number) {
  for (let index = 0; index < itemCount; index += 1) {
    insertMerchItem(fixture.catalog.sqlite, {
      id: fixture.catalog.id(),
      groupId: fixture.catalog.groupId,
      tourId: owner.kind === "tour" ? owner.id : null,
      concertId: owner.kind === "concert" ? owner.id : null,
      name: `Item ${index + 1}`,
      position: index + 1,
    });
  }
}

beforeEach(() => {
  fixture = createFixture();
  sendSqlite = new DatabaseSync(":memory:");
  applyMigrations(sendSqlite, sendLogMigrations);
  sendDb = sqliteDatabase(sendSqlite);
  vi.spyOn(Date, "now").mockReturnValue(start);
});

afterEach(() => {
  vi.restoreAllMocks();
  fixture.close();
  sendSqlite.close();
});

describe("merch image and draft API wiring", () => {
  it("MP-01: 写真なしの下書きを201で作り、ownerとnullのimageUrlを返す", async () => {
    const created = await createDraft();
    expect(created.status).toBe(201);
    const draft = objectBody(created.body);
    expect(draft).toMatchObject({ name: "ペンライト", price: null, owner: tourOwner(), imageUrl: null });
    expect(draft).not.toHaveProperty("imageKey");
    expect(draft.createdAt).toBe("2027-01-01T09:00:00.000+09:00");
    const payload = fixture.catalog.sqlite.prepare("SELECT payload FROM merch_drafts WHERE id = ?")
      .get(String(draft.id)) as { payload: string } | undefined;
    expect(JSON.parse(payload?.payload ?? "{}")).toMatchObject({ owner: tourOwner(), imageKey: null });
  });

  it("MI-01/MI-04: 4種類の画像を上げ、upload_grantsとclass Aを記録する", async () => {
    const cases = [
      { bytes: jpeg, contentType: "image/jpeg" },
      { bytes: png, contentType: "image/png" },
      { bytes: webp, contentType: "image/webp" },
      { bytes: heic, contentType: "image/heic" },
    ];
    for (const image of cases) {
      const uploaded = await uploadImage(image.bytes, image.contentType);
      expect(uploaded.status).toBe(201);
      const key = String(objectBody(uploaded.body).uploadKey);
      expect(key.startsWith(`uploads/${fixture.catalog.groupId}/${fixture.catalog.users.a.user}/`)).toBe(true);
      expect(fixture.memory.objects.has(key)).toBe(true);
    }
    expect(count("merch_upload_grants")).toBe(4);
    const usage = fixture.catalog.sqlite.prepare("SELECT class_a AS classA, class_b AS classB FROM merch_r2_usage WHERE month = ?")
      .get(month) as { classA: number; classB: number } | undefined;
    expect(usage).toMatchObject({ classA: 4, classB: 0 });
    const grant = fixture.catalog.sqlite.prepare("SELECT expires_at AS expiresAt FROM merch_upload_grants LIMIT 1")
      .get() as { expiresAt: number } | undefined;
    expect(grant?.expiresAt).toBe(start + 24 * 60 * 60_000);
  });

  it("MP-02: uploadKeyで下書きを作り、一覧ではimageUrlだけを返し自分の下書きに限る", async () => {
    const key = await uploadKey();
    const created = await createDraft({ uploadKey: key });
    expect(created.status).toBe(201);
    const createdDraft = objectBody(created.body);
    expect(createdDraft).not.toHaveProperty("imageKey");
    const imageKey = imageKeyFromUrl(createdDraft.imageUrl);
    expect(imageKey.startsWith(`groups/${fixture.catalog.groupId}/drafts/`)).toBe(true);
    expect(fixture.memory.objects.has(imageKey)).toBe(true);
    expect(fixture.memory.objects.has(key)).toBe(true);

    const other = await createDraft({ name: "Bの下書き" }, "b");
    expect(other.status).toBe(201);
    const listed = await api("listMerchDrafts");
    expect(listed.status).toBe(200);
    const rows = listed.body as Record<string, unknown>[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: createdDraft.id, imageUrl: createdDraft.imageUrl });
    expect(rows[0]).not.toHaveProperty("imageKey");
  });

  it("MP-03: 下書きを直して画像を差し替え、同じPATCHではコピーと削除待ちを増やさない", async () => {
    const firstUpload = await uploadKey();
    const created = await createDraft({ uploadKey: firstUpload });
    const draftId = String(objectBody(created.body).id);
    const firstImageKey = imageKeyFromUrl(objectBody(created.body).imageUrl);
    const secondUpload = await uploadKey(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 1, 2]));
    const patch = { name: "ペンライト改", price: 1200, uploadKey: secondUpload };
    const updated = await api("updateMerchDraft", { method: "PATCH", resourceId: draftId, input: patch });
    expect(updated.status).toBe(200);
    const updatedDraft = objectBody(updated.body);
    expect(updatedDraft).toMatchObject({ name: "ペンライト改", price: 1200 });
    const secondImageKey = imageKeyFromUrl(updatedDraft.imageUrl);
    expect(secondImageKey).not.toBe(firstImageKey);
    expect(count("merch_object_deletions", "object_key = ?", [firstImageKey])).toBe(1);

    const objectsBefore = fixture.memory.objects.size;
    const deletionsBefore = count("merch_object_deletions");
    const repeated = await api("updateMerchDraft", { method: "PATCH", resourceId: draftId, input: patch });
    expect(repeated.status).toBe(200);
    expect(count("merch_object_deletions")).toBe(deletionsBefore);
    expect(fixture.memory.objects.size).toBe(objectsBefore);

    const image = await readImage(secondImageKey);
    expect(image.status).toBe(200);
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 1, 2]));
  });

  it("MP-04: 下書きを消すと本人の行だけ消え、画像は削除待ちに入る", async () => {
    const key = await uploadKey();
    const createdA = await createDraft({ uploadKey: key });
    const draftA = String(objectBody(createdA.body).id);
    const imageKey = imageKeyFromUrl(objectBody(createdA.body).imageUrl);
    const createdB = await createDraft({ name: "Bのタオル" }, "b");
    const draftB = String(objectBody(createdB.body).id);

    const deleted = await api("deleteMerchDraft", { method: "DELETE", resourceId: draftA });
    expect(deleted.status).toBe(204);
    expect(count("merch_drafts", "id = ?", [draftA])).toBe(0);
    expect(count("merch_drafts", "id = ?", [draftB])).toBe(1);
    expect(count("merch_object_deletions", "object_key = ?", [imageKey])).toBe(1);
    const listB = await api("listMerchDrafts", { as: "b" });
    expect(listB.body).toEqual([expect.objectContaining({ id: draftB })]);
  });

  it("MP-05: 同じ作成は200で行を増やさず、違う中身はid_conflictにする", async () => {
    const input = draftInput({ price: 500 });
    const created = await api("createMerchDraft", { input });
    expect(created.status).toBe(201);
    const repeated = await api("createMerchDraft", { input });
    expect(repeated.status).toBe(200);
    expect(count("merch_drafts")).toBe(1);
    const conflict = await api("createMerchDraft", { input: { ...input, price: 600 } });
    expectProblem(conflict, 409, "id_conflict");
    expect(count("merch_drafts")).toBe(1);
  });

  it("MP-06: 3件の下書きを確定し、positionを重ねず、同じitemIdの再送は200を返す", async () => {
    const tourDraft1 = await createDraft({ name: "Tシャツ", price: 3000 });
    const tourDraft2 = await createDraft({ name: "タオル", price: 2000 });
    const concertDraft = await createDraft({ name: "大阪限定タオル", owner: concertOwner() });
    const drafts = [tourDraft1, tourDraft2, concertDraft].map((result) => String(objectBody(result.body).id));
    const itemIds = [fixture.catalog.id(), fixture.catalog.id(), fixture.catalog.id()];

    for (const [index, draftId] of drafts.entries()) {
      const confirmed = await api("confirmMerchDraft", { resourceId: draftId, input: { itemId: itemIds[index] } });
      expect(confirmed.status).toBe(201);
      const item = objectBody(objectBody(confirmed.body).item);
      expect(item).not.toHaveProperty("imageKey");
      expect(item).toMatchObject({ id: itemIds[index], imageUrl: null });
    }
    const positions = fixture.catalog.sqlite.prepare(`SELECT owner, position FROM (
      SELECT tour_id AS owner, position FROM merch_items WHERE tour_id IS NOT NULL
      UNION ALL SELECT concert_id AS owner, position FROM merch_items WHERE concert_id IS NOT NULL
    ) ORDER BY owner, position`).all() as { owner: string; position: number }[];
    expect(positions.filter((row) => row.owner === fixture.tourId).map((row) => row.position)).toEqual([1, 2]);
    expect(positions.filter((row) => row.owner === fixture.catalog.concertId).map((row) => row.position)).toEqual([1]);
    expect(count("merch_lists")).toBe(0);
    expect(count("merch_items")).toBe(3);
    expect(count("merch_drafts")).toBe(0);

    const repeated = await api("confirmMerchDraft", { resourceId: drafts[0] ?? "", input: { itemId: itemIds[0] } });
    expect(repeated.status).toBe(200);
    expect(objectBody(objectBody(repeated.body).item).id).toBe(itemIds[0]);
    expect(count("merch_items")).toBe(3);
  });

  it("ME-01: 未ログインは401、非メンバーと別グループは404で副作用を残さない", async () => {
    const setupDraft = await createDraft();
    const draftId = String(objectBody(setupDraft.body).id);
    const beforeObjects = fixture.memory.objects.size;
    const beforeGrants = count("merch_upload_grants");
    const beforeDrafts = count("merch_drafts");
    const beforeItems = count("merch_items");
    const call = (operation: Operation, as: UserKey | null, id: string) => {
      const base = { as, id };
      switch (operation) {
        case "listMerchDrafts":
          return api(operation, base);
        case "createMerchDraft":
          return api(operation, { ...base, input: draftInput() });
        case "updateMerchDraft":
          return api(operation, { ...base, method: "PATCH", resourceId: draftId, input: { name: "変更" } });
        case "deleteMerchDraft":
          return api(operation, { ...base, method: "DELETE", resourceId: draftId });
        case "confirmMerchDraft":
          return api(operation, { ...base, resourceId: draftId, input: { itemId: fixture.catalog.id() } });
        case "createImageUpload":
          return api(operation, { ...base, binary: { bytes: jpeg, contentType: "image/jpeg" } });
        case "readMerchImage":
          return api(operation, { ...base, resourceId: `groups/${id}/items/x/y` });
        default:
          throw new Error(`unexpected operation ${operation}`);
      }
    };
    const operations = [
      "listMerchDrafts", "createMerchDraft", "updateMerchDraft", "deleteMerchDraft", "confirmMerchDraft",
      "createImageUpload", "readMerchImage",
    ] as const;
    for (const operation of operations) {
      expectProblem(await call(operation, null, fixture.catalog.groupId), 401, "unauthenticated");
      expectProblem(await call(operation, "d", fixture.catalog.groupId), 404, "not_found");
      expectProblem(await call(operation, "a", fixture.catalog.otherGroupId), 404, "not_found");
    }
    expect(fixture.memory.objects.size).toBe(beforeObjects);
    expect(count("merch_upload_grants")).toBe(beforeGrants);
    expect(count("merch_drafts")).toBe(beforeDrafts);
    expect(count("merch_items")).toBe(beforeItems);
  });

  it("ME-02: 他人の下書きの更新・削除・確定を404で断り、既存itemIdでも確定しない", async () => {
    const first = await createDraft({ name: "確定済み" }, "b");
    const firstDraft = String(objectBody(first.body).id);
    const existingItemId = fixture.catalog.id();
    const confirmed = await api("confirmMerchDraft", { as: "b", resourceId: firstDraft, input: { itemId: existingItemId } });
    expect(confirmed.status).toBe(201);

    const target = await createDraft({ name: "Bの下書き", price: 800 }, "b");
    const targetId = String(objectBody(target.body).id);
    const beforePayload = fixture.catalog.sqlite.prepare("SELECT payload FROM merch_drafts WHERE id = ?")
      .get(targetId) as { payload: string } | undefined;
    const beforeObjects = fixture.memory.objects.size;
    const beforeItems = count("merch_items");

    const patched = await api("updateMerchDraft", { resourceId: targetId, method: "PATCH", input: { name: "Aの変更" } });
    expectProblem(patched, 404, "not_found");
    const deleted = await api("deleteMerchDraft", { resourceId: targetId, method: "DELETE" });
    expectProblem(deleted, 404, "not_found");
    const confirm = await api("confirmMerchDraft", { resourceId: targetId, input: { itemId: existingItemId } });
    expectProblem(confirm, 404, "not_found");

    const afterPayload = fixture.catalog.sqlite.prepare("SELECT payload FROM merch_drafts WHERE id = ?")
      .get(targetId) as { payload: string } | undefined;
    expect(afterPayload?.payload).toBe(beforePayload?.payload);
    expect(fixture.memory.objects.size).toBe(beforeObjects);
    expect(count("merch_items")).toBe(beforeItems);
    expect(count("merch_object_deletions")).toBe(0);
  });

  it("MC13: STORAGE bindingが無いとき、merchの操作は503 unavailableを返す", async () => {
    const listed = await api("listMerchDrafts", { useStorage: false });
    expectProblem(listed, 503, "unavailable");
    const created = await createDraft();
    expect(created.status).toBe(201);
    const withoutStorage = await api("createMerchDraft", { input: draftInput(), useStorage: false });
    expectProblem(withoutStorage, 503, "unavailable");
    const uploaded = await api("createImageUpload", {
      binary: { bytes: jpeg, contentType: "image/jpeg" },
      useStorage: false,
    });
    expectProblem(uploaded, 503, "unavailable");
  });

  it("ME-07: class Aの上限では上げられず、class Bの停止中は読まないが写真なしの下書きは保存できる", async () => {
    insertMerchR2Usage(fixture.catalog.sqlite, { month, classA: merchR2ClassAMonthlyLimit });
    const upload = await uploadImage();
    expectProblem(upload, 409, "limit_reached");

    fixture.catalog.sqlite.prepare("UPDATE merch_r2_usage SET class_a = 0, class_b = ? WHERE month = ?")
      .run(merchR2ClassBMonthlyLimit, month);
    const itemId = fixture.catalog.id();
    const uploadId = fixture.catalog.id();
    const imageKey = merchItemObjectKey(fixture.catalog.groupId, itemId, uploadId);
    fixture.memory.seed(imageKey, jpeg);
    insertMerchItem(fixture.catalog.sqlite, {
      id: itemId,
      groupId: fixture.catalog.groupId,
      tourId: fixture.tourId,
      name: "写真つき",
      imageKey,
      position: 1,
    });
    const getsBefore = fixture.memory.gets.length;
    const read = await readImage(imageKey, "b");
    expect(read.status).toBe(404);
    expect(fixture.memory.gets.length).toBe(getsBefore);
    const usage = fixture.catalog.sqlite.prepare("SELECT class_b AS classB FROM merch_r2_usage WHERE month = ?")
      .get(month) as { classB: number } | undefined;
    expect(usage?.classB).toBe(merchR2ClassBMonthlyLimit);

    const draft = await createDraft();
    expect(draft.status).toBe(201);
    const draftId = String(objectBody(draft.body).id);
    const confirmed = await api("confirmMerchDraft", { resourceId: draftId, input: { itemId: fixture.catalog.id() } });
    expect(confirmed.status).toBe(201);
  });

  it("MC13: disbandingでは書き込みを409 group_closingにし、一覧は読める", async () => {
    const created = await createDraft();
    const draftId = String(objectBody(created.body).id);
    fixture.catalog.sqlite.prepare("UPDATE groups_groups SET status = 'disbanding' WHERE id = ?").run(fixture.catalog.groupId);

    const writes = [
      await api("createImageUpload", { binary: { bytes: jpeg, contentType: "image/jpeg" } }),
      await api("createMerchDraft", { input: draftInput() }),
      await api("updateMerchDraft", { method: "PATCH", resourceId: draftId, input: { name: "変更" } }),
      await api("deleteMerchDraft", { method: "DELETE", resourceId: draftId }),
      await api("confirmMerchDraft", { resourceId: draftId, input: { itemId: fixture.catalog.id() } }),
    ];
    for (const result of writes) expectProblem(result, 409, "group_closing");
    const listed = await api("listMerchDrafts");
    expect(listed.status).toBe(200);
    expect(count("merch_upload_grants")).toBe(0);
    expect(count("merch_drafts")).toBe(1);
    expect(count("merch_items")).toBe(0);
    expect(fixture.memory.objects.size).toBe(0);
  });

  it("MB-01: 品名はコードポイントで数え、空と201字を422にする", async () => {
    const empty = await createDraft({ name: "   " });
    expectInvalidPath(empty, "name");
    const one = await createDraft({ name: "😀" });
    expect(one.status).toBe(201);
    const exact = `😀${"あ".repeat(197)}e\u0301`;
    expect([...exact]).toHaveLength(200);
    const accepted = await createDraft({ name: exact });
    expect(accepted.status).toBe(201);
    const over = `😀${"あ".repeat(198)}e\u0301`;
    expect([...over]).toHaveLength(201);
    const rejected = await createDraft({ name: over });
    expectInvalidPath(rejected, "name");
  });

  it("MB-02: 価格はnull・0・999999を受け、範囲外と小数を422にする", async () => {
    for (const price of [null, 0, 999_999]) {
      const created = await createDraft({ price });
      expect(created.status).toBe(201);
      expect(objectBody(created.body).price).toBe(price);
    }
    for (const price of [1_000_000, -1, 1.5]) {
      const rejected = await createDraft({ price });
      expectInvalidPath(rejected, "price");
    }
  });

  it("MB-04: 属する先が199件なら確定でき、200件ならinvalid_inputで品目を増やさない", async () => {
    seedItems(tourOwner(), 199);
    const draft = await createDraft();
    const draftId = String(objectBody(draft.body).id);
    const accepted = await api("confirmMerchDraft", { resourceId: draftId, input: { itemId: fixture.catalog.id() } });
    expect(accepted.status).toBe(201);

    const fullTourId = fixture.catalog.id();
    insertTour(fixture.catalog.sqlite, { id: fullTourId, groupId: fixture.catalog.groupId, name: "Full tour" });
    const fullOwner = { kind: "tour", id: fullTourId } as const;
    seedItems(fullOwner, 200);
    const fullDraft = await createDraft({ owner: fullOwner });
    const fullDraftId = String(objectBody(fullDraft.body).id);
    const before = count("merch_items");
    const rejected = await api("confirmMerchDraft", { resourceId: fullDraftId, input: { itemId: fixture.catalog.id() } });
    expectInvalidPath(rejected, "owner");
    expect(count("merch_items")).toBe(before);
    expect(count("merch_lists")).toBe(0);
  });

  it("MI-02: 種類違いと画像のContent-Typeを付けたSVG・HTMLを422で残さない", async () => {
    const cases = [
      { bytes: encoder.encode("<svg xmlns='https://www.w3.org/2000/svg'></svg>"), contentType: "image/jpeg" },
      { bytes: encoder.encode("<html><body>image</body></html>"), contentType: "image/png" },
      { bytes: png, contentType: "image/jpeg" },
    ];
    for (const image of cases) {
      const uploaded = await uploadImage(image.bytes, image.contentType);
      expectProblem(uploaded, 422, "invalid_input");
    }
    expect(count("merch_upload_grants")).toBe(0);
    expect(fixture.memory.objects.size).toBe(0);
  });

  it("MI-03: 2MBちょうどを受け、Content-Lengthか実際のバイトが超える画像を422にする", async () => {
    const exact = new Uint8Array(merchImageMaxBytes);
    exact.set(jpeg);
    const accepted = await uploadImage(exact, "image/jpeg");
    expect(accepted.status).toBe(201);

    const headerTooBig = await uploadImage(jpeg, "image/jpeg", "a", merchImageMaxBytes + 1);
    expectProblem(headerTooBig, 422, "invalid_input");
    const actualTooBig = new Uint8Array(merchImageMaxBytes + 1);
    actualTooBig.set(jpeg);
    const bodyTooBig = await uploadImage(actualTooBig, "image/jpeg", "a", 10);
    expectProblem(bodyTooBig, 422, "invalid_input");
    expect(fixture.memory.objects.size).toBe(1);
    expect(count("merch_upload_grants")).toBe(1);
  });

  it("MI-04: storageのput失敗は503で、例外のmessageを出さず行は残る", async () => {
    fixture.memory.failPut(new Error("secret-token-in-put"));
    const uploaded = await uploadImage();
    expectProblem(uploaded, 503, "unavailable");
    expect(JSON.stringify(uploaded.body)).not.toContain("secret-token-in-put");
    expect(count("merch_upload_grants")).toBe(1);
    expect(fixture.memory.objects.size).toBe(0);
  });

  it("MI-05: 品目画像をメンバーが読み、4つのヘッダとclass Bを記録する", async () => {
    const upload = await uploadKey();
    const draft = await createDraft({ uploadKey: upload });
    const draftId = String(objectBody(draft.body).id);
    const itemId = fixture.catalog.id();
    const confirmed = await api("confirmMerchDraft", { resourceId: draftId, input: { itemId } });
    expect(confirmed.status).toBe(201);
    const imageUrl = objectBody(objectBody(confirmed.body).item).imageUrl;
    expect(typeof imageUrl).toBe("string");
    expect(imageUrl).not.toMatch(/[?&]/u);
    const key = imageKeyFromUrl(imageUrl);
    const beforeUsage = fixture.catalog.sqlite.prepare("SELECT class_b AS classB FROM merch_r2_usage WHERE month = ?")
      .get(month) as { classB: number } | undefined;

    const read = await readImage(key, "b");
    expect(read.status).toBe(200);
    expect(read.headers.get("Content-Type")).toBe("image/jpeg");
    expect(read.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(read.headers.get("Content-Disposition")).toBe("attachment");
    expect(read.headers.get("Cache-Control")).toBe("private, max-age=300");
    expect(read.headers.get("Vary")).toBe("Cookie");
    expect(new Uint8Array(await read.arrayBuffer())).toEqual(jpeg);
    const usage = fixture.catalog.sqlite.prepare("SELECT class_b AS classB FROM merch_r2_usage WHERE month = ?")
      .get(month) as { classB: number } | undefined;
    expect(usage?.classB).toBe((beforeUsage?.classB ?? 0) + 1);
  });

  it("MI-06: 未ログインと非メンバーはR2を読まず、class Bも増えない", async () => {
    const itemId = fixture.catalog.id();
    const imageKey = merchItemObjectKey(fixture.catalog.groupId, itemId, fixture.catalog.id());
    fixture.memory.seed(imageKey, jpeg);
    insertMerchItem(fixture.catalog.sqlite, {
      id: itemId,
      groupId: fixture.catalog.groupId,
      tourId: fixture.tourId,
      name: "写真つき",
      imageKey,
      position: 1,
    });
    const getsBefore = fixture.memory.gets.length;
    const unauthenticated = await readImage(imageKey, null);
    expect(unauthenticated.status).toBe(401);
    const nonMember = await readImage(imageKey, "d");
    expect(nonMember.status).toBe(404);
    expect(fixture.memory.gets.length).toBe(getsBefore);
    expect(count("merch_r2_usage", "month = ? AND class_b > 0", [month])).toBe(0);
  });

  it("MI-07/MI-08: 別グループ・置き場の外・利用先の無いキーは404にする", async () => {
    const otherGroupKey = `groups/${fixture.catalog.otherGroupId}/items/${fixture.catalog.id()}/${fixture.catalog.id()}`;
    fixture.memory.seed(otherGroupKey, jpeg);
    for (const key of [
      otherGroupKey,
      "outside/key",
      `%2e%2e/outside/${fixture.catalog.id()}`,
      `groups/${fixture.catalog.groupId}/%2e%2e/outside`,
    ]) {
      const read = await readImage(key);
      expect(read.status).toBe(404);
    }
    const unusedKey = `groups/${fixture.catalog.groupId}/items/${fixture.catalog.id()}/${fixture.catalog.id()}`;
    fixture.memory.seed(unusedKey, jpeg);
    const unused = await readImage(unusedKey);
    expect(unused.status).toBe(404);
  });

  it("MI-09: 下書きの画像は本人だけ読める", async () => {
    const upload = await uploadKey();
    const draft = await createDraft({ uploadKey: upload });
    const key = imageKeyFromUrl(objectBody(draft.body).imageUrl);
    const own = await readImage(key, "a");
    expect(own.status).toBe(200);
    await own.arrayBuffer();
    const other = await readImage(key, "b");
    expect(other.status).toBe(404);
  });

  it("MI-10: R2に無いキーは404、getの失敗は503で例外のmessageを出さない", async () => {
    const itemId = fixture.catalog.id();
    const imageKey = merchItemObjectKey(fixture.catalog.groupId, itemId, fixture.catalog.id());
    insertMerchItem(fixture.catalog.sqlite, {
      id: itemId,
      groupId: fixture.catalog.groupId,
      tourId: fixture.tourId,
      name: "写真つき",
      imageKey,
      position: 1,
    });
    const missing = await readImage(imageKey);
    expect(missing.status).toBe(404);

    fixture.memory.seed(imageKey, jpeg);
    fixture.memory.failGet(new Error("secret-token-in-get"));
    const failed = await rawApi("readMerchImage", { resourceId: imageKey });
    expect(failed.status).toBe(503);
    const problem = await failed.json() as unknown;
    expect(problemBody(problem).code).toBe("unavailable");
    expect(JSON.stringify(problem)).not.toContain("secret-token-in-get");
  });

  it("MC13: 下書きAPIのZodは知らないキーを422で断り、errorsにパスを入れる", async () => {
    const created = await api("createMerchDraft", { input: { ...draftInput(), requestedBy: fixture.catalog.users.a.user } });
    expectProblem(created, 422, "invalid_input");
    const errors = problemBody(created.body).errors ?? [];
    expect(errors.length).toBeGreaterThan(0);
    for (const error of errors) expect(typeof error.path).toBe("string");

    const draft = await createDraft();
    const draftId = String(objectBody(draft.body).id);
    const patched = await api("updateMerchDraft", {
      method: "PATCH",
      resourceId: draftId,
      input: { owner: { kind: "tour", id: fixture.tourId, extra: true } },
    });
    expectInvalidPath(patched, "owner");
    const confirmed = await api("confirmMerchDraft", { resourceId: draftId, input: { itemId: fixture.catalog.id(), extra: true } });
    expectProblem(confirmed, 422, "invalid_input");
  });
});
