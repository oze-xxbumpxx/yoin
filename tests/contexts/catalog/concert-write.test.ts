import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createCatalogFixture, start } from "./write-test-utils.ts";
import type { CatalogFixture } from "./write-test-utils.ts";
import type { GroupStatement } from "../../../src/contexts/group/index.ts";
import { catalogService } from "../../../src/contexts/catalog/index.ts";
import { countTicketApplicationsByConcert } from "../../../src/contexts/ticket/index.ts";
import {
  insertMerchBuyer,
  insertMerchDraft,
  insertMerchItem,
  insertMerchList,
  insertMerchObjectDeletion,
  insertMerchRequest,
  insertTour,
} from "../merch/write-test-utils.ts";

const { concertMerchDeletionStatements, countMerchByConcert } = await import("../../../src/contexts/merch/concert-counts.ts");

let fixture: CatalogFixture;

beforeEach(() => {
  fixture = createCatalogFixture();
});

afterEach(() => {
  fixture.close();
});

function auth(user: "a" | "b" | "c") {
  return fixture.users[user].auth;
}

async function expectCode(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toMatchObject({ code });
}

function merchCatalogService(target: CatalogFixture) {
  return catalogService({
    db: target.db,
    now: () => target.now,
    countTicketApplications: (groupId, concertId) => countTicketApplicationsByConcert(target.db, groupId, concertId),
    countMerchByConcert: (groupId, concertId) => countMerchByConcert(target.db, groupId, concertId),
    concertMerchDeletionStatements: (groupId, concertId) =>
      concertMerchDeletionStatements(target.db, groupId, concertId, () => target.now),
  });
}

function attachTourToConcert(target: CatalogFixture) {
  const tourId = target.id();
  insertTour(target.sqlite, { id: tourId, groupId: target.groupId, name: "Spring Tour" });
  target.sqlite.prepare("UPDATE catalog_concerts SET tour_id = ? WHERE id = ?").run(tourId, target.concertId);
  return tourId;
}

function insertBareConcert(target: CatalogFixture, groupId: string, venueId: string, title: string) {
  const concertId = target.id();
  target.sqlite.prepare("INSERT INTO catalog_concerts (id, group_id, venue_id, title, date) VALUES (?, ?, ?, ?, '2027-01-11')")
    .run(concertId, groupId, venueId, title);
  return concertId;
}

function insertDraft(
  target: CatalogFixture,
  { id, owner, imageKey, createdBy }: {
    id: string;
    owner: { kind: "tour" | "concert"; id: string };
    imageKey: string | null;
    createdBy: "a" | "b" | "c";
  },
) {
  insertMerchDraft(target.sqlite, {
    id,
    groupId: target.groupId,
    createdBy: target.users[createdBy].user,
    payload: { name: "Draft item", price: null, owner, imageKey },
    createdAt: target.now,
  });
}

