import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createCatalogFixture } from "./write-test-utils.ts";

type NoticeOperation = "date" | "time" | "venue" | "title";
type NoticeRow = { userId: string; changed: number; changedAt: number };

function rows(fixture: ReturnType<typeof createCatalogFixture>): NoticeRow[] {
  return fixture.sqlite.prepare(`SELECT user_id AS userId, changed, changed_at AS changedAt
    FROM catalog_concert_change_notices WHERE concert_id = ? ORDER BY user_id`).all(fixture.concertId) as NoticeRow[];
}

describe("AC-04 change notice properties", () => {
  it("shows accumulated bits only to current other members and clears only the viewer's row", async () => {
    await fc.assert(fc.asyncProperty(
      fc.constantFrom("a", "b"),
      fc.constantFrom<NoticeOperation>("date", "time", "venue"),
      fc.array(fc.constantFrom<NoticeOperation>("date", "time", "venue", "title"), { maxLength: 4 }),
      async (updater, firstOperation, restOperations) => {
        const fixture = createCatalogFixture();
        try {
          fixture.addMember("c");
          const service = fixture.service();
          const operations = [firstOperation, ...restOperations];
          const current = { date: "2027-01-10", startsAt: "18:00", venueId: fixture.venueId, title: "Spring Live" };
          let expectedBits = 0;
          let lastPatch: Record<string, unknown> = {};
          for (const [index, operation] of operations.entries()) {
            if (operation === "date") {
              current.date = current.date === "2027-01-11" ? "2027-01-12" : "2027-01-11";
              lastPatch = { date: current.date };
              expectedBits |= 1;
            } else if (operation === "time") {
              current.startsAt = current.startsAt === "19:00" ? "20:00" : "19:00";
              lastPatch = { startsAt: current.startsAt };
              expectedBits |= 2;
            } else if (operation === "venue") {
              current.venueId = current.venueId === fixture.venueId ? fixture.secondVenueId : fixture.venueId;
              lastPatch = { venueId: current.venueId };
              expectedBits |= 4;
            } else {
              current.title = `Changed Live ${index}`;
              lastPatch = { title: current.title };
            }
            await service.updateConcert(fixture.users[updater].auth, fixture.groupId, fixture.concertId, lastPatch);
          }

          const otherUsers = (["a", "b", "c"] as const).filter((user) => user !== updater);
          const expectedUserIds = otherUsers.map((user) => fixture.users[user].user).sort();
          const noticeRows = rows(fixture);
          expect(noticeRows.map((row) => row.userId)).toEqual(expectedUserIds);
          expect(noticeRows.every((row) => row.changed === expectedBits)).toBe(true);
          expect(fixture.count("catalog_concert_change_notices", `user_id = '${fixture.users[updater].user}'`)).toBe(0);

          const expectedChanges = [
            ...(expectedBits & 1 ? ["date"] : []),
            ...(expectedBits & 2 ? ["time"] : []),
            ...(expectedBits & 4 ? ["venue"] : []),
          ];
          const otherDetail = await service.readConcert(fixture.users[otherUsers[0]].auth, fixture.groupId, fixture.concertId);
          expect(otherDetail.changed).toEqual(expectedChanges);

          fixture.addMember("d", fixture.groupId, fixture.now + 1);
          expect(fixture.count("catalog_concert_change_notices", `user_id = '${fixture.users.d.user}'`)).toBe(0);
          const lateList = await service.listConcerts(fixture.users.d.auth, fixture.groupId, { when: "upcoming" });
          expect(lateList[0]).toMatchObject({ changed: null });

          const target = noticeRows[0];
          const targetUser = otherUsers.find((user) => fixture.users[user].user === target.userId);
          if (targetUser === undefined) throw new Error("notice target user missing");
          const seenAt = new Date(target.changedAt).toISOString();
          await service.clearChangeNotice(fixture.users[targetUser].auth, fixture.groupId, fixture.concertId, seenAt);
          const afterClear = rows(fixture);
          expect(afterClear.map((row) => row.userId)).toEqual(expectedUserIds.slice(1));
          expect(afterClear.every((row) => row.changed === expectedBits)).toBe(true);
          const afterRepeatSnapshot = rows(fixture);
          await service.clearChangeNotice(fixture.users[targetUser].auth, fixture.groupId, fixture.concertId, seenAt);
          expect(rows(fixture)).toEqual(afterRepeatSnapshot);

          const beforeSameValue = rows(fixture);
          await service.updateConcert(fixture.users[updater].auth, fixture.groupId, fixture.concertId, lastPatch);
          await service.updateConcert(fixture.users[updater].auth, fixture.groupId, fixture.concertId, { date: current.date });
          expect(rows(fixture)).toEqual(beforeSameValue);
        } finally {
          fixture.close();
        }
      },
    ), { numRuns: 12 });
  });
});
