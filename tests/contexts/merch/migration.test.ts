import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { readConcertGroupAndTour, readTourGroup } from "../../../src/contexts/catalog/index.ts";
import type { GroupDatabase, GroupStatement } from "../../../src/contexts/group/index.ts";
import {
  merchDraftObjectKey,
  merchGroupObjectsPrefix,
  merchImageObjectCountSql,
  merchItemObjectKey,
  merchR2UsageMonth,
  merchUploadObjectKey,
} from "../../../src/contexts/merch/index.ts";
import {
  insertConcert,
  insertGroup,
  insertMember,
  insertMerchBuyer,
  insertMerchDraft,
  insertMerchImageConfirmation,
  insertMerchItem,
  insertMerchList,
  insertMerchObjectDeletion,
  insertMerchPrefixSweep,
  insertMerchR2Usage,
  insertMerchRequest,
  insertMerchUploadGrant,
  insertTour,
  insertUser,
  insertVenue,
} from "./write-test-utils.ts";

const migrationDirectory = "db/migrations";
const files = readdirSync(migrationDirectory).filter((file) => file.endsWith(".sql")).sort();
const merchMigration = files.find((file) => readFileSync(join(migrationDirectory, file), "utf8").includes("merch_items"));
if (merchMigration === undefined) throw new Error("Merch migration missing");

function database(through?: string) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const file of files) {
    if (through !== undefined && file > through) break;
    sqlite.exec(readFileSync(join(migrationDirectory, file), "utf8"));
  }
  return sqlite;
}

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

function schemaRows(sqlite: DatabaseSync) {
  return sqlite.prepare(`SELECT type, name, tbl_name AS tableName, sql FROM sqlite_master
    WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name`).all();
}

function column(sqlite: DatabaseSync, table: string, name: string) {
  const row = sqlite.prepare(`PRAGMA table_info(${table})`).all()
    .find((columnRow) => String(columnRow.name) === name);
  if (row === undefined) throw new Error(`${table}.${name} missing`);
  return row;
}

function foreignKey(sqlite: DatabaseSync, table: string, from: string) {
  const row = sqlite.prepare(`PRAGMA foreign_key_list(${table})`).all()
    .find((keyRow) => String(keyRow.from) === from);
  if (row === undefined) throw new Error(`${table}.${from} foreign key missing`);
  return row;
}

function indexColumns(sqlite: DatabaseSync, name: string) {
  return sqlite.prepare(`PRAGMA index_info(${name})`).all()
    .sort((left, right) => Number(left.seqno) - Number(right.seqno))
    .map((row) => String(row.name));
}

