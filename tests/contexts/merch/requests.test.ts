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
  deleteMerchRequest,
  putMerchRequest,
} from "../../../src/contexts/merch/requests.ts";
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
  group: "00000000-0000-7000-8000-000000000010",
  otherGroup: "00000000-0000-7000-8000-000000000011",
  venue: "00000000-0000-7000-8000-000000000020",
  otherVenue: "00000000-0000-7000-8000-000000000021",
  tour: "00000000-0000-7000-8000-000000000030",
  isolatedTour: "00000000-0000-7000-8000-000000000031",
  otherTour: "00000000-0000-7000-8000-000000000032",
  osaka: "00000000-0000-7000-8000-000000000040",
  nagoya: "00000000-0000-7000-8000-000000000041",
  single: "00000000-0000-7000-8000-000000000042",
  otherConcert: "00000000-0000-7000-8000-000000000043",
  tourShirt: "00000000-0000-7000-8000-000000000050",
  osakaTowel: "00000000-0000-7000-8000-000000000051",
  nagoyaTowel: "00000000-0000-7000-8000-000000000052",
  isolatedTourItem: "00000000-0000-7000-8000-000000000053",
  otherGroupItem: "00000000-0000-7000-8000-000000000054",
  controlItem: "00000000-0000-7000-8000-000000000055",
  list: "00000000-0000-7000-8000-000000000060",
};

