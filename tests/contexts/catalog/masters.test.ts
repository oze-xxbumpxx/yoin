import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  artistColors,
  catalogService,
} from "../../../src/contexts/catalog/index.ts";
import { newUuid7 } from "../../../src/contexts/group/index.ts";
import type {
  GroupDatabase,
  GroupStatement,
} from "../../../src/contexts/group/index.ts";

const migrations = "db/migrations";
const start = Date.UTC(2027, 0, 1);
let sqlite: DatabaseSync;
let db: GroupDatabase;
let now: number;
let idClock: number;

function database(sqliteDatabase: DatabaseSync): GroupDatabase {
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
        (sqliteDatabase.prepare(this.sql).get(...this.values) as
          | T
          | undefined) ?? null
      );
    }
    async all<T>(): Promise<{ results: T[] }> {
      return this.execute<T>();
    }
    execute<T>(): { results: T[] } {
      return {
        results: sqliteDatabase.prepare(this.sql).all(...this.values) as T[],
      };
    }
  }
  return {
    prepare: (sql) => new Statement(sql),
    async batch<T>(statements: GroupStatement[]) {
      sqliteDatabase.exec("BEGIN");
      try {
        const results = statements.map((stmt) =>
          (stmt as Statement).execute<T>(),
        );
        sqliteDatabase.exec("COMMIT");
        return results;
      } catch (error) {
        sqliteDatabase.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

function id() {
  idClock += 1;
  return newUuid7(start + idClock);
}

const users = {
  a: { auth: "auth-a", user: "" },
  b: { auth: "auth-b", user: "" },
  c: { auth: "auth-c", user: "" },
};
let groupId: string;
let otherGroupId: string;

function insertFixtures() {
  for (const key of ["a", "b", "c"] as const) {
    users[key].user = id();
    sqlite
      .prepare(
        "INSERT INTO groups_users (id, auth_user_id, display_name, status, created_at) VALUES (?, ?, ?, 'active', ?)",
      )
      .run(users[key].user, users[key].auth, key.toUpperCase(), now);
  }
  groupId = id();
  otherGroupId = id();
  sqlite
    .prepare(
      "INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at) VALUES (?, 'G', ?, 'shared', 'active', ?)",
    )
    .run(groupId, users.a.user, now);
  sqlite
    .prepare(
      "INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at) VALUES (?, 'J', ?, 'shared', 'active', ?)",
    )
    .run(otherGroupId, users.c.user, now);
  for (const key of ["a", "b"] as const) {
    sqlite
      .prepare(
        "INSERT INTO groups_members (group_id, user_id, joined_at, status) VALUES (?, ?, ?, 'active')",
      )
      .run(groupId, users[key].user, now);
  }
  sqlite
    .prepare(
      "INSERT INTO groups_members (group_id, user_id, joined_at, status) VALUES (?, ?, ?, 'active')",
    )
    .run(otherGroupId, users.c.user, now);
}

beforeEach(() => {
  sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync(migrations)
    .filter((file) => file.endsWith(".sql"))
    .sort()) {
    sqlite.exec(readFileSync(join(migrations, file), "utf8"));
  }
  db = database(sqlite);
  now = start;
  vi.spyOn(Date, "now").mockReturnValue(now);
  idClock = 0;
  insertFixtures();
});

afterEach(() => {
  vi.restoreAllMocks();
  sqlite.close();
});

function service(databaseOverride: GroupDatabase = db) {
  return catalogService({ db: databaseOverride, now: () => now });
}

function preBatchDatabase(beforeBatch: () => void): GroupDatabase {
  return {
    prepare: (sql) => db.prepare(sql),
    batch: (statements) => {
      beforeBatch();
      return db.batch(statements);
    },
  };
}

function racingDatabase(afterThirdStatement: () => void): GroupDatabase {
  return {
    prepare: (sql) => db.prepare(sql),
    async batch<T>(statements: GroupStatement[]) {
      sqlite.exec("BEGIN");
      try {
        const results: { results: T[] }[] = [];
        for (const [index, statement] of statements.entries()) {
          results.push(await statement.all<T>());
          if (index === 2) afterThirdStatement();
        }
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

function count(table: string) {
  return Number(sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n);
}

async function failure(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("Expected the operation to fail");
}

function insertTour(
  group: string,
  values: {
    name: string;
    merchSalesInfo?: string | null;
    officialUrl?: string | null;
  },
) {
  const tourId = id();
  sqlite
    .prepare(
      "INSERT INTO catalog_tours (id, group_id, name, merch_sales_info, official_url) VALUES (?, ?, ?, ?, ?)",
    )
    .run(
      tourId,
      group,
      values.name,
      values.merchSalesInfo ?? null,
      values.officialUrl ?? null,
    );
  return tourId;
}

function insertConcert(
  group: string,
  venueId: string,
  artistIds: string[] = [],
) {
  const concertId = id();
  sqlite
    .prepare(
      "INSERT INTO catalog_concerts (id, group_id, venue_id, title, date) VALUES (?, ?, ?, 'Concert', '2027-01-10')",
    )
    .run(concertId, group, venueId);
  for (const [index, artistId] of artistIds.entries()) {
    sqlite
      .prepare(
        "INSERT INTO catalog_concert_artists (concert_id, artist_id, position) VALUES (?, ?, ?)",
      )
      .run(concertId, artistId, index + 1);
  }
  return concertId;
}

describe("catalog master creation", () => {
  it("creates venues idempotently after normalizing input and rejects ID conflicts", async () => {
    const catalog = service();
    const venueId = id();
    const input = {
      id: venueId,
      name: "  Hall  ",
      nearestStation: "  ",
      memo: "  East exit  ",
    };
    const created = await catalog.createVenue(users.a.auth, groupId, input);
    expect(created.status).toBe(201);
    expect(created.venue).toEqual({
      id: venueId,
      name: "Hall",
      nearestStation: null,
      memo: "East exit",
      inUse: false,
    });

    const repeated = await catalog.createVenue(users.b.auth, groupId, {
      id: venueId,
      name: "Hall",
      nearestStation: "",
      memo: "East exit",
    });
    expect(repeated.status).toBe(200);
    expect(repeated.venue).toEqual(created.venue);
    expect(count("catalog_venues")).toBe(1);

    const different = await failure(
      catalog.createVenue(users.a.auth, groupId, {
        ...input,
        memo: "Different",
      }),
    );
    expect(different).toMatchObject({ code: "id_conflict" });
    const otherGroup = await failure(
      catalog.createVenue(users.c.auth, otherGroupId, input),
    );
    expect(otherGroup).toMatchObject({ code: "id_conflict" });
    expect(count("catalog_venues")).toBe(1);
  });

  it("creates artists with deterministic colors, retries by ID, and rejects normalized name duplicates", async () => {
    const catalog = service();
    const artistId = id();
    const created = await catalog.createArtist(users.a.auth, groupId, {
      id: artistId,
      name: " Artist One ",
    });
    expect(created.status).toBe(201);
    expect(created.artist).toMatchObject({
      id: artistId,
      name: "Artist One",
      inUse: false,
    });
    expect(artistColors).toContain(created.artist.color);

    const repeated = await catalog.createArtist(users.b.auth, groupId, {
      id: artistId,
      name: "Artist One",
    });
    expect(repeated.status).toBe(200);
    expect(repeated.artist).toEqual(created.artist);
    expect(count("catalog_artists")).toBe(1);

    const duplicate = await failure(
      catalog.createArtist(users.a.auth, groupId, {
        id: id(),
        name: "artist　one",
      }),
    );
    expect(duplicate).toMatchObject({
      code: "already_exists",
      details: { existingId: artistId },
    });
    const sameIdDifferentName = await failure(
      catalog.createArtist(users.a.auth, groupId, {
        id: artistId,
        name: "Another",
      }),
    );
    expect(sameIdDifferentName).toMatchObject({ code: "id_conflict" });
    const otherGroupSameId = await failure(
      catalog.createArtist(users.c.auth, otherGroupId, {
        id: artistId,
        name: "Artist One",
      }),
    );
    expect(otherGroupSameId).toMatchObject({ code: "id_conflict" });
    expect(count("catalog_artists")).toBe(1);
  });

  it("validates creation input before writing", async () => {
    const catalog = service();
    for (const input of [
      { id: "not-a-uuid", name: "Act" },
      { id: id(), name: "Act", unknown: true },
      { id: id(), name: "   " },
      { id: id(), name: "a".repeat(201) },
    ]) {
      const error = await failure(
        catalog.createArtist(users.a.auth, groupId, input),
      );
      expect(error).toMatchObject({ code: "invalid_input" });
    }
    for (const input of [
      { id: id(), name: "Hall", nearestStation: "a".repeat(201), memo: null },
      { id: id(), name: "Hall", nearestStation: null, memo: "a".repeat(1001) },
    ]) {
      const error = await failure(
        catalog.createVenue(users.a.auth, groupId, input),
      );
      expect(error).toMatchObject({ code: "invalid_input" });
    }
    expect(count("catalog_artists")).toBe(0);
    expect(count("catalog_venues")).toBe(0);
  });
});

describe("catalog master updates", () => {
  it("patches only sent venue fields, clears nullable fields, and leaves empty patches unchanged", async () => {
    const catalog = service();
    const venueId = id();
    await catalog.createVenue(users.a.auth, groupId, {
      id: venueId,
      name: "Hall",
      nearestStation: "Shibuya",
      memo: "East exit",
    });

    const partial = await catalog.updateVenue(users.a.auth, groupId, venueId, {
      memo: null,
    });
    expect(partial).toEqual({
      id: venueId,
      name: "Hall",
      nearestStation: "Shibuya",
      memo: null,
      inUse: false,
    });
    const unchanged = await catalog.updateVenue(
      users.a.auth,
      groupId,
      venueId,
      {},
    );
    expect(unchanged).toEqual(partial);
    const renamed = await catalog.updateVenue(users.a.auth, groupId, venueId, {
      name: "  New Hall  ",
      nearestStation: null,
    });
    expect(renamed).toMatchObject({
      name: "New Hall",
      nearestStation: null,
      memo: null,
    });

    const invalidName = await failure(
      catalog.updateVenue(users.a.auth, groupId, venueId, { name: null }),
    );
    expect(invalidName).toMatchObject({ code: "invalid_input" });
    const row = sqlite
      .prepare(
        "SELECT name, nearest_station AS nearestStation, memo FROM catalog_venues WHERE id = ?",
      )
      .get(venueId);
    expect(row).toEqual({ name: "New Hall", nearestStation: null, memo: null });
  });

  it("patches artist names and colors, and rejects duplicate normalized names with the existing ID", async () => {
    const catalog = service();
    const firstId = id();
    const secondId = id();
    await catalog.createArtist(users.a.auth, groupId, {
      id: firstId,
      name: "Artist One",
    });
    await catalog.createArtist(users.a.auth, groupId, {
      id: secondId,
      name: "Artist Two",
    });

    const updated = await catalog.updateArtist(
      users.a.auth,
      groupId,
      secondId,
      {
        name: " artist　two ",
        color: "#1565C0",
      },
    );
    expect(updated).toMatchObject({
      id: secondId,
      name: "artist　two",
      color: "#1565C0",
    });
    expect(
      sqlite
        .prepare("SELECT name_key AS nameKey FROM catalog_artists WHERE id = ?")
        .get(secondId),
    ).toEqual({ nameKey: "artisttwo" });

    const duplicate = await failure(
      catalog.updateArtist(users.a.auth, groupId, secondId, {
        name: "Artist One",
      }),
    );
    expect(duplicate).toMatchObject({
      code: "already_exists",
      details: { existingId: firstId },
    });
    expect(
      sqlite
        .prepare("SELECT name FROM catalog_artists WHERE id = ?")
        .get(secondId),
    ).toEqual({ name: "artist　two" });

    for (const input of [
      { name: null },
      { color: null },
      { color: "#FFFFFF" },
    ]) {
      const error = await failure(
        catalog.updateArtist(users.a.auth, groupId, secondId, input),
      );
      expect(error).toMatchObject({ code: "invalid_input" });
    }
  });

  it("maps a unique constraint race while renaming an artist to already_exists", async () => {
    const catalog = service();
    const targetId = id();
    const racingId = id();
    await catalog.createArtist(users.a.auth, groupId, {
      id: targetId,
      name: "Artist Two",
    });
    const racingDb = preBatchDatabase(() => {
      sqlite
        .prepare(
          "INSERT INTO catalog_artists (id, group_id, name, name_key, color) VALUES (?, ?, 'Artist Three', 'artistthree', '#C2185B')",
        )
        .run(racingId, groupId);
    });

    const error = await failure(
      service(racingDb).updateArtist(users.a.auth, groupId, targetId, {
        name: " Artist　Three ",
      }),
    );
    expect(error).toMatchObject({
      code: "already_exists",
      details: { existingId: racingId },
    });
    expect(
      sqlite
        .prepare("SELECT name FROM catalog_artists WHERE id = ?")
        .get(targetId),
    ).toEqual({ name: "Artist Two" });
  });

  it("lists and patches tours only in the acting group", async () => {
    const catalog = service();
    const tourId = insertTour(groupId, {
      name: "Spring Tour",
      merchSalesInfo: "17:00",
      officialUrl: "https://example.test/tour",
    });
    const otherTourId = insertTour(otherGroupId, { name: "Other Tour" });
    expect(await catalog.listTours(users.a.auth, groupId)).toEqual([
      {
        id: tourId,
        name: "Spring Tour",
        merchSalesInfo: "17:00",
        officialUrl: "https://example.test/tour",
      },
    ]);

    const updated = await catalog.updateTour(users.a.auth, groupId, tourId, {
      name: "  Summer Tour  ",
      merchSalesInfo: null,
      officialUrl: "https://example.test",
    });
    expect(updated).toEqual({
      id: tourId,
      name: "Summer Tour",
      merchSalesInfo: null,
      officialUrl: "https://example.test/",
    });
    expect(await catalog.updateTour(users.a.auth, groupId, tourId, {})).toEqual(
      updated,
    );
    const cleared = await catalog.updateTour(users.a.auth, groupId, tourId, {
      officialUrl: null,
    });
    expect(cleared).toEqual({ ...updated, officialUrl: null });
    expect((await catalog.listTours(users.a.auth, groupId))[0]).toEqual(
      cleared,
    );

    const missing = await failure(
      catalog.updateTour(users.a.auth, groupId, otherTourId, {
        name: "Stolen",
      }),
    );
    expect(missing).toMatchObject({ code: "not_found" });
    const invalidName = await failure(
      catalog.updateTour(users.a.auth, groupId, tourId, { name: null }),
    );
    expect(invalidName).toMatchObject({ code: "invalid_input" });
    const invalidUrl = await failure(
      catalog.updateTour(users.a.auth, groupId, tourId, {
        officialUrl: "ftp://example.test",
      }),
    );
    expect(invalidUrl).toMatchObject({ code: "invalid_input" });
  });
});

describe("catalog master deletion", () => {
  it("deletes unused venues and artists once and keeps used masters", async () => {
    const catalog = service();
    const venueId = id();
    const artistId = id();
    await catalog.createVenue(users.a.auth, groupId, {
      id: venueId,
      name: "Hall",
      nearestStation: null,
      memo: null,
    });
    await catalog.createArtist(users.a.auth, groupId, {
      id: artistId,
      name: "Act",
    });

    await expect(
      catalog.deleteVenue(users.a.auth, groupId, venueId),
    ).resolves.toBeUndefined();
    await expect(
      catalog.deleteArtist(users.a.auth, groupId, artistId),
    ).resolves.toBeUndefined();
    expect(count("catalog_venues")).toBe(0);
    expect(count("catalog_artists")).toBe(0);
    for (const operation of [
      () => catalog.deleteVenue(users.a.auth, groupId, venueId),
      () => catalog.deleteArtist(users.a.auth, groupId, artistId),
    ]) {
      const error = await failure(operation());
      expect(error).toMatchObject({ code: "not_found" });
    }

    const usedVenueId = id();
    const usedArtistId = id();
    await catalog.createVenue(users.a.auth, groupId, {
      id: usedVenueId,
      name: "Used Hall",
      nearestStation: null,
      memo: null,
    });
    await catalog.createArtist(users.a.auth, groupId, {
      id: usedArtistId,
      name: "Used Act",
    });
    insertConcert(groupId, usedVenueId, [usedArtistId]);
    for (const operation of [
      catalog.deleteVenue(users.a.auth, groupId, usedVenueId),
      catalog.deleteArtist(users.a.auth, groupId, usedArtistId),
    ]) {
      const error = await failure(operation);
      expect(error).toMatchObject({ code: "in_use" });
    }
    expect(count("catalog_venues")).toBe(1);
    expect(count("catalog_artists")).toBe(1);
  });
  it("maps foreign key races while deleting venues and artists to in_use", async () => {
    const catalog = service();
    const venueId = id();
    const artistId = id();
    await catalog.createVenue(users.a.auth, groupId, {
      id: venueId,
      name: "Race Hall",
      nearestStation: null,
      memo: null,
    });
    await catalog.createArtist(users.a.auth, groupId, {
      id: artistId,
      name: "Race Act",
    });
    const concertId = insertConcert(groupId, venueId);

    const artistRacingDb = racingDatabase(() => {
      sqlite
        .prepare(
          "INSERT INTO catalog_concert_artists (concert_id, artist_id, position) VALUES (?, ?, 1)",
        )
        .run(concertId, artistId);
    });
    const artistError = await failure(
      service(artistRacingDb).deleteArtist(users.a.auth, groupId, artistId),
    );
    expect(artistError).toMatchObject({ code: "in_use" });
    expect(count("catalog_artists")).toBe(1);

    const unusedVenueId = id();
    await catalog.createVenue(users.a.auth, groupId, {
      id: unusedVenueId,
      name: "Unused Hall",
      nearestStation: null,
      memo: null,
    });
    const venueRacingDb = racingDatabase(() => {
      sqlite
        .prepare(
          "INSERT INTO catalog_concerts (id, group_id, venue_id, title, date) VALUES (?, ?, ?, 'Racing concert', '2027-01-11')",
        )
        .run(id(), groupId, unusedVenueId);
    });
    const venueError = await failure(
      service(venueRacingDb).deleteVenue(users.a.auth, groupId, unusedVenueId),
    );
    expect(venueError).toMatchObject({ code: "in_use" });
    expect(
      sqlite
        .prepare("SELECT count(*) AS n FROM catalog_venues WHERE id = ?")
        .get(unusedVenueId),
    ).toEqual({ n: 1 });
  });
});

describe("catalog master authorization", () => {
  it("requires an active member for reads and writes, and rejects writes in a closing group", async () => {
    const catalog = service();
    const venueId = id();
    await catalog.createVenue(users.a.auth, groupId, {
      id: venueId,
      name: "Hall",
      nearestStation: null,
      memo: null,
    });

    for (const promise of [
      catalog.listVenues(null, groupId),
      catalog.createVenue(null, groupId, {
        id: id(),
        name: "Hall 2",
        nearestStation: null,
        memo: null,
      }),
      catalog.updateVenue(null, groupId, venueId, { name: "Hall 2" }),
      catalog.deleteVenue(null, groupId, venueId),
    ]) {
      const error = await failure(promise);
      expect(error).toMatchObject({ code: "unauthenticated" });
    }
    for (const promise of [
      catalog.listVenues(users.c.auth, groupId),
      catalog.createVenue(users.c.auth, groupId, {
        id: id(),
        name: "Hall 2",
        nearestStation: null,
        memo: null,
      }),
      catalog.updateVenue(users.c.auth, groupId, venueId, { name: "Hall 2" }),
      catalog.deleteVenue(users.c.auth, groupId, venueId),
    ]) {
      const error = await failure(promise);
      expect(error).toMatchObject({ code: "not_found" });
    }

    sqlite
      .prepare("UPDATE groups_groups SET status = 'disbanding' WHERE id = ?")
      .run(groupId);
    expect(await catalog.listVenues(users.a.auth, groupId)).toHaveLength(1);
    for (const promise of [
      catalog.createVenue(users.a.auth, groupId, {
        id: id(),
        name: "Hall 2",
        nearestStation: null,
        memo: null,
      }),
      catalog.updateVenue(users.a.auth, groupId, venueId, { name: "Hall 2" }),
      catalog.deleteVenue(users.a.auth, groupId, venueId),
    ]) {
      const error = await failure(promise);
      expect(error).toMatchObject({ code: "group_closing" });
    }
  });
});
