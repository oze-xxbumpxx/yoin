import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { groupRequest } from "../../../routes/api/_group.ts";
import { artistColors } from "../../../src/contexts/catalog/index.ts";
import { newUuid7 } from "../../../src/contexts/group/index.ts";
import type { GroupDatabase, GroupStatement, RegistrationSession } from "../../../src/contexts/group/index.ts";

const migrations = "db/migrations";
const start = Date.UTC(2027, 0, 1);
const origin = "https://yoin.test";
let sqlite: DatabaseSync;
let sendSqlite: DatabaseSync;
let db: GroupDatabase;
let sendDb: GroupDatabase;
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

function session(name: "a" | "b" | "c"): RegistrationSession {
  return { authSessionId: `session-${name}`, authUserId: `auth-${name}`, registrationTicketId: null, recoveryId: null };
}

const users = {
  a: { auth: "auth-a", user: "", name: "Aya" },
  b: { auth: "auth-b", user: "", name: "Ben" },
  c: { auth: "auth-c", user: "", name: "Coco" },
};
let groupId: string;
let otherGroupId: string;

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
}

beforeEach(() => {
  sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(migrations).filter((file) => file.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(join(migrations, file), "utf8"));
  }
  db = database(sqlite);
  sendSqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(migrations, "send-log")).filter((file) => file.endsWith(".sql")).sort()) {
    sendSqlite.exec(readFileSync(join(migrations, "send-log", file), "utf8"));
  }
  sendDb = database(sendSqlite);
  now = start;
  vi.spyOn(Date, "now").mockReturnValue(now);
  idClock = 0;
  insertFixtures();
});

afterEach(() => {
  vi.restoreAllMocks();
  sqlite.close();
  sendSqlite.close();
});

async function api(operation: Parameters<typeof groupRequest>[0], options: {
  as?: "a" | "b" | "c" | null; id?: string; resourceId?: string; input?: unknown; method?: "GET" | "POST" | "PATCH" | "DELETE";
  query?: string;
} = {}) {
  const method = options.method ?? (options.input === undefined ? "GET" : "POST");
  const headers = new Headers({ Origin: origin });
  if (options.input !== undefined) headers.set("Content-Type", "application/json");
  const response = await groupRequest(operation, new Request(origin + "/api/test" + (options.query ?? ""), {
    method, headers, ...(options.input === undefined ? {} : { body: JSON.stringify(options.input) }),
  }), {
    DB: db, SEND_LOG_DB: sendDb, BETTER_AUTH_SECRET: "fixture-auth", INVITE_TOKEN_SECRET: "fixture-invite",
    RECOVERY_TOKEN_SECRET: "fixture-recovery", SETUP_PASSPHRASE: "fixture-setup", MAINTENANCE: "0",
  }, options.as === null ? null : session(options.as ?? "a"), options.id ?? groupId, options.resourceId ?? "");
  return {
    status: response.status,
    body: response.status === 204 ? null : await response.json() as Record<string, unknown> | unknown[],
    headers: response.headers,
  };
}

function count(table: string) {
  return Number(sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n);
}

function insertOtherCatalog() {
  const venue = id();
  const artist = id();
  sqlite.prepare("INSERT INTO catalog_venues (id, group_id, name) VALUES (?, ?, 'Other venue')").run(venue, otherGroupId);
  sqlite.prepare("INSERT INTO catalog_artists (id, group_id, name, name_key, color) VALUES (?, ?, 'Other artist', 'otherartist', '#C2185B')")
    .run(artist, otherGroupId);
  return { venue, artist };
}

const completeInput = () => ({
  id: id(),
  title: "Spring Live",
  date: "2027-01-10",
  doorsOpenAt: "17:30",
  startsAt: "18:00",
  officialUrl: "https://example.test/live",
  venue: { name: "Hall", nearestStation: "Shibuya", memo: null },
  artists: [{ name: "First Act" }, { name: "Second Act" }],
});

