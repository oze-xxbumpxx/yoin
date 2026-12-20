import fc from "fast-check";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  GroupDatabase,
  GroupStatement,
} from "../../../src/contexts/group/index.ts";
import {
  deleteMerchBuyer,
  putMerchBuyer,
  putMerchPurchaseStatus,
} from "../../../src/contexts/merch/buyers.ts";
import {
  deleteMerchRequest,
  putMerchRequest,
} from "../../../src/contexts/merch/requests.ts";
import {
  insertConcert,
  insertGroup,
  insertMember,
  insertMerchItem,
  insertTour,
  insertUser,
  insertVenue,
} from "./write-test-utils.ts";

const migrationDirectory = "db/migrations";
const migrationFiles = readdirSync(migrationDirectory)
  .filter((file) => file.endsWith(".sql"))
  .sort();

function migratedSqlite() {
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

const ids = {
  userA: "00000000-0000-7000-8000-000000000001",
  userB: "00000000-0000-7000-8000-000000000002",
  userC: "00000000-0000-7000-8000-000000000003",
  userD: "00000000-0000-7000-8000-000000000004",
  userE: "00000000-0000-7000-8000-000000000005",
  userF: "00000000-0000-7000-8000-000000000006",
  group: "00000000-0000-7000-8000-000000000010",
  venue: "00000000-0000-7000-8000-000000000020",
  tour: "00000000-0000-7000-8000-000000000030",
  osaka: "00000000-0000-7000-8000-000000000040",
  nagoya: "00000000-0000-7000-8000-000000000041",
  shirt: "00000000-0000-7000-8000-000000000050",
  towel: "00000000-0000-7000-8000-000000000051",
  nagoyaTowel: "00000000-0000-7000-8000-000000000052",
};

type Fixture = {
  sqlite: DatabaseSync;
  db: GroupDatabase;
  now: number;
  close: () => void;
};
type Person = "a" | "b" | "c" | "d" | "e" | "f";
type ActivePerson = "a" | "b" | "c";
type PurchaseStatus = "bought" | "sold_out";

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
  insertUser(sqlite, {
    id: ids.userE,
    authUserId: "auth-e",
    displayName: "Emi",
  });
  insertUser(sqlite, {
    id: ids.userF,
    authUserId: "auth-f",
    displayName: "Faye",
    status: "withdrawing",
  });
  insertGroup(sqlite, { id: ids.group, name: "G", ownerUserId: ids.userA });
  insertMember(sqlite, { groupId: ids.group, userId: ids.userA });
  insertMember(sqlite, { groupId: ids.group, userId: ids.userB, joinedAt: 1 });
  insertMember(sqlite, { groupId: ids.group, userId: ids.userC, joinedAt: 2 });
  insertMember(sqlite, {
    groupId: ids.group,
    userId: ids.userD,
    joinedAt: 3,
    status: "leaving",
  });
  insertMember(sqlite, { groupId: ids.group, userId: ids.userF, joinedAt: 4 });
  insertVenue(sqlite, { id: ids.venue, groupId: ids.group, name: "Hall" });
  insertTour(sqlite, { id: ids.tour, groupId: ids.group, name: "Tour" });
  insertConcert(sqlite, {
    id: ids.osaka,
    groupId: ids.group,
    venueId: ids.venue,
    title: null,
    date: "2027-01-10",
    tourId: ids.tour,
  });
  insertConcert(sqlite, {
    id: ids.nagoya,
    groupId: ids.group,
    venueId: ids.venue,
    title: null,
    date: "2027-01-12",
    tourId: ids.tour,
  });
  insertMerchItem(sqlite, {
    id: ids.shirt,
    groupId: ids.group,
    tourId: ids.tour,
    name: "Tシャツ",
    price: 5000,
    position: 1,
  });
  insertMerchItem(sqlite, {
    id: ids.towel,
    groupId: ids.group,
    tourId: ids.tour,
    name: "タオル",
    price: 2000,
    position: 2,
  });
  insertMerchItem(sqlite, {
    id: ids.nagoyaTowel,
    groupId: ids.group,
    concertId: ids.nagoya,
    name: "名古屋限定タオル",
    price: 2000,
    position: 1,
  });
  return {
    sqlite,
    db: sqliteDatabase(sqlite),
    now: Date.UTC(2027, 0, 1),
    close: () => sqlite.close(),
  };
}