function count(sqlite: DatabaseSync, table: string, where = "1 = 1", ...values: (string | number)[]) {
  return Number(sqlite.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${where}`).get(...values)?.n);
}

const ids = {
  userA: "00000000-0000-7000-8000-000000000001",
  userB: "00000000-0000-7000-8000-000000000002",
  group: "00000000-0000-7000-8000-000000000010",
  otherGroup: "00000000-0000-7000-8000-000000000011",
  venue: "00000000-0000-7000-8000-000000000020",
  otherVenue: "00000000-0000-7000-8000-000000000021",
  tour: "00000000-0000-7000-8000-000000000030",
  isolatedTour: "00000000-0000-7000-8000-000000000031",
  otherTour: "00000000-0000-7000-8000-000000000032",
  concert: "00000000-0000-7000-8000-000000000040",
  singleConcert: "00000000-0000-7000-8000-000000000041",
  otherConcert: "00000000-0000-7000-8000-000000000042",
};

function fixture(sqlite: DatabaseSync) {
  insertUser(sqlite, { id: ids.userA, authUserId: "auth-a", displayName: "Aya" });
  insertUser(sqlite, { id: ids.userB, authUserId: "auth-b", displayName: "Ben" });
  insertGroup(sqlite, { id: ids.group, name: "G", ownerUserId: ids.userA });
  insertGroup(sqlite, { id: ids.otherGroup, name: "J", ownerUserId: ids.userA });
  insertMember(sqlite, { groupId: ids.group, userId: ids.userA });
  insertMember(sqlite, { groupId: ids.group, userId: ids.userB, joinedAt: 1 });
  insertMember(sqlite, { groupId: ids.otherGroup, userId: ids.userA });
  insertVenue(sqlite, { id: ids.venue, groupId: ids.group, name: "Hall" });
  insertVenue(sqlite, { id: ids.otherVenue, groupId: ids.otherGroup, name: "Other hall" });
  insertTour(sqlite, { id: ids.tour, groupId: ids.group, name: "Tour" });
  insertTour(sqlite, { id: ids.isolatedTour, groupId: ids.group, name: "Isolated tour" });
  insertTour(sqlite, { id: ids.otherTour, groupId: ids.otherGroup, name: "Other tour" });
  insertConcert(sqlite, {
    id: ids.concert,
    groupId: ids.group,
    venueId: ids.venue,
    title: null,
    date: "2027-01-10",
    tourId: ids.tour,
  });
  insertConcert(sqlite, {
    id: ids.singleConcert,
    groupId: ids.group,
    venueId: ids.venue,
    title: "Single",
    date: "2027-01-11",
  });
  insertConcert(sqlite, {
    id: ids.otherConcert,
    groupId: ids.otherGroup,
    venueId: ids.otherVenue,
    title: null,
    date: "2027-01-12",
    tourId: ids.otherTour,
  });
  return ids;
}

function insertListAndItem(sqlite: DatabaseSync, itemId: string, listId: string) {
  insertMerchItem(sqlite, {
    id: itemId,
    groupId: ids.group,
    concertId: ids.singleConcert,
    name: "Towel",
    price: 1_000,
    position: 1,
  });
  insertMerchList(sqlite, { id: listId, groupId: ids.group, concertId: ids.singleConcert });
}

describe("MM merch migration", () => {
  it("MM-01 applies to an empty local database and to one migrated up to the previous migration", () => {
    const empty = database();
    const index = files.indexOf(merchMigration);
    const previous = files[index - 1];
    expect(previous).toBeDefined();
    const incremental = database(previous);
    expect(() => incremental.exec(readFileSync(join(migrationDirectory, merchMigration), "utf8"))).not.toThrow();
    for (const file of files.slice(index + 1)) {
      incremental.exec(readFileSync(join(migrationDirectory, file), "utf8"));
    }
    expect(schemaRows(incremental)).toEqual(schemaRows(empty));
    expect(() => incremental.exec(readFileSync(join(migrationDirectory, merchMigration), "utf8"))).toThrow();
    empty.close();
    incremental.close();
  });

  it("MM-02 creates the ten tables and the required restrictive foreign keys", () => {
    const sqlite = database();
    const tables = sqlite.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'
      AND name LIKE 'merch_%' ORDER BY name`).all().map((row) => String(row.name));
    expect(tables).toEqual([
      "merch_buyers",
      "merch_drafts",
      "merch_image_confirmations",
      "merch_items",
      "merch_lists",
      "merch_object_deletions",
      "merch_prefix_sweeps",
      "merch_r2_usage",
      "merch_requests",
      "merch_upload_grants",
    ]);

    expect(foreignKey(sqlite, "merch_items", "group_id")).toMatchObject({ table: "groups_groups", on_delete: "RESTRICT" });
    expect(foreignKey(sqlite, "merch_items", "tour_id")).toMatchObject({ table: "catalog_tours", on_delete: "RESTRICT" });
    expect(foreignKey(sqlite, "merch_items", "concert_id")).toMatchObject({ table: "catalog_concerts", on_delete: "RESTRICT" });
    expect(foreignKey(sqlite, "merch_lists", "group_id")).toMatchObject({ table: "groups_groups", on_delete: "RESTRICT" });
    expect(foreignKey(sqlite, "merch_lists", "concert_id")).toMatchObject({ table: "catalog_concerts", on_delete: "RESTRICT" });
    expect(foreignKey(sqlite, "merch_buyers", "merch_list_id")).toMatchObject({ table: "merch_lists", on_delete: "CASCADE" });
    expect(foreignKey(sqlite, "merch_buyers", "merch_item_id")).toMatchObject({ table: "merch_items", on_delete: "CASCADE" });
    expect(foreignKey(sqlite, "merch_buyers", "user_id")).toMatchObject({ table: "groups_users", on_delete: "RESTRICT" });
    expect(foreignKey(sqlite, "merch_requests", "merch_list_id")).toMatchObject({ table: "merch_lists", on_delete: "CASCADE" });
    expect(foreignKey(sqlite, "merch_requests", "merch_item_id")).toMatchObject({ table: "merch_items", on_delete: "CASCADE" });
    expect(foreignKey(sqlite, "merch_requests", "requested_by")).toMatchObject({ table: "groups_users", on_delete: "RESTRICT" });
    expect(foreignKey(sqlite, "merch_drafts", "group_id")).toMatchObject({ table: "groups_groups", on_delete: "RESTRICT" });
    expect(foreignKey(sqlite, "merch_drafts", "created_by")).toMatchObject({ table: "groups_users", on_delete: "RESTRICT" });

    expect(Number(column(sqlite, "merch_items", "price").notnull)).toBe(0);
    expect(Number(column(sqlite, "merch_items", "image_key").notnull)).toBe(0);
    expect(Number(column(sqlite, "merch_object_deletions", "attempts").notnull)).toBe(1);
    expect(Number(column(sqlite, "merch_object_deletions", "claim_token").notnull)).toBe(0);
    expect(Number(column(sqlite, "merch_object_deletions", "claim_expires_at").notnull)).toBe(0);
    expect(Number(column(sqlite, "merch_r2_usage", "class_a").notnull)).toBe(1);
    expect(Number(column(sqlite, "merch_r2_usage", "class_b").notnull)).toBe(1);
    sqlite.close();
  });

  it("MM-03 accepts exactly one item owner and rejects both owners and no owner", () => {
    const sqlite = database();
    fixture(sqlite);
    insertMerchItem(sqlite, {
      id: "00000000-0000-7000-8000-000000000101",
      groupId: ids.group,
      tourId: ids.tour,
      name: "Tour shirt",
      position: 1,
    });
    insertMerchItem(sqlite, {
      id: "00000000-0000-7000-8000-000000000102",
      groupId: ids.group,
      concertId: ids.singleConcert,
      name: "Concert towel",
      position: 1,
    });
    expect(() => insertMerchItem(sqlite, {
      id: "00000000-0000-7000-8000-000000000103",
      groupId: ids.group,
      tourId: ids.tour,
      concertId: ids.concert,
      name: "Both",
      position: 1,
    })).toThrow(/CHECK/u);
    expect(() => insertMerchItem(sqlite, {
      id: "00000000-0000-7000-8000-000000000104",
      groupId: ids.group,
      name: "Neither",
      position: 1,
    })).toThrow(/CHECK/u);
    sqlite.close();
  });

  it("MM-04 rejects a second list, duplicate request and duplicate buyer", () => {
    const sqlite = database();
    fixture(sqlite);
    const itemId = "00000000-0000-7000-8000-000000000111";
    const listId = "00000000-0000-7000-8000-000000000112";
    insertListAndItem(sqlite, itemId, listId);
    expect(() => insertMerchList(sqlite, {
      id: "00000000-0000-7000-8000-000000000113",
      groupId: ids.group,
      concertId: ids.singleConcert,
    })).toThrow(/UNIQUE/u);

    insertMerchRequest(sqlite, {
      id: "00000000-0000-7000-8000-000000000114",
      merchListId: listId,
      merchItemId: itemId,
      requestedBy: ids.userA,
      quantity: 1,
    });
    expect(() => insertMerchRequest(sqlite, {
      id: "00000000-0000-7000-8000-000000000115",
      merchListId: listId,
      merchItemId: itemId,
      requestedBy: ids.userA,
      quantity: 2,
    })).toThrow(/UNIQUE/u);

    insertMerchBuyer(sqlite, { merchListId: listId, merchItemId: itemId, userId: ids.userA });
    expect(() => insertMerchBuyer(sqlite, { merchListId: listId, merchItemId: itemId, userId: ids.userB }))
      .toThrow(/UNIQUE/u);
    sqlite.close();
  });

  it("MM-05 restricts deletion of concerts and tours that have merch rows", () => {
    const sqlite = database();
    fixture(sqlite);
    insertMerchItem(sqlite, {
      id: "00000000-0000-7000-8000-000000000121",
      groupId: ids.group,
      concertId: ids.singleConcert,
      name: "Concert towel",
      position: 1,
    });
    expect(() => sqlite.prepare("DELETE FROM catalog_concerts WHERE id = ?").run(ids.singleConcert)).toThrow(/FOREIGN KEY/u);

    sqlite.prepare("DELETE FROM merch_items WHERE id = ?").run("00000000-0000-7000-8000-000000000121");
    insertMerchList(sqlite, {
      id: "00000000-0000-7000-8000-000000000122",
      groupId: ids.group,
      concertId: ids.singleConcert,
    });
    expect(() => sqlite.prepare("DELETE FROM catalog_concerts WHERE id = ?").run(ids.singleConcert)).toThrow(/FOREIGN KEY/u);

    insertMerchItem(sqlite, {
      id: "00000000-0000-7000-8000-000000000123",
      groupId: ids.group,
      tourId: ids.isolatedTour,
      name: "Tour shirt",
      position: 1,
    });
    expect(() => sqlite.prepare("DELETE FROM catalog_tours WHERE id = ?").run(ids.isolatedTour)).toThrow(/FOREIGN KEY/u);
    sqlite.close();
  });

  it("MM-06 cascades requests and buyers from items and lists while keeping other rows", () => {
    const sqlite = database();
    fixture(sqlite);
    const firstItem = "00000000-0000-7000-8000-000000000131";
    const secondItem = "00000000-0000-7000-8000-000000000132";
    const listId = "00000000-0000-7000-8000-000000000133";
    insertListAndItem(sqlite, firstItem, listId);
    insertMerchItem(sqlite, {
      id: secondItem,
      groupId: ids.group,
      concertId: ids.singleConcert,
      name: "Light stick",
      position: 2,
    });
    for (const [index, itemId] of [firstItem, secondItem].entries()) {
      insertMerchRequest(sqlite, {
        id: `00000000-0000-7000-8000-00000000013${index + 4}`,
        merchListId: listId,
        merchItemId: itemId,
        requestedBy: ids.userA,
        quantity: 1,
      });
      insertMerchBuyer(sqlite, { merchListId: listId, merchItemId: itemId, userId: ids.userB });
    }

    sqlite.prepare("DELETE FROM merch_items WHERE id = ?").run(firstItem);
    expect(count(sqlite, "merch_requests", "merch_item_id = ?", firstItem)).toBe(0);
    expect(count(sqlite, "merch_buyers", "merch_item_id = ?", firstItem)).toBe(0);
    expect(count(sqlite, "merch_requests", "merch_item_id = ?", secondItem)).toBe(1);
    expect(count(sqlite, "merch_buyers", "merch_item_id = ?", secondItem)).toBe(1);

    sqlite.prepare("DELETE FROM merch_lists WHERE id = ?").run(listId);
    expect(count(sqlite, "merch_requests")).toBe(0);
    expect(count(sqlite, "merch_buyers")).toBe(0);
    expect(count(sqlite, "merch_items", "id = ?", secondItem)).toBe(1);
    sqlite.close();
  });

  it("MM-07 enforces quantity, purchase status and attempts checks while allowing null price and image", () => {
    const sqlite = database();
    fixture(sqlite);
    const itemId = "00000000-0000-7000-8000-000000000141";
    const listId = "00000000-0000-7000-8000-000000000142";
    insertListAndItem(sqlite, itemId, listId);
    expect(column(sqlite, "merch_items", "price").notnull).toBe(0);
    expect(column(sqlite, "merch_items", "image_key").notnull).toBe(0);

    for (const [index, quantity] of [0, 100].entries()) {
      expect(() => insertMerchRequest(sqlite, {
        id: `00000000-0000-7000-8000-00000000014${index + 3}`,
        merchListId: listId,
        merchItemId: itemId,
        requestedBy: ids.userA,
        quantity,
      })).toThrow(/CHECK/u);
    }
    expect(() => sqlite.prepare(`INSERT INTO merch_buyers (merch_list_id, merch_item_id, user_id, purchase_status)
      VALUES (?, ?, ?, 'reserved')`).run(listId, itemId, ids.userA)).toThrow(/CHECK/u);
    expect(() => insertMerchObjectDeletion(sqlite, {
      objectKey: "groups/group/items/item/image",
      requestedAt: 0,
      attempts: -1,
    })).toThrow(/CHECK/u);
    insertMerchObjectDeletion(sqlite, { objectKey: "groups/group/items/item/image", requestedAt: 0, attempts: 0 });
    sqlite.close();
  });

  it("MM-08 creates the indexes required by the design", () => {
    const sqlite = database();
    const expected = [
      ["merch_items", "merch_items_tour_id", ["tour_id"]],
      ["merch_items", "merch_items_concert_id", ["concert_id"]],
      ["merch_requests", "merch_requests_requested_by", ["requested_by"]],
      ["merch_buyers", "merch_buyers_user_id", ["user_id"]],
      ["merch_upload_grants", "merch_upload_grants_expires_at", ["expires_at"]],
      ["merch_image_confirmations", "merch_image_confirmations_started_at", ["started_at"]],
    ] as const;
    for (const [table, name, columns] of expected) {
      const indexes = sqlite.prepare(`PRAGMA index_list(${table})`).all().map((row) => String(row.name));
      expect(indexes).toContain(name);
      expect(indexColumns(sqlite, name)).toEqual(columns);
    }
    sqlite.close();
  });

  it("returns concert and tour placement only for rows in the requested group", async () => {
    const sqlite = database();
    fixture(sqlite);
    const db = sqliteDatabase(sqlite);
    await expect(readConcertGroupAndTour(db, ids.group, ids.concert)).resolves.toEqual({
      groupId: ids.group,
      tourId: ids.tour,
    });
    await expect(readConcertGroupAndTour(db, ids.group, ids.singleConcert)).resolves.toEqual({
      groupId: ids.group,
      tourId: null,
    });
    await expect(readConcertGroupAndTour(db, ids.otherGroup, ids.concert)).resolves.toBeNull();
    await expect(readConcertGroupAndTour(db, ids.group, ids.otherConcert)).resolves.toBeNull();
    await expect(readTourGroup(db, ids.group, ids.tour)).resolves.toEqual({ groupId: ids.group });
    await expect(readTourGroup(db, ids.otherGroup, ids.tour)).resolves.toBeNull();
    await expect(readTourGroup(db, ids.group, ids.otherTour)).resolves.toBeNull();
    sqlite.close();
  });

  it("counts every image-bearing row for the R2 object limit", () => {
    const sqlite = database();
    fixture(sqlite);
    insertMerchItem(sqlite, {
      id: "00000000-0000-7000-8000-000000000151",
      groupId: ids.group,
      concertId: ids.singleConcert,
      name: "With image",
      imageKey: "groups/group/items/item/image",
      position: 1,
    });
    insertMerchItem(sqlite, {
      id: "00000000-0000-7000-8000-000000000152",
      groupId: ids.group,
      concertId: ids.singleConcert,
      name: "Without image",
      position: 2,
    });
    insertMerchDraft(sqlite, {
      id: "00000000-0000-7000-8000-000000000153",
      groupId: ids.group,
      createdBy: ids.userA,
      payload: {
        name: "Draft",
        price: null,
        owner: { kind: "concert", id: ids.singleConcert },
        imageKey: "groups/group/drafts/user/0/draft/image",
      },
    });
    insertMerchDraft(sqlite, {
      id: "00000000-0000-7000-8000-000000000154",
      groupId: ids.group,
      createdBy: ids.userA,
      payload: {
        name: "No image draft",
        price: null,
        owner: { kind: "concert", id: ids.singleConcert },
        imageKey: null,
      },
    });
    insertMerchUploadGrant(sqlite, { objectKey: "uploads/group/user/upload" });
    insertMerchImageConfirmation(sqlite, {
      objectKey: "groups/group/items/item/copy",
      groupId: ids.group,
      userId: ids.userA,
    });
    insertMerchObjectDeletion(sqlite, { objectKey: "groups/group/items/item/old" });
    insertMerchR2Usage(sqlite, { month: "2027-01", classA: 1, classB: 2 });
    insertMerchPrefixSweep(sqlite, { prefix: "groups/group/", sweepAt: 1 });
    expect(sqlite.prepare(merchImageObjectCountSql).get()).toMatchObject({ objectCount: 5 });
    expect(count(sqlite, "merch_r2_usage")).toBe(1);
    expect(count(sqlite, "merch_prefix_sweeps")).toBe(1);
    sqlite.close();
  });

  it("builds the shared object keys and UTC usage month", () => {
    expect(merchUploadObjectKey("group", "user", "upload")).toBe("uploads/group/user/upload");
    expect(merchDraftObjectKey("group", "user", 123, "draft", "upload"))
      .toBe("groups/group/drafts/user/123/draft/upload");
    expect(merchItemObjectKey("group", "item", "upload")).toBe("groups/group/items/item/upload");
    expect(merchGroupObjectsPrefix("group")).toBe("groups/group/");
    expect(merchR2UsageMonth(Date.UTC(2027, 0, 1, 0, 0, 0))).toBe("2027-01");
    expect(merchR2UsageMonth(Date.UTC(2027, 11, 31, 23, 59, 59))).toBe("2027-12");
  });
});
