import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  GroupDatabase,
  GroupStatement,
} from "../../../src/contexts/group/index.ts";
import {
  listMyPurchases,
  listMyRequests,
} from "../../../src/contexts/merch/purchase-lists.ts";
import {
  insertConcert,
  insertGroup,
  insertMember,
  insertMerchBuyer,
  insertMerchItem,
  insertMerchList,
  insertMerchRequest,
  insertTour,
  insertUser,
  insertVenue,
} from "./write-test-utils.ts";

const migrationDirectory = "db/migrations";
const migrationFiles = readdirSync(migrationDirectory)
  .filter((file) => file.endsWith(".sql"))
  .sort();

function migratedSqlite(): DatabaseSync {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const file of migrationFiles) {
    sqlite.exec(readFileSync(join(migrationDirectory, file), "utf8"));
  }
  return sqlite;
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

function fixedId(value: number): string {
  return `00000000-0000-7000-8000-${String(value).padStart(12, "0")}`;
}

const ids = {
  userA: fixedId(1),
  userB: fixedId(2),
  userC: fixedId(3),
  userD: fixedId(4),
  userE: fixedId(5),
  group: fixedId(10),
  otherGroup: fixedId(11),
  venue: fixedId(20),
  otherVenue: fixedId(21),
  tour: fixedId(30),
  otherTour: fixedId(31),
  osaka: fixedId(40),
  nagoya: fixedId(41),
  otherGroupConcert: fixedId(42),
  shirt: fixedId(100),
  towel: fixedId(101),
  penlight: fixedId(102),
  zeroPrice: fixedId(103),
  expensive: fixedId(104),
  osakaList: fixedId(200),
};

type Fixture = {
  sqlite: DatabaseSync;
  db: GroupDatabase;
  close: () => void;
};

function createFixture(): Fixture {
  const sqlite = migratedSqlite();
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
    displayName: "Dan",
  });
  insertGroup(sqlite, { id: ids.group, name: "G", ownerUserId: ids.userA });
  insertGroup(sqlite, {
    id: ids.otherGroup,
    name: "J",
    ownerUserId: ids.userD,
  });
  insertMember(sqlite, { groupId: ids.group, userId: ids.userA, joinedAt: 1 });
  insertMember(sqlite, { groupId: ids.group, userId: ids.userB, joinedAt: 2 });
  insertMember(sqlite, { groupId: ids.group, userId: ids.userC, joinedAt: 3 });
  insertMember(sqlite, {
    groupId: ids.otherGroup,
    userId: ids.userD,
    joinedAt: 1,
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
    id: ids.otherGroupConcert,
    groupId: ids.otherGroup,
    venueId: ids.otherVenue,
    title: "Other concert",
    date: "2027-01-24",
    tourId: ids.otherTour,
  });
  return { sqlite, db: sqliteDatabase(sqlite), close: () => sqlite.close() };
}

function options(fixture: Fixture): { db: GroupDatabase } {
  return { db: fixture.db };
}

function purchases(
  fixture: Fixture,
  authUserId: string | null,
  concertId = ids.osaka,
  groupId = ids.group,
) {
  return listMyPurchases(options(fixture), authUserId, groupId, concertId);
}

function requests(
  fixture: Fixture,
  authUserId: string | null,
  concertId = ids.osaka,
  groupId = ids.group,
) {
  return listMyRequests(options(fixture), authUserId, groupId, concertId);
}

function insertTourItem(
  fixture: Fixture,
  id: string,
  price: number | null,
  position: number,
  name: string,
  imageKey: string | null = null,
): void {
  insertMerchItem(fixture.sqlite, {
    id,
    groupId: ids.group,
    tourId: ids.tour,
    name,
    price,
    imageKey,
    position,
  });
}

function insertOsakaList(fixture: Fixture): void {
  insertMerchList(fixture.sqlite, {
    id: ids.osakaList,
    groupId: ids.group,
    concertId: ids.osaka,
  });
}