describe("A07 concert draft authorization and idempotent writes", () => {
  it("lets members read catalog data but shows and permits draft writes only for the creator", async () => {
    for (const operation of ["artists", "venues", "listConcertDrafts", "concerts"] as const) {
      const response = await api(operation, { as: null });
      expect(response.status).toBe(401);
    }
    for (const operation of ["artists", "venues", "listConcertDrafts", "concerts"] as const) {
      const response = await api(operation, { as: "c" });
      expect(response.status).toBe(404);
    }

    const input = completeInput();
    const created = await api("createConcertDraft", { input });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      id: input.id, title: input.title, date: input.date, doorsOpenAt: input.doorsOpenAt, startsAt: input.startsAt,
      venue: input.venue, artists: input.artists,
    });
    expect(created.body).toMatchObject({ createdAt: expect.stringMatching(/\+09:00$/u) });

    const ownerList = await api("listConcertDrafts");
    const memberList = await api("listConcertDrafts", { as: "b" });
    expect(ownerList.body).toEqual([created.body]);
    expect(memberList.body).toEqual([]);

    for (const [operation, method] of [["updateConcertDraft", "PATCH"], ["deleteConcertDraft", "DELETE"], ["confirmConcertDraft", "POST"]] as const) {
      const inputFor = operation === "confirmConcertDraft" ? { concertIds: [id()] } : operation === "updateConcertDraft" ? { title: "Changed" } : {};
      const denied = await api(operation, {
        as: "b", resourceId: input.id, input: inputFor, method,
      });
      expect(denied.status).toBe(403);
      expect(denied.body).toMatchObject({ code: "forbidden" });
    }
    for (const [operation, method] of [["updateConcertDraft", "PATCH"], ["deleteConcertDraft", "DELETE"], ["confirmConcertDraft", "POST"]] as const) {
      const missing = await api(operation, {
        resourceId: id(), input: operation === "confirmConcertDraft" ? { concertIds: [id()] } : operation === "updateConcertDraft" ? { title: "Changed" } : {}, method,
      });
      expect(missing.status).toBe(404);
    }

    const repeated = await api("createConcertDraft", { input });
    expect(repeated.status).toBe(200);
    expect(repeated.body).toEqual(created.body);
    const conflict = await api("createConcertDraft", { input: { ...input, title: "Different" } });
    expect(conflict.status).toBe(409);
    expect(conflict.body).toMatchObject({ code: "id_conflict" });
    expect(count("catalog_drafts")).toBe(1);
  });


  it("rejects unknown keys and invalid formats, while PATCH preserves omitted fields and clears nulls", async () => {
    const input = completeInput();
    for (const bad of [
      { ...input, unknown: true },
      { ...input, id: "not-a-uuid" },
      { ...input, date: "2027-02-30" },
      { ...input, startsAt: "24:00" },
      { ...input, officialUrl: "javascript:alert(1)" },
    ]) {
      const response = await api("createConcertDraft", { input: bad });
      expect(response.status).toBe(422);
      expect(response.body).toMatchObject({ code: "invalid_input" });
    }
    expect((await api("createConcertDraft", { input })).status).toBe(201);
    const patched = await api("updateConcertDraft", { resourceId: input.id, input: { title: null }, method: "PATCH" });
    expect(patched.status).toBe(200);
    expect(patched.body).toMatchObject({ title: null, date: input.date, startsAt: input.startsAt });
    const stored = sqlite.prepare("SELECT payload FROM catalog_drafts WHERE id = ?").get(input.id);
    expect(JSON.parse(String(stored?.payload))).toMatchObject({ title: null, date: input.date });
  });

  it("merges concurrent PATCHes instead of overwriting fields the request omitted", async () => {
    const input = completeInput();
    await api("createConcertDraft", { input });
    const [renamed, moved] = await Promise.all([
      api("updateConcertDraft", { resourceId: input.id, input: { title: "Changed title" }, method: "PATCH" }),
      api("updateConcertDraft", { resourceId: input.id, input: { date: "2027-01-11" }, method: "PATCH" }),
    ]);
    expect(renamed.status).toBe(200);
    expect(moved.status).toBe(200);
    const drafts = await api("listConcertDrafts");
    expect(drafts.body).toMatchObject([{ id: input.id, title: "Changed title", date: "2027-01-11", startsAt: input.startsAt }]);
  });

  it("confirms the newest draft when an update commits during confirmation", async () => {
    const input = completeInput();
    await api("createConcertDraft", { input });
    const concertId = id();
    const originalBatch = db.batch.bind(db);
    db.batch = async <T,>(statements: GroupStatement[]) => {
      const writesConcert = statements.some((statement) => ((statement as { sql?: string }).sql ?? "").includes("INSERT INTO catalog_concerts"));
      if (writesConcert) {
        const row = sqlite.prepare("SELECT payload FROM catalog_drafts WHERE id = ?").get(input.id) as { payload?: string } | undefined;
        if (row?.payload !== undefined) {
          const payload = JSON.parse(row.payload) as Record<string, unknown>;
          payload.title = "Changed during confirm";
          sqlite.prepare("UPDATE catalog_drafts SET payload = ? WHERE id = ?").run(JSON.stringify(payload), input.id);
        }
      }
      return originalBatch<T>(statements);
    };
    const confirmed = await api("confirmConcertDraft", { resourceId: input.id, input: { concertIds: [concertId] } });
    expect(confirmed.status).toBe(201);
    expect(count("catalog_drafts")).toBe(0);
    expect(count("catalog_concerts")).toBe(1);
    const detail = await api("concert", { resourceId: concertId });
    expect(detail.body).toMatchObject({ id: concertId, title: "Changed during confirm" });
  });

  it("rejects cross-group venue and artist IDs as not found on create and update", async () => {
    const other = insertOtherCatalog();
    for (const input of [
      { ...completeInput(), venue: { venueId: other.venue } },
      { ...completeInput(), artists: [{ artistId: other.artist }] },
    ]) {
      const response = await api("createConcertDraft", { input });
      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({ code: "not_found" });
    }
    const draft = await api("createConcertDraft", { input: completeInput() });
    expect(draft.status).toBe(201);
    for (const input of [
      { venue: { venueId: other.venue } },
      { artists: [{ artistId: other.artist }] },
    ]) {
      const response = await api("updateConcertDraft", { resourceId: (draft.body as { id: string }).id, input, method: "PATCH" });
      expect(response.status).toBe(404);
    }
    expect(count("catalog_drafts")).toBe(1);
  });


  it("treats another group's draft as not found without exposing it", async () => {
    const otherDraft = id();
    sqlite.prepare(`INSERT INTO catalog_drafts (id, group_id, created_by, source, payload, created_at)
      VALUES (?, ?, ?, 'manual', ?, ?)`).run(otherDraft, otherGroupId, users.c.user, JSON.stringify({
      title: "Other draft", date: "2027-01-10", doorsOpenAt: null, startsAt: null, officialUrl: null, venue: null, artists: [],
    }), now);
    expect(await api("listConcertDrafts")).toMatchObject({ status: 200, body: [] });
    for (const [operation, method, input] of [
      ["updateConcertDraft", "PATCH", { title: "Changed" }],
      ["deleteConcertDraft", "DELETE", {}],
      ["confirmConcertDraft", "POST", { concertIds: [id()] }],
    ] as const) {
      const response = await api(operation, { resourceId: otherDraft, input, method });
      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({ code: "not_found" });
    }
  });

  it("confirms atomically, reuses normalized artist names, and retries without duplicating concerts", async () => {
    const input = completeInput();
    await api("createConcertDraft", { input });
    const concertId = id();
    const confirmed = await api("confirmConcertDraft", { resourceId: input.id, input: { concertIds: [concertId] } });
    expect(confirmed.status).toBe(201);
    expect(confirmed.body).toEqual({ concertIds: [concertId] });
    expect(count("catalog_drafts")).toBe(0);
    expect(count("catalog_concerts")).toBe(1);
    expect(count("catalog_venues")).toBe(1);
    expect(count("catalog_artists")).toBe(2);

    const retried = await api("confirmConcertDraft", { resourceId: input.id, input: { concertIds: [concertId] } });
    expect(retried.status).toBe(200);
    expect(retried.body).toEqual({ concertIds: [concertId] });
    expect(count("catalog_concerts")).toBe(1);

    const artists = await api("artists");
    expect(artists.status).toBe(200);
    expect((artists.body as { color: string }[]).map((artist) => artist.color))
      .toEqual(expect.arrayContaining([expect.stringMatching(/^#(?:[0-9A-F]{6})$/u)]));
    for (const artist of artists.body as { color: string }[]) expect(artistColors).toContain(artist.color);
    expect((artists.body as { inUse: boolean }[]).every((artist) => artist.inUse)).toBe(true);

    const list = await api("concerts", { query: "?when=upcoming" });
    expect(list.status).toBe(200);
    expect(list.body).toMatchObject([{
      id: concertId, title: input.title, date: input.date, doorsOpenAt: input.doorsOpenAt, startsAt: input.startsAt,
      venue: { name: "Hall", nearestStation: "Shibuya" },
      artists: [{ name: "First Act", position: 1 }, { name: "Second Act", position: 2 }],
    }]);
    const detail = await api("concert", { resourceId: concertId });
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({ id: concertId, title: input.title, officialUrl: input.officialUrl });

    const secondDraft = {
      ...completeInput(), id: id(), title: "Second Live", artists: [{ name: "Second Act" }, { name: "　Ｆｉｒｓｔ　Ａｃｔ　" }],
    };
    await api("createConcertDraft", { input: secondDraft });
    const secondConcert = id();
    expect((await api("confirmConcertDraft", { resourceId: secondDraft.id, input: { concertIds: [secondConcert] } })).status).toBe(201);
    expect(count("catalog_artists")).toBe(2);
    const rows = sqlite.prepare("SELECT artist_id AS artistId FROM catalog_concert_artists WHERE concert_id = ? ORDER BY position").all(secondConcert);
    const firstRows = sqlite.prepare("SELECT artist_id AS artistId FROM catalog_concert_artists WHERE concert_id = ? ORDER BY position").all(concertId);
    expect(String(rows[1]?.artistId)).toBe(String(firstRows[0]?.artistId));
    const secondDetail = await api("concert", { resourceId: secondConcert });
    expect((secondDetail.body as { artists: { name: string; position: number }[] }).artists.map((artist) => artist.name))
      .toEqual(["Second Act", "First Act"]);
  });

  it("returns field errors for incomplete drafts and invalid confirm IDs without writing any row", async () => {
    const draftId = id();
    const create = await api("createConcertDraft", { input: { id: draftId } });
    expect(create.status).toBe(201);
    for (const concertIds of [[], [id(), id()], ["not-a-uuid"]]) {
      const response = await api("confirmConcertDraft", { resourceId: draftId, input: { concertIds } });
      expect(response.status).toBe(422);
      expect(response.body).toMatchObject({ code: "invalid_input", errors: [{ path: "concertIds", code: "invalid" }] });
    }
    const response = await api("confirmConcertDraft", { resourceId: draftId, input: { concertIds: [id()] } });
    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({ code: "invalid_input" });
    const errors = (response.body as { errors: { path: string; code: string }[] }).errors;
    expect(errors).toEqual(expect.arrayContaining([
      { path: "title", code: "required" }, { path: "date", code: "required" }, { path: "venue", code: "required" },
    ]));
    expect(count("catalog_drafts")).toBe(1);
    expect(count("catalog_concerts")).toBe(0);
    expect(count("catalog_venues")).toBe(0);
    expect(count("catalog_artists")).toBe(0);
  });

  it("hides other-group concerts and keeps disbanding groups readable but not writable", async () => {
    const other = insertOtherCatalog();
    const otherConcert = id();
    sqlite.prepare(`INSERT INTO catalog_concerts (id, group_id, venue_id, title, date)
      VALUES (?, ?, ?, 'Other concert', '2027-01-10')`).run(otherConcert, otherGroupId, other.venue);
    const detail = await api("concert", { resourceId: otherConcert });
    expect(detail.status).toBe(404);
    expect((await api("concerts")).body).toEqual([]);

    sqlite.prepare("UPDATE groups_groups SET status = 'disbanding' WHERE id = ?").run(groupId);
    expect((await api("concerts")).status).toBe(200);
    expect((await api("artists")).status).toBe(200);
    const write = await api("createConcertDraft", { input: completeInput() });
    expect(write.status).toBe(409);
    expect(write.body).toMatchObject({ code: "group_closing" });
  });
});

describe("W03 concert list boundaries", () => {
  it("loads artists for a concert list in one grouped query", async () => {
    const venue = id();
    sqlite.prepare("INSERT INTO catalog_venues (id, group_id, name) VALUES (?, ?, 'Hall')").run(venue, groupId);
    for (const title of ["One", "Two", "Three"]) {
      sqlite.prepare("INSERT INTO catalog_concerts (id, group_id, venue_id, title, date) VALUES (?, ?, ?, ?, '2027-01-10')")
        .run(id(), groupId, venue, title);
    }
    const originalPrepare = db.prepare;
    let artistQueries = 0;
    db.prepare = (sql: string) => {
      if (sql.includes("FROM catalog_concert_artists")) artistQueries += 1;
      return originalPrepare(sql);
    };
    const list = await api("concerts", { query: "?when=upcoming" });
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(3);
    expect(artistQueries).toBe(1);
  });

  it("uses Japan time for today and sorts upcoming and past concerts in the required directions", async () => {
    vi.mocked(Date.now).mockReturnValue(Date.UTC(2027, 0, 10, 15, 0, 0));
    const venue = id();
    sqlite.prepare("INSERT INTO catalog_venues (id, group_id, name) VALUES (?, ?, 'Hall')").run(venue, groupId);
    const concerts = [
      { id: id(), title: "Yesterday", date: "2027-01-10" },
      { id: id(), title: "Today", date: "2027-01-11" },
      { id: id(), title: "Tomorrow", date: "2027-01-12" },
    ];
    for (const concert of concerts) {
      sqlite.prepare("INSERT INTO catalog_concerts (id, group_id, venue_id, title, date) VALUES (?, ?, ?, ?, ?)")
        .run(concert.id, groupId, venue, concert.title, concert.date);
    }
    const upcoming = await api("concerts", { query: "?when=upcoming" });
    const past = await api("concerts", { query: "?when=past" });
    expect((upcoming.body as { title: string }[]).map((concert) => concert.title)).toEqual(["Today", "Tomorrow"]);
    expect((past.body as { title: string }[]).map((concert) => concert.title)).toEqual(["Yesterday"]);
  });
});