describe("updateConcert", () => {
  it("updates only sent fields, normalizes the URL and returns detail fields", async () => {
    const result = await fixture.service().updateConcert(auth("a"), fixture.groupId, fixture.concertId, {
      date: "2027-01-12",
      doorsOpenAt: null,
      officialUrl: "https://EXAMPLE.test/live",
    });

    expect(result).toMatchObject({
      id: fixture.concertId,
      title: "Spring Live",
      date: "2027-01-12",
      doorsOpenAt: null,
      startsAt: "18:00",
      officialUrl: "https://example.test/live",
      changed: null,
      changedAt: null,
      setlistCount: 0,
      blockers: { ticketApplications: 0, setlistItems: 0, attendances: 0, merchItems: 0, merchLists: 0 },
    });
    expect(result.artists.map((artist) => artist.id)).toEqual([fixture.artistId]);
    const row = fixture.sqlite.prepare(`SELECT date, doors_open_at AS doorsOpenAt, starts_at AS startsAt, official_url AS officialUrl, title
      FROM catalog_concerts WHERE id = ?`).get(fixture.concertId);
    expect(row).toMatchObject({
      date: "2027-01-12", doorsOpenAt: null, startsAt: "18:00", officialUrl: "https://example.test/live", title: "Spring Live",
    });
  });

  it("returns the unchanged concert for an empty patch without opening a write batch", async () => {
    const service = fixture.service();
    const originalBatch = fixture.db.batch.bind(fixture.db);
    let batches = 0;
    fixture.db.batch = async <T,>(statements: GroupStatement[]) => {
      batches += 1;
      return originalBatch<T>(statements);
    };

    const result = await service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, {});
    expect(result).toMatchObject({ id: fixture.concertId, date: "2027-01-10" });
    expect(batches).toBe(0);
  });

  it("rejects doors opening after the start and merges a partial time patch with the saved value", async () => {
    const service = fixture.service();
    for (const patch of [
      { doorsOpenAt: "19:00", startsAt: "18:00" },
      { doorsOpenAt: "18:30" },
      { startsAt: "17:00" },
    ]) {
      await expect(service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, patch))
        .rejects.toMatchObject({ code: "invalid_input", details: { errors: [{ path: "doorsOpenAt", code: "invalid" }] } });
    }
    expect(fixture.sqlite.prepare("SELECT doors_open_at AS doorsOpenAt, starts_at AS startsAt FROM catalog_concerts WHERE id = ?")
      .get(fixture.concertId)).toMatchObject({ doorsOpenAt: "17:30", startsAt: "18:00" });
  });

  it("rechecks time order inside the write batch when partial time updates overlap", async () => {
    const service = fixture.service();
    const originalBatch = fixture.db.batch.bind(fixture.db);
    let batchNumber = 0;
    let releaseFirst: () => void = () => undefined;
    let releaseSecond: () => void = () => undefined;
    let firstEntered: () => void = () => undefined;
    let secondEntered: () => void = () => undefined;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const secondGate = new Promise<void>((resolve) => { releaseSecond = resolve; });
    const firstEnteredPromise = new Promise<void>((resolve) => { firstEntered = resolve; });
    const secondEnteredPromise = new Promise<void>((resolve) => { secondEntered = resolve; });
    fixture.db.batch = async <T,>(statements: GroupStatement[]) => {
      batchNumber += 1;
      if (batchNumber === 1) {
        firstEntered();
        await firstGate;
        return originalBatch<T>(statements);
      }
      if (batchNumber === 2) {
        secondEntered();
        await secondGate;
      }
      return originalBatch<T>(statements);
    };

    const first = service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, { doorsOpenAt: "17:45" });
    try {
      await firstEnteredPromise;
      const second = service.updateConcert(auth("b"), fixture.groupId, fixture.concertId, { startsAt: "17:40" });
      await secondEnteredPromise;
      releaseFirst();
      await first;
      releaseSecond();
      await expect(second).rejects.toMatchObject({
        code: "invalid_input",
        details: { errors: [{ path: "doorsOpenAt", code: "invalid" }] },
      });
    } finally {
      releaseFirst();
      releaseSecond();
      fixture.db.batch = originalBatch;
    }
    expect(fixture.sqlite.prepare("SELECT doors_open_at AS doorsOpenAt, starts_at AS startsAt FROM catalog_concerts WHERE id = ?")
      .get(fixture.concertId)).toMatchObject({ doorsOpenAt: "17:45", startsAt: "18:00" });
  });

  it("allows the same time, missing sides and non-time changes to an already reversed concert", async () => {
    const service = fixture.service();
    const sameTime = await service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, {
      doorsOpenAt: "18:00", startsAt: "18:00",
    });
    expect(sameTime).toMatchObject({ doorsOpenAt: "18:00", startsAt: "18:00" });

    const emptyTimes = await service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, {
      doorsOpenAt: null, startsAt: null,
    });
    expect(emptyTimes).toMatchObject({ doorsOpenAt: null, startsAt: null });

    const oneSide = await service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, { doorsOpenAt: "17:30" });
    expect(oneSide).toMatchObject({ doorsOpenAt: "17:30", startsAt: null });
    await service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, { startsAt: "18:00" });

    fixture.sqlite.prepare("UPDATE catalog_concerts SET doors_open_at = '19:00', starts_at = '18:00' WHERE id = ?")
      .run(fixture.concertId);
    const renamed = await service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, { title: "Already Reversed Live" });
    expect(renamed).toMatchObject({ title: "Already Reversed Live", doorsOpenAt: "19:00", startsAt: "18:00" });
  });

  it("rejects null for required fields, duplicate artists and over twenty artists", async () => {
    const service = fixture.service();
    await expectCode(service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, { date: null }), "invalid_input");
    await expectCode(service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, { venueId: null }), "invalid_input");
    await expectCode(service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, { artists: null }), "invalid_input");
    await expect(service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, {
      artists: [{ artistId: fixture.artistId }, { artistId: fixture.artistId }],
    })).rejects.toMatchObject({ code: "invalid_input", details: { errors: [{ path: "artists", code: "duplicate" }] } });
    const artists = Array.from({ length: 21 }, (_, index) => ({ artistId: index === 0 ? fixture.artistId : fixture.id() }));
    await expect(service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, { artists }))
      .rejects.toMatchObject({ code: "invalid_input", details: { errors: [{ path: "artists", code: "too_big" }] } });
    expect(fixture.sqlite.prepare("SELECT date FROM catalog_concerts WHERE id = ?").get(fixture.concertId)).toMatchObject({ date: "2027-01-10" });
  });

  it("rejects missing and other-group venue and artist references as not_found", async () => {
    const service = fixture.service();
    await expectCode(service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, { venueId: fixture.id() }), "not_found");
    await expectCode(service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, { venueId: fixture.otherVenueId }), "not_found");
    await expectCode(service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, {
      artists: [{ artistId: fixture.otherArtistId }],
    }), "not_found");
    await expectCode(service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, {
      artists: [{ artistId: fixture.id() }],
    }), "not_found");
  });

  it("allows a null title only when the concert has a tour", async () => {
    const service = fixture.service();
    await expectCode(service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, { title: null }), "invalid_input");

    const tourId = fixture.id();
    fixture.sqlite.prepare("INSERT INTO catalog_tours (id, group_id, name) VALUES (?, ?, 'Spring Tour')").run(tourId, fixture.groupId);
    fixture.sqlite.prepare("UPDATE catalog_concerts SET tour_id = ? WHERE id = ?").run(tourId, fixture.concertId);
    const result = await service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, { title: null });
    expect(result.title).toBe("Spring Tour");
    expect(fixture.sqlite.prepare("SELECT title FROM catalog_concerts WHERE id = ?").get(fixture.concertId)).toMatchObject({ title: null });
  });

  it("maps update guard failures by rereading membership, group state and concert in order", async () => {
    const service = fixture.service();
    const originalBatch = fixture.db.batch.bind(fixture.db);
    let failure: "membership" | "group" | "concert" = "membership";
    fixture.db.batch = async <T,>(): Promise<{ results: T[] }[]> => {
      if (failure === "membership") {
        fixture.sqlite.prepare("DELETE FROM groups_members WHERE group_id = ? AND user_id = ?").run(fixture.groupId, fixture.users.a.user);
      } else if (failure === "group") {
        fixture.sqlite.prepare("UPDATE groups_groups SET status = 'disbanding' WHERE id = ?").run(fixture.groupId);
      } else {
        fixture.sqlite.prepare("DELETE FROM catalog_concert_artists WHERE concert_id = ?").run(fixture.concertId);
        fixture.sqlite.prepare("DELETE FROM catalog_concerts WHERE id = ?").run(fixture.concertId);
      }
      throw new Error("CHECK constraint failed: write_guard");
    };
    try {
      await expectCode(service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, { date: "2027-01-11" }), "not_found");

      fixture.sqlite.prepare("INSERT INTO groups_members (group_id, user_id, joined_at, status) VALUES (?, ?, ?, 'active')")
        .run(fixture.groupId, fixture.users.a.user, fixture.now);
      failure = "group";
      await expectCode(service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, { date: "2027-01-11" }), "group_closing");

      fixture.sqlite.prepare("UPDATE groups_groups SET status = 'active' WHERE id = ?").run(fixture.groupId);
      failure = "concert";
      await expectCode(service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, { date: "2027-01-11" }), "not_found");
    } finally {
      fixture.db.batch = originalBatch;
    }
  });

  it("maps a foreign-key rejection for a deleted reference to not_found", async () => {
    const service = fixture.service();
    const originalBatch = fixture.db.batch.bind(fixture.db);
    fixture.db.batch = async <T,>(): Promise<{ results: T[] }[]> => {
      fixture.sqlite.prepare("DELETE FROM catalog_venues WHERE id = ?").run(fixture.secondVenueId);
      throw new Error("FOREIGN KEY constraint failed");
    };
    try {
      await expectCode(service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, { venueId: fixture.secondVenueId }), "not_found");
    } finally {
      fixture.db.batch = originalBatch;
    }
  });

  it("rolls back artist replacement when a referenced artist disappears before the batch", async () => {
    const service = fixture.service();
    const originalBatch = fixture.db.batch.bind(fixture.db);
    fixture.db.batch = async <T,>(statements: GroupStatement[]) => {
      fixture.sqlite.prepare("DELETE FROM catalog_artists WHERE id = ?").run(fixture.secondArtistId);
      return originalBatch<T>(statements);
    };
    try {
      await expectCode(service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, {
        artists: [{ artistId: fixture.secondArtistId }],
      }), "not_found");
    } finally {
      fixture.db.batch = originalBatch;
    }
    expect(fixture.sqlite.prepare(`SELECT artist_id AS artistId, position FROM catalog_concert_artists
      WHERE concert_id = ? ORDER BY position`).all(fixture.concertId)).toEqual([
      expect.objectContaining({ artistId: fixture.artistId, position: 1 }),
    ]);
  });

  it("rejects an artist recreated in another group before the write batch", async () => {
    const service = fixture.service();
    const originalBatch = fixture.db.batch.bind(fixture.db);
    fixture.db.batch = async <T,>(statements: GroupStatement[]) => {
      fixture.sqlite.prepare("DELETE FROM catalog_artists WHERE id = ?").run(fixture.secondArtistId);
      fixture.sqlite.prepare("INSERT INTO catalog_artists (id, group_id, name, name_key, color) VALUES (?, ?, 'Reused Act', 'reusedact', '#6A1B9A')")
        .run(fixture.secondArtistId, fixture.otherGroupId);
      return originalBatch<T>(statements);
    };
    try {
      await expectCode(service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, {
        artists: [{ artistId: fixture.secondArtistId }],
      }), "not_found");
    } finally {
      fixture.db.batch = originalBatch;
    }
    expect(fixture.sqlite.prepare(`SELECT artist_id AS artistId, position FROM catalog_concert_artists
      WHERE concert_id = ? ORDER BY position`).all(fixture.concertId)).toEqual([
      expect.objectContaining({ artistId: fixture.artistId, position: 1 }),
    ]);
  });

  it("keeps the setlist version when replacing artists clears no setlist item", async () => {
    const service = fixture.service();
    fixture.insertSetlist([{ title: "First song", artistId: fixture.artistId }]);
    await service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, {
      artists: [{ artistId: fixture.artistId }, { artistId: fixture.secondArtistId }],
    });
    await service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, {
      artists: [{ artistId: fixture.artistId }],
    });

    expect(fixture.sqlite.prepare("SELECT version FROM catalog_setlists WHERE concert_id = ?")
      .get(fixture.concertId)).toMatchObject({ version: 1 });
  });

  it("accepts an empty artist list and clears every removed artist from setlist items", async () => {
    fixture.insertSetlist([{ title: "First song", artistId: fixture.artistId }]);
    const result = await fixture.service().updateConcert(auth("a"), fixture.groupId, fixture.concertId, { artists: [] });

    expect(result.artists).toEqual([]);
    expect(fixture.count("catalog_concert_artists", `concert_id = '${fixture.concertId}'`)).toBe(0);
    expect(fixture.sqlite.prepare("SELECT artist_id AS artistId FROM catalog_setlist_items WHERE concert_id = ?")
      .get(fixture.concertId)).toMatchObject({ artistId: null });
  });

  it("replaces artists in position order and clears removed artists from setlist items", async () => {
    fixture.insertSetlist([
      { title: "First song", artistId: fixture.artistId },
      { title: "Second song", artistId: fixture.secondArtistId },
    ]);
    const result = await fixture.service().updateConcert(auth("a"), fixture.groupId, fixture.concertId, {
      artists: [{ artistId: fixture.secondArtistId }],
    });

    expect(result.artists.map((artist) => [artist.id, artist.position])).toEqual([[fixture.secondArtistId, 1]]);
    expect(fixture.sqlite.prepare(`SELECT artist_id AS artistId, position FROM catalog_concert_artists
      WHERE concert_id = ? ORDER BY position`).all(fixture.concertId)).toEqual([
      expect.objectContaining({ artistId: fixture.secondArtistId, position: 1 }),
    ]);
    expect(fixture.sqlite.prepare(`SELECT title, artist_id AS artistId FROM catalog_setlist_items
      WHERE concert_id = ? ORDER BY position`).all(fixture.concertId)).toEqual([
      expect.objectContaining({ title: "First song", artistId: null }),
      expect.objectContaining({ title: "Second song", artistId: fixture.secondArtistId }),
    ]);
  });
});

  it("moves a concert from upcoming to past using the Japan date after a PATCH", async () => {
    const service = fixture.service();
    fixture.setNow(Date.UTC(2027, 0, 9, 15, 0, 0));
    expect((await service.listConcerts(auth("a"), fixture.groupId, { when: "upcoming" })).map((concert) => concert.id))
      .toEqual([fixture.concertId]);

    await service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, { date: "2027-01-09" });

    expect(await service.listConcerts(auth("a"), fixture.groupId, { when: "upcoming" })).toEqual([]);
    expect((await service.listConcerts(auth("a"), fixture.groupId, { when: "past" })).map((concert) => concert.id))
      .toEqual([fixture.concertId]);
  });