function insertRequest(
  fixture: Fixture,
  id: string,
  itemId: string,
  requestedBy: string,
  quantity: number,
): void {
  insertMerchRequest(fixture.sqlite, {
    id,
    merchListId: ids.osakaList,
    merchItemId: itemId,
    requestedBy,
    quantity,
  });
}

function insertBuyer(
  fixture: Fixture,
  itemId: string,
  userId: string,
  purchaseStatus: "bought" | "sold_out" | null = null,
): void {
  insertMerchBuyer(fixture.sqlite, {
    merchListId: ids.osakaList,
    merchItemId: itemId,
    userId,
    purchaseStatus,
  });
}

let fixture: Fixture;

beforeEach(() => {
  fixture = createFixture();
});

afterEach(() => {
  fixture.close();
});

describe("listMyPurchases and listMyRequests", () => {
  it("MP-16 combines own and requested quantities into one purchase row and excludes sold-out items from one total", async () => {
    insertTourItem(
      fixture,
      ids.shirt,
      5_000,
      1,
      "Tシャツ",
      "groups/group/items/shirt/image",
    );
    insertTourItem(fixture, ids.towel, null, 2, "タオル");
    insertOsakaList(fixture);
    insertRequest(fixture, fixedId(300), ids.shirt, ids.userA, 1);
    insertRequest(fixture, fixedId(301), ids.shirt, ids.userB, 2);
    insertRequest(fixture, fixedId(302), ids.shirt, ids.userC, 1);
    insertBuyer(fixture, ids.shirt, ids.userA);
    insertBuyer(fixture, ids.towel, ids.userA);

    const result = await purchases(fixture, "auth-a");

    expect(result.items.map((item) => item.id)).toEqual([ids.shirt, ids.towel]);
    expect(result.items).toHaveLength(2);
    expect(result.items[0]).toEqual({
      id: ids.shirt,
      name: "Tシャツ",
      price: 5_000,
      imageKey: "groups/group/items/shirt/image",
      owner: { kind: "tour", id: ids.tour },
      position: 1,
      totalQuantity: 4,
      requests: [
        { userId: ids.userA, displayName: "Aya", quantity: 1 },
        { userId: ids.userB, displayName: "Ben", quantity: 2 },
        { userId: ids.userC, displayName: "Coco", quantity: 1 },
      ],
      purchaseStatus: null,
      amount: 20_000,
    });
    expect(result.items[1]).toEqual({
      id: ids.towel,
      name: "タオル",
      price: null,
      imageKey: null,
      owner: { kind: "tour", id: ids.tour },
      position: 2,
      totalQuantity: 0,
      requests: [],
      purchaseStatus: null,
      amount: null,
    });
    expect(result.total).toBe(20_000);
    expect(result.totalExcludingSoldOut).toBe(20_000);
    expect(result.unpricedCount).toBe(1);

    fixture.sqlite
      .prepare(
        `UPDATE merch_buyers SET purchase_status = 'sold_out'
        WHERE merch_list_id = ? AND merch_item_id = ?`,
      )
      .run(ids.osakaList, ids.shirt);

    const soldOutResult = await purchases(fixture, "auth-a");
    expect(soldOutResult.items[0]).toMatchObject({
      purchaseStatus: "sold_out",
      amount: 20_000,
    });
    expect(soldOutResult.total).toBe(20_000);
    expect(soldOutResult.totalExcludingSoldOut).toBe(0);
    expect(soldOutResult.unpricedCount).toBe(1);
  });

  it("MP-17 returns only my requested quantities with buyer, null or present status, amount, and unpriced count", async () => {
    insertTourItem(fixture, ids.shirt, 5_000, 1, "Tシャツ");
    insertTourItem(fixture, ids.towel, null, 2, "タオル");
    insertOsakaList(fixture);
    insertRequest(fixture, fixedId(300), ids.shirt, ids.userA, 3);
    insertRequest(fixture, fixedId(301), ids.shirt, ids.userB, 2);
    insertRequest(fixture, fixedId(302), ids.towel, ids.userB, 1);
    insertBuyer(fixture, ids.shirt, ids.userA, "bought");
    insertBuyer(fixture, ids.towel, ids.userA);

    const result = await requests(fixture, "auth-b");

    expect(result).toEqual({
      items: [
        {
          id: ids.shirt,
          name: "Tシャツ",
          price: 5_000,
          imageKey: null,
          owner: { kind: "tour", id: ids.tour },
          position: 1,
          quantity: 2,
          buyer: { userId: ids.userA, displayName: "Aya" },
          purchaseStatus: "bought",
          amount: 10_000,
        },
        {
          id: ids.towel,
          name: "タオル",
          price: null,
          imageKey: null,
          owner: { kind: "tour", id: ids.tour },
          position: 2,
          quantity: 1,
          buyer: { userId: ids.userA, displayName: "Aya" },
          purchaseStatus: null,
          amount: null,
        },
      ],
      total: 10_000,
      unpricedCount: 1,
    });
  });

  it("MB-02 includes zero-yen items in totals while keeping unpriced items only in unpricedCount", async () => {
    insertTourItem(fixture, ids.zeroPrice, 0, 1, "無料のステッカー");
    insertTourItem(fixture, ids.towel, null, 2, "タオル");
    insertOsakaList(fixture);
    insertRequest(fixture, fixedId(300), ids.zeroPrice, ids.userB, 2);
    insertRequest(fixture, fixedId(301), ids.towel, ids.userB, 1);
    insertBuyer(fixture, ids.zeroPrice, ids.userA);
    insertBuyer(fixture, ids.towel, ids.userA);

    const purchaseResult = await purchases(fixture, "auth-a");
    expect(purchaseResult.items[0]).toMatchObject({
      id: ids.zeroPrice,
      price: 0,
      amount: 0,
    });
    expect(purchaseResult.items[1]).toMatchObject({
      id: ids.towel,
      price: null,
      amount: null,
    });
    expect(purchaseResult.total).toBe(0);
    expect(purchaseResult.totalExcludingSoldOut).toBe(0);
    expect(purchaseResult.unpricedCount).toBe(1);

    const requestResult = await requests(fixture, "auth-b");
    expect(requestResult.items[0]).toMatchObject({
      id: ids.zeroPrice,
      price: 0,
      amount: 0,
    });
    expect(requestResult.items[1]).toMatchObject({
      id: ids.towel,
      price: null,
      amount: null,
    });
    expect(requestResult.total).toBe(0);
    expect(requestResult.unpricedCount).toBe(1);
  });

  it("MB-06 keeps maximum amounts safe integers and recalculates totals when the item price changes", async () => {
    insertTourItem(fixture, ids.expensive, 999_999, 1, "高い品目");
    insertTourItem(fixture, ids.towel, null, 2, "タオル");
    insertOsakaList(fixture);
    insertRequest(fixture, fixedId(300), ids.expensive, ids.userB, 99);
    insertRequest(fixture, fixedId(301), ids.towel, ids.userB, 1);
    insertBuyer(fixture, ids.expensive, ids.userA);
    insertBuyer(fixture, ids.towel, ids.userA);

    const initialPurchase = await purchases(fixture, "auth-a");
    const initialRequest = await requests(fixture, "auth-b");
    expect(initialPurchase.items[0].amount).toBe(98_999_901);
    expect(initialPurchase.total).toBe(98_999_901);
    expect(initialRequest.items[0].amount).toBe(98_999_901);
    expect(initialRequest.total).toBe(98_999_901);
    expect(Number.isSafeInteger(initialPurchase.total)).toBe(true);
    expect(Number.isSafeInteger(initialRequest.total)).toBe(true);
    expect(initialPurchase.unpricedCount).toBe(1);
    expect(initialRequest.unpricedCount).toBe(1);

    fixture.sqlite
      .prepare("UPDATE merch_items SET price = ? WHERE id = ?")
      .run(123_456, ids.expensive);

    const updatedPurchase = await purchases(fixture, "auth-a");
    const updatedRequest = await requests(fixture, "auth-b");
    expect(updatedPurchase.items[0].amount).toBe(12_222_144);
    expect(updatedPurchase.total).toBe(12_222_144);
    expect(updatedPurchase.totalExcludingSoldOut).toBe(12_222_144);
    expect(updatedRequest.items[0].amount).toBe(12_222_144);
    expect(updatedRequest.total).toBe(12_222_144);
  });

  it("orders both lists by position and then id", async () => {
    const first = fixedId(108);
    const second = fixedId(109);
    const third = fixedId(110);
    insertTourItem(fixture, third, 300, 2, "3番目");
    insertTourItem(fixture, second, 200, 2, "2番目");
    insertTourItem(fixture, first, 100, 1, "1番目");
    insertOsakaList(fixture);
    for (const [index, itemId] of [first, second, third].entries()) {
      insertBuyer(fixture, itemId, ids.userA);
      insertRequest(fixture, fixedId(300 + index), itemId, ids.userB, 1);
    }

    const purchaseResult = await purchases(fixture, "auth-a");
    const requestResult = await requests(fixture, "auth-b");

    expect(purchaseResult.items.map((item) => item.id)).toEqual([
      first,
      second,
      third,
    ]);
    expect(requestResult.items.map((item) => item.id)).toEqual([
      first,
      second,
      third,
    ]);
  });

  it("omits quantities from inactive members and hides inactive buyers in the same way as the merch list", async () => {
    insertUser(fixture.sqlite, {
      id: ids.userE,
      authUserId: "auth-e",
      displayName: "Emi",
    });
    insertMember(fixture.sqlite, {
      groupId: ids.group,
      userId: ids.userE,
      joinedAt: 4,
      status: "leaving",
    });
    insertTourItem(fixture, ids.shirt, 1_000, 1, "Tシャツ");
    insertTourItem(fixture, ids.towel, 2_000, 2, "タオル");
    insertOsakaList(fixture);
    insertRequest(fixture, fixedId(300), ids.shirt, ids.userE, 2);
    insertRequest(fixture, fixedId(301), ids.shirt, ids.userB, 1);
    insertRequest(fixture, fixedId(302), ids.towel, ids.userB, 1);
    insertBuyer(fixture, ids.shirt, ids.userA);
    insertBuyer(fixture, ids.towel, ids.userE, "sold_out");

    const purchaseResult = await purchases(fixture, "auth-a");
    expect(purchaseResult.items).toHaveLength(1);
    expect(purchaseResult.items[0]).toMatchObject({
      id: ids.shirt,
      totalQuantity: 1,
      amount: 1_000,
      requests: [{ userId: ids.userB, displayName: "Ben", quantity: 1 }],
    });
    expect(purchaseResult.total).toBe(1_000);

    const requestResult = await requests(fixture, "auth-b");
    expect(requestResult.items[1]).toMatchObject({
      id: ids.towel,
      buyer: null,
      purchaseStatus: null,
      amount: 2_000,
    });
  });

  it("returns empty totals when there are no purchases or requests", async () => {
    await expect(purchases(fixture, "auth-a")).resolves.toEqual({
      items: [],
      total: 0,
      totalExcludingSoldOut: 0,
      unpricedCount: 0,
    });
    await expect(requests(fixture, "auth-a")).resolves.toEqual({
      items: [],
      total: 0,
      unpricedCount: 0,
    });
  });

  it("rejects unauthenticated users, non-members, and concerts outside the group", async () => {
    await expect(purchases(fixture, null)).rejects.toMatchObject({
      code: "unauthenticated",
    });
    await expect(requests(fixture, null)).rejects.toMatchObject({
      code: "unauthenticated",
    });
    await expect(purchases(fixture, "auth-d")).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(requests(fixture, "auth-d")).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(
      purchases(fixture, "auth-a", ids.otherGroupConcert),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(
      requests(fixture, "auth-a", ids.otherGroupConcert),
    ).rejects.toMatchObject({ code: "not_found" });
  });
});
