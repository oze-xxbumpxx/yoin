import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { catalogErasure } from "../../../src/contexts/catalog/index.ts";
import type { ErasureTarget } from "../../../src/erasure-types.ts";
import { createCatalogFixture } from "./write-test-utils.ts";
import type { CatalogFixture } from "./write-test-utils.ts";

let fixture: CatalogFixture;

function disbandTarget(groupId: string): ErasureTarget {
  return {
    kind: "disband",
    groupId,
    userId: null,
    joinedAt: null,
    acceptedAt: fixture.now,
  };
}

function leaveTarget(groupId: string, userId: string): ErasureTarget {
  return {
    kind: "leave",
    groupId,
    userId,
    joinedAt: fixture.now,
    acceptedAt: fixture.now,
  };
}

function withdrawTarget(userId: string): ErasureTarget {
  return {
    kind: "withdraw",
    groupId: null,
    userId,
    joinedAt: null,
    acceptedAt: fixture.now,
  };
}

function count(
  whereSql: string,
  ...values: (string | number | null)[]
): number {
  const row = fixture.sqlite
    .prepare(`SELECT COUNT(*) AS count ${whereSql}`)
    .get(...values) as { count: number };
  return row.count;
}

function countIn(table: string, column: string, ids: string[]): number {
  if (ids.length === 0) return 0;
  const placeholders = ids.map(() => "?").join(", ");
  return count(`FROM ${table} WHERE ${column} IN (${placeholders})`, ...ids);
}

function insertTour(groupId: string, name = "Tour"): string {
  const tourId = fixture.id();
  fixture.sqlite
    .prepare("INSERT INTO catalog_tours (id, group_id, name) VALUES (?, ?, ?)")
    .run(tourId, groupId, name);
  return tourId;
}