describe("change notices", () => {
  it("creates a notice for other active members, shows it in list and detail, and clears only the viewer's row", async () => {
    const service = fixture.service();
    const updated = await service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, { venueId: fixture.secondVenueId });
    expect(updated.changed).toBeNull();

    expect(fixture.sqlite.prepare(`SELECT user_id AS userId, changed, changed_at AS changedAt FROM catalog_concert_change_notices
      WHERE concert_id = ? ORDER BY userId`).all(fixture.concertId)).toEqual([
      expect.objectContaining({ userId: fixture.users.b.user, changed: 4, changedAt: fixture.now }),
    ]);

    const bList = await service.listConcerts(auth("b"), fixture.groupId, { when: "upcoming" });
    expect(bList).toHaveLength(1);
    expect(bList[0]).toMatchObject({ changed: ["venue"] });
    expect(bList[0]).not.toHaveProperty("changedAt");
    const aList = await service.listConcerts(auth("a"), fixture.groupId, { when: "upcoming" });
    expect(aList[0]).toMatchObject({ changed: null });

    const detail = await service.readConcert(auth("b"), fixture.groupId, fixture.concertId);
    expect(detail).toMatchObject({ changed: ["venue"], changedAt: fixture.now, setlistCount: 0 });

    await service.clearChangeNotice(auth("a"), fixture.groupId, fixture.concertId, new Date(fixture.now).toISOString());
    expect(fixture.count("catalog_concert_change_notices", `user_id = '${fixture.users.b.user}'`)).toBe(1);
    await service.clearChangeNotice(auth("b"), fixture.groupId, fixture.concertId, new Date(fixture.now - 1).toISOString());
    expect(fixture.count("catalog_concert_change_notices")).toBe(1);
    await service.clearChangeNotice(auth("b"), fixture.groupId, fixture.concertId, new Date(fixture.now).toISOString());
    expect(fixture.count("catalog_concert_change_notices")).toBe(0);
    await service.clearChangeNotice(auth("b"), fixture.groupId, fixture.concertId, new Date(fixture.now).toISOString());
    expect(fixture.count("catalog_concert_change_notices")).toBe(0);
  });

  it("computes notice bits from the concert row inside the batch when updates overlap", async () => {
    const service = fixture.service();
    const originalBatch = fixture.db.batch.bind(fixture.db);
    let release: () => void = () => undefined;
    let enteredBatch: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const entered = new Promise<void>((resolve) => { enteredBatch = resolve; });
    let pauseFirstBatch = true;
    fixture.db.batch = async <T,>(statements: GroupStatement[]) => {
      if (pauseFirstBatch) {
        pauseFirstBatch = false;
        enteredBatch();
        await gate;
      }
      return originalBatch<T>(statements);
    };

    const sameValueUpdate = service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, { date: "2027-01-10" });
    await entered;
    await service.updateConcert(auth("b"), fixture.groupId, fixture.concertId, { date: "2027-01-11" });
    release();
    await sameValueUpdate;

    expect(fixture.sqlite.prepare(`SELECT changed FROM catalog_concert_change_notices
      WHERE concert_id = ? AND user_id = ?`).get(fixture.concertId, fixture.users.b.user)).toMatchObject({ changed: 1 });
  });

  it("reads the concert and the viewer's notice in one detail query", async () => {
    const service = fixture.service();
    await service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, { venueId: fixture.secondVenueId });
    const originalPrepare = fixture.db.prepare;
    const sqlTexts: string[] = [];
    fixture.db.prepare = (sql: string) => {
      sqlTexts.push(sql);
      return originalPrepare(sql);
    };

    const detail = await service.readConcert(auth("b"), fixture.groupId, fixture.concertId);

    expect(detail.changed).toEqual(["venue"]);
    const noticeQueries = sqlTexts.filter((sql) => sql.includes("catalog_concert_change_notices"));
    expect(noticeQueries).toHaveLength(1);
    expect(noticeQueries[0]).toContain("catalog_concerts c");
  });

  it("loads list notices in one query using the same concert filter", async () => {
    const service = fixture.service();
    await service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, { venueId: fixture.secondVenueId });
    const originalPrepare = fixture.db.prepare;
    let noticeQueries = 0;
    fixture.db.prepare = (sql: string) => {
      if (sql.includes("FROM catalog_concert_change_notices")) noticeQueries += 1;
      return originalPrepare(sql);
    };
    const list = await service.listConcerts(auth("b"), fixture.groupId, { when: "upcoming", year: "2027" });
    expect(list[0]).toMatchObject({ changed: ["venue"] });
    expect(noticeQueries).toBe(1);
  });

  it("combines bits in date, time and venue order and keeps changed_at monotonic", async () => {
    const service = fixture.service();
    await service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, { date: "2027-01-11" });
    await service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, { venueId: fixture.secondVenueId });
    let notice = fixture.sqlite.prepare(`SELECT changed, changed_at AS changedAt FROM catalog_concert_change_notices
      WHERE concert_id = ? AND user_id = ?`).get(fixture.concertId, fixture.users.b.user);
    expect(notice).toMatchObject({ changed: 5, changedAt: fixture.now + 1 });

    fixture.setNow(fixture.now - 10_000);
    await service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, { startsAt: "19:00" });
    notice = fixture.sqlite.prepare(`SELECT changed, changed_at AS changedAt FROM catalog_concert_change_notices
      WHERE concert_id = ? AND user_id = ?`).get(fixture.concertId, fixture.users.b.user);
    expect(notice).toMatchObject({ changed: 7, changedAt: start + 2 });
    const detail = await service.readConcert(auth("b"), fixture.groupId, fixture.concertId);
    expect(detail.changed).toEqual(["date", "time", "venue"]);
  });

  it("does not create notices for title, URL or artist-only updates and returns the new artist order", async () => {
    const service = fixture.service();
    const result = await service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, {
      title: "Renamed Live",
      officialUrl: "https://EXAMPLE.test/live",
      artists: [{ artistId: fixture.secondArtistId }, { artistId: fixture.artistId }],
    });

    expect(result).toMatchObject({ title: "Renamed Live", officialUrl: "https://example.test/live", changed: null, changedAt: null });
    expect(result.artists.map((artist) => [artist.id, artist.position])).toEqual([
      [fixture.secondArtistId, 1],
      [fixture.artistId, 2],
    ]);
    expect(fixture.count("catalog_concert_change_notices")).toBe(0);
    const list = await service.listConcerts(auth("b"), fixture.groupId, { when: "upcoming" });
    expect(list[0]).toMatchObject({ changed: null });
    const detail = await service.readConcert(auth("b"), fixture.groupId, fixture.concertId);
    expect(detail).toMatchObject({ changed: null, changedAt: null });
  });

  it("does not add or advance notices for same-value, title, URL or artist-only updates", async () => {
    const service = fixture.service();
    await service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, { date: "2027-01-11" });
    const before = fixture.sqlite.prepare(`SELECT changed, changed_at AS changedAt FROM catalog_concert_change_notices
      WHERE concert_id = ? AND user_id = ?`).get(fixture.concertId, fixture.users.b.user);
    await service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, { date: "2027-01-11" });
    await service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, {
      title: "Renamed",
      officialUrl: "https://example.test/live",
      artists: [{ artistId: fixture.secondArtistId }],
    });
    const after = fixture.sqlite.prepare(`SELECT changed, changed_at AS changedAt FROM catalog_concert_change_notices
      WHERE concert_id = ? AND user_id = ?`).get(fixture.concertId, fixture.users.b.user);
    expect(after).toEqual(before);
  });

  it("does not create notices for the updater or for members who join afterwards", async () => {
    const service = fixture.service();
    await service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, { date: "2027-01-11" });
    fixture.addMember("c", fixture.groupId, fixture.now + 1);

    expect(fixture.count("catalog_concert_change_notices", `user_id = '${fixture.users.a.user}'`)).toBe(0);
    expect(fixture.count("catalog_concert_change_notices", `user_id = '${fixture.users.c.user}'`)).toBe(0);
    const list = await service.listConcerts(auth("c"), fixture.groupId, { when: "upcoming" });
    expect(list[0]).toMatchObject({ changed: null });
  });

  it("validates seenAt and requires the concert for clearing", async () => {
    const service = fixture.service();
    await expectCode(service.clearChangeNotice(auth("b"), fixture.groupId, fixture.concertId, undefined), "invalid_input");
    await expectCode(service.clearChangeNotice(auth("b"), fixture.groupId, fixture.concertId, null), "invalid_input");
    await expectCode(service.clearChangeNotice(auth("b"), fixture.groupId, fixture.concertId, "not-a-date"), "invalid_input");
    await expectCode(service.clearChangeNotice(auth("b"), fixture.groupId, fixture.concertId, "2027-02-30T12:00:00+09:00"), "invalid_input");
    await expectCode(
      service.clearChangeNotice(auth("b"), fixture.groupId, fixture.id(), new Date(fixture.now).toISOString()),
      "not_found",
    );
  });

  it("deletes notice rows by user and group with the public cleanup functions", async () => {
    const service = fixture.service();
    await service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, { date: "2027-01-11" });
    expect(fixture.count("catalog_concert_change_notices")).toBe(1);
    await service.deleteChangeNoticesForUser(fixture.groupId, fixture.users.b.user);
    expect(fixture.count("catalog_concert_change_notices")).toBe(0);

    await service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, { venueId: fixture.secondVenueId });
    expect(fixture.count("catalog_concert_change_notices")).toBe(1);
    await service.deleteChangeNoticesForGroup(fixture.groupId);
    expect(fixture.count("catalog_concert_change_notices")).toBe(0);
  });
});