function options(fixture: Fixture) {
  return { db: fixture.db, now: () => fixture.now };
}

function auth(user: Person) {
  return `auth-${user}`;
}

function userId(user: Person) {
  return {
    a: ids.userA,
    b: ids.userB,
    c: ids.userC,
    d: ids.userD,
    e: ids.userE,
    f: ids.userF,
  }[user];
}

function putBuyer(
  fixture: Fixture,
  actor: Person,
  concertId: string,
  itemId: string,
  buyer: Person,
) {
  return putMerchBuyer(
    options(fixture),
    auth(actor),
    ids.group,
    concertId,
    itemId,
    { userId: userId(buyer) },
  );
}

function deleteBuyer(
  fixture: Fixture,
  actor: Person,
  concertId: string,
  itemId: string,
) {
  return deleteMerchBuyer(
    options(fixture),
    auth(actor),
    ids.group,
    concertId,
    itemId,
  );
}

function putStatus(
  fixture: Fixture,
  actor: Person,
  concertId: string,
  itemId: string,
  purchaseStatus: PurchaseStatus | null,
) {
  return putMerchPurchaseStatus(
    options(fixture),
    auth(actor),
    ids.group,
    concertId,
    itemId,
    { purchaseStatus },
  );
}

function putRequest(
  fixture: Fixture,
  actor: Person,
  concertId: string,
  itemId: string,
  quantity: number,
) {
  return putMerchRequest(
    options(fixture),
    auth(actor),
    ids.group,
    concertId,
    itemId,
    { quantity },
  );
}

function deleteRequest(
  fixture: Fixture,
  actor: Person,
  concertId: string,
  itemId: string,
) {
  return deleteMerchRequest(
    options(fixture),
    auth(actor),
    ids.group,
    concertId,
    itemId,
  );
}

function count(
  fixture: Fixture,
  table: string,
  where = "1 = 1",
  ...values: (string | number)[]
) {
  return Number(
    fixture.sqlite
      .prepare(`SELECT count(*) AS n FROM ${table} WHERE ${where}`)
      .get(...values)?.n,
  );
}

type BuyerDbRow = {
  merchListId: string;
  merchItemId: string;
  userId: string;
  purchaseStatus: PurchaseStatus | null;
};

function buyerRows(fixture: Fixture, itemId = ids.shirt) {
  return fixture.sqlite
    .prepare(
      `SELECT merch_list_id AS merchListId, merch_item_id AS merchItemId,
      user_id AS userId, purchase_status AS purchaseStatus
      FROM merch_buyers WHERE merch_item_id = ? ORDER BY merch_list_id`,
    )
    .all(itemId) as BuyerDbRow[];
}

function tableSnapshot(fixture: Fixture) {
  return {
    lists: fixture.sqlite
      .prepare(
        `SELECT id, group_id AS groupId, concert_id AS concertId
        FROM merch_lists ORDER BY concert_id`,
      )
      .all(),
    buyers: fixture.sqlite
      .prepare(
        `SELECT merch_list_id AS merchListId, merch_item_id AS merchItemId,
        user_id AS userId, purchase_status AS purchaseStatus
        FROM merch_buyers ORDER BY merch_list_id, merch_item_id`,
      )
      .all(),
    requests: fixture.sqlite
      .prepare(
        `SELECT id, merch_list_id AS merchListId, merch_item_id AS merchItemId,
        requested_by AS requestedBy, quantity
        FROM merch_requests ORDER BY merch_list_id, merch_item_id, requested_by`,
      )
      .all(),
  };
}

async function settled<T>(promise: Promise<T>) {
  return promise.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
}

let fixture: Fixture;

beforeEach(() => {
  fixture = createFixture();
});

afterEach(() => {
  fixture.close();
});

