import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { catalogService } from "../../../src/contexts/catalog/index.ts";
import { GroupError, isUuid7, newUuid7 } from "../../../src/contexts/group/index.ts";
import type { GroupDatabase, GroupStatement } from "../../../src/contexts/group/index.ts";

const migrations = "db/migrations";
const start = Date.UTC(2027, 0, 1);
let sqlite: DatabaseSync;
let db: GroupDatabase;
let now: number;
let idClock: number;

function database(sqliteDatabase: DatabaseSync): GroupDatabase {
  class Statement implements GroupStatement {
    constructor(readonly sql: string, readonly values: (string | number | null)[] = []) {}
    bind(...values: (string | number | null)[]): Statement { return new Statement(this.sql, values); }
    async first<T>(): Promise<T | null> {
      return (sqliteDatabase.prepare(this.sql).get(...this.values) as T | undefined) ?? null;
    }
    async all<T>(): Promise<{ results: T[] }> { return this.execute<T>(); }
    execute<T>(): { results: T[] } {
      return { results: sqliteDatabase.prepare(this.sql).all(...this.values) as T[] };
    }
  }
  return {
    prepare: (sql) => new Statement(sql),
    async batch<T>(statements: GroupStatement[]) {
      sqliteDatabase.exec("BEGIN");
      try {
        const results = statements.map((stmt) => (stmt as Statement).execute<T>());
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
  a: { auth: "auth-a", user: "", name: "Aya" },
  b: { auth: "auth-b", user: "", name: "Ben" },
  c: { auth: "auth-c", user: "", name: "Coco" },
};
let groupId: string;
let otherGroupId: string;
let concertId: string;
let otherConcertId: string;
let artistAId: string;
let artistBId: string;
let unattachedArtistId: string;
let otherGroupArtistId: string;

function insertFixtures() {
  for (const key of ["a", "b", "c"] as const) {
    users[key].user = id();
    sqlite.prepare("INSERT INTO auth_user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 0, ?, ?)")
      .run(users[key].auth, users[key].name, `${key}@example.invalid`, now, now);
    sqlite.prepare("INSERT INTO auth_session (id, userId, token, expiresAt, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)")
      .run(`session-${key}`, users[key].auth, `token-${key}`, now + 60_000, now, now);
    sqlite.prepare("INSERT INTO groups_users (id, auth_user_id, display_name, status, created_at) VALUES (?, ?, ?, 'active', ?)")
      .run(users[key].user, users[key].auth, users[key].name, now);
  }
  groupId = id();
  otherGroupId = id();
  sqlite.prepare("INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at) VALUES (?, 'G', ?, 'shared', 'active', ?)")
    .run(groupId, users.a.user, now);
  sqlite.prepare("INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at) VALUES (?, 'J', ?, 'shared', 'active', ?)")
    .run(otherGroupId, users.c.user, now);
  for (const key of ["a", "b"] as const) {
    sqlite.prepare("INSERT INTO groups_members (group_id, user_id, joined_at, status) VALUES (?, ?, ?, 'active')")
      .run(groupId, users[key].user, now);
  }
  sqlite.prepare("INSERT INTO groups_members (group_id, user_id, joined_at, status) VALUES (?, ?, ?, 'active')")
    .run(otherGroupId, users.c.user, now);

  const venueId = id();
  const otherVenueId = id();
  artistAId = id();
  artistBId = id();
  unattachedArtistId = id();
  otherGroupArtistId = id();
  concertId = id();
  otherConcertId = id();
  sqlite.prepare("INSERT INTO catalog_venues (id, group_id, name) VALUES (?, ?, 'Hall')").run(venueId, groupId);
  sqlite.prepare("INSERT INTO catalog_venues (id, group_id, name) VALUES (?, ?, 'Other hall')").run(otherVenueId, otherGroupId);
  for (const [artistId, name, color] of [
    [artistAId, "Artist A", "#C2185B"],
    [artistBId, "Artist B", "#1565C0"],
    [unattachedArtistId, "Unattached", "#2E7D32"],
  ] as const) {
    sqlite.prepare("INSERT INTO catalog_artists (id, group_id, name, name_key, color) VALUES (?, ?, ?, ?, ?)")
      .run(artistId, groupId, name, name.toLowerCase().replaceAll(" ", ""), color);
  }
  sqlite.prepare("INSERT INTO catalog_artists (id, group_id, name, name_key, color) VALUES (?, ?, 'Other artist', 'otherartist', '#6A1B9A')")
    .run(otherGroupArtistId, otherGroupId);
  sqlite.prepare("INSERT INTO catalog_concerts (id, group_id, venue_id, title, date) VALUES (?, ?, ?, 'Festival', '2027-01-10')")
    .run(concertId, groupId, venueId);
  sqlite.prepare("INSERT INTO catalog_concerts (id, group_id, venue_id, title, date) VALUES (?, ?, ?, 'Other concert', '2027-01-10')")
    .run(otherConcertId, otherGroupId, otherVenueId);
  sqlite.prepare("INSERT INTO catalog_concert_artists (concert_id, artist_id, position) VALUES (?, ?, 1)").run(concertId, artistAId);
  sqlite.prepare("INSERT INTO catalog_concert_artists (concert_id, artist_id, position) VALUES (?, ?, 2)").run(concertId, artistBId);
}

beforeEach(() => {
  sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(migrations).filter((file) => file.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(join(migrations, file), "utf8"));
  }
  db = database(sqlite);
  now = start;
  idClock = 0;
  insertFixtures();
});

afterEach(() => {
  sqlite.close();
});

function service() {
  return catalogService({ db, now: () => now });
}

function count(table: string) {
  return Number(sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n);
}

async function expectGroupError(promise: Promise<unknown>, code: string) {
  const error = await promise.then(() => null).catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(GroupError);
  if (!(error instanceof GroupError)) throw new Error(`Expected GroupError ${code}`);
  expect(error.code).toBe(code);
  return error;
}

function songs(length: number, artistEvery = 0) {
  return Array.from({ length }, (_, index) => ({
    title: `Song ${index + 1}`,
    note: null,
    artistId: artistEvery > 0 && (index + 1) % artistEvery === 0 ? artistAId : null,
  }));
}

describe("setlist read and save", () => {
  it("returns an empty version 0 setlist, then saves and reads 20 items in order", async () => {
    const empty = await service().readSetlist(users.a.auth, groupId, concertId);
    expect(empty).toEqual({ version: 0, items: [], updatedBy: null, updatedAt: null });

    const input = Array.from({ length: 20 }, (_, index) => ({
      title: `Song ${index + 1}`,
      note: index === 0 ? "アンコール" : null,
      artistId: index === 0 ? artistAId : null,
    }));
    const saved = await service().saveSetlist(users.b.auth, groupId, concertId, { version: 0, items: input });
    expect(saved.version).toBe(1);
    expect(saved.updatedBy).toBe(users.b.name);
    expect(saved.updatedAt).toBe(now);
    expect(saved.items.map((item) => item.position)).toEqual(Array.from({ length: 20 }, (_, index) => index + 1));
    expect(saved.items.map((item) => item.title)).toEqual(input.map((item) => item.title));
    expect(saved.items[0]).toMatchObject({ note: "アンコール", artistId: artistAId });
    expect(new Set(saved.items.map((item) => item.id)).size).toBe(20);
    for (const item of saved.items) expect(isUuid7(item.id)).toBe(true);

    const read = await service().readSetlist(users.a.auth, groupId, concertId);
    expect(read).toEqual(saved);
  });

  it("normalizes missing and null optional values and rejects a blank title without changing the setlist", async () => {
    const saved = await service().saveSetlist(users.a.auth, groupId, concertId, {
      version: 0,
      items: [{ title: "  First song  " }, { title: "Second song", note: null, artistId: null }],
    });
    expect(saved.items).toMatchObject([
      { title: "First song", note: null, artistId: null },
      { title: "Second song", note: null, artistId: null },
    ]);

    const rejected = await expectGroupError(service().saveSetlist(users.a.auth, groupId, concertId, {
      version: 1,
      items: [{ title: "   ", note: null, artistId: null }],
    }), "invalid_input");
    expect(rejected.details.errors).toEqual([{ path: "items.0.title", code: "required" }]);
    const current = await service().readSetlist(users.a.auth, groupId, concertId);
    expect(current.items).toEqual(saved.items);
    expect(current.version).toBe(1);
  });

  it("accepts title 200, note 1000, 0 items and 100 items, and rejects over-limit input", async () => {
    const zero = await service().saveSetlist(users.a.auth, groupId, concertId, { version: 0, items: [] });
    expect(zero).toMatchObject({ version: 1, items: [] });
    expect(count("catalog_setlists")).toBe(1);
    expect(count("catalog_setlist_items")).toBe(0);

    const exact = await service().saveSetlist(users.a.auth, groupId, concertId, {
      version: 1,
      items: [{ title: "🎸".repeat(200), note: "🎹".repeat(1000), artistId: artistBId }],
    });
    expect(exact.items[0]).toMatchObject({ title: "🎸".repeat(200), note: "🎹".repeat(1000), artistId: artistBId });

    const hundred = await service().saveSetlist(users.a.auth, groupId, concertId, { version: 2, items: songs(100) });
    expect(hundred.version).toBe(3);
    expect(hundred.items).toHaveLength(100);
    expect(hundred.items.at(-1)).toMatchObject({ position: 100, title: "Song 100" });

    for (const input of [
      { version: 3, items: songs(101) },
      { version: 3, items: [{ title: "🎸".repeat(201), note: null, artistId: null }] },
      { version: 3, items: [{ title: "Song", note: "🎹".repeat(1001), artistId: null }] },
    ]) {
      await expectGroupError(service().saveSetlist(users.a.auth, groupId, concertId, input), "invalid_input");
    }
    expect(count("catalog_setlist_items")).toBe(100);
    expect((await service().readSetlist(users.a.auth, groupId, concertId)).version).toBe(3);
  });

  it("rejects malformed input before writing", async () => {
    const manyArtists = Array.from({ length: 21 }, () => id());
    const inputs: unknown[] = [
      { version: 0, items: [], unknown: true },
      { items: [] },
      { version: "0", items: [] },
      { version: -1, items: [] },
      { version: 0.5, items: [] },
      { version: 0, items: {} },
      { version: 0, items: [{ title: "Song", position: 1 }] },
      { version: 0, items: [{ title: "Song", artistId: "not-a-uuid" }] },
      { version: 0, items: manyArtists.map((artistId, index) => ({ title: `Song ${index}`, artistId })) },
    ];
    for (const input of inputs) {
      await expectGroupError(service().saveSetlist(users.a.auth, groupId, concertId, input), "invalid_input");
    }
    expect(count("catalog_setlists")).toBe(0);
    expect(count("catalog_setlist_items")).toBe(0);
  });

  it("uses one batch with membership, concert, artist and version guards before the writes", async () => {
    const originalBatch = db.batch.bind(db);
    const batches: string[][] = [];
    db.batch = async <T,>(statements: GroupStatement[]) => {
      batches.push(statements.map((statement) => (statement as unknown as { sql: string }).sql));
      return originalBatch<T>(statements);
    };

    const saved = await service().saveSetlist(users.a.auth, groupId, concertId, {
      version: 0,
      items: [{ title: "Song", note: null, artistId: artistAId }],
    });
    expect(saved.version).toBe(1);
    expect(batches).toHaveLength(1);
    const statements = batches[0];
    expect(statements[0]).toContain("groups_members");
    expect(statements[1]).toContain("catalog_concerts");
    expect(statements[2]).toContain("catalog_concert_artists");
    expect(statements[2]).toContain("catalog_artists");
    expect(statements[2]).toContain("a.group_id = c.group_id");
    expect(statements[3]).toContain("catalog_setlists");
    const deleteIndex = statements.findIndex((sql) => sql.includes("DELETE FROM catalog_setlist_items"));
    const headIndex = statements.findIndex((sql) => sql.includes("INSERT INTO catalog_setlists"));
    const itemIndex = statements.findIndex((sql) => sql.includes("INSERT INTO catalog_setlist_items"));
    expect(deleteIndex).toBe(4);
    expect(headIndex).toBe(5);
    expect(itemIndex).toBe(6);
  });

  it("checks the artist again in the write batch when the performer row disappears after validation", async () => {
    const originalBatch = db.batch.bind(db);
    db.batch = async <T,>(statements: GroupStatement[]) => {
      sqlite.prepare("DELETE FROM catalog_concert_artists WHERE concert_id = ? AND artist_id = ?").run(concertId, artistAId);
      return originalBatch<T>(statements);
    };

    await expectGroupError(service().saveSetlist(users.a.auth, groupId, concertId, {
      version: 0,
      items: [{ title: "Song", note: null, artistId: artistAId }],
    }), "invalid_input");
    expect(count("catalog_setlists")).toBe(0);
    expect(count("catalog_setlist_items")).toBe(0);
  });
});

describe("setlist authorization and artist boundaries", () => {
  it("hides missing and other-group concerts and rejects writes by non-members", async () => {
    await expectGroupError(service().readSetlist(null, groupId, concertId), "unauthenticated");
    await expectGroupError(service().readSetlist(users.c.auth, groupId, concertId), "not_found");
    await expectGroupError(service().readSetlist(users.a.auth, groupId, otherConcertId), "not_found");
    await expectGroupError(service().readSetlist(users.a.auth, groupId, id()), "not_found");

    for (const [auth, target] of [
      [null, concertId],
      [users.c.auth, concertId],
      [users.a.auth, otherConcertId],
    ] as const) {
      await expectGroupError(service().saveSetlist(auth, groupId, target, { version: 0, items: [] }), auth === null ? "unauthenticated" : "not_found");
    }
    expect(count("catalog_setlists")).toBe(0);
  });

  it("rejects artists that are not performers, including a cross-group artist joined by bad data", async () => {
    for (const artistId of [unattachedArtistId, otherGroupArtistId]) {
      await expectGroupError(service().saveSetlist(users.a.auth, groupId, concertId, {
        version: 0,
        items: [{ title: "Song", note: null, artistId }],
      }), "invalid_input");
    }

    sqlite.prepare("INSERT INTO catalog_concert_artists (concert_id, artist_id, position) VALUES (?, ?, 99)")
      .run(concertId, otherGroupArtistId);
    await expectGroupError(service().saveSetlist(users.a.auth, groupId, concertId, {
      version: 0,
      items: [{ title: "Song", note: null, artistId: otherGroupArtistId }],
    }), "invalid_input");
    expect(count("catalog_setlists")).toBe(0);
    expect(count("catalog_setlist_items")).toBe(0);
  });

  it("returns group_closing for writes in a disbanding group but keeps reads available", async () => {
    sqlite.prepare("UPDATE groups_groups SET status = 'disbanding' WHERE id = ?").run(groupId);
    expect((await service().readSetlist(users.a.auth, groupId, concertId)).version).toBe(0);
    await expectGroupError(service().saveSetlist(users.a.auth, groupId, concertId, { version: 0, items: [] }), "group_closing");
  });
});

describe("setlist versions, retries and races", () => {
  it("rejects stale versions with the current items and does not overwrite them", async () => {
    const first = await service().saveSetlist(users.a.auth, groupId, concertId, {
      version: 0,
      items: [{ title: "First", note: null, artistId: artistAId }],
    });
    const second = await service().saveSetlist(users.b.auth, groupId, concertId, {
      version: first.version,
      items: [{ title: "Current", note: "MC", artistId: artistBId }],
    });
    expect(second.version).toBe(2);

    const error = await expectGroupError(service().saveSetlist(users.a.auth, groupId, concertId, {
      version: 0,
      items: [{ title: "Overwrite", note: null, artistId: null }],
    }), "stale_version");
    expect(error.details.current).toMatchObject({
      version: 2,
      items: [{ title: "Current", note: "MC", artistId: artistBId, position: 1 }],
    });
    expect(await service().readSetlist(users.a.auth, groupId, concertId)).toEqual(second);
  });

  it("returns stale_version before rejecting an artist that left the concert", async () => {
    await service().saveSetlist(users.a.auth, groupId, concertId, {
      version: 0,
      items: [{ title: "First", note: null, artistId: artistAId }],
    });
    await service().saveSetlist(users.b.auth, groupId, concertId, {
      version: 1,
      items: [{ title: "Current", note: null, artistId: artistBId }],
    });
    sqlite.prepare("DELETE FROM catalog_concert_artists WHERE concert_id = ? AND artist_id = ?").run(concertId, artistAId);
    await expectGroupError(service().saveSetlist(users.a.auth, groupId, concertId, {
      version: 1,
      items: [{ title: "Old", note: null, artistId: artistAId }],
    }), "stale_version");
  });

  it("reads the version and items from one snapshot when another save lands during the read", async () => {
    const first = await service().saveSetlist(users.a.auth, groupId, concertId, {
      version: 0,
      items: [{ title: "Before", note: null, artistId: artistAId }],
    });
    const overwrite = () => {
      sqlite.prepare("UPDATE catalog_setlists SET version = 2, updated_by = ?, updated_at = ? WHERE concert_id = ?")
        .run(users.b.user, now + 1, concertId);
      sqlite.prepare("DELETE FROM catalog_setlist_items WHERE concert_id = ?").run(concertId);
      sqlite.prepare("INSERT INTO catalog_setlist_items (id, concert_id, position, title, artist_id, note) VALUES (?, ?, 1, 'After', ?, NULL)")
        .run(id(), concertId, artistBId);
    };
    let raced = false;
    const originalPrepare = db.prepare.bind(db);
    const wrapStatement = (statement: GroupStatement): GroupStatement => ({
      bind: (...values) => wrapStatement(statement.bind(...values)),
      first: async <T,>() => {
        const result = await statement.first<T>();
        if (!raced) {
          raced = true;
          overwrite();
        }
        return result;
      },
      all: async <T,>() => {
        const result = await statement.all<T>();
        if (!raced) {
          raced = true;
          overwrite();
        }
        return result;
      },
    });
    const racingDb: GroupDatabase = {
      ...db,
      prepare: (sql) => {
        const statement = originalPrepare(sql);
        return sql.includes("FROM catalog_setlists s") ? wrapStatement(statement) : statement;
      },
    };

    const read = await catalogService({ db: racingDb, now: () => now }).readSetlist(users.a.auth, groupId, concertId);
    expect(raced).toBe(true);
    expect(read.version).toBe(1);
    expect(read.items).toEqual(first.items);
  });

  it("treats the same retry as successful without comparing server-generated item IDs", async () => {
    const input = {
      version: 0,
      items: [
        { title: "First", note: null, artistId: artistAId },
        { title: "Second", note: "アンコール", artistId: null },
      ],
    };
    const first = await service().saveSetlist(users.a.auth, groupId, concertId, input);
    const retry = await service().saveSetlist(users.a.auth, groupId, concertId, input);
    expect(retry).toEqual(first);
    expect(retry.version).toBe(1);
    expect(count("catalog_setlist_items")).toBe(2);

    await expectGroupError(service().saveSetlist(users.b.auth, groupId, concertId, input), "stale_version");
    await expectGroupError(service().saveSetlist(users.a.auth, groupId, concertId, {
      ...input,
      items: [{ ...input.items[0], title: "Different" }, input.items[1]],
    }), "stale_version");
    expect(count("catalog_setlist_items")).toBe(2);
    expect((await service().readSetlist(users.a.auth, groupId, concertId)).version).toBe(1);
  });

  it("makes exactly one of two concurrent version 0 saves succeed", async () => {
    const originalBatch = db.batch.bind(db);
    let entered = 0;
    let release = () => {};
    const bothEntered = new Promise<void>((resolve) => {
      release = resolve;
    });
    db.batch = async <T,>(statements: GroupStatement[]) => {
      entered += 1;
      if (entered === 2) release();
      await bothEntered;
      return originalBatch<T>(statements);
    };

    const firstInput = { version: 0, items: [{ title: "A song", note: null, artistId: artistAId }] };
    const secondInput = { version: 0, items: [{ title: "B song", note: null, artistId: artistBId }] };
    const results = await Promise.allSettled([
      service().saveSetlist(users.a.auth, groupId, concertId, firstInput),
      service().saveSetlist(users.b.auth, groupId, concertId, secondInput),
    ]);
    expect(entered).toBe(2);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((result) => result.status === "rejected");
    if (rejected?.status !== "rejected") throw new Error("One save must be rejected");
    expect(rejected.reason).toBeInstanceOf(GroupError);
    expect((rejected.reason as GroupError).code).toBe("stale_version");
    expect(count("catalog_setlists")).toBe(1);
    expect(count("catalog_setlist_items")).toBe(1);
    const stored = sqlite.prepare("SELECT title FROM catalog_setlist_items WHERE concert_id = ?").get(concertId);
    expect(["A song", "B song"]).toContain(String(stored?.title));
  });
});