type Fixture = {
  sqlite: DatabaseSync;
  db: GroupDatabase;
  now: number;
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
  insertGroup(sqlite, { id: ids.group, name: "G", ownerUserId: ids.userA });
  insertGroup(sqlite, {
    id: ids.otherGroup,
    name: "J",
    ownerUserId: ids.userA,
  });
  insertMember(sqlite, { groupId: ids.group, userId: ids.userA });
  insertMember(sqlite, { groupId: ids.group, userId: ids.userB, joinedAt: 1 });
  insertMember(sqlite, { groupId: ids.group, userId: ids.userC, joinedAt: 2 });
  insertMember(sqlite, { groupId: ids.otherGroup, userId: ids.userA });
  insertVenue(sqlite, { id: ids.venue, groupId: ids.group, name: "Hall" });
  insertVenue(sqlite, {
    id: ids.otherVenue,
    groupId: ids.otherGroup,
    name: "Other hall",
  });
  insertTour(sqlite, { id: ids.tour, groupId: ids.group, name: "Tour" });
  insertTour(sqlite, {
    id: ids.isolatedTour,
    groupId: ids.group,
    name: "Isolated tour",
  });
  insertTour(sqlite, {
    id: ids.otherTour,
    groupId: ids.otherGroup,
    name: "Other tour",
  });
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
  insertConcert(sqlite, {
    id: ids.single,
    groupId: ids.group,
    venueId: ids.venue,
    title: "Single",
    date: "2027-01-14",
  });
  insertConcert(sqlite, {
    id: ids.otherConcert,
    groupId: ids.otherGroup,
    venueId: ids.otherVenue,
    title: null,
    date: "2027-01-10",
    tourId: ids.otherTour,
  });
  insertMerchItem(sqlite, {
    id: ids.tourShirt,
    groupId: ids.group,
    tourId: ids.tour,
    name: "Tシャツ",
    price: 5000,
    position: 1,
  });
  insertMerchItem(sqlite, {
    id: ids.osakaTowel,
    groupId: ids.group,
    concertId: ids.osaka,
    name: "大阪限定タオル",
    price: 2000,
    position: 1,
  });
  insertMerchItem(sqlite, {
    id: ids.nagoyaTowel,
    groupId: ids.group,
    concertId: ids.nagoya,
    name: "名古屋限定タオル",
    price: 2000,
    position: 1,
  });
  insertMerchItem(sqlite, {
    id: ids.isolatedTourItem,
    groupId: ids.group,
    tourId: ids.isolatedTour,
    name: "別ツアーのタオル",
    price: 2000,
    position: 1,
  });
  insertMerchItem(sqlite, {
    id: ids.otherGroupItem,
    groupId: ids.otherGroup,
    tourId: ids.otherTour,
    name: "別グループのTシャツ",
    price: 5000,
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

function auth(user: "a" | "b" | "c") {
  return { a: "auth-a", b: "auth-b", c: "auth-c" }[user];
}

function userId(user: "a" | "b" | "c") {
  return { a: ids.userA, b: ids.userB, c: ids.userC }[user];
}

function put(
  fixture: Fixture,
  user: "a" | "b" | "c",
  concertId: string,
  itemId: string,
  quantity: number,
) {
  return putMerchRequest(
    options(fixture),
    auth(user),
    ids.group,
    concertId,
    itemId,
    { quantity },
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

type RequestRow = {
  id: string;
  merchListId: string;
  merchItemId: string;
  requestedBy: string;
  quantity: number;
};

function requestRows(fixture: Fixture, itemId = ids.tourShirt) {
  return fixture.sqlite
    .prepare(
      `SELECT id, merch_list_id AS merchListId, merch_item_id AS merchItemId,
    requested_by AS requestedBy, quantity FROM merch_requests WHERE merch_item_id = ? ORDER BY requested_by`,
    )
    .all(itemId) as RequestRow[];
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

describe("putMerchRequest and deleteMerchRequest", () => {
  it("MP-12 keeps one row per person, uses the last quantity, separates concerts and preserves purchase status", async () => {
    await expect(
      put(fixture, "b", ids.osaka, ids.tourShirt, 2),
    ).resolves.toEqual({
      itemId: ids.tourShirt,
      quantity: 2,
    });
    const list = fixture.sqlite
      .prepare("SELECT id FROM merch_lists WHERE concert_id = ?")
      .get(ids.osaka) as { id: string };
    insertMerchBuyer(fixture.sqlite, {
      merchListId: list.id,
      merchItemId: ids.tourShirt,
      userId: ids.userB,
      purchaseStatus: "bought",
    });

    await put(fixture, "c", ids.osaka, ids.tourShirt, 1);
    await expect(
      put(fixture, "b", ids.osaka, ids.tourShirt, 3),
    ).resolves.toEqual({
      itemId: ids.tourShirt,
      quantity: 3,
    });
    const osakaRows = requestRows(fixture);
    expect(osakaRows).toHaveLength(2);
    expect(osakaRows).toEqual([
      expect.objectContaining({
        requestedBy: ids.userB,
        quantity: 3,
        merchListId: list.id,
      }),
      expect.objectContaining({
        requestedBy: ids.userC,
        quantity: 1,
        merchListId: list.id,
      }),
    ]);
    expect(osakaRows.reduce((total, row) => total + row.quantity, 0)).toBe(4);
    expect(
      osakaRows.filter((row) => row.requestedBy === ids.userB),
    ).toHaveLength(1);

    await put(fixture, "b", ids.nagoya, ids.tourShirt, 5);
    const lists = fixture.sqlite
      .prepare(
        `SELECT id, concert_id AS concertId FROM merch_lists ORDER BY concert_id`,
      )
      .all() as { id: string; concertId: string }[];
    expect(lists).toHaveLength(2);
    expect(new Set(lists.map((row) => row.concertId))).toEqual(
      new Set([ids.osaka, ids.nagoya]),
    );
    const nagoyaRows = fixture.sqlite
      .prepare(
        `SELECT r.quantity, l.concert_id AS concertId
      FROM merch_requests r JOIN merch_lists l ON l.id = r.merch_list_id
      WHERE r.merch_item_id = ? AND r.requested_by = ? AND l.concert_id = ?`,
      )
      .all(ids.tourShirt, ids.userB, ids.nagoya) as {
      quantity: number;
      concertId: string;
    }[];
    expect(nagoyaRows).toEqual([{ quantity: 5, concertId: ids.nagoya }]);

    await deleteMerchRequest(
      options(fixture),
      auth("b"),
      ids.group,
      ids.osaka,
      ids.tourShirt,
    );
    const remainingRows = fixture.sqlite
      .prepare(
        `SELECT r.requested_by AS requestedBy, r.quantity, l.concert_id AS concertId
      FROM merch_requests r JOIN merch_lists l ON l.id = r.merch_list_id
      WHERE r.merch_item_id = ? ORDER BY r.requested_by, l.concert_id`,
      )
      .all(ids.tourShirt) as {
      requestedBy: string;
      quantity: number;
      concertId: string;
    }[];
    expect(remainingRows).toEqual([
      { requestedBy: ids.userB, quantity: 5, concertId: ids.nagoya },
      { requestedBy: ids.userC, quantity: 1, concertId: ids.osaka },
    ]);
    expect(
      fixture.sqlite
        .prepare(
          `SELECT purchase_status AS purchaseStatus FROM merch_buyers
      WHERE merch_list_id = ? AND merch_item_id = ?`,
        )
        .get(list.id, ids.tourShirt),
    ).toEqual({ purchaseStatus: "bought" });
  });

  it("ME-04 rejects items that cannot be on the concert list without creating rows", async () => {
    const missingItem = "00000000-0000-7000-8000-000000000099";
    for (const itemId of [
      ids.nagoyaTowel,
      ids.isolatedTourItem,
      ids.otherGroupItem,
      missingItem,
    ]) {
      await expect(
        put(fixture, "b", ids.osaka, itemId, 1),
      ).rejects.toMatchObject({ code: "not_found" });
    }
    expect(count(fixture, "merch_lists")).toBe(0);
    expect(count(fixture, "merch_requests")).toBe(0);
  });

  it("MB-03 accepts only integer quantities from 1 through 99 and uses DELETE for zero", async () => {
    for (const quantity of [0, 100, 1.5]) {
      await expect(
        put(fixture, "b", ids.osaka, ids.tourShirt, quantity),
      ).rejects.toMatchObject({
        code: "invalid_input",
      });
    }
    await expect(
      putMerchRequest(
        options(fixture),
        auth("b"),
        ids.group,
        ids.osaka,
        ids.tourShirt,
        { quantity: 1, requestedBy: ids.userC },
      ),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(count(fixture, "merch_requests")).toBe(0);
    expect(count(fixture, "merch_lists")).toBe(0);

    await expect(
      put(fixture, "b", ids.osaka, ids.tourShirt, 1),
    ).resolves.toEqual({
      itemId: ids.tourShirt,
      quantity: 1,
    });
    await expect(
      put(fixture, "b", ids.osaka, ids.tourShirt, 99),
    ).resolves.toEqual({
      itemId: ids.tourShirt,
      quantity: 99,
    });
    expect(requestRows(fixture)).toHaveLength(1);
    expect(requestRows(fixture)[0]).toMatchObject({ quantity: 99 });

    await deleteMerchRequest(
      options(fixture),
      auth("b"),
      ids.group,
      ids.osaka,
      ids.tourShirt,
    );
    expect(count(fixture, "merch_requests")).toBe(0);
    await expect(
      deleteMerchRequest(
        options(fixture),
        auth("b"),
        ids.group,
        ids.osaka,
        ids.tourShirt,
      ),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("rechecks active membership inside the write batch", async () => {
    const originalBatch = fixture.db.batch.bind(fixture.db);
    fixture.db.batch = async <T>(statements: GroupStatement[]) => {
      fixture.sqlite
        .prepare(
          "DELETE FROM groups_members WHERE group_id = ? AND user_id = ?",
        )
        .run(ids.group, ids.userB);
      return originalBatch<T>(statements);
    };
    try {
      await expect(
        put(fixture, "b", ids.osaka, ids.tourShirt, 2),
      ).rejects.toMatchObject({ code: "not_found" });
    } finally {
      fixture.db.batch = originalBatch;
    }
    expect(count(fixture, "merch_lists")).toBe(0);
    expect(count(fixture, "merch_requests")).toBe(0);
  });

  it("MF-01 maps an item deleted between the read and write batch to not_found and rolls back the list", async () => {
    const originalBatch = fixture.db.batch.bind(fixture.db);
    fixture.db.batch = async <T>(statements: GroupStatement[]) => {
      fixture.sqlite
        .prepare("DELETE FROM merch_items WHERE id = ?")
        .run(ids.tourShirt);
      return originalBatch<T>(statements);
    };
    try {
      await expect(
        put(fixture, "b", ids.osaka, ids.tourShirt, 2),
      ).rejects.toMatchObject({ code: "not_found" });
    } finally {
      fixture.db.batch = originalBatch;
    }
    expect(count(fixture, "merch_lists")).toBe(0);
    expect(count(fixture, "merch_requests")).toBe(0);
  });

  it("MF-01 maps a foreign-key rejection for a deleted item to not_found", async () => {
    const originalBatch = fixture.db.batch.bind(fixture.db);
    fixture.db.batch = async <T>(): Promise<{ results: T[] }[]> => {
      fixture.sqlite
        .prepare("DELETE FROM merch_items WHERE id = ?")
        .run(ids.tourShirt);
      throw new Error("FOREIGN KEY constraint failed");
    };
    try {
      await expect(
        put(fixture, "b", ids.osaka, ids.tourShirt, 2),
      ).rejects.toMatchObject({ code: "not_found" });
    } finally {
      fixture.db.batch = originalBatch;
    }
    expect(count(fixture, "merch_lists")).toBe(0);
    expect(count(fixture, "merch_requests")).toBe(0);
  });

  it("MF-01 never leaves requests or buyers for a deleted item while keeping other items writable", async () => {
    type Operation =
      | {
          type: "put";
          user: "b" | "c";
          quantity: number;
        }
      | {
          type: "delete";
          user: "b" | "c";
        };
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.oneof(
            fc.record({
              type: fc.constant("put" as const),
              user: fc.constantFrom("b" as const, "c" as const),
              quantity: fc.integer({ min: 1, max: 99 }),
            }),
            fc.record({
              type: fc.constant("delete" as const),
              user: fc.constantFrom("b" as const, "c" as const),
            }),
          ),
          { minLength: 2, maxLength: 10 },
        ),
        fc.integer({ min: 0, max: 9 }),
        async (operations, rawDeleteAt) => {
          const propertyFixture = createFixture();
          try {
            insertMerchList(propertyFixture.sqlite, {
              id: ids.list,
              groupId: ids.group,
              concertId: ids.osaka,
            });
            insertMerchBuyer(propertyFixture.sqlite, {
              merchListId: ids.list,
              merchItemId: ids.tourShirt,
              userId: ids.userA,
              purchaseStatus: "bought",
            });
            insertMerchItem(propertyFixture.sqlite, {
              id: ids.controlItem,
              groupId: ids.group,
              tourId: ids.tour,
              name: "ペンライト",
              price: 3000,
              position: 2,
            });
            insertMerchRequest(propertyFixture.sqlite, {
              id: "00000000-0000-7000-8000-000000000070",
              merchListId: ids.list,
              merchItemId: ids.controlItem,
              requestedBy: ids.userA,
              quantity: 1,
            });
            insertMerchBuyer(propertyFixture.sqlite, {
              merchListId: ids.list,
              merchItemId: ids.controlItem,
              userId: ids.userC,
            });

            const deleteAt = rawDeleteAt % operations.length;
            const model = new Map<string, number>();
            let itemDeleted = false;
            for (const [index, operation] of operations.entries()) {
              if (index === deleteAt) {
                propertyFixture.sqlite
                  .prepare("DELETE FROM merch_items WHERE id = ?")
                  .run(ids.tourShirt);
                itemDeleted = true;
              }
              const outcome =
                operation.type === "put"
                  ? await settled(
                      put(
                        propertyFixture,
                        operation.user,
                        ids.osaka,
                        ids.tourShirt,
                        operation.quantity,
                      ),
                    )
                  : await settled(
                      deleteMerchRequest(
                        options(propertyFixture),
                        auth(operation.user),
                        ids.group,
                        ids.osaka,
                        ids.tourShirt,
                      ),
                    );

              if (!itemDeleted) {
                if (operation.type === "put") {
                  expect(outcome.ok).toBe(true);
                  model.set(operation.user, operation.quantity);
                } else if (model.has(operation.user)) {
                  expect(outcome.ok).toBe(true);
                  model.delete(operation.user);
                } else {
                  expect(outcome.ok).toBe(false);
                  if (!outcome.ok)
                    expect(outcome.error).toMatchObject({ code: "not_found" });
                }
              } else {
                expect(outcome.ok).toBe(false);
                if (!outcome.ok)
                  expect(outcome.error).toMatchObject({ code: "not_found" });
              }

              if (itemDeleted) {
                expect(
                  count(
                    propertyFixture,
                    "merch_requests",
                    "merch_item_id = ?",
                    ids.tourShirt,
                  ),
                ).toBe(0);
                expect(
                  count(
                    propertyFixture,
                    "merch_buyers",
                    "merch_item_id = ?",
                    ids.tourShirt,
                  ),
                ).toBe(0);
              }
            }

            expect(itemDeleted).toBe(true);
            expect(
              count(
                propertyFixture,
                "merch_requests",
                "merch_item_id = ?",
                ids.tourShirt,
              ),
            ).toBe(0);
            expect(
              count(
                propertyFixture,
                "merch_buyers",
                "merch_item_id = ?",
                ids.tourShirt,
              ),
            ).toBe(0);
            expect(
              count(
                propertyFixture,
                "merch_requests",
                "merch_item_id = ?",
                ids.controlItem,
              ),
            ).toBe(1);
            expect(
              count(
                propertyFixture,
                "merch_buyers",
                "merch_item_id = ?",
                ids.controlItem,
              ),
            ).toBe(1);
            await expect(
              put(propertyFixture, "b", ids.osaka, ids.controlItem, 4),
            ).resolves.toEqual({
              itemId: ids.controlItem,
              quantity: 4,
            });
            expect(
              count(
                propertyFixture,
                "merch_requests",
                "merch_item_id = ?",
                ids.controlItem,
              ),
            ).toBe(2);
          } finally {
            propertyFixture.close();
          }
        },
      ),
      { numRuns: 14 },
    );
  });
});
