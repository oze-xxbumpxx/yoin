import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createCatalogFixture } from "./write-test-utils.ts";
import type { CatalogFixture } from "./write-test-utils.ts";
import type { GroupStatement } from "../../../src/contexts/group/index.ts";

let fixture: CatalogFixture;

beforeEach(() => {
  fixture = createCatalogFixture();
});

afterEach(() => {
  fixture.close();
});

describe("clearChangeNotice", () => {
  it("uses membership and concert guards in the write batch even when no notice row exists", async () => {
    const originalBatch = fixture.db.batch.bind(fixture.db);
    let batchSql: string[] = [];
    fixture.db.batch = async <T,>(statements: GroupStatement[]) => {
      batchSql = statements.map((statement) => (statement as { sql?: string }).sql ?? "");
      return originalBatch<T>(statements);
    };

    await fixture.service().clearChangeNotice(
      fixture.users.b.auth, fixture.groupId, fixture.concertId, new Date(fixture.now).toISOString(),
    );

    expect(batchSql).toHaveLength(3);
    expect(batchSql[0]).toContain("INSERT INTO write_guards");
    expect(batchSql[0]).toContain("groups_members");
    expect(batchSql[1]).toContain("FROM catalog_concerts");
    expect(batchSql[2]).toContain("DELETE FROM catalog_concert_change_notices");
  });

  it("maps a concert that disappears before the write batch to not_found", async () => {
    const service = fixture.service();
    const originalBatch = fixture.db.batch.bind(fixture.db);
    fixture.db.batch = async <T,>(): Promise<{ results: T[] }[]> => {
      fixture.sqlite.prepare("DELETE FROM catalog_concert_artists WHERE concert_id = ?").run(fixture.concertId);
      fixture.sqlite.prepare("DELETE FROM catalog_concerts WHERE id = ?").run(fixture.concertId);
      throw new Error("CHECK constraint failed: write_guard");
    };
    try {
      await expect(service.clearChangeNotice(fixture.users.b.auth, fixture.groupId, fixture.concertId, new Date(fixture.now).toISOString()))
        .rejects.toMatchObject({ code: "not_found" });
    } finally {
      fixture.db.batch = originalBatch;
    }
  });
});

describe("change notice cleanup functions", () => {
  it("deletes only the requested user and group rows", async () => {
    const service = fixture.service();
    const otherConcert = fixture.id();
    fixture.sqlite.prepare(`INSERT INTO catalog_concerts (id, group_id, venue_id, title, date)
      VALUES (?, ?, ?, 'Other concert', '2027-01-10')`).run(otherConcert, fixture.otherGroupId, fixture.otherVenueId);
    const insertNotice = fixture.sqlite.prepare(`INSERT INTO catalog_concert_change_notices
      (concert_id, user_id, group_id, changed, changed_at) VALUES (?, ?, ?, 1, ?)`);
    insertNotice.run(fixture.concertId, fixture.users.b.user, fixture.groupId, fixture.now);
    insertNotice.run(fixture.concertId, fixture.users.a.user, fixture.groupId, fixture.now);
    insertNotice.run(otherConcert, fixture.users.b.user, fixture.otherGroupId, fixture.now);

    await service.deleteChangeNoticesForUser(fixture.groupId, fixture.users.b.user);
    expect(fixture.count("catalog_concert_change_notices",
      `concert_id = '${fixture.concertId}' AND user_id = '${fixture.users.b.user}'`)).toBe(0);
    expect(fixture.count("catalog_concert_change_notices",
      `concert_id = '${fixture.concertId}' AND user_id = '${fixture.users.a.user}'`)).toBe(1);
    expect(fixture.count("catalog_concert_change_notices",
      `concert_id = '${otherConcert}' AND user_id = '${fixture.users.b.user}'`)).toBe(1);

    await service.deleteChangeNoticesForGroup(fixture.groupId);
    expect(fixture.count("catalog_concert_change_notices", `group_id = '${fixture.groupId}'`)).toBe(0);
    expect(fixture.count("catalog_concert_change_notices",
      `concert_id = '${otherConcert}' AND user_id = '${fixture.users.b.user}'`)).toBe(1);
  });
});