describe("putMerchBuyer, deleteMerchBuyer, and putMerchPurchaseStatus", () => {
  it("MP-13 keeps one buyer row, replaces the buyer, clears the status, and returns the display name", async () => {
    await expect(
      putBuyer(fixture, "b", ids.osaka, ids.shirt, "b"),
    ).resolves.toEqual({
      itemId: ids.shirt,
      buyer: { userId: ids.userB, displayName: "Ben" },
      purchaseStatus: null,
    });

    await expect(
      putBuyer(fixture, "b", ids.osaka, ids.shirt, "a"),
    ).resolves.toEqual({
      itemId: ids.shirt,
      buyer: { userId: ids.userA, displayName: "Aya" },
      purchaseStatus: null,
    });

    const rows = buyerRows(fixture);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      merchItemId: ids.shirt,
      userId: ids.userA,
      purchaseStatus: null,
    });
    expect(count(fixture, "merch_lists", "concert_id = ?", ids.osaka)).toBe(1);
  });

  it("MP-14 lets only the buyer write and clear marks while request changes keep them and create no notifications", async () => {
    await putBuyer(fixture, "a", ids.osaka, ids.shirt, "a");
    await putBuyer(fixture, "a", ids.osaka, ids.towel, "a");
    await putRequest(fixture, "b", ids.osaka, ids.shirt, 2);
    const remindersBefore = count(fixture, "notification_reminders");
    const deliveriesBefore = count(fixture, "notification_reminder_deliveries");

    await expect(
      putStatus(fixture, "a", ids.osaka, ids.shirt, "bought"),
    ).resolves.toEqual({ itemId: ids.shirt, purchaseStatus: "bought" });
    await expect(
      putStatus(fixture, "a", ids.osaka, ids.towel, "sold_out"),
    ).resolves.toEqual({ itemId: ids.towel, purchaseStatus: "sold_out" });
    await expect(
      putStatus(fixture, "a", ids.osaka, ids.towel, null),
    ).resolves.toEqual({ itemId: ids.towel, purchaseStatus: null });

    expect(buyerRows(fixture, ids.shirt)[0]).toMatchObject({
      purchaseStatus: "bought",
    });
    expect(buyerRows(fixture, ids.towel)[0]).toMatchObject({
      purchaseStatus: null,
    });

    await putRequest(fixture, "b", ids.osaka, ids.shirt, 3);
    await deleteRequest(fixture, "b", ids.osaka, ids.shirt);
    expect(buyerRows(fixture, ids.shirt)[0]).toMatchObject({
      purchaseStatus: "bought",
    });
    expect(count(fixture, "notification_reminders")).toBe(remindersBefore);
    expect(count(fixture, "notification_reminder_deliveries")).toBe(
      deliveriesBefore,
    );
  });

  it("MP-15 preserves a mark on same-buyer PUT, clears it for another buyer, and removes it with the buyer row", async () => {
    await putBuyer(fixture, "a", ids.osaka, ids.shirt, "a");
    await putStatus(fixture, "a", ids.osaka, ids.shirt, "bought");

    await expect(
      putBuyer(fixture, "a", ids.osaka, ids.shirt, "a"),
    ).resolves.toMatchObject({
      buyer: { userId: ids.userA },
      purchaseStatus: "bought",
    });
    expect(buyerRows(fixture)[0]).toMatchObject({
      userId: ids.userA,
      purchaseStatus: "bought",
    });

    await expect(
      putBuyer(fixture, "a", ids.osaka, ids.shirt, "c"),
    ).resolves.toMatchObject({
      buyer: { userId: ids.userC, displayName: "Coco" },
      purchaseStatus: null,
    });
    expect(buyerRows(fixture)[0]).toMatchObject({
      userId: ids.userC,
      purchaseStatus: null,
    });

    await putStatus(fixture, "c", ids.osaka, ids.shirt, "sold_out");
    await expect(
      deleteBuyer(fixture, "a", ids.osaka, ids.shirt),
    ).resolves.toBeUndefined();
    expect(count(fixture, "merch_buyers", "merch_item_id = ?", ids.shirt)).toBe(
      0,
    );
  });

  it("ME-05 rejects leaving, non-member, and withdrawing buyers at read time and inside the write batch", async () => {
    for (const buyer of ["d", "e", "f"] as const) {
      await expect(
        putBuyer(fixture, "a", ids.osaka, ids.shirt, buyer),
      ).rejects.toMatchObject({ code: "invalid_input" });
    }
    expect(count(fixture, "merch_buyers")).toBe(0);
    expect(count(fixture, "merch_lists")).toBe(0);

    const originalBatch = fixture.db.batch.bind(fixture.db);
    fixture.db.batch = async <T>(statements: GroupStatement[]) => {
      fixture.sqlite
        .prepare(
          "UPDATE groups_members SET status = 'leaving' WHERE group_id = ? AND user_id = ?",
        )
        .run(ids.group, ids.userB);
      return originalBatch<T>(statements);
    };
    try {
      await expect(
        putBuyer(fixture, "a", ids.osaka, ids.shirt, "b"),
      ).rejects.toMatchObject({ code: "invalid_input" });
    } finally {
      fixture.db.batch = originalBatch;
    }
    expect(count(fixture, "merch_buyers")).toBe(0);
    expect(count(fixture, "merch_lists")).toBe(0);
  });

  it("ME-09 returns forbidden for a non-buyer and not_found without a buyer without changing the database", async () => {
    await putBuyer(fixture, "a", ids.osaka, ids.shirt, "b");
    await putRequest(fixture, "b", ids.osaka, ids.towel, 1);
    const before = tableSnapshot(fixture);

    await expect(
      putStatus(fixture, "a", ids.osaka, ids.shirt, "bought"),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      putStatus(fixture, "a", ids.osaka, ids.towel, "bought"),
    ).rejects.toMatchObject({ code: "not_found" });
    expect(tableSnapshot(fixture)).toEqual(before);
  });

  it("rejects an item that cannot be on the concert list without creating rows", async () => {
    await expect(
      putBuyer(fixture, "a", ids.osaka, ids.nagoyaTowel, "a"),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(
      putStatus(fixture, "a", ids.osaka, ids.nagoyaTowel, "bought"),
    ).rejects.toMatchObject({ code: "not_found" });
    expect(count(fixture, "merch_buyers")).toBe(0);
    expect(count(fixture, "merch_lists")).toBe(0);
  });

  it("MF-06 repeated PUTs keep the same state and repeated DELETEs add no side effects", async () => {
    await putRequest(fixture, "b", ids.osaka, ids.shirt, 2);
    const afterFirstRequest = tableSnapshot(fixture);
    await putRequest(fixture, "b", ids.osaka, ids.shirt, 2);
    expect(tableSnapshot(fixture)).toEqual(afterFirstRequest);

    await putBuyer(fixture, "a", ids.osaka, ids.shirt, "a");
    const afterFirstBuyer = tableSnapshot(fixture);
    await putBuyer(fixture, "a", ids.osaka, ids.shirt, "a");
    expect(tableSnapshot(fixture)).toEqual(afterFirstBuyer);

    await putStatus(fixture, "a", ids.osaka, ids.shirt, "bought");
    const afterFirstStatus = tableSnapshot(fixture);
    await putStatus(fixture, "a", ids.osaka, ids.shirt, "bought");
    expect(tableSnapshot(fixture)).toEqual(afterFirstStatus);

    await deleteRequest(fixture, "b", ids.osaka, ids.shirt);
    const afterRequestDelete = tableSnapshot(fixture);
    await expect(
      deleteRequest(fixture, "b", ids.osaka, ids.shirt),
    ).rejects.toMatchObject({ code: "not_found" });
    expect(tableSnapshot(fixture)).toEqual(afterRequestDelete);

    await deleteBuyer(fixture, "a", ids.osaka, ids.shirt);
    const afterBuyerDelete = tableSnapshot(fixture);
    await expect(
      deleteBuyer(fixture, "a", ids.osaka, ids.shirt),
    ).rejects.toMatchObject({ code: "not_found" });
    expect(tableSnapshot(fixture)).toEqual(afterBuyerDelete);
  });

  it("MF-04 keeps purchaseStatus tied to the buyer row across buyer, mark, and request operations", async () => {
    type User = ActivePerson;
    type Operation =
      | { type: "assign"; user: User }
      | { type: "remove" }
      | { type: "mark"; user: User; status: PurchaseStatus | null }
      | { type: "request"; user: User; quantity: number }
      | { type: "deleteRequest"; user: User };
    const user = fc.constantFrom("a" as const, "b" as const, "c" as const);
    const operation = fc.oneof(
      fc.record({ type: fc.constant("assign" as const), user }),
      fc.record({ type: fc.constant("remove" as const) }),
      fc.record({
        type: fc.constant("mark" as const),
        user,
        status: fc.constantFrom(
          "bought" as const,
          "sold_out" as const,
          null,
        ),
      }),
      fc.record({
        type: fc.constant("request" as const),
        user,
        quantity: fc.integer({ min: 1, max: 99 }),
      }),
      fc.record({ type: fc.constant("deleteRequest" as const), user }),
    );

    await fc.assert(
      fc.asyncProperty(
        fc.array(operation, { minLength: 2, maxLength: 14 }),
        async (operations) => {
          const propertyFixture = createFixture();
          try {
            const model: {
              buyer: User | null;
              status: PurchaseStatus | null;
              requests: Map<User, number>;
            } = { buyer: null, status: null, requests: new Map() };

            for (const operation of operations) {
              let outcome: { ok: true; value: unknown } | { ok: false; error: unknown };
              if (operation.type === "assign") {
                outcome = await settled(
                  putBuyer(
                    propertyFixture,
                    operation.user,
                    ids.osaka,
                    ids.shirt,
                    operation.user,
                  ),
                );
                expect(outcome.ok).toBe(true);
                if (model.buyer !== operation.user) model.status = null;
                model.buyer = operation.user;
              } else if (operation.type === "remove") {
                outcome = await settled(
                  deleteBuyer(
                    propertyFixture,
                    "a",
                    ids.osaka,
                    ids.shirt,
                  ),
                );
                if (model.buyer === null) {
                  expect(outcome.ok).toBe(false);
                  if (!outcome.ok)
                    expect(outcome.error).toMatchObject({ code: "not_found" });
                } else {
                  expect(outcome.ok).toBe(true);
                  model.buyer = null;
                  model.status = null;
                }
              } else if (operation.type === "mark") {
                outcome = await settled(
                  putStatus(
                    propertyFixture,
                    operation.user,
                    ids.osaka,
                    ids.shirt,
                    operation.status,
                  ),
                );
                if (model.buyer === null) {
                  expect(outcome.ok).toBe(false);
                  if (!outcome.ok)
                    expect(outcome.error).toMatchObject({ code: "not_found" });
                } else if (model.buyer !== operation.user) {
                  expect(outcome.ok).toBe(false);
                  if (!outcome.ok)
                    expect(outcome.error).toMatchObject({ code: "forbidden" });
                } else {
                  expect(outcome.ok).toBe(true);
                  model.status = operation.status;
                }
              } else if (operation.type === "request") {
                outcome = await settled(
                  putRequest(
                    propertyFixture,
                    operation.user,
                    ids.osaka,
                    ids.shirt,
                    operation.quantity,
                  ),
                );
                expect(outcome.ok).toBe(true);
                model.requests.set(operation.user, operation.quantity);
              } else {
                outcome = await settled(
                  deleteRequest(
                    propertyFixture,
                    operation.user,
                    ids.osaka,
                    ids.shirt,
                  ),
                );
                if (model.requests.has(operation.user)) {
                  expect(outcome.ok).toBe(true);
                  model.requests.delete(operation.user);
                } else {
                  expect(outcome.ok).toBe(false);
                  if (!outcome.ok)
                    expect(outcome.error).toMatchObject({ code: "not_found" });
                }
              }

              const rows = buyerRows(propertyFixture);
              if (model.buyer === null) {
                expect(rows).toHaveLength(0);
              } else {
                expect(rows).toHaveLength(1);
                expect(rows[0]).toMatchObject({
                  userId: userId(model.buyer),
                  purchaseStatus: model.status,
                });
              }
              expect(rows.length).toBeLessThanOrEqual(1);
            }
          } finally {
            propertyFixture.close();
          }
        },
      ),
      { numRuns: 12 },
    );
  });
});
