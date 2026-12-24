import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { groupRequest } from "../../../routes/api/_group.ts";
import type { GroupDatabase, RegistrationSession } from "../../../src/contexts/group/index.ts";
import { merchItemObjectKey } from "../../../src/contexts/merch/index.ts";
import type { MerchStorage, MerchStorageValue } from "../../../src/contexts/merch/storage.ts";
import { createCatalogFixture, sqliteDatabase } from "../catalog/write-test-utils.ts";
import {
  insertConcert,
  insertMember,
  insertMerchBuyer,
  insertMerchDraft,
  insertMerchItem,
  insertMerchList,
  insertMerchRequest,
  insertTour,
} from "./write-test-utils.ts";

const origin = "http://localhost";
const sendLogMigrations = "db/migrations/send-log";
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const encoder = new TextEncoder();

type Operation = Parameters<typeof groupRequest>[0];
type UserKey = "a" | "b" | "c" | "d";
type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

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
  let failNextPutError: Error | null = null;
  const storage: MerchStorage = {
    async put(key, value, options) {
      if (failNextPutError !== null) {
        const error = failNextPutError;
        failNextPutError = null;
        throw error;
      }
      puts.push(key);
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
    seed(key: string, bytes = jpeg) {
      objects.set(key, { bytes: new Uint8Array(bytes), contentType: "image/jpeg" });
    },
    failNextPut(error: Error) {
      failNextPutError = error;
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
  const isolatedTourId = catalog.id();
  insertTour(catalog.sqlite, { id: isolatedTourId, groupId: catalog.groupId, name: "Isolated tour" });
  const otherTourId = catalog.id();
  insertTour(catalog.sqlite, { id: otherTourId, groupId: catalog.otherGroupId, name: "Other tour" });
  const otherConcertId = catalog.id();
  insertConcert(catalog.sqlite, {
    id: otherConcertId,
    groupId: catalog.otherGroupId,
    venueId: catalog.otherVenueId,
    title: "Other concert",
    date: "2027-01-14",
    tourId: otherTourId,
  });
  return {
    catalog,
    memory,
    ids: {
      osaka: catalog.concertId,
      nagoya: nagoyaId,
      tour: tourId,
      isolatedTour: isolatedTourId,
      otherTour: otherTourId,
      otherConcert: otherConcertId,
    },
    close() {
      catalog.close();
    },
  };
}

type Fixture = ReturnType<typeof createFixture>;
let fixture: Fixture;
let sendSqlite: DatabaseSync;
let sendDb: GroupDatabase;

function applyMigrations(sqlite: DatabaseSync, directory: string) {
  for (const file of readdirSync(directory).filter((name) => name.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(join(directory, file), "utf8"));
  }
}

beforeEach(() => {
  fixture = createFixture();
  sendSqlite = new DatabaseSync(":memory:");
  applyMigrations(sendSqlite, sendLogMigrations);
  sendDb = sqliteDatabase(sendSqlite);
});

afterEach(() => {
  fixture.close();
  sendSqlite.close();
});

function count(table: string, where = "", values: (string | number)[] = []): number {
  const row = fixture.catalog.sqlite.prepare(`SELECT count(*) AS n FROM ${table} ${where}`)
    .get(...values) as { n: number };
  return row.n;
}

function sendCount(table: string): number {
  const row = sendSqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number };
  return row.n;
}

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

async function rawApi(
  operation: Operation,
  options: {
    as?: UserKey | null;
    id?: string;
    resourceId?: string;
    subResourceId?: string;
    method?: Method;
    input?: unknown;
    binary?: { bytes: Uint8Array; contentType: string; contentLength?: number | null };
    useStorage?: boolean;
  } = {},
) {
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
  return groupRequest(
    operation,
    new Request(`${origin}/api/test`, {
      method,
      headers,
      ...(body === undefined ? {} : { body }),
    }),
    environment,
    options.as === null ? null : session(options.as ?? "a"),
    options.id ?? fixture.catalog.groupId,
    options.resourceId ?? "",
    undefined,
    true,
    options.subResourceId ?? "",
  );
}

async function api(
  operation: Operation,
  options: Parameters<typeof rawApi>[1] = {},
) {
  return rawApi(operation, options);
}

async function objectBody(body: ReadableStream<Uint8Array> | null): Promise<Record<string, unknown>> {
  if (body === null) throw new Error("missing response body");
  const parsed: unknown = JSON.parse(new TextDecoder().decode(await streamBytes(body)));
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("response is not an object");
  return parsed as Record<string, unknown>;
}

async function problemBody(response: Response) {
  expect(response.headers.get("content-type")).toContain("application/problem+json");
  const problem = await objectBody(response.body);
  expect(problem).not.toHaveProperty("message");
  return problem;
}

async function expectInvalidPath(response: Response, path: string) {
  expect(response.status).toBe(422);
  const problem = await problemBody(response);
  expect(problem).toMatchObject({ code: "invalid_input" });
  expect(JSON.stringify(problem)).toContain(`"path":"${path}"`);
}

function item(
  id: string,
  owner: { kind: "tour" | "concert"; id: string },
  name = "Tシャツ",
  price: number | null = 5000,
  position = 1,
  imageKey: string | null = null,
) {
  insertMerchItem(fixture.catalog.sqlite, {
    id,
    groupId: fixture.catalog.groupId,
    ...(owner.kind === "tour" ? { tourId: owner.id } : { concertId: owner.id }),
    name,
    price,
    position,
    imageKey,
  });
  return id;
}

function itemWithImage(
  owner: { kind: "tour" | "concert"; id: string },
  name = "Tシャツ",
  price: number | null = 5000,
  position = 1,
) {
  const id = fixture.catalog.id();
  const imageKey = merchItemObjectKey(fixture.catalog.groupId, id, fixture.catalog.id());
  fixture.memory.seed(imageKey);
  item(id, owner, name, price, position, imageKey);
  return { id, imageKey };
}

function otherGroupItem(id: string) {
  insertMerchItem(fixture.catalog.sqlite, {
    id,
    groupId: fixture.catalog.otherGroupId,
    tourId: fixture.ids.otherTour,
    name: "別グループのTシャツ",
    price: 5000,
    position: 1,
  });
  return id;
}

function seedOsakaList(listId = fixture.catalog.id()) {
  insertMerchList(fixture.catalog.sqlite, {
    id: listId,
    groupId: fixture.catalog.groupId,
    concertId: fixture.ids.osaka,
  });
  return listId;
}

async function uploadKey(user: UserKey = "b") {
  const created = await api("createImageUpload", {
    as: user,
    binary: { bytes: jpeg, contentType: "image/jpeg" },
  });
  expect(created.status).toBe(201);
  const upload = await objectBody(created.body);
  expect(typeof upload.uploadKey).toBe("string");
  return upload.uploadKey as string;
}

function imageKeyFromUrl(url: unknown): string {
  if (typeof url !== "string") throw new Error("missing imageUrl");
  const prefix = `/api/groups/${fixture.catalog.groupId}/images/`;
  expect(url.startsWith(prefix)).toBe(true);
  return decodeURIComponent(url.slice(prefix.length));
}

describe("merch item and list api wiring", () => {
  it("MP-07: 品目更新は名前と価格と写真を変え、同じ更新の再送では写真を増やさない", async () => {
    const itemId = fixture.catalog.id();
    const oldKey = merchItemObjectKey(fixture.catalog.groupId, itemId, fixture.catalog.id());
    fixture.memory.seed(oldKey);
    item(itemId, { kind: "tour", id: fixture.ids.tour }, "旧Tシャツ", 3000, 1, oldKey);
    const key = await uploadKey("b");
    const input = { name: "新Tシャツ", price: 5500, uploadKey: key };

    const updated = await api("updateMerchItem", { as: "b", method: "PATCH", resourceId: itemId, input });
    expect(updated.status).toBe(200);
    const body = await objectBody(updated.body);
    expect(body).toMatchObject({
      id: itemId,
      name: "新Tシャツ",
      price: 5500,
      owner: { kind: "tour", id: fixture.ids.tour },
    });
    expect(body).not.toHaveProperty("imageKey");
    const firstImageKey = imageKeyFromUrl(body.imageUrl);
    expect(firstImageKey).not.toBe(oldKey);
    expect(count("merch_object_deletions", "WHERE object_key = ?", [oldKey])).toBe(1);
    const objectCount = fixture.memory.objects.size;
    const putCount = fixture.memory.puts.length;

    const repeated = await api("updateMerchItem", { as: "b", method: "PATCH", resourceId: itemId, input });
    expect(repeated.status).toBe(200);
    const repeatedBody = await objectBody(repeated.body);
    expect(repeatedBody.imageUrl).toBe(body.imageUrl);
    expect(count("merch_object_deletions", "WHERE object_key = ?", [oldKey])).toBe(1);
    expect(fixture.memory.objects.size).toBe(objectCount);
    expect(fixture.memory.puts.length).toBe(putCount);
  });

  it("MP-08: 削除影響は依頼と購入担当を公演別に返し、関係ない公演を混ぜない", async () => {
    fixture.catalog.addMember("c");
    const itemId = item(fixture.catalog.id(), { kind: "tour", id: fixture.ids.tour });
    const listId = seedOsakaList();
    insertMerchRequest(fixture.catalog.sqlite, {
      id: fixture.catalog.id(),
      merchListId: listId,
      merchItemId: itemId,
      requestedBy: fixture.catalog.users.b.user,
      quantity: 2,
    });
    insertMerchRequest(fixture.catalog.sqlite, {
      id: fixture.catalog.id(),
      merchListId: listId,
      merchItemId: itemId,
      requestedBy: fixture.catalog.users.c.user,
      quantity: 1,
    });
    insertMerchBuyer(fixture.catalog.sqlite, {
      merchListId: listId,
      merchItemId: itemId,
      userId: fixture.catalog.users.a.user,
    });

    const response = await api("getMerchItemDeletionImpact", { as: "c", resourceId: itemId });
    expect(response.status).toBe(200);
    const body = await objectBody(response.body);
    expect(body).toEqual({
      impacts: [{
        concertId: fixture.ids.osaka,
        requests: [
          { userId: fixture.catalog.users.b.user, displayName: "Ben", quantity: 2 },
          { userId: fixture.catalog.users.c.user, displayName: "Coco", quantity: 1 },
        ],
        buyer: { userId: fixture.catalog.users.a.user, displayName: "Aya" },
      }],
    });
  });

  it("MP-09: 影響の無い品目は204で消え、削除の再送は404になる", async () => {
    const itemId = item(fixture.catalog.id(), { kind: "tour", id: fixture.ids.tour });
    const impact = await api("getMerchItemDeletionImpact", { as: "b", resourceId: itemId });
    expect(impact.status).toBe(200);
    expect(await objectBody(impact.body)).toEqual({ impacts: [] });

    const deleted = await api("deleteMerchItem", { as: "b", method: "DELETE", resourceId: itemId });
    expect(deleted.status).toBe(204);
    expect(deleted.body).toBeNull();
    expect(count("merch_items", "WHERE id = ?", [itemId])).toBe(0);
    const repeated = await api("deleteMerchItem", { as: "b", method: "DELETE", resourceId: itemId });
    expect(repeated.status).toBe(404);
    await problemBody(repeated);
  });

  it("MP-10: 依頼と担当のある品目の削除は連鎖し、画像は削除待ちで読めなくなる", async () => {
    fixture.catalog.addMember("c");
    const itemId = fixture.catalog.id();
    const imageKey = merchItemObjectKey(fixture.catalog.groupId, itemId, fixture.catalog.id());
    fixture.memory.seed(imageKey);
    item(itemId, { kind: "tour", id: fixture.ids.tour }, "写真つき", 3000, 1, imageKey);
    const listId = seedOsakaList();
    insertMerchRequest(fixture.catalog.sqlite, {
      id: fixture.catalog.id(),
      merchListId: listId,
      merchItemId: itemId,
      requestedBy: fixture.catalog.users.b.user,
      quantity: 2,
    });
    insertMerchBuyer(fixture.catalog.sqlite, {
      merchListId: listId,
      merchItemId: itemId,
      userId: fixture.catalog.users.c.user,
      purchaseStatus: "bought",
    });

    const deleted = await api("deleteMerchItem", { as: "a", method: "DELETE", resourceId: itemId });
    expect(deleted.status).toBe(204);
    expect(count("merch_items", "WHERE id = ?", [itemId])).toBe(0);
    expect(count("merch_requests", "WHERE merch_item_id = ?", [itemId])).toBe(0);
    expect(count("merch_buyers", "WHERE merch_item_id = ?", [itemId])).toBe(0);
    expect(count("merch_object_deletions", "WHERE object_key = ?", [imageKey])).toBe(1);
    const image = await api("readMerchImage", { as: "a", resourceId: imageKey });
    expect(image.status).toBe(404);
    await problemBody(image);
  });

  it("MP-11: 一覧と集計はツアー品と公演品を分け、依頼・担当・下書き数を返す", async () => {
    fixture.catalog.addMember("c");
    const shirtWithImage = itemWithImage({ kind: "tour", id: fixture.ids.tour }, "Tシャツ", 5000, 1);
    const shirt = shirtWithImage.id;
    const towel = item(fixture.catalog.id(), { kind: "tour", id: fixture.ids.tour }, "タオル", 2000, 2);
    const osakaItem = item(fixture.catalog.id(), { kind: "concert", id: fixture.ids.osaka }, "大阪限定", null, 1);
    item(fixture.catalog.id(), { kind: "concert", id: fixture.ids.nagoya }, "名古屋限定", 2000, 1);
    item(fixture.catalog.id(), { kind: "tour", id: fixture.ids.isolatedTour }, "別ツアー", 2000, 1);
    otherGroupItem(fixture.catalog.id());
    insertMerchDraft(fixture.catalog.sqlite, {
      id: fixture.catalog.id(),
      groupId: fixture.catalog.groupId,
      createdBy: fixture.catalog.users.a.user,
      payload: { name: "下書き", price: null, owner: { kind: "tour", id: fixture.ids.tour }, imageKey: null },
      createdAt: fixture.catalog.now,
    });
    const listId = seedOsakaList();
    for (const [user, quantity] of [["b", 2], ["c", 1]] as const) {
      insertMerchRequest(fixture.catalog.sqlite, {
        id: fixture.catalog.id(),
        merchListId: listId,
        merchItemId: shirt,
        requestedBy: fixture.catalog.users[user].user,
        quantity,
      });
    }
    insertMerchBuyer(fixture.catalog.sqlite, {
      merchListId: listId,
      merchItemId: shirt,
      userId: fixture.catalog.users.a.user,
      purchaseStatus: "bought",
    });
    insertMerchBuyer(fixture.catalog.sqlite, {
      merchListId: listId,
      merchItemId: towel,
      userId: fixture.catalog.users.b.user,
    });

    const response = await api("listMerchList", { as: "b", resourceId: fixture.ids.osaka });
    expect(response.status).toBe(200);
    const body = await objectBody(response.body);
    expect(body.myDraftCount).toBe(0);
    expect(body.imagesPaused).toBe(false);
    const tourItems = body.tourItems as Record<string, unknown>[];
    const concertItems = body.concertItems as Record<string, unknown>[];
    expect(tourItems.map((entry) => entry.id)).toEqual([shirt, towel]);
    expect(concertItems.map((entry) => entry.id)).toEqual([osakaItem]);
    const shirtEntry = tourItems[0];
    expect(shirtEntry).toMatchObject({
      totalQuantity: 3,
      myQuantity: 2,
      purchaseStatus: "bought",
      buyer: { userId: fixture.catalog.users.a.user, displayName: "Aya" },
    });
    expect(shirtEntry).not.toHaveProperty("imageKey");
    expect(imageKeyFromUrl(shirtEntry.imageUrl)).toBe(shirtWithImage.imageKey);
    expect(shirtEntry.requests).toEqual([
      { userId: fixture.catalog.users.b.user, displayName: "Ben", quantity: 2 },
      { userId: fixture.catalog.users.c.user, displayName: "Coco", quantity: 1 },
    ]);

    const byDraftOwner = await api("listMerchList", { as: "a", resourceId: fixture.ids.osaka });
    expect((await objectBody(byDraftOwner.body)).myDraftCount).toBe(1);
    const summary = await api("getMerchSummary", { as: "b", resourceId: fixture.ids.osaka });
    expect(summary.status).toBe(200);
    expect(await objectBody(summary.body)).toEqual({ itemCount: 3, myPurchaseCount: 1 });
  });

  it("MP-12: 欲しい数の登録・更新・削除は1行に寄せ、別の公演の数と混ざらない", async () => {
    fixture.catalog.addMember("c");
    const shirt = item(fixture.catalog.id(), { kind: "tour", id: fixture.ids.tour });
    const put = (user: UserKey, concertId: string, itemId: string, quantity: number) => api("putMerchRequest", {
      as: user,
      method: "PUT",
      resourceId: concertId,
      subResourceId: itemId,
      input: { quantity },
    });
    expect((await put("b", fixture.ids.osaka, shirt, 2)).status).toBe(200);
    expect((await put("c", fixture.ids.osaka, shirt, 1)).status).toBe(200);
    const updated = await put("b", fixture.ids.osaka, shirt, 3);
    expect(updated.status).toBe(200);
    expect(await objectBody(updated.body)).toEqual({ itemId: shirt, quantity: 3 });
    expect(count("merch_requests", "WHERE merch_item_id = ? AND requested_by = ?", [shirt, fixture.catalog.users.b.user])).toBe(1);
    expect(count("merch_lists", "WHERE concert_id = ?", [fixture.ids.osaka])).toBe(1);
    const list = await api("listMerchList", { as: "b", resourceId: fixture.ids.osaka });
    const listBody = await objectBody(list.body);
    expect((listBody.tourItems as Record<string, unknown>[])[0]).toMatchObject({ totalQuantity: 4, myQuantity: 3 });

    expect((await put("b", fixture.ids.nagoya, shirt, 5)).status).toBe(200);
    expect(count("merch_lists", "WHERE concert_id = ?", [fixture.ids.nagoya])).toBe(1);
    const osakaListId = fixture.catalog.sqlite.prepare("SELECT id FROM merch_lists WHERE concert_id = ?")
      .get(fixture.ids.osaka)?.id as string;
    const nagoyaListId = fixture.catalog.sqlite.prepare("SELECT id FROM merch_lists WHERE concert_id = ?")
      .get(fixture.ids.nagoya)?.id as string;
    const requestCount = (listId: string, userId: string) => count(
      "merch_requests",
      "WHERE merch_item_id = ? AND requested_by = ? AND merch_list_id = ?",
      [shirt, userId, listId],
    );
    expect(requestCount(osakaListId, fixture.catalog.users.b.user)).toBe(1);
    expect(requestCount(nagoyaListId, fixture.catalog.users.b.user)).toBe(1);
    const osakaAfterNagoya = await api("listMerchList", { as: "b", resourceId: fixture.ids.osaka });
    expect(((await objectBody(osakaAfterNagoya.body)).tourItems as Record<string, unknown>[])[0])
      .toMatchObject({ totalQuantity: 4, myQuantity: 3 });
    const nagoyaList = await api("listMerchList", { as: "b", resourceId: fixture.ids.nagoya });
    expect(((await objectBody(nagoyaList.body)).tourItems as Record<string, unknown>[])[0])
      .toMatchObject({ totalQuantity: 5, myQuantity: 5 });

    const removed = await api("deleteMerchRequest", {
      as: "b",
      method: "DELETE",
      resourceId: fixture.ids.osaka,
      subResourceId: shirt,
    });
    expect(removed.status).toBe(204);
    expect(removed.body).toBeNull();
    expect(requestCount(osakaListId, fixture.catalog.users.b.user)).toBe(0);
    expect(requestCount(nagoyaListId, fixture.catalog.users.b.user)).toBe(1);
    expect(requestCount(osakaListId, fixture.catalog.users.c.user)).toBe(1);
    const repeated = await api("deleteMerchRequest", {
      as: "b",
      method: "DELETE",
      resourceId: fixture.ids.osaka,
      subResourceId: shirt,
    });
    expect(repeated.status).toBe(404);
    await problemBody(repeated);
  });

  it("MP-13: 購入担当の登録と変更は1行に寄せ、担当者の表示名を返す", async () => {
    const shirt = item(fixture.catalog.id(), { kind: "tour", id: fixture.ids.tour });
    const first = await api("putMerchBuyer", {
      as: "b",
      method: "PUT",
      resourceId: fixture.ids.osaka,
      subResourceId: shirt,
      input: { userId: fixture.catalog.users.b.user },
    });
    expect(first.status).toBe(200);
    expect(await objectBody(first.body)).toEqual({
      itemId: shirt,
      buyer: { userId: fixture.catalog.users.b.user, displayName: "Ben" },
      purchaseStatus: null,
    });
    const changed = await api("putMerchBuyer", {
      as: "b",
      method: "PUT",
      resourceId: fixture.ids.osaka,
      subResourceId: shirt,
      input: { userId: fixture.catalog.users.a.user },
    });
    expect(changed.status).toBe(200);
    expect(await objectBody(changed.body)).toEqual({
      itemId: shirt,
      buyer: { userId: fixture.catalog.users.a.user, displayName: "Aya" },
      purchaseStatus: null,
    });
    expect(count("merch_buyers", "WHERE merch_item_id = ?", [shirt])).toBe(1);
  });

  it("MP-14: 購入印は担当者だけが付け外しでき、欲しい数の変更で消えず、通知を送らない", async () => {
    const shirt = item(fixture.catalog.id(), { kind: "tour", id: fixture.ids.tour }, "Tシャツ", 5000, 1);
    const towel = item(fixture.catalog.id(), { kind: "tour", id: fixture.ids.tour }, "タオル", 2000, 2);
    for (const itemId of [shirt, towel]) {
      await api("putMerchBuyer", {
        as: "a",
        method: "PUT",
        resourceId: fixture.ids.osaka,
        subResourceId: itemId,
        input: { userId: fixture.catalog.users.a.user },
      });
    }
    await api("putMerchRequest", {
      as: "b",
      method: "PUT",
      resourceId: fixture.ids.osaka,
      subResourceId: shirt,
      input: { quantity: 2 },
    });
    const bought = await api("putMerchPurchaseStatus", {
      as: "a",
      method: "PUT",
      resourceId: fixture.ids.osaka,
      subResourceId: shirt,
      input: { purchaseStatus: "bought" },
    });
    expect(bought.status).toBe(200);
    expect(await objectBody(bought.body)).toEqual({ itemId: shirt, purchaseStatus: "bought" });
    const soldOut = await api("putMerchPurchaseStatus", {
      as: "a",
      method: "PUT",
      resourceId: fixture.ids.osaka,
      subResourceId: towel,
      input: { purchaseStatus: "sold_out" },
    });
    expect(soldOut.status).toBe(200);
    const cleared = await api("putMerchPurchaseStatus", {
      as: "a",
      method: "PUT",
      resourceId: fixture.ids.osaka,
      subResourceId: towel,
      input: { purchaseStatus: null },
    });
    expect(cleared.status).toBe(200);
    expect(await objectBody(cleared.body)).toEqual({ itemId: towel, purchaseStatus: null });

    await api("putMerchRequest", {
      as: "b", method: "PUT", resourceId: fixture.ids.osaka, subResourceId: shirt, input: { quantity: 3 },
    });
    const removed = await api("deleteMerchRequest", {
      as: "b", method: "DELETE", resourceId: fixture.ids.osaka, subResourceId: shirt,
    });
    expect(removed.status).toBe(204);
    const statuses = fixture.catalog.sqlite.prepare(`SELECT merch_item_id AS itemId, purchase_status AS status
      FROM merch_buyers WHERE merch_item_id IN (?, ?) ORDER BY merch_item_id`).all(shirt, towel) as { itemId: string; status: string | null }[];
    expect(Object.fromEntries(statuses.map((row) => [row.itemId, row.status]))).toEqual({ [shirt]: "bought", [towel]: null });

    const forbidden = await api("putMerchPurchaseStatus", {
      as: "b",
      method: "PUT",
      resourceId: fixture.ids.osaka,
      subResourceId: shirt,
      input: { purchaseStatus: "sold_out" },
    });
    expect(forbidden.status).toBe(403);
    await problemBody(forbidden);
    expect(count("notification_reminders")).toBe(0);
    expect(sendCount("send_log")).toBe(0);
  });

  it("MP-15: 担当が同じなら印を保ち、変わると印を外し、担当削除でも印を残さない", async () => {
    fixture.catalog.addMember("c");
    const shirt = item(fixture.catalog.id(), { kind: "tour", id: fixture.ids.tour });
    const buyerInput = (user: UserKey) => ({ userId: fixture.catalog.users[user].user });
    await api("putMerchBuyer", {
      as: "b", method: "PUT", resourceId: fixture.ids.osaka, subResourceId: shirt, input: buyerInput("a"),
    });
    await api("putMerchPurchaseStatus", {
      as: "a", method: "PUT", resourceId: fixture.ids.osaka, subResourceId: shirt, input: { purchaseStatus: "bought" },
    });
    const same = await api("putMerchBuyer", {
      as: "b", method: "PUT", resourceId: fixture.ids.osaka, subResourceId: shirt, input: buyerInput("a"),
    });
    expect((await objectBody(same.body)).purchaseStatus).toBe("bought");
    const changed = await api("putMerchBuyer", {
      as: "b", method: "PUT", resourceId: fixture.ids.osaka, subResourceId: shirt, input: buyerInput("c"),
    });
    expect((await objectBody(changed.body)).purchaseStatus).toBeNull();
    const oldBuyerTries = await api("putMerchPurchaseStatus", {
      as: "a", method: "PUT", resourceId: fixture.ids.osaka, subResourceId: shirt, input: { purchaseStatus: "sold_out" },
    });
    expect(oldBuyerTries.status).toBe(403);
    await problemBody(oldBuyerTries);
    const reapplied = await api("putMerchPurchaseStatus", {
      as: "c", method: "PUT", resourceId: fixture.ids.osaka, subResourceId: shirt, input: { purchaseStatus: "sold_out" },
    });
    expect(reapplied.status).toBe(200);
    const removed = await api("deleteMerchBuyer", {
      as: "b", method: "DELETE", resourceId: fixture.ids.osaka, subResourceId: shirt,
    });
    expect(removed.status).toBe(204);
    expect(removed.body).toBeNull();
    expect(count("merch_buyers", "WHERE merch_item_id = ?", [shirt])).toBe(0);
    const repeated = await api("deleteMerchBuyer", {
      as: "b", method: "DELETE", resourceId: fixture.ids.osaka, subResourceId: shirt,
    });
    expect(repeated.status).toBe(404);
    await problemBody(repeated);
  });

  it("MP-16: 自分の買うものは内訳、担当だけの品目、合計と売り切れ抜きの合計を返す", async () => {
    fixture.catalog.addMember("c");
    const shirtWithImage = itemWithImage({ kind: "tour", id: fixture.ids.tour }, "Tシャツ", 5000, 1);
    const shirt = shirtWithImage.id;
    const towel = item(fixture.catalog.id(), { kind: "tour", id: fixture.ids.tour }, "タオル", 2000, 2);
    const unpriced = item(fixture.catalog.id(), { kind: "tour", id: fixture.ids.tour }, "未定ステッカー", null, 3);
    const scarf = item(fixture.catalog.id(), { kind: "tour", id: fixture.ids.tour }, "マフラー", 3000, 4);
    const listId = seedOsakaList();
    const buyers = [
      { itemId: shirt, status: null },
      { itemId: towel, status: null },
      { itemId: unpriced, status: null },
      { itemId: scarf, status: "sold_out" as const },
    ];
    for (const entry of buyers) {
      insertMerchBuyer(fixture.catalog.sqlite, {
        merchListId: listId,
        merchItemId: entry.itemId,
        userId: fixture.catalog.users.a.user,
        purchaseStatus: entry.status,
      });
    }
    const requests = [
      { itemId: shirt, user: "a" as const, quantity: 1 },
      { itemId: shirt, user: "b" as const, quantity: 2 },
      { itemId: shirt, user: "c" as const, quantity: 1 },
      { itemId: unpriced, user: "c" as const, quantity: 2 },
      { itemId: scarf, user: "b" as const, quantity: 2 },
    ];
    for (const entry of requests) {
      insertMerchRequest(fixture.catalog.sqlite, {
        id: fixture.catalog.id(),
        merchListId: listId,
        merchItemId: entry.itemId,
        requestedBy: fixture.catalog.users[entry.user].user,
        quantity: entry.quantity,
      });
    }

    const response = await api("listMyPurchases", { as: "a", resourceId: fixture.ids.osaka });
    expect(response.status).toBe(200);
    const body = await objectBody(response.body);
    expect(body).toMatchObject({ total: 26000, totalExcludingSoldOut: 20000, unpricedCount: 1 });
    const items = body.items as Record<string, unknown>[];
    expect(items.map((entry) => entry.id)).toEqual([shirt, towel, unpriced, scarf]);
    expect(items[0]).toMatchObject({ totalQuantity: 4, amount: 20000, purchaseStatus: null });
    expect(items[0].requests).toEqual([
      { userId: fixture.catalog.users.a.user, displayName: "Aya", quantity: 1 },
      { userId: fixture.catalog.users.b.user, displayName: "Ben", quantity: 2 },
      { userId: fixture.catalog.users.c.user, displayName: "Coco", quantity: 1 },
    ]);
    expect(items[1]).toMatchObject({ totalQuantity: 0, amount: 0, requests: [] });
    expect(items[2]).toMatchObject({ totalQuantity: 2, amount: null });
    expect(items[3]).toMatchObject({ totalQuantity: 2, amount: 6000, purchaseStatus: "sold_out" });
    expect(items[0]).not.toHaveProperty("imageKey");
    expect(imageKeyFromUrl(items[0].imageUrl)).toBe(shirtWithImage.imageKey);
  });

  it("MP-17: 自分が頼んだものは数量、担当、購入印、金額と価格未定の数を返す", async () => {
    const shirtWithImage = itemWithImage({ kind: "tour", id: fixture.ids.tour }, "Tシャツ", 5000, 1);
    const shirt = shirtWithImage.id;
    const towel = item(fixture.catalog.id(), { kind: "tour", id: fixture.ids.tour }, "タオル", 2000, 2);
    const unpriced = item(fixture.catalog.id(), { kind: "tour", id: fixture.ids.tour }, "未定ステッカー", null, 3);
    const listId = seedOsakaList();
    insertMerchBuyer(fixture.catalog.sqlite, {
      merchListId: listId,
      merchItemId: shirt,
      userId: fixture.catalog.users.a.user,
      purchaseStatus: "bought",
    });
    const entries = [
      { itemId: shirt, quantity: 2 },
      { itemId: towel, quantity: 1 },
      { itemId: unpriced, quantity: 3 },
    ];
    for (const entry of entries) {
      insertMerchRequest(fixture.catalog.sqlite, {
        id: fixture.catalog.id(),
        merchListId: listId,
        merchItemId: entry.itemId,
        requestedBy: fixture.catalog.users.b.user,
        quantity: entry.quantity,
      });
    }

    const response = await api("listMyRequests", { as: "b", resourceId: fixture.ids.osaka });
    expect(response.status).toBe(200);
    const body = await objectBody(response.body);
    expect(body).toMatchObject({ total: 12000, unpricedCount: 1 });
    const items = body.items as Record<string, unknown>[];
    expect(items.map((entry) => entry.id)).toEqual([shirt, towel, unpriced]);
    expect(items[0]).toMatchObject({
      quantity: 2,
      amount: 10000,
      purchaseStatus: "bought",
      buyer: { userId: fixture.catalog.users.a.user, displayName: "Aya" },
    });
    expect(items[1]).toMatchObject({ quantity: 1, amount: 2000, buyer: null, purchaseStatus: null });
    expect(items[2]).toMatchObject({ quantity: 3, amount: null });
    expect(items[0]).not.toHaveProperty("imageKey");
    expect(imageKeyFromUrl(items[0].imageUrl)).toBe(shirtWithImage.imageKey);
  });

  it("MP-18/ME-10: 公演削除はmerchの blocker を返して止め、空の一覧だけなら消せる", async () => {
    const shirt = item(fixture.catalog.id(), { kind: "tour", id: fixture.ids.tour });
    const osakaItem = item(fixture.catalog.id(), { kind: "concert", id: fixture.ids.osaka }, "大阪限定", 2000, 1);
    const listId = seedOsakaList();
    insertMerchRequest(fixture.catalog.sqlite, {
      id: fixture.catalog.id(),
      merchListId: listId,
      merchItemId: shirt,
      requestedBy: fixture.catalog.users.b.user,
      quantity: 1,
    });
    const detail = await api("concert", { as: "a", resourceId: fixture.ids.osaka });
    expect(detail.status).toBe(200);
    expect((await objectBody(detail.body)).blockers).toMatchObject({ merchItems: 1, merchLists: 1 });
    const rejected = await api("deleteConcert", { as: "a", method: "DELETE", resourceId: fixture.ids.osaka });
    expect(rejected.status).toBe(409);
    const rejectedProblem = await problemBody(rejected);
    expect(rejectedProblem).toMatchObject({
      code: "in_use",
      blockers: { merchItems: 1, merchLists: 1 },
    });
    expect(count("catalog_concerts", "WHERE id = ?", [fixture.ids.osaka])).toBe(1);
    expect(count("merch_items", "WHERE id IN (?, ?)", [shirt, osakaItem])).toBe(2);

    const emptyConcertId = fixture.catalog.id();
    insertConcert(fixture.catalog.sqlite, {
      id: emptyConcertId,
      groupId: fixture.catalog.groupId,
      venueId: fixture.catalog.secondVenueId,
      title: "Empty",
      date: "2027-01-20",
      tourId: fixture.ids.tour,
    });
    insertMerchList(fixture.catalog.sqlite, {
      id: fixture.catalog.id(),
      groupId: fixture.catalog.groupId,
      concertId: emptyConcertId,
    });
    const deleted = await api("deleteConcert", { as: "a", method: "DELETE", resourceId: emptyConcertId });
    expect(deleted.status).toBe(204);
    expect(deleted.body).toBeNull();
    expect(count("catalog_concerts", "WHERE id = ?", [emptyConcertId])).toBe(0);
    expect(count("merch_lists", "WHERE concert_id = ?", [emptyConcertId])).toBe(0);
  });

  it("グループの解散中は新しい書き込みを409で断り、読み取りは返す", async () => {
    const shirt = item(fixture.catalog.id(), { kind: "tour", id: fixture.ids.tour });
    fixture.catalog.sqlite.prepare("UPDATE groups_groups SET status = 'disbanding' WHERE id = ?").run(fixture.catalog.groupId);
    const cases: { operation: Operation; method: Method; input?: unknown; itemScoped?: boolean }[] = [
      { operation: "updateMerchItem", method: "PATCH", input: { name: "x" }, itemScoped: true },
      { operation: "deleteMerchItem", method: "DELETE", itemScoped: true },
      { operation: "putMerchRequest", method: "PUT", input: { quantity: 1 } },
      { operation: "deleteMerchRequest", method: "DELETE" },
      { operation: "putMerchBuyer", method: "PUT", input: { userId: fixture.catalog.users.a.user } },
      { operation: "deleteMerchBuyer", method: "DELETE" },
      { operation: "putMerchPurchaseStatus", method: "PUT", input: { purchaseStatus: "bought" } },
    ];
    for (const entry of cases) {
      const response = await api(entry.operation, {
        as: "a",
        method: entry.method,
        resourceId: entry.itemScoped === true ? shirt : fixture.ids.osaka,
        subResourceId: entry.itemScoped === true ? undefined : shirt,
        input: entry.input,
      });
      expect(response.status).toBe(409);
      expect(await problemBody(response)).toMatchObject({ code: "group_closing" });
    }
    expect(count("merch_items", "WHERE id = ?", [shirt])).toBe(1);
    expect(count("merch_requests")).toBe(0);
    expect(count("merch_buyers")).toBe(0);
    const list = await api("listMerchList", { as: "a", resourceId: fixture.ids.osaka });
    expect(list.status).toBe(200);
  });

  it("ME-03: requestedByとuserIdなどの余分なキーは422で、他人の行を書かない", async () => {
    const shirt = item(fixture.catalog.id(), { kind: "tour", id: fixture.ids.tour });
    const path = { resourceId: fixture.ids.osaka, subResourceId: shirt };
    const own = await api("putMerchRequest", {
      ...path,
      as: "b",
      method: "PUT",
      input: { quantity: 2 },
    });
    expect(own.status).toBe(200);
    for (const extra of [
      { requestedBy: fixture.catalog.users.b.user },
      { userId: fixture.catalog.users.b.user },
    ]) {
      const put = await api("putMerchRequest", {
        ...path,
        as: "a",
        method: "PUT",
        input: { quantity: 9, ...extra },
      });
      await expectInvalidPath(put, "");
      const removed = await api("deleteMerchRequest", {
        ...path,
        as: "a",
        method: "DELETE",
        input: extra,
      });
      expect(removed.status).toBe(422);
      expect(await problemBody(removed)).toMatchObject({ code: "invalid_input" });
    }
    const victimRows = fixture.catalog.sqlite.prepare(
      "SELECT quantity FROM merch_requests WHERE merch_item_id = ? AND requested_by = ?",
    ).all(shirt, fixture.catalog.users.b.user) as { quantity: number }[];
    expect(victimRows).toEqual([{ quantity: 2 }]);
    expect(count("merch_requests", "WHERE requested_by = ?", [fixture.catalog.users.a.user])).toBe(0);
    const buyerResponse = await api("putMerchBuyer", {
      as: "b",
      method: "PUT",
      resourceId: fixture.ids.osaka,
      subResourceId: shirt,
      input: { userId: fixture.catalog.users.b.user, requestedBy: fixture.catalog.users.a.user },
    });
    await expectInvalidPath(buyerResponse, "");
    expect(count("merch_buyers")).toBe(0);
  });

  it("ME-04: 対象外の品目への欲しい数と購入担当は404で副作用が無い", async () => {
    const valid = item(fixture.catalog.id(), { kind: "tour", id: fixture.ids.tour });
    const nagoyaItem = item(fixture.catalog.id(), { kind: "concert", id: fixture.ids.nagoya }, "名古屋限定", 2000, 1);
    const isolated = item(fixture.catalog.id(), { kind: "tour", id: fixture.ids.isolatedTour }, "別ツアー", 2000, 1);
    const foreign = otherGroupItem(fixture.catalog.id());
    for (const target of [nagoyaItem, isolated, foreign]) {
      for (const operation of ["putMerchRequest", "putMerchBuyer"] as const) {
        const response = await api(operation, {
          as: "b",
          method: "PUT",
          resourceId: fixture.ids.osaka,
          subResourceId: target,
          input: operation === "putMerchRequest" ? { quantity: 1 } : { userId: fixture.catalog.users.b.user },
        });
        expect(response.status).toBe(404);
        await problemBody(response);
      }
    }
    expect(count("merch_requests")).toBe(0);
    expect(count("merch_buyers")).toBe(0);
    expect(count("merch_lists")).toBe(0);
    const validResponse = await api("putMerchRequest", {
      as: "b", method: "PUT", resourceId: fixture.ids.osaka, subResourceId: valid, input: { quantity: 1 },
    });
    expect(validResponse.status).toBe(200);
  });

  it("ME-05: メンバーでない人・離脱中の人・退会中の人は購入担当にできない", async () => {
    const shirt = item(fixture.catalog.id(), { kind: "tour", id: fixture.ids.tour });
    insertMember(fixture.catalog.sqlite, {
      groupId: fixture.catalog.groupId,
      userId: fixture.catalog.users.d.user,
      joinedAt: fixture.catalog.now,
      status: "leaving",
    });
    const cases = [
      fixture.catalog.users.c.user,
      fixture.catalog.users.d.user,
    ];
    for (const userId of cases) {
      const response = await api("putMerchBuyer", {
        as: "a",
        method: "PUT",
        resourceId: fixture.ids.osaka,
        subResourceId: shirt,
        input: { userId },
      });
      await expectInvalidPath(response, "userId");
    }
    fixture.catalog.sqlite.prepare("UPDATE groups_users SET status = 'withdrawing' WHERE id = ?")
      .run(fixture.catalog.users.d.user);
    const withdrawing = await api("putMerchBuyer", {
      as: "a",
      method: "PUT",
      resourceId: fixture.ids.osaka,
      subResourceId: shirt,
      input: { userId: fixture.catalog.users.d.user },
    });
    await expectInvalidPath(withdrawing, "userId");
    expect(count("merch_buyers")).toBe(0);
  });

  it("ME-08: 品目削除の前後では残りの行が消え、削除済みの品目への再送は404になる", async () => {
    const first = item(fixture.catalog.id(), { kind: "tour", id: fixture.ids.tour }, "一つ目", 1000, 1);
    const second = item(fixture.catalog.id(), { kind: "tour", id: fixture.ids.tour }, "二つ目", 1000, 2);
    for (const target of [first, second]) {
      await api("putMerchRequest", {
        as: "b", method: "PUT", resourceId: fixture.ids.osaka, subResourceId: target, input: { quantity: 1 },
      });
      await api("putMerchBuyer", {
        as: "b", method: "PUT", resourceId: fixture.ids.osaka, subResourceId: target, input: { userId: fixture.catalog.users.a.user },
      });
    }
    const deleted = await api("deleteMerchItem", { as: "a", method: "DELETE", resourceId: first });
    expect(deleted.status).toBe(204);
    expect(count("merch_requests", "WHERE merch_item_id = ?", [first])).toBe(0);
    expect(count("merch_buyers", "WHERE merch_item_id = ?", [first])).toBe(0);
    expect(count("merch_requests", "WHERE merch_item_id = ?", [second])).toBe(1);
    expect(count("merch_buyers", "WHERE merch_item_id = ?", [second])).toBe(1);
    for (const operation of ["putMerchRequest", "putMerchBuyer", "putMerchPurchaseStatus"] as const) {
      const response = await api(operation, {
        as: operation === "putMerchPurchaseStatus" ? "a" : "b",
        method: "PUT",
        resourceId: fixture.ids.osaka,
        subResourceId: first,
        input: operation === "putMerchRequest" ? { quantity: 1 }
          : operation === "putMerchBuyer" ? { userId: fixture.catalog.users.a.user }
          : { purchaseStatus: "bought" },
      });
      expect(response.status).toBe(404);
      await problemBody(response);
    }
    expect(count("merch_requests", "WHERE merch_item_id = ?", [second])).toBe(1);
    expect(count("merch_buyers", "WHERE merch_item_id = ?", [second])).toBe(1);
  });

  it("ME-09: 担当者でない更新は403、担当の無い品目は404で状態を変えない", async () => {
    const withBuyer = item(fixture.catalog.id(), { kind: "tour", id: fixture.ids.tour }, "担当あり", 1000, 1);
    const withoutBuyer = item(fixture.catalog.id(), { kind: "tour", id: fixture.ids.tour }, "担当なし", 1000, 2);
    await api("putMerchBuyer", {
      as: "a", method: "PUT", resourceId: fixture.ids.osaka, subResourceId: withBuyer, input: { userId: fixture.catalog.users.a.user },
    });
    const forbidden = await api("putMerchPurchaseStatus", {
      as: "b", method: "PUT", resourceId: fixture.ids.osaka, subResourceId: withBuyer, input: { purchaseStatus: "sold_out" },
    });
    expect(forbidden.status).toBe(403);
    await problemBody(forbidden);
    const missing = await api("putMerchPurchaseStatus", {
      as: "a", method: "PUT", resourceId: fixture.ids.osaka, subResourceId: withoutBuyer, input: { purchaseStatus: "sold_out" },
    });
    expect(missing.status).toBe(404);
    await problemBody(missing);
    expect(fixture.catalog.sqlite.prepare("SELECT purchase_status AS status FROM merch_buyers WHERE merch_item_id = ?").get(withBuyer))
      .toEqual({ status: null });
  });

  it("MB-03: 欲しい数は1から99の整数だけを受け付ける", async () => {
    const shirt = item(fixture.catalog.id(), { kind: "tour", id: fixture.ids.tour });
    for (const quantity of [0, 100, 1.5, "2"]) {
      const response = await api("putMerchRequest", {
        as: "b",
        method: "PUT",
        resourceId: fixture.ids.osaka,
        subResourceId: shirt,
        input: { quantity },
      });
      await expectInvalidPath(response, "quantity");
    }
    expect(count("merch_requests")).toBe(0);
    for (const quantity of [1, 99]) {
      const response = await api("putMerchRequest", {
        as: "b",
        method: "PUT",
        resourceId: fixture.ids.osaka,
        subResourceId: shirt,
        input: { quantity },
      });
      expect(response.status).toBe(200);
    }
    expect(count("merch_requests")).toBe(1);
    const row = fixture.catalog.sqlite.prepare("SELECT quantity FROM merch_requests WHERE merch_item_id = ?").get(shirt) as { quantity: number };
    expect(row.quantity).toBe(99);
  });

  it("すべての読み書きの口で未ログインと非メンバーを拒否し、例外のmessageを返さない", async () => {
    const shirt = item(fixture.catalog.id(), { kind: "tour", id: fixture.ids.tour });
    const cases: {
      operation: Operation;
      method: Method;
      input?: unknown;
      itemScoped?: boolean;
      write?: boolean;
    }[] = [
      { operation: "updateMerchItem", method: "PATCH", input: { name: "x" }, itemScoped: true, write: true },
      { operation: "deleteMerchItem", method: "DELETE", itemScoped: true, write: true },
      { operation: "getMerchItemDeletionImpact", method: "GET", itemScoped: true },
      { operation: "getMerchSummary", method: "GET" },
      { operation: "listMerchList", method: "GET" },
      { operation: "putMerchRequest", method: "PUT", input: { quantity: 1 }, write: true },
      { operation: "deleteMerchRequest", method: "DELETE", write: true },
      { operation: "putMerchBuyer", method: "PUT", input: { userId: fixture.catalog.users.a.user }, write: true },
      { operation: "deleteMerchBuyer", method: "DELETE", write: true },
      { operation: "putMerchPurchaseStatus", method: "PUT", input: { purchaseStatus: "bought" }, write: true },
      { operation: "listMyPurchases", method: "GET" },
      { operation: "listMyRequests", method: "GET" },
    ];
    for (const entry of cases) {
      const base = {
        method: entry.method,
        resourceId: entry.itemScoped === true ? shirt : fixture.ids.osaka,
        subResourceId: entry.itemScoped === true ? undefined : shirt,
        input: entry.input,
      };
      const unauthenticated = await api(entry.operation, { ...base, as: null });
      expect(unauthenticated.status).toBe(401);
      await problemBody(unauthenticated);
      const nonMember = await api(entry.operation, { ...base, as: "d" });
      expect(nonMember.status).toBe(404);
      await problemBody(nonMember);
    }
    expect(count("merch_items", "WHERE id = ? AND name = ?", [shirt, "x"])).toBe(0);
    expect(count("merch_requests")).toBe(0);
    expect(count("merch_buyers")).toBe(0);

    const key = await uploadKey("b");
    fixture.memory.failNextPut(new Error("secret storage failure"));
    const unavailable = await api("updateMerchItem", {
      as: "b", method: "PATCH", resourceId: shirt, input: { uploadKey: key },
    });
    expect(unavailable.status).toBe(503);
    const problem = await problemBody(unavailable);
    expect(JSON.stringify(problem)).not.toContain("secret storage failure");
  });
});
