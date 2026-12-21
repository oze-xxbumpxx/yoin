import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  GroupDatabase,
  GroupStatement,
} from "../../../src/contexts/group/index.ts";
import {
  getMerchSummary,
  listMerchList,
} from "../../../src/contexts/merch/list.ts";
import {
  merchR2ClassBMonthlyLimit,
  merchR2UsageMonth,
} from "../../../src/contexts/merch/shared.ts";
import {
  insertConcert,
  insertGroup,
  insertMember,
  insertMerchBuyer,
  insertMerchDraft,
  insertMerchItem,
  insertMerchList,
  insertMerchR2Usage,
  insertMerchRequest,
  insertTour,
  insertUser,
  insertVenue,
} from "./write-test-utils.ts";

const migrations = "db/migrations";
const now = Date.UTC(2027, 0, 15, 12);

function fixedId(value: number) {
  return `00000000-0000-7000-8000-${String(value).padStart(12, "0")}`;
}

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

function createMerchListFixture() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync(migrations)
    .filter((file) => file.endsWith(".sql"))
    .sort()) {
    sqlite.exec(readFileSync(join(migrations, file), "utf8"));
  }
  const db = sqliteDatabase(sqlite);
  const ids = {
    userA: fixedId(1),
    userB: fixedId(2),
    userC: fixedId(3),
    userD: fixedId(4),
    group: fixedId(10),
    otherGroup: fixedId(11),
    venue: fixedId(20),
    otherVenue: fixedId(21),
    tour: fixedId(30),
    otherTour: fixedId(31),
    foreignTour: fixedId(32),
    osaka: fixedId(40),
    nagoya: fixedId(41),
    single: fixedId(42),
    otherGroupConcert: fixedId(43),
    tourShirt: fixedId(100),
    tourTowel: fixedId(101),
    osakaItem: fixedId(102),
    nagoyaItem: fixedId(103),
    otherTourItem: fixedId(104),
    foreignItem: fixedId(105),
    singleItem: fixedId(106),
    osakaOnlyItem: fixedId(107),
    osakaList: fixedId(200),
    nagoyaList: fixedId(201),
    requestBShirt: fixedId(300),
    requestCShirt: fixedId(301),
  };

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
  insertUser(sqlite, {
    id: ids.userD,
    authUserId: "auth-d",
    displayName: "Dana",
  });
  insertGroup(sqlite, { id: ids.group, name: "G", ownerUserId: ids.userA });
  insertGroup(sqlite, {
    id: ids.otherGroup,
    name: "J",
    ownerUserId: ids.userC,
  });
  insertMember(sqlite, { groupId: ids.group, userId: ids.userA, joinedAt: 1 });
  insertMember(sqlite, { groupId: ids.group, userId: ids.userB, joinedAt: 2 });
  insertMember(sqlite, { groupId: ids.group, userId: ids.userC, joinedAt: 3 });
  insertMember(sqlite, {
    groupId: ids.otherGroup,
    userId: ids.userC,
    joinedAt: 1,
  });
  insertMember(sqlite, {
    groupId: ids.otherGroup,
    userId: ids.userD,
    joinedAt: 2,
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
    groupId: ids.group,
    name: "Other tour",
  });
  insertTour(sqlite, {
    id: ids.foreignTour,
    groupId: ids.otherGroup,
    name: "Foreign tour",
  });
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
    id: ids.single,
    groupId: ids.group,
    venueId: ids.venue,
    title: "Single",
    date: "2027-01-24",
  });
  insertConcert(sqlite, {
    id: ids.otherGroupConcert,
    groupId: ids.otherGroup,
    venueId: ids.otherVenue,
    title: "Other concert",
    date: "2027-01-26",
    tourId: ids.foreignTour,
  });

  return {
    sqlite,
    db,
    ids,
    auth: { a: "auth-a", b: "auth-b", c: "auth-c", d: "auth-d" },
    close() {
      sqlite.close();
    },
  };
}

type MerchListFixture = ReturnType<typeof createMerchListFixture>;
let fixture: MerchListFixture;

beforeEach(() => {
  fixture = createMerchListFixture();
});

