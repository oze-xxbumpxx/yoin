import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createCatalogFixture } from "./write-test-utils.ts";
import type { CatalogFixture } from "./write-test-utils.ts";
import type { GroupStatement } from "../../../src/contexts/group/index.ts";
import { countTicketApplicationsByConcert, ticketApplicationService } from "../../../src/contexts/ticket/index.ts";
import { catalogService } from "../../../src/contexts/catalog/index.ts";
import {
  insertMerchDraft,
  insertMerchItem,
  insertMerchList,
  insertMerchRequest,
  insertTour,
} from "../merch/write-test-utils.ts";

const { concertMerchDeletionStatements, countMerchByConcert } = await import("../../../src/contexts/merch/concert-counts.ts");

type BatchKind = "create" | "delete" | "other";
type ControlledBatch = { kind: BatchKind; release: () => void };

function controlBatches(fixture: CatalogFixture) {
  const entries: ControlledBatch[] = [];
  const originalBatch = fixture.db.batch.bind(fixture.db);
  let notifyTwo: () => void = () => undefined;
  const twoBatches = new Promise<void>((resolve) => { notifyTwo = resolve; });
  fixture.db.batch = async <T,>(statements: GroupStatement[]) => {
    const sql = statements.map((statement) => (statement as { sql?: string }).sql ?? "");
    const kind: BatchKind = sql.some((text) => text.includes("INSERT INTO ticket_ticket_applications")) ? "create" :
      sql.some((text) => text.includes("DELETE FROM catalog_concerts")) ? "delete" : "other";
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    entries.push({ kind, release });
    if (entries.length === 2) notifyTwo();
    await gate;
    return originalBatch<T>(statements);
  };
  return {
    twoBatches,
    release(kind: BatchKind) {
      const entry = entries.find((controlled) => controlled.kind === kind);
      if (entry === undefined) throw new Error(`${kind} batch missing`);
      entry.release();
    },
  };
}

async function settled<T>(promise: Promise<T>) {
  return promise.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
}

function merchCatalogService(fixture: CatalogFixture) {
  return catalogService({
    db: fixture.db,
    now: () => fixture.now,
    countTicketApplications: (groupId, concertId) => countTicketApplicationsByConcert(fixture.db, groupId, concertId),
    countMerchByConcert: (groupId, concertId) => countMerchByConcert(fixture.db, groupId, concertId),
    concertMerchDeletionStatements: (groupId, concertId) =>
      concertMerchDeletionStatements(fixture.db, groupId, concertId, () => fixture.now),
  });
}

function insertDraft(
  fixture: CatalogFixture,
  { id, owner, imageKey, createdBy }: {
    id: string;
    owner: { kind: "tour" | "concert"; id: string };
    imageKey: string | null;
    createdBy: "a" | "b" | "c";
  },
) {
  insertMerchDraft(fixture.sqlite, {
    id,
    groupId: fixture.groupId,
    createdBy: fixture.users[createdBy].user,
    payload: { name: "Property draft", price: null, owner, imageKey },
    createdAt: fixture.now,
  });
}

