import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { deleteMerchBuyer, putMerchBuyer } from "../../../src/contexts/merch/buyers.ts";
import { deleteMerchItem } from "../../../src/contexts/merch/items.ts";
import { deleteMerchRequest, putMerchRequest } from "../../../src/contexts/merch/requests.ts";
import { GroupError } from "../../../src/contexts/group/index.ts";
import type { GroupDatabase, GroupStatement } from "../../../src/contexts/group/index.ts";
import { createCatalogFixture } from "../catalog/write-test-utils.ts";
import { insertMerchItem, insertTour } from "./write-test-utils.ts";

function createFixture() {
  const catalog = createCatalogFixture();
  const tourId = catalog.id();
  insertTour(catalog.sqlite, { id: tourId, groupId: catalog.groupId, name: "Tour" });
  catalog.sqlite.prepare("UPDATE catalog_concerts SET tour_id = ? WHERE id = ?").run(tourId, catalog.concertId);
  const itemId = catalog.id();
  insertMerchItem(catalog.sqlite, {
    id: itemId,
    groupId: catalog.groupId,
    tourId,
    name: "Tシャツ",
    price: 5_000,
    position: 1,
  });
  return {
    catalog,
    tourId,
    itemId,
    close() {
      catalog.close();
    },
  };
}

function count(fixture: ReturnType<typeof createFixture>, table: "merch_requests" | "merch_buyers") {
  return Number(
    fixture.catalog.sqlite.prepare(`SELECT count(*) AS n FROM ${table} WHERE merch_item_id = ?`)
      .get(fixture.itemId)?.n,
  );
}

describe("merch item delete properties", () => {
  it("MF-01: 消えた品目に欲しい数と担当が残らず、消えていない品目の成功した書き込みは残る", async () => {
    const operation = fc.constantFrom(
      "request",
      "buyer",
      "deleteRequest",
      "deleteBuyer",
      "deleteItem",
      "requestRaceDelete",
      "buyerRaceDelete",
    );
    await fc.assert(
      fc.asyncProperty(fc.array(operation, { minLength: 1, maxLength: 12 }), async (operations) => {
        const fixture = createFixture();
        try {
          const options = { db: fixture.catalog.db, now: () => fixture.catalog.now };
          let itemDeleted = false;
          let requestOpen = false;
          let buyerOpen = false;
          const call = async (action: () => Promise<unknown>) => {
            try {
              await action();
              return true;
            } catch (error) {
              if (error instanceof GroupError && error.code === "not_found") return false;
              throw error;
            }
          };
          const deletingBeforeBatchDb: GroupDatabase = {
            prepare: (sql) => fixture.catalog.db.prepare(sql),
            async batch<T>(statements: GroupStatement[]) {
              if (!itemDeleted) {
                try {
                  await deleteMerchItem(options, "auth-b", fixture.catalog.groupId, fixture.itemId);
                } catch (error) {
                  throw new Error("raced delete setup failed", { cause: error });
                }
                itemDeleted = true;
                requestOpen = false;
                buyerOpen = false;
              }
              return fixture.catalog.db.batch<T>(statements);
            },
          };

          for (const next of operations) {
            if (next === "request") {
              const ok = await call(() => putMerchRequest(
                options,
                "auth-b",
                fixture.catalog.groupId,
                fixture.catalog.concertId,
                fixture.itemId,
                { quantity: 2 },
              ));
              expect(ok).toBe(!itemDeleted);
              if (ok) requestOpen = true;
            } else if (next === "buyer") {
              const ok = await call(() => putMerchBuyer(
                options,
                "auth-b",
                fixture.catalog.groupId,
                fixture.catalog.concertId,
                fixture.itemId,
                { userId: fixture.catalog.users.a.user },
              ));
              expect(ok).toBe(!itemDeleted);
              if (ok) buyerOpen = true;
            } else if (next === "requestRaceDelete" || next === "buyerRaceDelete") {
              const raceOptions = { ...options, db: deletingBeforeBatchDb };
              const ok = await call(() => next === "requestRaceDelete"
                ? putMerchRequest(
                  raceOptions,
                  "auth-b",
                  fixture.catalog.groupId,
                  fixture.catalog.concertId,
                  fixture.itemId,
                  { quantity: 2 },
                )
                : putMerchBuyer(
                  raceOptions,
                  "auth-b",
                  fixture.catalog.groupId,
                  fixture.catalog.concertId,
                  fixture.itemId,
                  { userId: fixture.catalog.users.a.user },
                ));
              expect(ok).toBe(false);
              expect(itemDeleted).toBe(true);
              expect(count(fixture, "merch_requests")).toBe(0);
              expect(count(fixture, "merch_buyers")).toBe(0);
            } else if (next === "deleteRequest") {
              const ok = await call(() => deleteMerchRequest(
                options,
                "auth-b",
                fixture.catalog.groupId,
                fixture.catalog.concertId,
                fixture.itemId,
              ));
              if (ok) requestOpen = false;
            } else if (next === "deleteBuyer") {
              const ok = await call(() => deleteMerchBuyer(
                options,
                "auth-b",
                fixture.catalog.groupId,
                fixture.catalog.concertId,
                fixture.itemId,
              ));
              if (ok) buyerOpen = false;
            } else {
              const ok = await call(() => deleteMerchItem(
                options,
                "auth-b",
                fixture.catalog.groupId,
                fixture.itemId,
              ));
              expect(ok).toBe(!itemDeleted);
              if (ok) {
                itemDeleted = true;
                requestOpen = false;
                buyerOpen = false;
              }
            }
          }

          const requestCount = count(fixture, "merch_requests");
          const buyerCount = count(fixture, "merch_buyers");
          if (itemDeleted) {
            expect(requestCount).toBe(0);
            expect(buyerCount).toBe(0);
          } else {
            expect(requestCount > 0).toBe(requestOpen);
            expect(buyerCount > 0).toBe(buyerOpen);
          }
        } finally {
          fixture.close();
        }
      }),
      { numRuns: 25 },
    );
  });
});