afterEach(() => {
  fixture.close();
});

function list(
  authUserId: string | null,
  concertId = fixture.ids.osaka,
  groupId = fixture.ids.group,
) {
  return listMerchList(
    { db: fixture.db, now: () => now },
    authUserId,
    groupId,
    concertId,
  );
}

function summary(
  authUserId: string | null,
  concertId = fixture.ids.osaka,
  groupId = fixture.ids.group,
) {
  return getMerchSummary(
    { db: fixture.db, now: () => now },
    authUserId,
    groupId,
    concertId,
  );
}

function insertItemsWithExclusions() {
  const { sqlite, ids } = fixture;
  insertMerchItem(sqlite, {
    id: ids.tourShirt,
    groupId: ids.group,
    tourId: ids.tour,
    name: "Tour shirt",
    price: 5_000,
    imageKey: "groups/group/items/tour-shirt/image",
    position: 1,
  });
  insertMerchItem(sqlite, {
    id: ids.tourTowel,
    groupId: ids.group,
    tourId: ids.tour,
    name: "Tour towel",
    price: null,
    position: 2,
  });
  insertMerchItem(sqlite, {
    id: ids.osakaItem,
    groupId: ids.group,
    concertId: ids.osaka,
    name: "Osaka towel",
    price: 1_200,
    imageKey: "groups/group/items/osaka-towel/image",
    position: 1,
  });
  insertMerchItem(sqlite, {
    id: ids.nagoyaItem,
    groupId: ids.group,
    concertId: ids.nagoya,
    name: "Nagoya towel",
    price: 1_200,
    position: 1,
  });
  insertMerchItem(sqlite, {
    id: ids.otherTourItem,
    groupId: ids.group,
    tourId: ids.otherTour,
    name: "Other tour shirt",
    price: 4_000,
    position: 1,
  });
  insertMerchItem(sqlite, {
    id: ids.foreignItem,
    groupId: ids.otherGroup,
    concertId: ids.otherGroupConcert,
    name: "Foreign item",
    price: 900,
    position: 1,
  });
}

function insertOsakaRows() {
  const { sqlite, ids } = fixture;
  insertMerchList(sqlite, {
    id: ids.osakaList,
    groupId: ids.group,
    concertId: ids.osaka,
  });
  insertMerchRequest(sqlite, {
    id: ids.requestBShirt,
    merchListId: ids.osakaList,
    merchItemId: ids.tourShirt,
    requestedBy: ids.userB,
    quantity: 2,
  });
  insertMerchRequest(sqlite, {
    id: ids.requestCShirt,
    merchListId: ids.osakaList,
    merchItemId: ids.tourShirt,
    requestedBy: ids.userC,
    quantity: 1,
  });
  insertMerchBuyer(sqlite, {
    merchListId: ids.osakaList,
    merchItemId: ids.tourShirt,
    userId: ids.userB,
    purchaseStatus: "bought",
  });
  insertMerchBuyer(sqlite, {
    merchListId: ids.osakaList,
    merchItemId: ids.tourTowel,
    userId: ids.userB,
  });
}

function insertDrafts() {
  const { sqlite, ids } = fixture;
  insertMerchDraft(sqlite, {
    id: fixedId(400),
    groupId: ids.group,
    createdBy: ids.userA,
    payload: {
      name: "A draft",
      price: null,
      owner: { kind: "concert", id: ids.osaka },
      imageKey: null,
    },
  });
  insertMerchDraft(sqlite, {
    id: fixedId(402),
    groupId: ids.group,
    createdBy: ids.userB,
    payload: {
      name: "B nagoya draft",
      price: null,
      owner: { kind: "concert", id: ids.nagoya },
      imageKey: null,
    },
  });
  insertMerchDraft(sqlite, {
    id: fixedId(403),
    groupId: ids.group,
    createdBy: ids.userC,
    payload: {
      name: "C draft",
      price: null,
      owner: { kind: "tour", id: ids.tour },
      imageKey: null,
    },
  });
}