describe("AC-03 concert deletion properties", () => {
  it("never leaves an application after its concert disappears in either batch order", async () => {
    await fc.assert(fc.asyncProperty(
      fc.constantFrom("applied", "won"),
      fc.integer({ min: 1, max: 99 }),
      fc.boolean(),
      async (status, quantity, hasResultDeadline) => {
        for (const first of ["create", "delete"] as const) {
          const fixture = createCatalogFixture();
          try {
            const controller = controlBatches(fixture);
            const input = {
              id: fixture.id(),
              concertId: fixture.concertId,
              saleName: null,
              quantity,
              pickupMethod: "smart" as const,
              status,
              resultAnnouncedAt: hasResultDeadline ? "2027-01-05T12:00:00+09:00" : null,
              paymentDeadline: null,
              pickupStartsAt: null,
              seatOrEntryNumber: null,
            };
            const creation = settled(ticketApplicationService({ db: fixture.db, now: () => fixture.now })
              .createApplication(fixture.users.b.auth, fixture.groupId, input));
            const deletion = settled(fixture.service().deleteConcert(fixture.users.a.auth, fixture.groupId, fixture.concertId));
            await controller.twoBatches;
            controller.release(first);
            await Promise.resolve();
            controller.release(first === "create" ? "delete" : "create");
            const [created, deleted] = await Promise.all([creation, deletion]);
            const concerts = fixture.count("catalog_concerts", `id = '${fixture.concertId}'`);
            const applications = fixture.count("ticket_ticket_applications", `concert_id = '${fixture.concertId}'`);

            expect(!(concerts === 0 && applications > 0)).toBe(true);
            if (first === "create") {
              expect(created.ok).toBe(true);
              expect(deleted.ok).toBe(false);
              if (!deleted.ok) expect(deleted.error).toMatchObject({ code: "in_use" });
              expect(concerts).toBe(1);
              expect(applications).toBe(1);
            } else {
              expect(deleted.ok).toBe(true);
              expect(created.ok).toBe(false);
              if (!created.ok) {
                expect(created.error).toMatchObject({ code: "not_found" });
                expect(String((created.error as Error).message)).not.toContain("FOREIGN KEY");
              }
              expect(concerts).toBe(0);
              expect(applications).toBe(0);
            }
          } finally {
            fixture.close();
          }
        }
      },
    ), { numRuns: 8 });
  });

  it("keeps blocked concerts and makes repeated deletes return the same result", async () => {
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 0, max: 4 }),
      fc.boolean(),
      async (itemCount, hasApplication) => {
        const fixture = createCatalogFixture();
        try {
          fixture.insertSetlist(Array.from({ length: itemCount }, (_, index) => ({ title: `Song ${index + 1}` })));
          if (hasApplication) fixture.insertApplication();
          fixture.sqlite.prepare(`INSERT INTO catalog_concert_change_notices (concert_id, user_id, group_id, changed, changed_at)
            VALUES (?, ?, ?, 1, ?)`).run(fixture.concertId, fixture.users.b.user, fixture.groupId, fixture.now);
          const service = fixture.service();
          const tables = [
            "catalog_concerts", "catalog_setlists", "catalog_setlist_items", "catalog_concert_artists",
            "catalog_concert_change_notices", "ticket_ticket_applications",
          ];
          const snapshot = () => tables.map((table) => [table, fixture.count(table)]);
          const snapshotBefore = snapshot();
          const first = await settled(service.deleteConcert(fixture.users.a.auth, fixture.groupId, fixture.concertId));
          const snapshotAfterFirst = snapshot();
          const second = await settled(service.deleteConcert(fixture.users.a.auth, fixture.groupId, fixture.concertId));
          const snapshotAfterSecond = snapshot();
          const blocked = itemCount > 0 || hasApplication;

          if (blocked) {
            const blockers = {
              ticketApplications: hasApplication ? 1 : 0,
              setlistItems: itemCount,
              attendances: 0,
              merchItems: 0,
              merchLists: 0,
            };
            expect(first.ok).toBe(false);
            expect(second.ok).toBe(false);
            if (!first.ok) expect(first.error).toMatchObject({ code: "in_use", details: { blockers } });
            if (!second.ok) expect(second.error).toMatchObject({ code: "in_use", details: { blockers } });
            expect(snapshotAfterFirst).toEqual(snapshotBefore);
          } else {
            expect(first.ok).toBe(true);
            expect(second.ok).toBe(false);
            if (!second.ok) expect(second.error).toMatchObject({ code: "not_found" });
          }
          expect(snapshotAfterSecond).toEqual(snapshotAfterFirst);
        } finally {
          fixture.close();
        }
      },
    ), { numRuns: 10 });
  });

  it("keeps merch cleanup idempotent and rolls it back when deletion is blocked", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom("a" as const, "b" as const, "c" as const),
        fc.boolean(),
        fc.constantFrom("none" as const, "concertItem" as const, "nonEmptyList" as const),
        fc.integer({ min: 1, max: 2 }),
        async (creator, hasImage, blocker, attemptCount) => {
          const fixture = createCatalogFixture();
          try {
            const service = merchCatalogService(fixture);
            const tourId = fixture.id();
            insertTour(fixture.sqlite, { id: tourId, groupId: fixture.groupId, name: "Property tour" });
            if (blocker === "nonEmptyList") {
              fixture.sqlite.prepare("UPDATE catalog_concerts SET tour_id = ? WHERE id = ?").run(tourId, fixture.concertId);
            }
            const targetDraftId = fixture.id();
            const targetImageKey = hasImage ? `groups/g/drafts/${creator}/1/property-target/upload` : null;
            insertDraft(fixture, {
              id: targetDraftId,
              owner: { kind: "concert", id: fixture.concertId },
              imageKey: targetImageKey,
              createdBy: creator,
            });
            const otherConcertId = fixture.id();
            fixture.sqlite.prepare("INSERT INTO catalog_concerts (id, group_id, venue_id, title, date) VALUES (?, ?, ?, 'Other Live', '2027-01-11')")
              .run(otherConcertId, fixture.groupId, fixture.venueId);
            const otherConcertDraftId = fixture.id();
            insertDraft(fixture, {
              id: otherConcertDraftId,
              owner: { kind: "concert", id: otherConcertId },
              imageKey: "groups/g/drafts/a/1/property-other-concert/upload",
              createdBy: "a",
            });
            const tourDraftId = fixture.id();
            insertDraft(fixture, {
              id: tourDraftId,
              owner: { kind: "tour", id: tourId },
              imageKey: "groups/g/drafts/b/1/property-tour/upload",
              createdBy: "b",
            });
            const listId = fixture.id();
            insertMerchList(fixture.sqlite, { id: listId, groupId: fixture.groupId, concertId: fixture.concertId });

            if (blocker === "concertItem") {
              insertMerchItem(fixture.sqlite, {
                id: fixture.id(),
                groupId: fixture.groupId,
                concertId: fixture.concertId,
                name: "Blocked concert item",
                position: 1,
              });
            } else if (blocker === "nonEmptyList") {
              const tourItemId = fixture.id();
              insertMerchItem(fixture.sqlite, {
                id: tourItemId,
                groupId: fixture.groupId,
                tourId,
                name: "Blocked tour item",
                position: 1,
              });
              insertMerchRequest(fixture.sqlite, {
                id: fixture.id(),
                merchListId: listId,
                merchItemId: tourItemId,
                requestedBy: fixture.users.b.user,
                quantity: 1,
              });
            }

            const tables = [
              "catalog_concerts",
              "merch_drafts",
              "merch_object_deletions",
              "merch_lists",
              "merch_items",
              "merch_requests",
              "merch_buyers",
            ] as const;
            const snapshot = () => tables.map((table) => [
              table,
              fixture.sqlite.prepare(`SELECT * FROM ${table}`).all()
                .map((row) => JSON.stringify(row))
                .sort(),
            ]);
            const before = snapshot();

            const results = [];
            for (let attempt = 0; attempt < attemptCount; attempt += 1) {
              results.push(await settled(service.deleteConcert(fixture.users.a.auth, fixture.groupId, fixture.concertId)));
            }

            if (blocker === "none") {
              expect(results[0].ok).toBe(true);
              for (const result of results.slice(1)) {
                expect(result).toMatchObject({ ok: false, error: { code: "not_found" } });
              }
              for (let attempt = 0; attempt < attemptCount; attempt += 1) {
                await fixture.db.batch(
                  concertMerchDeletionStatements(fixture.db, fixture.groupId, fixture.concertId, () => fixture.now),
                );
              }
              expect(fixture.count("merch_drafts", `id = '${targetDraftId}'`)).toBe(0);
              expect(fixture.count("merch_lists", `id = '${listId}'`)).toBe(0);
              if (targetImageKey === null) {
                expect(fixture.count("merch_object_deletions", "1 = 1")).toBe(0);
              } else {
                expect(fixture.count("merch_object_deletions", `object_key = '${targetImageKey}'`)).toBe(1);
              }
              expect(fixture.count("merch_drafts", `id = '${otherConcertDraftId}'`)).toBe(1);
              expect(fixture.count("merch_drafts", `id = '${tourDraftId}'`)).toBe(1);
            } else {
              const expectedMerchBlockers = blocker === "concertItem"
                ? { merchItems: 1, merchLists: 0 }
                : { merchItems: 0, merchLists: 1 };
              for (const result of results) {
                expect(result).toMatchObject({
                  ok: false,
                  error: { code: "in_use", details: { blockers: expectedMerchBlockers } },
                });
              }
              expect(snapshot()).toEqual(before);
            }

            const duplicates = fixture.sqlite.prepare(`SELECT object_key, count(*) AS count
              FROM merch_object_deletions GROUP BY object_key HAVING count(*) > 1`).all();
            expect(duplicates).toEqual([]);
          } finally {
            fixture.close();
          }
        },
      ),
      { numRuns: 12 },
    );
  });

});