describe("deleteConcert", () => {
  it("deletes the concert, artists, empty setlist and notices while keeping masters", async () => {
    const service = fixture.service();
    fixture.insertSetlist([]);
    const tourId = fixture.id();
    fixture.sqlite.prepare("INSERT INTO catalog_tours (id, group_id, name) VALUES (?, ?, 'Spring Tour')").run(tourId, fixture.groupId);
    fixture.sqlite.prepare("UPDATE catalog_concerts SET tour_id = ? WHERE id = ?").run(tourId, fixture.concertId);
    const remainingConcert = fixture.id();
    fixture.sqlite.prepare(`INSERT INTO catalog_concerts (id, group_id, venue_id, title, date)
      VALUES (?, ?, ?, 'Remaining Live', '2027-01-10')`).run(remainingConcert, fixture.groupId, fixture.venueId);
    await service.updateConcert(auth("a"), fixture.groupId, fixture.concertId, { venueId: fixture.secondVenueId });
    expect(fixture.count("catalog_concert_change_notices")).toBe(1);

    await expect(service.deleteConcert(auth("b"), fixture.groupId, fixture.concertId)).resolves.toBeUndefined();
    expect(fixture.count("catalog_concerts", `id = '${fixture.concertId}'`)).toBe(0);
    expect(fixture.count("catalog_concert_artists", `concert_id = '${fixture.concertId}'`)).toBe(0);
    expect(fixture.count("catalog_setlists", `concert_id = '${fixture.concertId}'`)).toBe(0);
    expect(fixture.count("catalog_concert_change_notices", `concert_id = '${fixture.concertId}'`)).toBe(0);
    expect(fixture.count("catalog_tours", `id = '${tourId}'`)).toBe(1);
    expect(fixture.count("catalog_venues", `id = '${fixture.venueId}'`)).toBe(1);
    expect(fixture.count("catalog_venues", `id = '${fixture.secondVenueId}'`)).toBe(1);
    expect(fixture.count("catalog_artists", `id = '${fixture.artistId}'`)).toBe(1);
    expect((await service.listConcerts(auth("b"), fixture.groupId, { when: "upcoming" })).map((concert) => concert.id))
      .toEqual([remainingConcert]);

    await expectCode(service.readConcert(auth("b"), fixture.groupId, fixture.concertId), "not_found");
    await expectCode(service.updateConcert(auth("b"), fixture.groupId, fixture.concertId, { date: "2027-01-11" }), "not_found");
    const snapshot = ["catalog_concerts", "catalog_concert_artists", "catalog_setlists", "catalog_concert_change_notices"]
      .map((table) => [table, fixture.count(table)]);
    await expectCode(service.deleteConcert(auth("b"), fixture.groupId, fixture.concertId), "not_found");
    expect(["catalog_concerts", "catalog_concert_artists", "catalog_setlists", "catalog_concert_change_notices"]
      .map((table) => [table, fixture.count(table)])).toEqual(snapshot);
  });

  it("rejects deletion with setlist items and reports both blocker counts", async () => {
    const service = fixture.service();
    fixture.insertSetlist([{ title: "Song", artistId: fixture.artistId }]);
    fixture.insertApplication();

    await expect(service.deleteConcert(auth("a"), fixture.groupId, fixture.concertId)).rejects.toMatchObject({
      code: "in_use",
      details: { blockers: { ticketApplications: 1, setlistItems: 1, attendances: 0, merchItems: 0, merchLists: 0 } },
    });
    expect(fixture.count("catalog_concerts", `id = '${fixture.concertId}'`)).toBe(1);
    await expect(service.deleteConcert(auth("a"), fixture.groupId, fixture.concertId)).rejects.toMatchObject({
      code: "in_use",
      details: { blockers: { ticketApplications: 1, setlistItems: 1, attendances: 0, merchItems: 0, merchLists: 0 } },
    });
  });

  it("maps a ticket foreign-key rejection to in_use without deleting either row", async () => {
    const service = fixture.service();
    fixture.insertApplication();

    await expect(service.deleteConcert(auth("a"), fixture.groupId, fixture.concertId)).rejects.toMatchObject({
      code: "in_use",
      details: { blockers: { ticketApplications: 1, setlistItems: 0, attendances: 0, merchItems: 0, merchLists: 0 } },
    });
    expect(fixture.count("catalog_concerts", `id = '${fixture.concertId}'`)).toBe(1);
    expect(fixture.count("ticket_ticket_applications", `concert_id = '${fixture.concertId}'`)).toBe(1);
  });

  it("puts membership, concert and empty-items guards before the deletes in one batch", async () => {
    const service = fixture.service();
    const originalBatch = fixture.db.batch.bind(fixture.db);
    let batchSql: string[] = [];
    fixture.db.batch = async <T,>(statements: GroupStatement[]) => {
      batchSql = statements.map((statement) => (statement as { sql?: string }).sql ?? "");
      return originalBatch<T>(statements);
    };
    await service.deleteConcert(auth("a"), fixture.groupId, fixture.concertId);

    expect(batchSql).toHaveLength(5);
    expect(batchSql[0]).toContain("INSERT INTO write_guards");
    expect(batchSql[1]).toContain("FROM catalog_concerts");
    expect(batchSql[2]).toContain("FROM catalog_setlist_items");
    expect(batchSql[3]).toContain("DELETE FROM catalog_setlists");
    expect(batchSql[4]).toContain("DELETE FROM catalog_concerts");
  });

  it("rejects other-group and missing concerts as not_found", async () => {
    const service = fixture.service();
    await expectCode(service.deleteConcert(auth("c"), fixture.otherGroupId, fixture.concertId), "not_found");
    await expectCode(service.deleteConcert(auth("a"), fixture.groupId, fixture.id()), "not_found");
  });
});