describe("listMerchList and getMerchSummary", () => {
  it("MP-11 and ME-04 return only eligible items with quantities, buyer, status, drafts and summary counts", async () => {
    insertItemsWithExclusions();
    insertOsakaRows();
    insertDrafts();

    const result = await list(fixture.auth.b);

    expect(result.tourItems.map((item) => item.id)).toEqual([
      fixture.ids.tourShirt,
      fixture.ids.tourTowel,
    ]);
    expect(result.concertItems.map((item) => item.id)).toEqual([
      fixture.ids.osakaItem,
    ]);
    expect(result.imagesPaused).toBe(false);
    expect(result.myDraftCount).toBe(0);

    const shirt = result.tourItems[0];
    expect(shirt).toMatchObject({
      id: fixture.ids.tourShirt,
      name: "Tour shirt",
      price: 5_000,
      imageKey: "groups/group/items/tour-shirt/image",
      owner: { kind: "tour", id: fixture.ids.tour },
      position: 1,
      totalQuantity: 3,
      myQuantity: 2,
      buyer: { userId: fixture.ids.userB, displayName: "Ben" },
      purchaseStatus: "bought",
    });
    expect(shirt.requests).toHaveLength(2);
    expect(shirt.requests).toEqual([
      { userId: fixture.ids.userB, displayName: "Ben", quantity: 2 },
      { userId: fixture.ids.userC, displayName: "Coco", quantity: 1 },
    ]);

    const towel = result.tourItems[1];
    expect(towel).toMatchObject({
      totalQuantity: 0,
      myQuantity: 0,
      requests: [],
      buyer: { userId: fixture.ids.userB, displayName: "Ben" },
      purchaseStatus: null,
    });

    expect(result.concertItems[0]).toMatchObject({
      owner: { kind: "concert", id: fixture.ids.osaka },
      totalQuantity: 0,
      myQuantity: 0,
      requests: [],
      buyer: null,
      purchaseStatus: null,
    });
    await expect(summary(fixture.auth.b)).resolves.toEqual({
      itemCount: 3,
      myPurchaseCount: 2,
    });

    const aResult = await list(fixture.auth.a);
    expect(aResult.myDraftCount).toBe(1);
    expect(aResult.tourItems[0].myQuantity).toBe(0);
    await expect(summary(fixture.auth.a)).resolves.toEqual({
      itemCount: 3,
      myPurchaseCount: 0,
    });
  });

  it("returns correct items for no-tour and concert-only patterns even when no merch list row exists", async () => {
    const { sqlite, ids } = fixture;
    insertMerchItem(sqlite, {
      id: ids.osakaOnlyItem,
      groupId: ids.group,
      concertId: ids.osaka,
      name: "Osaka only item",
      price: 800,
      position: 1,
    });
    insertMerchItem(sqlite, {
      id: ids.singleItem,
      groupId: ids.group,
      concertId: ids.single,
      name: "Single item",
      price: 700,
      position: 1,
    });

    const osakaResult = await list(fixture.auth.a, ids.osaka);
    expect(osakaResult.tourItems).toEqual([]);
    expect(osakaResult.concertItems.map((item) => item.id)).toEqual([
      ids.osakaOnlyItem,
    ]);
    expect(osakaResult.concertItems[0]).toMatchObject({
      totalQuantity: 0,
      myQuantity: 0,
      buyer: null,
    });

    const singleResult = await list(fixture.auth.a, ids.single);
    expect(singleResult.tourItems).toEqual([]);
    expect(singleResult.concertItems.map((item) => item.id)).toEqual([
      ids.singleItem,
    ]);
    await expect(summary(fixture.auth.a, ids.osaka)).resolves.toEqual({
      itemCount: 1,
      myPurchaseCount: 0,
    });
    await expect(summary(fixture.auth.a, ids.single)).resolves.toEqual({
      itemCount: 1,
      myPurchaseCount: 0,
    });
  });

  it("orders items by position and then id", async () => {
    const { sqlite, ids } = fixture;
    for (const [id, position] of [
      [fixedId(110), 2],
      [fixedId(109), 2],
      [fixedId(108), 1],
    ] as const) {
      insertMerchItem(sqlite, {
        id,
        groupId: ids.group,
        concertId: ids.osaka,
        name: `Item ${id}`,
        price: 100,
        position,
      });
    }

    const result = await list(fixture.auth.a);

    expect(result.concertItems.map((item) => item.id)).toEqual([
      fixedId(108),
      fixedId(109),
      fixedId(110),
    ]);
  });

  it("counts buyer rows only in the target concert even when the same tour item is sold in another concert", async () => {
    const { sqlite, ids } = fixture;
    insertMerchItem(sqlite, {
      id: ids.tourShirt,
      groupId: ids.group,
      tourId: ids.tour,
      name: "Tour shirt",
      price: 5_000,
      position: 1,
    });
    insertMerchList(sqlite, {
      id: ids.osakaList,
      groupId: ids.group,
      concertId: ids.osaka,
    });
    insertMerchList(sqlite, {
      id: ids.nagoyaList,
      groupId: ids.group,
      concertId: ids.nagoya,
    });
    insertMerchBuyer(sqlite, {
      merchListId: ids.osakaList,
      merchItemId: ids.tourShirt,
      userId: ids.userB,
    });
    insertMerchBuyer(sqlite, {
      merchListId: ids.nagoyaList,
      merchItemId: ids.tourShirt,
      userId: ids.userA,
    });

    await expect(summary(fixture.auth.b, ids.osaka)).resolves.toEqual({
      itemCount: 1,
      myPurchaseCount: 1,
    });
    await expect(summary(fixture.auth.a, ids.osaka)).resolves.toEqual({
      itemCount: 1,
      myPurchaseCount: 0,
    });
    await expect(summary(fixture.auth.a, ids.nagoya)).resolves.toEqual({
      itemCount: 1,
      myPurchaseCount: 1,
    });
  });

  it("omits requests and buyers whose users are no longer active members", async () => {
    const { sqlite, ids } = fixture;
    const leavingUser = fixedId(5);
    insertUser(sqlite, {
      id: leavingUser,
      authUserId: "auth-e",
      displayName: "Eri",
    });
    insertMember(sqlite, {
      groupId: ids.group,
      userId: leavingUser,
      joinedAt: 4,
      status: "leaving",
    });
    insertMerchItem(sqlite, {
      id: ids.tourShirt,
      groupId: ids.group,
      tourId: ids.tour,
      name: "Tour shirt",
      price: 5_000,
      position: 1,
    });
    insertMerchList(sqlite, {
      id: ids.osakaList,
      groupId: ids.group,
      concertId: ids.osaka,
    });
    insertMerchRequest(sqlite, {
      id: ids.requestBShirt,
      merchListId: ids.osakaList,
      merchItemId: ids.tourShirt,
      requestedBy: leavingUser,
      quantity: 2,
    });
    insertMerchBuyer(sqlite, {
      merchListId: ids.osakaList,
      merchItemId: ids.tourShirt,
      userId: leavingUser,
      purchaseStatus: "bought",
    });

    const result = await list(fixture.auth.a);

    expect(result.tourItems[0]).toMatchObject({
      totalQuantity: 0,
      myQuantity: 0,
      requests: [],
      buyer: null,
      purchaseStatus: null,
    });
  });

  it("pauses images exactly at the class B monthly limit", async () => {
    const month = merchR2UsageMonth(now);
    insertMerchR2Usage(fixture.sqlite, {
      month,
      classB: merchR2ClassBMonthlyLimit - 1,
    });
    await expect(list(fixture.auth.a)).resolves.toMatchObject({
      imagesPaused: false,
    });

    fixture.sqlite
      .prepare("UPDATE merch_r2_usage SET class_b = ? WHERE month = ?")
      .run(merchR2ClassBMonthlyLimit, month);
    await expect(list(fixture.auth.a)).resolves.toMatchObject({
      imagesPaused: true,
    });
  });

  it("rejects non-members and concerts outside the requested group as not_found", async () => {
    await expect(list(fixture.auth.d)).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(
      list(fixture.auth.a, fixture.ids.otherGroupConcert),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(summary(fixture.auth.d)).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(
      summary(fixture.auth.a, fixture.ids.otherGroupConcert),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(list(null)).rejects.toMatchObject({ code: "unauthenticated" });
  });
});
