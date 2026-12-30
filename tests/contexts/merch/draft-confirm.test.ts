import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GroupError } from "../../../src/contexts/group/index.ts";
import type { GroupStatement } from "../../../src/contexts/group/index.ts";
import { confirmMerchDraft } from "../../../src/contexts/merch/draft-confirm.ts";
import { listMerchList } from "../../../src/contexts/merch/list.ts";
import { merchDraftObjectKey } from "../../../src/contexts/merch/index.ts";
import type { MerchOwner } from "../../../src/contexts/merch/index.ts";
import type { MerchStorage, MerchStorageValue } from "../../../src/contexts/merch/storage.ts";
import { createCatalogFixture } from "../catalog/write-test-utils.ts";
import type { CatalogFixture } from "../catalog/write-test-utils.ts";
import {
  insertConcert,
  insertMerchDraft,
  insertMerchItem,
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
    onPut(hook: ((key: string) => void) | null) {
      putHook = hook;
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
    nagoyaId,
    dependencies() {
      return { db: catalog.db, storage: memory.storage, now: () => catalog.now };
    },
    close() {
      catalog.close();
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

function count(sqlite: DatabaseSync, table: string, where = "", values: (string | number)[] = []): number {
  const row = sqlite.prepare(`SELECT count(*) AS n FROM ${table} ${where}`).get(...values) as { n: number };
  return row.n;
}

function tourOwner(fixture: Fixture): MerchOwner {
  return { kind: "tour", id: fixture.tourId };
}

function concertOwner(fixture: Fixture): MerchOwner {
  return { kind: "concert", id: fixture.catalog.concertId };
}

function insertDraft(
  fixture: Fixture,
  {
    id = fixture.catalog.id(),
    createdBy = fixture.catalog.users.a.user,
    owner = tourOwner(fixture),
    name = "ペンライト",
    price = null,
    imageKey = null,
  }: {
    id?: string;
    createdBy?: string;
    owner?: MerchOwner;
    name?: string;
    price?: number | null;
    imageKey?: string | null;
  } = {},
): string {
  insertMerchDraft(fixture.catalog.sqlite, {
    id,
    groupId: fixture.catalog.groupId,
    createdBy,
    payload: { name, price, owner, imageKey },
    createdAt: fixture.catalog.now,
  });
  return id;
}

function payloadOf(fixture: Fixture, draftId: string): Record<string, unknown> {
  const row = fixture.catalog.sqlite.prepare("SELECT payload FROM merch_drafts WHERE id = ?")
    .get(draftId) as { payload: string } | undefined;
  if (row === undefined) throw new Error("draft row is missing");
  return JSON.parse(row.payload) as Record<string, unknown>;
}

function draftImageKey(fixture: Fixture, draftId: string, uploadId: string): string {
  return merchDraftObjectKey(
    fixture.catalog.groupId,
    fixture.catalog.users.a.user,
    fixture.catalog.now,
    draftId,
    uploadId,
  );
}

async function expectGroupError(promise: Promise<unknown>, code: string): Promise<GroupError> {
  const error = await promise.then(() => null).catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(GroupError);
  if (!(error instanceof GroupError)) throw new Error("Expected a GroupError");
  expect(error.code).toBe(code);
  return error;
}

describe("confirmMerchDraft", () => {
  it("MP-06: ツアーと公演限定の下書きを確定し、positionを重ねず、再送では同じ品目を返す", async () => {
    const tourDraft1 = insertDraft(fixture, { name: "Tシャツ", price: 3_000 });
    const tourDraft2 = insertDraft(fixture, { name: "タオル", price: 2_000 });
    const concertDraft = insertDraft(fixture, {
      name: "大阪限定タオル",
      price: 2_500,
      owner: concertOwner(fixture),
    });
    const itemId1 = fixture.catalog.id();
    const itemId2 = fixture.catalog.id();
    const itemId3 = fixture.catalog.id();
    const first = await confirmMerchDraft(fixture.dependencies(), "auth-a", fixture.catalog.groupId, tourDraft1, { itemId: itemId1 });
    const second = await confirmMerchDraft(fixture.dependencies(), "auth-a", fixture.catalog.groupId, tourDraft2, { itemId: itemId2 });
    const concert = await confirmMerchDraft(fixture.dependencies(), "auth-a", fixture.catalog.groupId, concertDraft, { itemId: itemId3 });

    expect(first.status).toBe(201);
    expect(first.item).toMatchObject({
      id: itemId1,
      name: "Tシャツ",
      price: 3_000,
      imageKey: null,
      owner: tourOwner(fixture),
      position: 1,
    });
    expect(second.item).toMatchObject({ owner: tourOwner(fixture), position: 2 });
    expect(concert.item).toMatchObject({ owner: concertOwner(fixture), position: 1 });
    expect(count(fixture.catalog.sqlite, "merch_drafts")).toBe(0);
    expect(count(fixture.catalog.sqlite, "merch_lists")).toBe(0);

    for (const concertId of [fixture.catalog.concertId, fixture.nagoyaId]) {
      const list = await listMerchList(
        { db: fixture.catalog.db },
        "auth-a",
        fixture.catalog.groupId,
        concertId,
      );
      expect(list.tourItems.map((item) => item.id)).toEqual([itemId1, itemId2]);
      expect(list.tourItems.map((item) => item.position)).toEqual([1, 2]);
      expect(list.concertItems.map((item) => item.id)).toEqual(
        concertId === fixture.catalog.concertId ? [itemId3] : [],
      );
    }

    const positions = fixture.catalog.sqlite.prepare(`SELECT id, position FROM merch_items WHERE tour_id = ? ORDER BY position`)
      .all(fixture.tourId) as { id: string; position: number }[];
    expect(positions).toEqual([
      { id: itemId1, position: 1 },
      { id: itemId2, position: 2 },
    ]);

    const repeated = await confirmMerchDraft(fixture.dependencies(), "auth-a", fixture.catalog.groupId, tourDraft1, { itemId: itemId1 });
    expect(repeated.status).toBe(200);
    expect(repeated.item).toEqual(first.item);
    expect(count(fixture.catalog.sqlite, "merch_items", "WHERE id = ?", [itemId1])).toBe(1);
    expect(count(fixture.catalog.sqlite, "merch_items")).toBe(3);
  });

  it("確定の送り直しを、品目を作った下書きで区別する", async () => {
    const draftId = insertDraft(fixture);
    const itemId = fixture.catalog.id();
    const created = await confirmMerchDraft(fixture.dependencies(), "auth-a", fixture.catalog.groupId, draftId, { itemId });
    expect(created.status).toBe(201);
    const stored = fixture.catalog.sqlite.prepare("SELECT source_draft_id AS sourceDraftId FROM merch_items WHERE id = ?")
      .get(itemId) as { sourceDraftId?: string | null } | undefined;
    expect(stored?.sourceDraftId).toBe(draftId);

    const repeated = await confirmMerchDraft(fixture.dependencies(), "auth-a", fixture.catalog.groupId, draftId, { itemId });
    expect(repeated.status).toBe(200);
    expect(repeated.item).toEqual(created.item);

    const itemCount = count(fixture.catalog.sqlite, "merch_items");
    await expectGroupError(
      confirmMerchDraft(fixture.dependencies(), "auth-a", fixture.catalog.groupId, fixture.catalog.id(), { itemId }),
      "id_conflict",
    );
    expect(count(fixture.catalog.sqlite, "merch_items")).toBe(itemCount);

    const legacyItemId = fixture.catalog.id();
    insertMerchItem(fixture.catalog.sqlite, {
      id: legacyItemId,
      groupId: fixture.catalog.groupId,
      tourId: fixture.tourId,
      name: "既存の品目",
      position: 2,
    });
    await expectGroupError(
      confirmMerchDraft(fixture.dependencies(), "auth-a", fixture.catalog.groupId, fixture.catalog.id(), { itemId: legacyItemId }),
      "not_found",
    );
    expect(count(fixture.catalog.sqlite, "merch_items")).toBe(itemCount + 1);
  });

  it("下書きが無い再送では、別グループの品目をid_conflictのままにする", async () => {
    const itemId = fixture.catalog.id();
    const otherConcertId = fixture.catalog.id();
    insertConcert(fixture.catalog.sqlite, {
      id: otherConcertId,
      groupId: fixture.catalog.otherGroupId,
      venueId: fixture.catalog.otherVenueId,
      title: "Other concert",
      date: "2027-01-13",
    });
    insertMerchItem(fixture.catalog.sqlite, {
      id: itemId,
      groupId: fixture.catalog.otherGroupId,
      concertId: otherConcertId,
      name: "別グループの品目",
      position: 1,
    });

    await expectGroupError(
      confirmMerchDraft(fixture.dependencies(), "auth-a", fixture.catalog.groupId, fixture.catalog.id(), { itemId }),
      "id_conflict",
    );
  });

  it("確定のbatchの前に下書きが消えていたら、同じ下書きの品目を200で返す", async () => {
    const draftId = insertDraft(fixture);
    const itemId = fixture.catalog.id();
    const originalBatch = fixture.catalog.db.batch.bind(fixture.catalog.db);
    let simulated = false;
    fixture.catalog.db.batch = async <T,>(statements: GroupStatement[]) => {
      const writesItem = statements.some((statement) => ((statement as { sql?: string }).sql ?? "").includes("INSERT INTO merch_items"));
      if (writesItem && !simulated) {
        simulated = true;
        fixture.catalog.sqlite.prepare(`INSERT INTO merch_items
          (id, group_id, tour_id, concert_id, name, price, image_key, position, source_draft_id)
          VALUES (?, ?, ?, NULL, '確定済み', NULL, NULL, 1, ?)`)
          .run(itemId, fixture.catalog.groupId, fixture.tourId, draftId);
        fixture.catalog.sqlite.prepare("DELETE FROM merch_drafts WHERE id = ?").run(draftId);
      }
      return originalBatch<T>(statements);
    };

    const repeated = await confirmMerchDraft(fixture.dependencies(), "auth-a", fixture.catalog.groupId, draftId, { itemId });

    expect(simulated).toBe(true);
    expect(repeated.status).toBe(200);
    expect(repeated.item).toMatchObject({ id: itemId, name: "確定済み" });
    expect(count(fixture.catalog.sqlite, "merch_items", "WHERE id = ?", [itemId])).toBe(1);
  });

  it("MB-04: 属する先の199件目までは確定でき、200件ではinvalid_inputになる", async () => {
    for (let index = 0; index < 199; index += 1) {
      insertMerchItem(fixture.catalog.sqlite, {
        id: fixture.catalog.id(),
        groupId: fixture.catalog.groupId,
        tourId: fixture.tourId,
        name: `品目${index + 1}`,
        position: index + 1,
      });
    }
    const firstDraft = insertDraft(fixture);
    const firstItemId = fixture.catalog.id();

    const created = await confirmMerchDraft(
      fixture.dependencies(),
      "auth-a",
      fixture.catalog.groupId,
      firstDraft,
      { itemId: firstItemId },
    );
    expect(created.status).toBe(201);
    expect(created.item.position).toBe(200);
    expect(count(fixture.catalog.sqlite, "merch_items", "WHERE tour_id = ?", [fixture.tourId])).toBe(200);

    const fullDraft = insertDraft(fixture, { name: "上限の次" });
    const fullItemId = fixture.catalog.id();
    const error = await expectGroupError(
      confirmMerchDraft(fixture.dependencies(), "auth-a", fixture.catalog.groupId, fullDraft, { itemId: fullItemId }),
      "invalid_input",
    );
    expect(error.details.errors).toEqual([{ path: "owner", code: "too_big" }]);
    expect(count(fixture.catalog.sqlite, "merch_items", "WHERE tour_id = ?", [fixture.tourId])).toBe(200);
    expect(count(fixture.catalog.sqlite, "merch_items", "WHERE id = ?", [fullItemId])).toBe(0);
    expect(count(fixture.catalog.sqlite, "merch_drafts", "WHERE id = ?", [fullDraft])).toBe(1);
    expect(count(fixture.catalog.sqlite, "merch_lists")).toBe(0);
  });

  it("確定した品目はコピー先の画像を指し、下書き画像を削除待ちへ入れ、再送で増やさない", async () => {
    const draftId = fixture.catalog.id();
    const uploadId = fixture.catalog.id();
    const sourceKey = draftImageKey(fixture, draftId, uploadId);
    fixture.memory.seed(sourceKey, jpeg);
    insertDraft(fixture, { id: draftId, imageKey: sourceKey });
    const itemId = fixture.catalog.id();

    const created = await confirmMerchDraft(
      fixture.dependencies(),
      "auth-a",
      fixture.catalog.groupId,
      draftId,
      { itemId },
    );

    expect(created.status).toBe(201);
    expect(created.item.imageKey).not.toBeNull();
    expect(created.item.imageKey).not.toBe(sourceKey);
    const itemImageKey = created.item.imageKey;
    if (itemImageKey === null) throw new Error("item image key is missing");
    expect(fixture.memory.objects.has(itemImageKey)).toBe(true);
    expect(fixture.memory.puts).toEqual([itemImageKey]);
    expect(count(fixture.catalog.sqlite, "merch_object_deletions", "WHERE object_key = ?", [sourceKey])).toBe(1);
    expect(count(fixture.catalog.sqlite, "merch_object_deletions", "WHERE object_key = ?", [itemImageKey])).toBe(0);
    const stored = fixture.catalog.sqlite.prepare("SELECT source_draft_id AS sourceDraftId FROM merch_items WHERE id = ?")
      .get(itemId) as { sourceDraftId?: string | null } | undefined;
    expect(stored?.sourceDraftId).toBe(draftId);
    expect(count(fixture.catalog.sqlite, "merch_image_confirmations")).toBe(0);
    expect(count(fixture.catalog.sqlite, "merch_drafts", "WHERE id = ?", [draftId])).toBe(0);

    const putsBeforeRetry = fixture.memory.puts.length;
    const repeated = await confirmMerchDraft(
      fixture.dependencies(),
      "auth-a",
      fixture.catalog.groupId,
      draftId,
      { itemId },
    );
    expect(repeated.status).toBe(200);
    expect(repeated.item).toEqual(created.item);
    expect(fixture.memory.puts.length).toBe(putsBeforeRetry);
    expect(count(fixture.catalog.sqlite, "merch_items", "WHERE id = ?", [itemId])).toBe(1);
    expect(count(fixture.catalog.sqlite, "merch_object_deletions", "WHERE object_key = ?", [sourceKey])).toBe(1);
  });

  it("ME-11: 最後のbatchの前に下書きが変わると404で品目を作らず、開き直した下書きを確定できる", async () => {
    const draftId = fixture.catalog.id();
    const uploadId = fixture.catalog.id();
    const sourceKey = draftImageKey(fixture, draftId, uploadId);
    fixture.memory.seed(sourceKey, jpeg);
    insertDraft(fixture, { id: draftId, imageKey: sourceKey, name: "確定前" });
    const itemId = fixture.catalog.id();
    fixture.memory.onPut(() => {
      const changed = {
        name: "変更後",
        price: null,
        owner: tourOwner(fixture),
        imageKey: sourceKey,
      };
      fixture.catalog.sqlite.prepare("UPDATE merch_drafts SET payload = ? WHERE id = ?")
        .run(JSON.stringify(changed), draftId);
    });

    await expectGroupError(
      confirmMerchDraft(fixture.dependencies(), "auth-a", fixture.catalog.groupId, draftId, { itemId }),
      "not_found",
    );
    fixture.memory.onPut(null);

    expect(count(fixture.catalog.sqlite, "merch_items", "WHERE id = ?", [itemId])).toBe(0);
    expect(count(fixture.catalog.sqlite, "merch_drafts", "WHERE id = ?", [draftId])).toBe(1);
    expect(payloadOf(fixture, draftId)).toMatchObject({ name: "変更後" });
    expect(count(fixture.catalog.sqlite, "merch_object_deletions", "WHERE object_key = ?", [sourceKey])).toBe(0);

    const reopened = await confirmMerchDraft(
      fixture.dependencies(),
      "auth-a",
      fixture.catalog.groupId,
      draftId,
      { itemId },
    );
    expect(reopened.status).toBe(201);
    expect(reopened.item).toMatchObject({ id: itemId, name: "変更後" });
    expect(count(fixture.catalog.sqlite, "merch_items", "WHERE id = ?", [itemId])).toBe(1);
  });

  it("ME-12: 下書きが残ったまま確定済みのitemIdにぶつかるとid_conflictで下書きを残す", async () => {
    const itemId = fixture.catalog.id();
    insertMerchItem(fixture.catalog.sqlite, {
      id: itemId,
      groupId: fixture.catalog.groupId,
      tourId: fixture.tourId,
      name: "確定済み",
      position: 1,
    });
    const draftId = insertDraft(fixture);

    await expectGroupError(
      confirmMerchDraft(fixture.dependencies(), "auth-a", fixture.catalog.groupId, draftId, { itemId }),
      "id_conflict",
    );

    expect(count(fixture.catalog.sqlite, "merch_items")).toBe(1);
    expect(count(fixture.catalog.sqlite, "merch_drafts", "WHERE id = ?", [draftId])).toBe(1);
  });

  it("itemIdが別グループの品目にぶつかるときはid_conflictで下書きを残す", async () => {
    const itemId = fixture.catalog.id();
    const otherConcertId = fixture.catalog.id();
    insertConcert(fixture.catalog.sqlite, {
      id: otherConcertId,
      groupId: fixture.catalog.otherGroupId,
      venueId: fixture.catalog.otherVenueId,
      title: "Other concert",
      date: "2027-01-13",
    });
    insertMerchItem(fixture.catalog.sqlite, {
      id: itemId,
      groupId: fixture.catalog.otherGroupId,
      concertId: otherConcertId,
      name: "別グループの品目",
      position: 1,
    });
    const draftId = insertDraft(fixture);

    await expectGroupError(
      confirmMerchDraft(fixture.dependencies(), "auth-a", fixture.catalog.groupId, draftId, { itemId }),
      "id_conflict",
    );

    expect(count(fixture.catalog.sqlite, "merch_drafts", "WHERE id = ?", [draftId])).toBe(1);
  });

  it("ME-02: 他人の下書きは、既存品目のitemIdを添えても404で確定しない", async () => {
    const itemId = fixture.catalog.id();
    insertMerchItem(fixture.catalog.sqlite, {
      id: itemId,
      groupId: fixture.catalog.groupId,
      tourId: fixture.tourId,
      name: "既存品目",
      position: 1,
    });
    const draftId = insertDraft(fixture, { createdBy: fixture.catalog.users.b.user });
    const before = JSON.stringify(payloadOf(fixture, draftId));

    await expectGroupError(
      confirmMerchDraft(fixture.dependencies(), "auth-a", fixture.catalog.groupId, draftId, { itemId }),
      "not_found",
    );

    expect(JSON.stringify(payloadOf(fixture, draftId))).toBe(before);
    expect(count(fixture.catalog.sqlite, "merch_items")).toBe(1);
    expect(fixture.memory.puts).toEqual([]);
  });

  it("確定済みの下書きと品目がどちらも無いときは404になり、itemIdの形式はinvalid_inputになる", async () => {
    const missingDraft = fixture.catalog.id();
    const missingItem = fixture.catalog.id();
    await expectGroupError(
      confirmMerchDraft(fixture.dependencies(), "auth-a", fixture.catalog.groupId, missingDraft, { itemId: missingItem }),
      "not_found",
    );

    const draftId = insertDraft(fixture);
    const error = await expectGroupError(
      confirmMerchDraft(fixture.dependencies(), "auth-a", fixture.catalog.groupId, draftId, { itemId: "not-a-uuid" }),
      "invalid_input",
    );
    expect(error.details.errors).toEqual([{ path: "itemId", code: "invalid" }]);
    expect(count(fixture.catalog.sqlite, "merch_items")).toBe(0);
    expect(count(fixture.catalog.sqlite, "merch_drafts", "WHERE id = ?", [draftId])).toBe(1);
  });

  it("属する先が同じグループに無い下書きは404で確定しない", async () => {
    const missingOwner = { kind: "tour" as const, id: fixture.catalog.id() };
    const draftId = insertDraft(fixture, { owner: missingOwner });

    await expectGroupError(
      confirmMerchDraft(
        fixture.dependencies(),
        "auth-a",
        fixture.catalog.groupId,
        draftId,
        { itemId: fixture.catalog.id() },
      ),
      "not_found",
    );

    expect(count(fixture.catalog.sqlite, "merch_items")).toBe(0);
    expect(count(fixture.catalog.sqlite, "merch_drafts", "WHERE id = ?", [draftId])).toBe(1);
  });

  it("未ログインとメンバーでない人の確定は断り、副作用を残さない", async () => {
    const draftId = insertDraft(fixture);
    const itemId = fixture.catalog.id();

    await expectGroupError(
      confirmMerchDraft(fixture.dependencies(), null, fixture.catalog.groupId, draftId, { itemId }),
      "unauthenticated",
    );
    await expectGroupError(
      confirmMerchDraft(fixture.dependencies(), "auth-c", fixture.catalog.groupId, draftId, { itemId }),
      "not_found",
    );

    expect(count(fixture.catalog.sqlite, "merch_items")).toBe(0);
    expect(count(fixture.catalog.sqlite, "merch_drafts", "WHERE id = ?", [draftId])).toBe(1);
    expect(fixture.memory.puts).toEqual([]);
  });
});