function insertConcert(input: {
  groupId?: string;
  venueId?: string;
  tourId?: string | null;
  title?: string;
  date?: string;
}): string {
  const concertId = fixture.id();
  const groupId = input.groupId ?? fixture.groupId;
  const venueId =
    input.venueId ??
    (groupId === fixture.groupId ? fixture.venueId : fixture.otherVenueId);
  fixture.sqlite
    .prepare(
      `INSERT INTO catalog_concerts (id, group_id, tour_id, venue_id, title, date)
    VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      concertId,
      groupId,
      input.tourId ?? null,
      venueId,
      input.title ?? "Concert",
      input.date ?? "2027-01-11",
    );
  return concertId;
}

function insertConcertArtist(concertId: string, artistId: string) {
  fixture.sqlite
    .prepare(
      "INSERT INTO catalog_concert_artists (concert_id, artist_id, position) VALUES (?, ?, 1)",
    )
    .run(concertId, artistId);
}

function insertSetlist(
  concertId: string,
  updatedBy: string,
  artistId: string | null = null,
) {
  fixture.sqlite
    .prepare(
      "INSERT INTO catalog_setlists (concert_id, version, updated_by, updated_at) VALUES (?, 1, ?, ?)",
    )
    .run(concertId, updatedBy, fixture.now);
  fixture.sqlite
    .prepare(
      `INSERT INTO catalog_setlist_items (id, concert_id, position, title, artist_id, note)
    VALUES (?, ?, 1, 'Song', ?, NULL)`,
    )
    .run(fixture.id(), concertId, artistId);
}

function insertNotice(
  concertId: string,
  userId: string,
  groupId = fixture.groupId,
) {
  fixture.sqlite
    .prepare(
      `INSERT INTO catalog_concert_change_notices (concert_id, user_id, group_id, changed, changed_at)
    VALUES (?, ?, ?, 1, ?)`,
    )
    .run(concertId, userId, groupId, fixture.now);
}

function insertDraft(userId: string, groupId = fixture.groupId): string {
  const draftId = fixture.id();
  fixture.sqlite
    .prepare(
      `INSERT INTO catalog_drafts (id, group_id, created_by, source, payload, created_at)
    VALUES (?, ?, ?, 'manual', '{}', ?)`,
    )
    .run(draftId, groupId, userId, fixture.now);
  return draftId;
}

function userCount(
  table: "catalog_drafts" | "catalog_concert_change_notices",
  userId: string,
  groupId?: string,
): number {
  const column = table === "catalog_drafts" ? "created_by" : "user_id";
  if (groupId === undefined)
    return count(`FROM ${table} WHERE ${column} = ?`, userId);
  return count(
    `FROM ${table} WHERE ${column} = ? AND group_id = ?`,
    userId,
    groupId,
  );
}

beforeEach(() => {
  fixture = createCatalogFixture();
});

afterEach(() => {
  fixture.close();
});

describe("catalogErasure", () => {
  it("GC-01: 解散でカタログを決めた順に消し、外部キーエラーにしない", async () => {
    const erasure = catalogErasure({ db: fixture.db });
    const tourId = insertTour(fixture.groupId);
    const secondConcertId = insertConcert({ tourId, title: "Tour concert" });
    insertConcertArtist(secondConcertId, fixture.artistId);
    insertSetlist(fixture.concertId, fixture.users.a.user, fixture.artistId);
    insertSetlist(secondConcertId, fixture.users.b.user, fixture.artistId);
    insertNotice(fixture.concertId, fixture.users.a.user);
    insertNotice(secondConcertId, fixture.users.b.user);
    insertDraft(fixture.users.a.user);
    insertDraft(fixture.users.b.user);
    const otherTourId = insertTour(fixture.otherGroupId, "Other tour");
    const otherConcertId = insertConcert({
      groupId: fixture.otherGroupId,
      venueId: fixture.otherVenueId,
      tourId: otherTourId,
      title: "Other concert",
    });
    insertConcertArtist(otherConcertId, fixture.otherArtistId);
    insertSetlist(otherConcertId, fixture.users.c.user, fixture.otherArtistId);
    insertNotice(otherConcertId, fixture.users.c.user, fixture.otherGroupId);
    insertDraft(fixture.users.c.user, fixture.otherGroupId);
    const concertIds = [fixture.concertId, secondConcertId];
    const venueIds = [fixture.venueId, fixture.secondVenueId];
    const artistIds = [fixture.artistId, fixture.secondArtistId];

    await fixture.db.batch(erasure.statements(disbandTarget(fixture.groupId)));

    expect(
      count(
        "FROM catalog_concert_change_notices WHERE group_id = ?",
        fixture.groupId,
      ),
    ).toBe(0);
    expect(
      count("FROM catalog_drafts WHERE group_id = ?", fixture.groupId),
    ).toBe(0);
    expect(countIn("catalog_setlist_items", "concert_id", concertIds)).toBe(0);
    expect(countIn("catalog_setlists", "concert_id", concertIds)).toBe(0);
    expect(countIn("catalog_concert_artists", "concert_id", concertIds)).toBe(
      0,
    );
    expect(countIn("catalog_concerts", "id", concertIds)).toBe(0);
    expect(countIn("catalog_tours", "id", [tourId])).toBe(0);
    expect(countIn("catalog_venues", "id", venueIds)).toBe(0);
    expect(countIn("catalog_artists", "id", artistIds)).toBe(0);
    expect(countIn("catalog_concerts", "id", [otherConcertId])).toBe(1);
    expect(countIn("catalog_setlists", "concert_id", [otherConcertId])).toBe(1);
    expect(
      countIn("catalog_setlist_items", "concert_id", [otherConcertId]),
    ).toBe(1);
    expect(
      countIn("catalog_concert_artists", "concert_id", [otherConcertId]),
    ).toBe(1);
    expect(countIn("catalog_tours", "id", [otherTourId])).toBe(1);
    expect(countIn("catalog_venues", "id", [fixture.otherVenueId])).toBe(1);
    expect(countIn("catalog_artists", "id", [fixture.otherArtistId])).toBe(1);
    expect(
      count("FROM catalog_drafts WHERE group_id = ?", fixture.otherGroupId),
    ).toBe(1);
    expect(
      count(
        "FROM catalog_concert_change_notices WHERE group_id = ?",
        fixture.otherGroupId,
      ),
    ).toBe(1);
  });

  it("GC-01の文は印・下書き・曲目・セトリ・出演者・公演・ツアー・会場・アーティストの順である", () => {
    const erasure = catalogErasure({ db: fixture.db });
    const sql = erasure
      .statements(disbandTarget(fixture.groupId))
      .map((statement) => (statement as { sql?: string }).sql ?? "");
    const order = [
      "DELETE FROM catalog_concert_change_notices",
      "DELETE FROM catalog_drafts",
      "DELETE FROM catalog_setlist_items",
      "DELETE FROM catalog_setlists",
      "DELETE FROM catalog_concert_artists",
      "DELETE FROM catalog_concerts",
      "DELETE FROM catalog_tours",
      "DELETE FROM catalog_venues",
      "DELETE FROM catalog_artists",
    ].map((fragment) =>
      sql.findIndex((statement) => statement.includes(fragment)),
    );
    expect(order.every((index) => index >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((left, right) => left - right));
  });

  it("GC-02: 抜ける人の下書きと印だけを消し、公演とセトリは残す", async () => {
    const erasure = catalogErasure({ db: fixture.db });
    insertSetlist(fixture.concertId, fixture.users.a.user, fixture.artistId);
    insertDraft(fixture.users.a.user);
    insertDraft(fixture.users.b.user);
    insertNotice(fixture.concertId, fixture.users.a.user);
    insertNotice(fixture.concertId, fixture.users.b.user);

    await fixture.db.batch(
      erasure.statements(leaveTarget(fixture.groupId, fixture.users.b.user)),
    );

    expect(
      userCount("catalog_drafts", fixture.users.b.user, fixture.groupId),
    ).toBe(0);
    expect(
      userCount(
        "catalog_concert_change_notices",
        fixture.users.b.user,
        fixture.groupId,
      ),
    ).toBe(0);
    expect(
      userCount("catalog_drafts", fixture.users.a.user, fixture.groupId),
    ).toBe(1);
    expect(
      userCount(
        "catalog_concert_change_notices",
        fixture.users.a.user,
        fixture.groupId,
      ),
    ).toBe(1);
    expect(count("FROM catalog_concerts WHERE id = ?", fixture.concertId)).toBe(
      1,
    );
    expect(
      count("FROM catalog_setlists WHERE concert_id = ?", fixture.concertId),
    ).toBe(1);
    expect(
      count(
        "FROM catalog_setlist_items WHERE concert_id = ?",
        fixture.concertId,
      ),
    ).toBe(1);
  });

  it("GC-03: 退会では全グループの本人の下書きと印を消す", async () => {
    fixture.addMember("a", fixture.otherGroupId);
    const otherConcertId = insertConcert({
      groupId: fixture.otherGroupId,
      venueId: fixture.otherVenueId,
    });
    insertDraft(fixture.users.a.user, fixture.groupId);
    insertDraft(fixture.users.a.user, fixture.otherGroupId);
    insertDraft(fixture.users.c.user, fixture.otherGroupId);
    insertNotice(fixture.concertId, fixture.users.a.user, fixture.groupId);
    insertNotice(otherConcertId, fixture.users.a.user, fixture.otherGroupId);
    insertNotice(otherConcertId, fixture.users.c.user, fixture.otherGroupId);

    const erasure = catalogErasure({ db: fixture.db });
    await fixture.db.batch(
      erasure.statements(withdrawTarget(fixture.users.a.user)),
    );

    expect(userCount("catalog_drafts", fixture.users.a.user)).toBe(0);
    expect(
      userCount("catalog_concert_change_notices", fixture.users.a.user),
    ).toBe(0);
    expect(
      userCount("catalog_drafts", fixture.users.c.user, fixture.otherGroupId),
    ).toBe(1);
    expect(
      userCount(
        "catalog_concert_change_notices",
        fixture.users.c.user,
        fixture.otherGroupId,
      ),
    ).toBe(1);
  });

  it("GC-04: 退会では本人が最後に直したセトリのupdated_byだけを空にする", async () => {
    fixture.addMember("a", fixture.otherGroupId);
    const otherConcertId = insertConcert({
      groupId: fixture.otherGroupId,
      venueId: fixture.otherVenueId,
    });
    const untouchedConcertId = insertConcert({
      groupId: fixture.otherGroupId,
      venueId: fixture.otherVenueId,
    });
    insertSetlist(fixture.concertId, fixture.users.a.user, fixture.artistId);
    insertSetlist(otherConcertId, fixture.users.a.user, fixture.otherArtistId);
    insertSetlist(
      untouchedConcertId,
      fixture.users.c.user,
      fixture.otherArtistId,
    );

    const erasure = catalogErasure({ db: fixture.db });
    await fixture.db.batch(
      erasure.statements(withdrawTarget(fixture.users.a.user)),
    );

    const rows = fixture.sqlite
      .prepare(
        `SELECT concert_id AS concertId, updated_by AS updatedBy FROM catalog_setlists
      ORDER BY concert_id`,
      )
      .all() as { concertId: string; updatedBy: string | null }[];
    expect(
      rows.find((row) => row.concertId === fixture.concertId)?.updatedBy,
    ).toBeNull();
    expect(
      rows.find((row) => row.concertId === otherConcertId)?.updatedBy,
    ).toBeNull();
    expect(
      rows.find((row) => row.concertId === untouchedConcertId)?.updatedBy,
    ).toBe(fixture.users.c.user);
    expect(count("FROM catalog_setlist_items")).toBe(3);
    expect(
      count(
        "FROM catalog_concerts WHERE id IN (?, ?, ?)",
        fixture.concertId,
        otherConcertId,
        untouchedConcertId,
      ),
    ).toBe(3);
  });

  it("GC-05: 確かめの件数と削除の結果が一致する", async () => {
    insertConcert({ title: "Second" });
    insertConcert({ title: "Third" });
    insertDraft(fixture.users.a.user);
    insertNotice(fixture.concertId, fixture.users.a.user);
    insertNotice(fixture.concertId, fixture.users.b.user);
    const target = disbandTarget(fixture.groupId);
    const erasure = catalogErasure({ db: fixture.db });

    const preview = await erasure.preview(target);
    expect(preview).toEqual({
      catalogDrafts: 1,
      changeNotices: 2,
      concerts: 3,
    });
    const before = {
      catalogDrafts: count(
        "FROM catalog_drafts WHERE group_id = ?",
        fixture.groupId,
      ),
      changeNotices: count(
        "FROM catalog_concert_change_notices WHERE group_id = ?",
        fixture.groupId,
      ),
      concerts: count(
        "FROM catalog_concerts WHERE group_id = ?",
        fixture.groupId,
      ),
    };

    await fixture.db.batch(erasure.statements(target));

    expect(before).toEqual(preview);
    expect(
      count("FROM catalog_drafts WHERE group_id = ?", fixture.groupId),
    ).toBe(0);
    expect(
      count(
        "FROM catalog_concert_change_notices WHERE group_id = ?",
        fixture.groupId,
      ),
    ).toBe(0);
    expect(
      count("FROM catalog_concerts WHERE group_id = ?", fixture.groupId),
    ).toBe(0);
  });

  it("GC-06: 同じ文を2回流しても残件数とupdated_byが変わらない", async () => {
    insertSetlist(fixture.concertId, fixture.users.a.user, fixture.artistId);
    insertDraft(fixture.users.a.user);
    insertDraft(fixture.users.b.user);
    insertNotice(fixture.concertId, fixture.users.a.user);
    insertNotice(fixture.concertId, fixture.users.b.user);
    const erasure = catalogErasure({ db: fixture.db });
    const statements = erasure.statements(
      leaveTarget(fixture.groupId, fixture.users.b.user),
    );

    await fixture.db.batch(statements);
    const afterFirst = {
      drafts: userCount(
        "catalog_drafts",
        fixture.users.a.user,
        fixture.groupId,
      ),
      notices: userCount(
        "catalog_concert_change_notices",
        fixture.users.a.user,
        fixture.groupId,
      ),
      updatedBy: fixture.sqlite
        .prepare(
          "SELECT updated_by AS updatedBy FROM catalog_setlists WHERE concert_id = ?",
        )
        .get(fixture.concertId) as { updatedBy: string | null },
    };
    await fixture.db.batch(statements);

    expect(
      userCount("catalog_drafts", fixture.users.b.user, fixture.groupId),
    ).toBe(0);
    expect(
      userCount(
        "catalog_concert_change_notices",
        fixture.users.b.user,
        fixture.groupId,
      ),
    ).toBe(0);
    expect(
      userCount("catalog_drafts", fixture.users.a.user, fixture.groupId),
    ).toBe(afterFirst.drafts);
    expect(
      userCount(
        "catalog_concert_change_notices",
        fixture.users.a.user,
        fixture.groupId,
      ),
    ).toBe(afterFirst.notices);
    expect(
      fixture.sqlite
        .prepare(
          "SELECT updated_by AS updatedBy FROM catalog_setlists WHERE concert_id = ?",
        )
        .get(fixture.concertId),
    ).toEqual(afterFirst.updatedBy);
  });

  it("GC-07: leaveはほかのグループとほかの人のデータを変えない", async () => {
    fixture.addMember("b", fixture.otherGroupId);
    const otherConcertId = insertConcert({
      groupId: fixture.otherGroupId,
      venueId: fixture.otherVenueId,
    });
    insertSetlist(otherConcertId, fixture.users.b.user, fixture.otherArtistId);
    insertDraft(fixture.users.a.user, fixture.groupId);
    insertDraft(fixture.users.b.user, fixture.groupId);
    insertDraft(fixture.users.b.user, fixture.otherGroupId);
    insertDraft(fixture.users.c.user, fixture.otherGroupId);
    insertNotice(fixture.concertId, fixture.users.a.user, fixture.groupId);
    insertNotice(fixture.concertId, fixture.users.b.user, fixture.groupId);
    insertNotice(otherConcertId, fixture.users.b.user, fixture.otherGroupId);
    insertNotice(otherConcertId, fixture.users.c.user, fixture.otherGroupId);

    const erasure = catalogErasure({ db: fixture.db });
    await fixture.db.batch(
      erasure.statements(leaveTarget(fixture.groupId, fixture.users.b.user)),
    );

    expect(
      userCount("catalog_drafts", fixture.users.b.user, fixture.groupId),
    ).toBe(0);
    expect(
      userCount(
        "catalog_concert_change_notices",
        fixture.users.b.user,
        fixture.groupId,
      ),
    ).toBe(0);
    expect(
      userCount("catalog_drafts", fixture.users.a.user, fixture.groupId),
    ).toBe(1);
    expect(
      userCount(
        "catalog_concert_change_notices",
        fixture.users.a.user,
        fixture.groupId,
      ),
    ).toBe(1);
    expect(
      userCount("catalog_drafts", fixture.users.b.user, fixture.otherGroupId),
    ).toBe(1);
    expect(
      userCount(
        "catalog_concert_change_notices",
        fixture.users.b.user,
        fixture.otherGroupId,
      ),
    ).toBe(1);
    expect(
      userCount("catalog_drafts", fixture.users.c.user, fixture.otherGroupId),
    ).toBe(1);
    expect(
      userCount(
        "catalog_concert_change_notices",
        fixture.users.c.user,
        fixture.otherGroupId,
      ),
    ).toBe(1);
    expect(
      count(
        "FROM catalog_setlists WHERE concert_id = ? AND updated_by = ?",
        otherConcertId,
        fixture.users.b.user,
      ),
    ).toBe(1);
    expect(count("FROM catalog_concerts WHERE id = ?", otherConcertId)).toBe(1);
  });
});