describe("MC12 merch concert deletion blockers", () => {
  it("counts concert items and non-empty lists without counting drafts or empty lists", async () => {
    const tourId = attachTourToConcert(fixture);
    const concertItemId = fixture.id();
    const tourItemId = fixture.id();
    const listId = fixture.id();
    insertMerchItem(fixture.sqlite, {
      id: concertItemId,
      groupId: fixture.groupId,
      concertId: fixture.concertId,
      name: "Concert towel",
      position: 1,
    });
    insertMerchItem(fixture.sqlite, {
      id: tourItemId,
      groupId: fixture.groupId,
      tourId,
      name: "Tour shirt",
      position: 1,
    });
    insertMerchList(fixture.sqlite, { id: listId, groupId: fixture.groupId, concertId: fixture.concertId });
    insertDraft(fixture, {
      id: fixture.id(),
      owner: { kind: "concert", id: fixture.concertId },
      imageKey: "groups/g/drafts/a/1/draft/upload",
      createdBy: "a",
    });
    for (const noise of [
      { groupId: fixture.groupId, venueId: fixture.secondVenueId, requestedBy: fixture.users.b.user, title: "Same Group Noise" },
      { groupId: fixture.otherGroupId, venueId: fixture.otherVenueId, requestedBy: fixture.users.c.user, title: "Other Group Noise" },
    ]) {
      const noiseConcertId = insertBareConcert(fixture, noise.groupId, noise.venueId, noise.title);
      const noiseItemId = fixture.id();
      const noiseListId = fixture.id();
      insertMerchItem(fixture.sqlite, {
        id: noiseItemId,
        groupId: noise.groupId,
        concertId: noiseConcertId,
        name: "Noise item",
        position: 1,
      });
      insertMerchList(fixture.sqlite, { id: noiseListId, groupId: noise.groupId, concertId: noiseConcertId });
      insertMerchRequest(fixture.sqlite, {
        id: fixture.id(),
        merchListId: noiseListId,
        merchItemId: noiseItemId,
        requestedBy: noise.requestedBy,
        quantity: 1,
      });
    }

    expect(await countMerchByConcert(fixture.db, fixture.groupId, fixture.concertId))
      .toEqual({ merchItems: 1, merchLists: 0 });

    insertMerchRequest(fixture.sqlite, {
      id: fixture.id(),
      merchListId: listId,
      merchItemId: tourItemId,
      requestedBy: fixture.users.b.user,
      quantity: 2,
    });

    expect(await countMerchByConcert(fixture.db, fixture.groupId, fixture.concertId))
      .toEqual({ merchItems: 1, merchLists: 1 });
    const detail = await merchCatalogService(fixture).readConcert(auth("a"), fixture.groupId, fixture.concertId);
    expect(detail.blockers).toMatchObject({ merchItems: 1, merchLists: 1 });
  });

  it("deletes a concert when only an empty list and tour items remain", async () => {
    const tourId = attachTourToConcert(fixture);
    const tourItemId = fixture.id();
    const listId = fixture.id();
    insertMerchItem(fixture.sqlite, {
      id: tourItemId,
      groupId: fixture.groupId,
      tourId,
      name: "Tour shirt",
      position: 1,
    });
    insertMerchList(fixture.sqlite, { id: listId, groupId: fixture.groupId, concertId: fixture.concertId });
    const sameGroupConcertId = insertBareConcert(fixture, fixture.groupId, fixture.secondVenueId, "Same Group Other Live");
    const otherGroupConcertId = insertBareConcert(fixture, fixture.otherGroupId, fixture.otherVenueId, "Other Group Live");
    const sameGroupListId = fixture.id();
    const otherGroupListId = fixture.id();
    insertMerchList(fixture.sqlite, { id: sameGroupListId, groupId: fixture.groupId, concertId: sameGroupConcertId });
    insertMerchList(fixture.sqlite, { id: otherGroupListId, groupId: fixture.otherGroupId, concertId: otherGroupConcertId });

    await expect(merchCatalogService(fixture).deleteConcert(auth("a"), fixture.groupId, fixture.concertId))
      .resolves.toBeUndefined();

    expect(fixture.count("catalog_concerts", `id = '${fixture.concertId}'`)).toBe(0);
    expect(fixture.count("merch_lists", `id = '${listId}'`)).toBe(0);
    expect(fixture.count("merch_lists", `id = '${sameGroupListId}'`)).toBe(1);
    expect(fixture.count("merch_lists", `id = '${otherGroupListId}'`)).toBe(1);
    expect(fixture.count("merch_items", `id = '${tourItemId}'`)).toBe(1);
  });

  it("rejects deletion when a concert-limited item remains and keeps every row", async () => {
    const itemId = fixture.id();
    insertMerchItem(fixture.sqlite, {
      id: itemId,
      groupId: fixture.groupId,
      concertId: fixture.concertId,
      name: "Concert towel",
      position: 1,
    });

    await expect(merchCatalogService(fixture).deleteConcert(auth("a"), fixture.groupId, fixture.concertId))
      .rejects.toMatchObject({
        code: "in_use",
        details: { blockers: { merchItems: 1, merchLists: 0 } },
      });

    expect(fixture.count("catalog_concerts", `id = '${fixture.concertId}'`)).toBe(1);
    expect(fixture.count("merch_items", `id = '${itemId}'`)).toBe(1);
  });

  it.each(["request", "buyer"] as const)("rejects deletion when a %s makes the list non-empty", async (kind) => {
    const tourId = attachTourToConcert(fixture);
    const tourItemId = fixture.id();
    const listId = fixture.id();
    insertMerchItem(fixture.sqlite, {
      id: tourItemId,
      groupId: fixture.groupId,
      tourId,
      name: "Tour shirt",
      position: 1,
    });
    insertMerchList(fixture.sqlite, { id: listId, groupId: fixture.groupId, concertId: fixture.concertId });
    if (kind === "request") {
      insertMerchRequest(fixture.sqlite, {
        id: fixture.id(),
        merchListId: listId,
        merchItemId: tourItemId,
        requestedBy: fixture.users.b.user,
        quantity: 2,
      });
    } else {
      insertMerchBuyer(fixture.sqlite, {
        merchListId: listId,
        merchItemId: tourItemId,
        userId: fixture.users.a.user,
      });
    }

    await expect(merchCatalogService(fixture).deleteConcert(auth("a"), fixture.groupId, fixture.concertId))
      .rejects.toMatchObject({
        code: "in_use",
        details: { blockers: { merchItems: 0, merchLists: 1 } },
      });

    expect(fixture.count("catalog_concerts", `id = '${fixture.concertId}'`)).toBe(1);
    expect(fixture.count("merch_lists", `id = '${listId}'`)).toBe(1);
    expect(fixture.count(kind === "request" ? "merch_requests" : "merch_buyers", `merch_list_id = '${listId}'`)).toBe(1);
  });

  it("deletes every draft for the concert, queues only their image keys, and keeps the required statement order", async () => {
    const otherConcertId = fixture.id();
    fixture.sqlite.prepare("INSERT INTO catalog_concerts (id, group_id, venue_id, title, date) VALUES (?, ?, ?, 'Other Live', '2027-01-11')")
      .run(otherConcertId, fixture.groupId, fixture.venueId);
    const tourId = fixture.id();
    insertTour(fixture.sqlite, { id: tourId, groupId: fixture.groupId, name: "Draft Tour" });
    const targetImageDraftId = fixture.id();
    const targetNoImageDraftId = fixture.id();
    const targetOtherCreatorDraftId = fixture.id();
    const otherConcertDraftId = fixture.id();
    const tourDraftId = fixture.id();
    insertDraft(fixture, {
      id: targetImageDraftId,
      owner: { kind: "concert", id: fixture.concertId },
      imageKey: "groups/g/drafts/a/1/target-image/upload",
      createdBy: "a",
    });
    insertDraft(fixture, {
      id: targetNoImageDraftId,
      owner: { kind: "concert", id: fixture.concertId },
      imageKey: null,
      createdBy: "b",
    });
    insertDraft(fixture, {
      id: targetOtherCreatorDraftId,
      owner: { kind: "concert", id: fixture.concertId },
      imageKey: "groups/g/drafts/c/1/target-other/upload",
      createdBy: "c",
    });
    insertDraft(fixture, {
      id: otherConcertDraftId,
      owner: { kind: "concert", id: otherConcertId },
      imageKey: "groups/g/drafts/a/1/other-concert/upload",
      createdBy: "a",
    });
    insertDraft(fixture, {
      id: tourDraftId,
      owner: { kind: "tour", id: tourId },
      imageKey: "groups/g/drafts/b/1/tour/upload",
      createdBy: "b",
    });

    const service = merchCatalogService(fixture);
    const originalBatch = fixture.db.batch.bind(fixture.db);
    let batchSql: string[] = [];
    fixture.db.batch = async <T,>(statements: GroupStatement[]) => {
      batchSql = statements.map((statement) => (statement as { sql?: string }).sql ?? "");
      return originalBatch<T>(statements);
    };

    await expect(service.deleteConcert(auth("a"), fixture.groupId, fixture.concertId)).resolves.toBeUndefined();

    for (const draftId of [targetImageDraftId, targetNoImageDraftId, targetOtherCreatorDraftId]) {
      expect(fixture.count("merch_drafts", `id = '${draftId}'`)).toBe(0);
    }
    expect(fixture.count("merch_drafts", `id = '${otherConcertDraftId}'`)).toBe(1);
    expect(fixture.count("merch_drafts", `id = '${tourDraftId}'`)).toBe(1);
    const deletions = fixture.sqlite.prepare(`SELECT object_key AS objectKey, requested_at AS requestedAt, attempts
      FROM merch_object_deletions ORDER BY object_key`).all();
    expect(deletions).toEqual([
      { objectKey: "groups/g/drafts/a/1/target-image/upload", requestedAt: fixture.now, attempts: 0 },
      { objectKey: "groups/g/drafts/c/1/target-other/upload", requestedAt: fixture.now, attempts: 0 },
    ]);

    const indexOf = (fragment: string) => batchSql.findIndex((sql) => sql.includes(fragment));
    expect(indexOf("INSERT INTO merch_object_deletions")).toBeGreaterThan(indexOf("FROM catalog_setlist_items"));
    expect(indexOf("INSERT INTO merch_object_deletions")).toBeLessThan(indexOf("DELETE FROM merch_drafts"));
    expect(indexOf("DELETE FROM merch_drafts")).toBeLessThan(indexOf("DELETE FROM merch_lists"));
    expect(indexOf("DELETE FROM merch_lists")).toBeLessThan(indexOf("DELETE FROM catalog_setlists"));
    expect(indexOf("DELETE FROM catalog_setlists")).toBeLessThan(indexOf("DELETE FROM catalog_concerts"));
  });

  it("keeps object deletion keys unique when the same cleanup statements run twice", async () => {
    const draftId = fixture.id();
    const listId = fixture.id();
    insertDraft(fixture, {
      id: draftId,
      owner: { kind: "concert", id: fixture.concertId },
      imageKey: "groups/g/drafts/a/1/repeated/upload",
      createdBy: "a",
    });
    insertMerchList(fixture.sqlite, { id: listId, groupId: fixture.groupId, concertId: fixture.concertId });
    insertMerchObjectDeletion(fixture.sqlite, {
      objectKey: "groups/g/drafts/a/1/repeated/upload",
      requestedAt: fixture.now - 10,
      attempts: 2,
    });

    await fixture.db.batch(concertMerchDeletionStatements(fixture.db, fixture.groupId, fixture.concertId, () => fixture.now));
    await fixture.db.batch(concertMerchDeletionStatements(fixture.db, fixture.groupId, fixture.concertId, () => fixture.now));

    const deletions = fixture.sqlite.prepare(`SELECT object_key AS objectKey, requested_at AS requestedAt, attempts
      FROM merch_object_deletions WHERE object_key = 'groups/g/drafts/a/1/repeated/upload'`).all();
    expect(deletions).toEqual([
      { objectKey: "groups/g/drafts/a/1/repeated/upload", requestedAt: fixture.now - 10, attempts: 2 },
    ]);
    expect(fixture.count("merch_drafts", `id = '${draftId}'`)).toBe(0);
    expect(fixture.count("merch_lists", `id = '${listId}'`)).toBe(0);
  });

  it("uses the reread current merch counts when a setlist guard failure is mapped", async () => {
    fixture.insertSetlist([{ title: "Song", artistId: fixture.artistId }]);
    insertMerchItem(fixture.sqlite, {
      id: fixture.id(),
      groupId: fixture.groupId,
      concertId: fixture.concertId,
      name: "Concert towel",
      position: 1,
    });
    const service = merchCatalogService(fixture);
    const originalBatch = fixture.db.batch.bind(fixture.db);
    fixture.db.batch = async <T,>(statements: GroupStatement[]) => {
      try {
        return await originalBatch<T>(statements);
      } catch (error) {
        fixture.sqlite.prepare("DELETE FROM catalog_setlist_items WHERE concert_id = ?").run(fixture.concertId);
        fixture.sqlite.prepare("DELETE FROM catalog_setlists WHERE concert_id = ?").run(fixture.concertId);
        throw error;
      }
    };

    await expect(service.deleteConcert(auth("a"), fixture.groupId, fixture.concertId)).rejects.toMatchObject({
      code: "in_use",
      details: { blockers: { setlistItems: 0, merchItems: 1, merchLists: 0 } },
    });
  });

  it("keeps merch lists, requests, buyers and purchase status unchanged when the concert date changes", async () => {
    const tourId = attachTourToConcert(fixture);
    const tourItemId = fixture.id();
    const listId = fixture.id();
    insertMerchItem(fixture.sqlite, {
      id: tourItemId,
      groupId: fixture.groupId,
      tourId,
      name: "Tour shirt",
      position: 1,
    });
    insertMerchList(fixture.sqlite, { id: listId, groupId: fixture.groupId, concertId: fixture.concertId });
    insertMerchRequest(fixture.sqlite, {
      id: fixture.id(),
      merchListId: listId,
      merchItemId: tourItemId,
      requestedBy: fixture.users.b.user,
      quantity: 2,
    });
    insertMerchBuyer(fixture.sqlite, {
      merchListId: listId,
      merchItemId: tourItemId,
      userId: fixture.users.a.user,
      purchaseStatus: "bought",
    });
    const readRows = () => ({
      lists: fixture.sqlite.prepare("SELECT * FROM merch_lists ORDER BY id").all(),
      requests: fixture.sqlite.prepare("SELECT * FROM merch_requests ORDER BY id").all(),
      buyers: fixture.sqlite.prepare("SELECT * FROM merch_buyers ORDER BY merch_list_id, merch_item_id").all(),
    });
    const before = readRows();

    await fixture.service().updateConcert(auth("a"), fixture.groupId, fixture.concertId, { date: "2027-01-12" });

    expect(readRows()).toEqual(before);
  });
});
