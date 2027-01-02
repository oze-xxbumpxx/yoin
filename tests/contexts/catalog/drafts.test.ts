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
  const tour = id();
  sqlite.prepare("INSERT INTO catalog_venues (id, group_id, name) VALUES (?, ?, 'Other venue')").run(venue, otherGroupId);
  sqlite.prepare("INSERT INTO catalog_artists (id, group_id, name, name_key, color) VALUES (?, ?, 'Other artist', 'otherartist', '#C2185B')")
    .run(artist, otherGroupId);
  sqlite.prepare("INSERT INTO catalog_tours (id, group_id, name) VALUES (?, ?, 'Other tour')").run(tour, otherGroupId);
  return { venue, artist, tour };
}

function insertArtist(name = "Existing Act") {
  const artist = id();
  sqlite.prepare("INSERT INTO catalog_artists (id, group_id, name, name_key, color) VALUES (?, ?, ?, ?, '#C2185B')")
    .run(artist, groupId, name, name.normalize("NFKC").toLowerCase().replace(/\s+/gu, ""));
  return artist;
}

function insertTour(name = "Existing Tour") {
  const tour = id();
  sqlite.prepare("INSERT INTO catalog_tours (id, group_id, name, merch_sales_info, official_url) VALUES (?, ?, ?, NULL, NULL)")
    .run(tour, groupId, name);
  return tour;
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

function concertPart(input: ReturnType<typeof completeInput>) {
  return {
    title: input.title,
    date: input.date,
    doorsOpenAt: input.doorsOpenAt,
    startsAt: input.startsAt,
    officialUrl: input.officialUrl,
    venue: input.venue,
    artists: input.artists,
  };
}

function singleDraftPayload(input: ReturnType<typeof completeInput>) {
  return { tour: null, concerts: [concertPart(input)] };
}

describe("A07 concert draft authorization and idempotent writes", () => {
  it("lets members read catalog data, shows drafts only to the creator, and returns the same 404 for another member's draft and a missing ID", async () => {
    for (const operation of ["artists", "venues", "tours", "listConcertDrafts", "concerts"] as const) {
      const response = await api(operation, { as: null });
      expect(response.status).toBe(401);
    }
    for (const operation of ["artists", "venues", "tours", "listConcertDrafts", "concerts"] as const) {
      const response = await api(operation, { as: "c" });
      expect(response.status).toBe(404);
    }

    const input = completeInput();
    const created = await api("createConcertDraft", { input });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ id: input.id, ...singleDraftPayload(input) });
    expect(created.body).toMatchObject({ createdAt: expect.stringMatching(/\+09:00$/u) });
    const writeOperations = [
      ["updateConcertDraft", "PATCH", { title: "Changed" }],
      ["deleteConcertDraft", "DELETE", {}],
      ["confirmConcertDraft", "POST", { concertIds: [id()] }],
    ] as const;
    for (const [operation, method, inputFor] of writeOperations) {
      expect((await api(operation, { as: null, resourceId: input.id, input: inputFor, method })).status).toBe(401);
      expect((await api(operation, { as: "c", resourceId: input.id, input: inputFor, method })).status).toBe(404);
    }

    const ownerList = await api("listConcertDrafts");
    const memberList = await api("listConcertDrafts", { as: "b" });
    expect(ownerList.body).toEqual([created.body]);
    expect(memberList.body).toEqual([]);

    for (const [operation, method, inputFor] of writeOperations) {
      const denied = await api(operation, {
        as: "b", resourceId: input.id, input: inputFor, method,
      });
      const missing = await api(operation, {
        resourceId: id(), input: inputFor, method,
      });
      expect(denied.status).toBe(404);
      expect(missing.status).toBe(404);
      expect(denied.body).toEqual(missing.body);
    }

    const ownInput = { ...completeInput(), id: id() };
    expect((await api("createConcertDraft", { input: ownInput })).status).toBe(201);
    const ownList = await api("listConcertDrafts");
    expect(ownList.body).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: ownInput.id, concerts: [expect.objectContaining({ title: ownInput.title })] }),
    ]));
    const ownUpdate = await api("updateConcertDraft", { resourceId: ownInput.id, input: { title: "Own change" }, method: "PATCH" });
    expect(ownUpdate.status).toBe(200);
    const ownDelete = await api("deleteConcertDraft", { resourceId: ownInput.id, input: {}, method: "DELETE" });
    expect(ownDelete.status).toBe(204);

    const repeated = await api("createConcertDraft", { input });
    expect(repeated.status).toBe(200);
    expect(repeated.body).toEqual(created.body);
    const conflict = await api("createConcertDraft", { input: { ...input, title: "Different" } });
    expect(conflict.status).toBe(409);
    expect(conflict.body).toMatchObject({ code: "id_conflict" });
    expect(count("catalog_drafts")).toBe(1);
  });

  it("lists tours through the group API", async () => {
    const tourId = insertTour("Winter Tour");
    const response = await api("tours");
    expect(response.status).toBe(200);
    expect(response.body).toEqual([{ id: tourId, name: "Winter Tour", merchSalesInfo: null, officialUrl: null }]);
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
    expect(patched.body).toMatchObject({ concerts: [{ title: null, date: input.date, startsAt: input.startsAt }] });
    const stored = sqlite.prepare("SELECT payload FROM catalog_drafts WHERE id = ?").get(input.id);
    expect(JSON.parse(String(stored?.payload))).toMatchObject({ concerts: [{ title: null, date: input.date }] });
  });

  it("accepts name 200, memo 1000, URL 2048, artists 20 and rejects name 201, memo 1001, URL 2049, artists 21", async () => {
    const exactName = "🎸".repeat(200);
    const overName = "🎸".repeat(201);
    const exactMemo = "🎹".repeat(1000);
    const overMemo = "🎹".repeat(1001);
    const urlPrefix = "https://example.test/";
    const exactUrl = `${urlPrefix}${"a".repeat(2048 - [...urlPrefix].length)}`;
    const overUrl = `${exactUrl}a`;
    const exactArtists = Array.from({ length: 20 }, (_, index) => ({ name: `Act ${index}` }));
    const overArtists = [...exactArtists, { name: "Act 20" }];
    const venueWith = (values: Record<string, unknown>) => ({ name: "Hall", nearestStation: "Shibuya", memo: null, ...values });
    expect(exactName.length).toBe(400);
    expect([...exactName]).toHaveLength(200);
    expect([...exactMemo]).toHaveLength(1000);
    expect([...exactUrl]).toHaveLength(2048);

    const cases: { path: string; valid: Record<string, unknown>; invalid: Record<string, unknown> }[] = [
      { path: "title", valid: { title: exactName }, invalid: { title: overName } },
      { path: "venue.name", valid: { venue: venueWith({ name: exactName }) }, invalid: { venue: venueWith({ name: overName }) } },
      {
        path: "venue.nearestStation",
        valid: { venue: venueWith({ nearestStation: exactName }) },
        invalid: { venue: venueWith({ nearestStation: overName }) },
      },
      { path: "venue.memo", valid: { venue: venueWith({ memo: exactMemo }) }, invalid: { venue: venueWith({ memo: overMemo }) } },
      { path: "artists.0.name", valid: { artists: [{ name: exactName }] }, invalid: { artists: [{ name: overName }] } },
      { path: "officialUrl", valid: { officialUrl: exactUrl }, invalid: { officialUrl: overUrl } },
      { path: "artists", valid: { artists: exactArtists }, invalid: { artists: overArtists } },
    ];
    for (const item of cases) {
      const accepted = await api("createConcertDraft", { input: { ...completeInput(), ...item.valid } });
      expect(accepted.status).toBe(201);
      const rejected = await api("createConcertDraft", { input: { ...completeInput(), ...item.invalid } });
      expect(rejected.status).toBe(422);
      expect(rejected.body).toMatchObject({ code: "invalid_input", errors: [{ path: `concerts.0.${item.path}`, code: "too_big" }] });
    }
    expect(count("catalog_drafts")).toBe(cases.length);

    const input = completeInput();
    expect((await api("createConcertDraft", { input })).status).toBe(201);
    const rejectedPatch = await api("updateConcertDraft", { resourceId: input.id, input: { title: overName }, method: "PATCH" });
    expect(rejectedPatch.status).toBe(422);
    expect(rejectedPatch.body).toMatchObject({ code: "invalid_input", errors: [{ path: "concerts.0.title", code: "too_big" }] });
    const stored = sqlite.prepare("SELECT payload FROM catalog_drafts WHERE id = ?").get(input.id);
    expect(JSON.parse(String(stored?.payload))).toMatchObject({ concerts: [{ title: input.title }] });
    const acceptedPatch = await api("updateConcertDraft", { resourceId: input.id, input: { title: exactName }, method: "PATCH" });
    expect(acceptedPatch.status).toBe(200);
    expect(acceptedPatch.body).toMatchObject({ concerts: [{ title: exactName }] });

    const boundaryInput = {
      ...completeInput(), title: exactName, officialUrl: exactUrl,
      venue: { name: exactName, nearestStation: exactName, memo: exactMemo }, artists: exactArtists,
    };
    expect((await api("createConcertDraft", { input: boundaryInput })).status).toBe(201);
    const confirmed = await api("confirmConcertDraft", { resourceId: boundaryInput.id, input: { concertIds: [id()] } });
    expect(confirmed.status).toBe(201);
  });

  it("checks the 2048 code point URL limit after normalization on create, update, and confirm", async () => {
    const urlPrefix = "https://example.test/";
    const expandingUrl = `${urlPrefix}${"公".repeat(227)}`;
    const expandedUrl = new URL(expandingUrl).href;
    const exactInputUrl = `${urlPrefix}公${"a".repeat(2048 - [...urlPrefix].length - 9)}`;
    const exactUrl = new URL(exactInputUrl).href;
    expect([...expandingUrl].length).toBeLessThan(2048);
    expect([...expandedUrl].length).toBeGreaterThan(2048);
    expect([...exactUrl]).toHaveLength(2048);

    const beforeDrafts = count("catalog_drafts");
    const rejectedCreate = await api("createConcertDraft", { input: { ...completeInput(), officialUrl: expandingUrl } });
    expect(rejectedCreate.status).toBe(422);
    expect(rejectedCreate.body).toMatchObject({ code: "invalid_input", errors: [{ path: "concerts.0.officialUrl", code: "too_big" }] });
    expect(count("catalog_drafts")).toBe(beforeDrafts);

    const input = { ...completeInput(), officialUrl: exactInputUrl };
    const created = await api("createConcertDraft", { input });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ concerts: [{ officialUrl: exactUrl }] });

    const rejectedPatch = await api("updateConcertDraft", {
      resourceId: input.id, input: { officialUrl: expandingUrl }, method: "PATCH",
    });
    expect(rejectedPatch.status).toBe(422);
    expect(rejectedPatch.body).toMatchObject({ code: "invalid_input", errors: [{ path: "concerts.0.officialUrl", code: "too_big" }] });
    const stored = sqlite.prepare("SELECT payload FROM catalog_drafts WHERE id = ?").get(input.id);
    expect(JSON.parse(String(stored?.payload))).toMatchObject({ concerts: [{ officialUrl: exactUrl }] });

    const acceptedPatch = await api("updateConcertDraft", {
      resourceId: input.id, input: { officialUrl: exactInputUrl }, method: "PATCH",
    });
    expect(acceptedPatch.status).toBe(200);
    expect(acceptedPatch.body).toMatchObject({ concerts: [{ officialUrl: exactUrl }] });
    const confirmed = await api("confirmConcertDraft", { resourceId: input.id, input: { concertIds: [id()] } });
    expect(confirmed.status).toBe(201);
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
    expect(drafts.body).toMatchObject([{
      id: input.id,
      concerts: [{ title: "Changed title", date: "2027-01-11", startsAt: input.startsAt }],
    }]);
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
          const payload = JSON.parse(row.payload) as { concerts?: { title: string }[] };
          if (payload.concerts?.[0] !== undefined) payload.concerts[0].title = "Changed during confirm";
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
      { id: id(), tour: { tourId: other.tour }, concerts: [concertPart(completeInput())] },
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
      { tour: { tourId: other.tour } },
    ]) {
      const response = await api("updateConcertDraft", { resourceId: (draft.body as { id: string }).id, input, method: "PATCH" });
      expect(response.status).toBe(404);
    }
    expect(count("catalog_drafts")).toBe(1);
  });

  it("replays an identical draft create after the referenced venue is gone", async () => {
    const venueId = id();
    sqlite.prepare("INSERT INTO catalog_venues (id, group_id, name) VALUES (?, ?, 'Hall')").run(venueId, groupId);
    const input = { ...completeInput(), venue: { venueId } };
    const created = await api("createConcertDraft", { input });
    expect(created.status).toBe(201);
    sqlite.prepare("DELETE FROM catalog_venues WHERE id = ?").run(venueId);
    const replay = await api("createConcertDraft", { input });
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual(created.body);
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

  it("returns the same not_found when the write guard rejects another member's draft", async () => {
    for (const [operation, method] of [["updateConcertDraft", "PATCH"], ["deleteConcertDraft", "DELETE"], ["confirmConcertDraft", "POST"]] as const) {
      const input = completeInput();
      expect((await api("createConcertDraft", { input })).status).toBe(201);
      const operationInput = operation === "confirmConcertDraft" ? { concertIds: [id()] } : operation === "updateConcertDraft" ? { title: "Changed" } : {};
      const originalBatch = db.batch.bind(db);
      db.batch = async <T,>(statements: GroupStatement[]) => {
        const hasGuard = statements.some((statement) => ((statement as { sql?: string }).sql ?? "").includes("INSERT INTO write_guards"));
        if (hasGuard) sqlite.prepare("UPDATE catalog_drafts SET created_by = ? WHERE id = ?").run(users.b.user, input.id);
        return originalBatch<T>(statements);
      };
      const guarded = await api(operation, { resourceId: input.id, input: operationInput, method });
      db.batch = originalBatch;
      const missing = await api(operation, { resourceId: id(), input: operationInput, method });
      expect(guarded.status).toBe(404);
      expect(missing.status).toBe(404);
      expect(guarded.body).toEqual(missing.body);
    }
    expect(count("catalog_concerts")).toBe(0);
    expect(count("catalog_venues")).toBe(0);
    expect(count("catalog_artists")).toBe(0);
  });

  it("keeps stored drafts over the limits readable and patchable, while confirm rejects them without writing", async () => {
    type StoredPayload = {
      title: string | null;
      date: string | null;
      doorsOpenAt: string | null;
      startsAt: string | null;
      officialUrl: string | null;
      venue: { name: string; nearestStation: string | null; memo: string | null } | null;
      artists: { name: string }[];
    };
    const overName = "🎸".repeat(201);
    const overMemo = "🎹".repeat(1001);
    const urlPrefix = "https://example.test/";
    const overUrl = `${urlPrefix}${"a".repeat(2049 - [...urlPrefix].length)}`;
    const validVenue = () => ({ name: "Hall", nearestStation: "Shibuya", memo: null });
    const validArtists = () => ({ artists: [{ name: "Fixed Act" }] });
    const storedPayload = (): StoredPayload => ({
      title: "Spring Live",
      date: "2027-01-10",
      doorsOpenAt: "17:30",
      startsAt: "18:00",
      officialUrl: "https://example.test/live",
      venue: validVenue(),
      artists: [{ name: "First Act" }, { name: "Second Act" }],
    });
    const editVenue = (payload: StoredPayload, edit: (venue: NonNullable<StoredPayload["venue"]>) => void) => {
      if (payload.venue === null) throw new Error("venue missing");
      edit(payload.venue);
    };
    const mutations: { path: string; change: (payload: StoredPayload) => void; fix: Record<string, unknown> }[] = [
      { path: "title", change: (payload) => { payload.title = overName; }, fix: { title: "Fixed title" } },
      {
        path: "venue.name",
        change: (payload) => editVenue(payload, (venue) => { venue.name = overName; }),
        fix: { venue: validVenue() },
      },
      {
        path: "venue.nearestStation",
        change: (payload) => editVenue(payload, (venue) => { venue.nearestStation = overName; }),
        fix: { venue: validVenue() },
      },
      {
        path: "venue.memo",
        change: (payload) => editVenue(payload, (venue) => { venue.memo = overMemo; }),
        fix: { venue: validVenue() },
      },
      { path: "artists.0.name", change: (payload) => { payload.artists = [{ name: overName }]; }, fix: validArtists() },
      {
        path: "officialUrl",
        change: (payload) => { payload.officialUrl = overUrl; },
        fix: { officialUrl: "https://example.test/fixed" },
      },
      {
        path: "artists",
        change: (payload) => { payload.artists = Array.from({ length: 21 }, (_, index) => ({ name: `Act ${index}` })); },
        fix: validArtists(),
      },
    ];

    for (const mutation of mutations) {
      const draftId = id();
      const payload = storedPayload();
      mutation.change(payload);
      sqlite.prepare(`INSERT INTO catalog_drafts (id, group_id, created_by, source, payload, created_at)
        VALUES (?, ?, ?, 'manual', ?, ?)`).run(draftId, groupId, users.a.user, JSON.stringify(payload), now);

      const list = await api("listConcertDrafts");
      expect(list.status).toBe(200);
      expect(list.body).toEqual(expect.arrayContaining([expect.objectContaining({ id: draftId })]));
      const before = {
        drafts: count("catalog_drafts"), concerts: count("catalog_concerts"),
        venues: count("catalog_venues"), artists: count("catalog_artists"),
      };
      const response = await api("confirmConcertDraft", { resourceId: draftId, input: { concertIds: [id()] } });
      expect(response.status).toBe(422);
      expect(response.body).toMatchObject({ code: "invalid_input", errors: [{ path: `concerts.0.${mutation.path}`, code: "too_big" }] });
      expect({
        drafts: count("catalog_drafts"), concerts: count("catalog_concerts"),
        venues: count("catalog_venues"), artists: count("catalog_artists"),
      }).toEqual(before);

      const shortened = await api("updateConcertDraft", { resourceId: draftId, input: mutation.fix, method: "PATCH" });
      expect(shortened.status).toBe(200);
      expect(shortened.body).toMatchObject({ concerts: [mutation.fix] });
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

  it("distinguishes confirm retries by the draft that created the concerts", async () => {
    const input = completeInput();
    await api("createConcertDraft", { input });
    const concertId = id();
    const confirmed = await api("confirmConcertDraft", { resourceId: input.id, input: { concertIds: [concertId] } });
    expect(confirmed.status).toBe(201);
    const stored = sqlite.prepare("SELECT source_draft_id AS sourceDraftId, venue_id AS venueId FROM catalog_concerts WHERE id = ?")
      .get(concertId) as { sourceDraftId?: string | null; venueId?: string } | undefined;
    expect(stored?.sourceDraftId).toBe(input.id);

    const retried = await api("confirmConcertDraft", { resourceId: input.id, input: { concertIds: [concertId] } });
    expect(retried.status).toBe(200);
    expect(retried.body).toEqual({ concertIds: [concertId] });

    const before = count("catalog_concerts");
    const otherDraftId = id();
    const conflict = await api("confirmConcertDraft", { resourceId: otherDraftId, input: { concertIds: [concertId] } });
    expect(conflict.status).toBe(409);
    expect(conflict.body).toMatchObject({ code: "id_conflict" });
    expect(count("catalog_concerts")).toBe(before);

    const legacyConcertId = id();
    sqlite.prepare(`INSERT INTO catalog_concerts (id, group_id, venue_id, title, date)
      VALUES (?, ?, ?, 'Legacy Live', '2027-01-11')`)
      .run(legacyConcertId, groupId, stored?.venueId ?? "");
    const missing = await api("confirmConcertDraft", { resourceId: id(), input: { concertIds: [legacyConcertId] } });
    expect(missing.status).toBe(404);
    expect(missing.body).toMatchObject({ code: "not_found" });
    expect(count("catalog_concerts")).toBe(before + 1);

    const missingRow = await api("confirmConcertDraft", { resourceId: id(), input: { concertIds: [id()] } });
    expect(missingRow.status).toBe(404);
    expect(missingRow.body).toMatchObject({ code: "not_found" });
  });

  it("distinguishes a completed retry when the draft disappears before the confirm batch", async () => {
    const input = completeInput();
    await api("createConcertDraft", { input });
    const concertId = id();
    const venueId = id();
    const originalBatch = db.batch.bind(db);
    let simulated = false;
    db.batch = async <T,>(statements: GroupStatement[]) => {
      const writesConcert = statements.some((statement) => ((statement as { sql?: string }).sql ?? "").includes("INSERT INTO catalog_concerts"));
      if (writesConcert && !simulated) {
        simulated = true;
        sqlite.prepare("INSERT INTO catalog_venues (id, group_id, name) VALUES (?, ?, 'Completed venue')").run(venueId, groupId);
        sqlite.prepare(`INSERT INTO catalog_concerts
          (id, group_id, venue_id, title, date, source_draft_id) VALUES (?, ?, ?, 'Completed Live', '2027-01-10', ?)`)
          .run(concertId, groupId, venueId, input.id);
        sqlite.prepare("DELETE FROM catalog_drafts WHERE id = ?").run(input.id);
      }
      return originalBatch<T>(statements);
    };

    const retried = await api("confirmConcertDraft", { resourceId: input.id, input: { concertIds: [concertId] } });

    expect(simulated).toBe(true);
    expect(retried.status).toBe(200);
    expect(retried.body).toEqual({ concertIds: [concertId] });
    expect(count("catalog_concerts")).toBe(1);
  });

  it("returns field errors for incomplete drafts and invalid confirm IDs without writing any row", async () => {
    const draftId = id();
    const create = await api("createConcertDraft", { input: { id: draftId } });
    expect(create.status).toBe(201);
    for (const concertIds of [[], [id(), id()], ["not-a-uuid"]]) {
      const response = await api("confirmConcertDraft", { resourceId: draftId, input: { concertIds } });
      expect(response.status).toBe(422);
      expect(response.body).toMatchObject({ code: "invalid_input", errors: [{ path: "concertIds" }] });
    }
    const response = await api("confirmConcertDraft", { resourceId: draftId, input: { concertIds: [id()] } });
    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({ code: "invalid_input" });
    const errors = (response.body as { errors: { path: string; code: string }[] }).errors;
    expect(errors).toEqual(expect.arrayContaining([
      { path: "concerts.0.title", code: "required" }, { path: "concerts.0.date", code: "required" },
      { path: "concerts.0.venue", code: "required" },
    ]));
    expect(count("catalog_drafts")).toBe(1);
    expect(count("catalog_concerts")).toBe(0);
    expect(count("catalog_venues")).toBe(0);
    expect(count("catalog_artists")).toBe(0);
  });
});

describe("CC03 expanded concert drafts", () => {
  it("creates and confirms a multi-concert draft with a new tour, shared venues, normalized artists, and retry", async () => {
    const sharedVenue = { name: "Tour Hall", nearestStation: "Shinjuku", memo: null };
    const input = {
      id: id(),
      tour: { name: "Winter Tour", merchSalesInfo: "17:00から", officialUrl: "https://example.test/tour" },
      concerts: [
        {
          title: null,
          date: "2026-12-20",
          doorsOpenAt: null,
          startsAt: null,
          officialUrl: null,
          venue: sharedVenue,
          artists: [{ name: "Main Act" }],
        },
        {
          title: "Second Day",
          date: "2027-02-02",
          doorsOpenAt: "16:30",
          startsAt: "17:00",
          officialUrl: "https://example.test/second",
          venue: sharedVenue,
          artists: [{ name: "Ｍａｉｎ　Ａｃｔ" }, { name: "Guest Act" }],
        },
        {
          title: "Final Day",
          date: "2027-02-03",
          doorsOpenAt: "16:30",
          startsAt: "17:00",
          officialUrl: null,
          venue: { name: "Tour Hall", nearestStation: "Shinjuku", memo: "別入口" },
          artists: [],
        },
      ],
    };
    const created = await api("createConcertDraft", { input });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ id: input.id, tour: input.tour, concerts: input.concerts });

    const concertIds = [id(), id(), id()];
    const missingTourId = await api("confirmConcertDraft", { resourceId: input.id, input: { concertIds } });
    expect(missingTourId.status).toBe(422);
    expect(missingTourId.body).toMatchObject({ code: "invalid_input", errors: [{ path: "tourId", code: "required" }] });
    const invalidTourId = await api("confirmConcertDraft", {
      resourceId: input.id,
      input: { tourId: "not-a-uuid", concertIds },
    });
    expect(invalidTourId.status).toBe(422);
    expect(invalidTourId.body).toMatchObject({ code: "invalid_input", errors: [{ path: "tourId", code: "invalid" }] });
    expect(count("catalog_tours")).toBe(0);
    expect(count("catalog_concerts")).toBe(0);

    const tourId = id();
    const confirmed = await api("confirmConcertDraft", { resourceId: input.id, input: { tourId, concertIds } });
    expect(confirmed.status).toBe(201);
    expect(confirmed.body).toEqual({ concertIds });
    expect(count("catalog_tours")).toBe(1);
    expect(count("catalog_venues")).toBe(2);
    expect(count("catalog_artists")).toBe(2);
    expect(count("catalog_concerts")).toBe(3);
    expect(count("catalog_concert_artists")).toBe(3);
    expect(count("catalog_drafts")).toBe(0);

    const concertRows = sqlite.prepare(`SELECT id, tour_id AS tourId, venue_id AS venueId, title, source_draft_id AS sourceDraftId
      FROM catalog_concerts ORDER BY date`).all() as {
      id: string; tourId: string; venueId: string; title: string | null; sourceDraftId: string | null;
    }[];
    expect(concertRows.map((row) => row.tourId)).toEqual([tourId, tourId, tourId]);
    expect(concertRows.map((row) => row.sourceDraftId)).toEqual([input.id, input.id, input.id]);
    expect(concertRows[0]?.venueId).toBe(concertRows[1]?.venueId);
    expect(concertRows[2]?.venueId).not.toBe(concertRows[0]?.venueId);
    expect(concertRows[0]?.title).toBeNull();

    const detail = await api("concert", { resourceId: concertIds[0] ?? "" });
    expect(detail.body).toMatchObject({
      title: "Winter Tour",
      tour: { id: tourId, merchSalesInfo: "17:00から", officialUrl: "https://example.test/tour" },
    });
    const past = await api("concerts", { query: "?when=past" });
    expect(past.body).toEqual(expect.arrayContaining([expect.objectContaining({ id: concertIds[0] })]));

    const retried = await api("confirmConcertDraft", { resourceId: input.id, input: { tourId, concertIds } });
    expect(retried.status).toBe(200);
    expect(retried.body).toEqual({ concertIds });
    expect(count("catalog_concerts")).toBe(3);
  });

  it("adds concerts to a registered tour and ignores the confirm tourId", async () => {
    const registeredTour = insertTour();
    const concert = { ...concertPart(completeInput()), title: null };
    const input = { id: id(), tour: { tourId: registeredTour }, concerts: [concert] };
    expect((await api("createConcertDraft", { input })).status).toBe(201);
    const concertId = id();
    const confirmed = await api("confirmConcertDraft", {
      resourceId: input.id,
      input: { tourId: id(), concertIds: [concertId] },
    });
    expect(confirmed.status).toBe(201);
    const row = sqlite.prepare("SELECT tour_id AS tourId, title FROM catalog_concerts WHERE id = ?")
      .get(concertId) as { tourId?: string; title?: string | null } | undefined;
    expect(row?.tourId).toBe(registeredTour);
    expect(row?.title).toBeNull();
    expect(count("catalog_tours")).toBe(1);
  });

  it("keeps empty PATCH unchanged, applies new-shape partial replacement, and rejects legacy PATCH on multiple rows", async () => {
    const first = { ...concertPart(completeInput()), title: "First" };
    const second = { ...concertPart(completeInput()), title: "Second", date: "2027-01-11" };
    const input = { id: id(), tour: null, concerts: [first, second] };
    expect((await api("createConcertDraft", { input })).status).toBe(201);

    const legacy = await api("updateConcertDraft", { resourceId: input.id, input: { title: "Legacy" }, method: "PATCH" });
    expect(legacy.status).toBe(422);

    const tourOnly = await api("updateConcertDraft", {
      resourceId: input.id,
      input: { tour: { name: "Patch Tour", merchSalesInfo: null, officialUrl: null } },
      method: "PATCH",
    });
    expect(tourOnly.status).toBe(200);
    expect(tourOnly.body).toMatchObject({
      tour: { name: "Patch Tour" },
      concerts: [{ title: "First" }, { title: "Second" }],
    });

    const replacement = {
      title: "Replacement",
      date: "2027-03-01",
      doorsOpenAt: null,
      startsAt: null,
      officialUrl: null,
      venue: null,
      artists: [],
    };
    const concertsOnly = await api("updateConcertDraft", {
      resourceId: input.id,
      input: { concerts: [{ title: "Replacement", date: "2027-03-01" }] },
      method: "PATCH",
    });
    expect(concertsOnly.status).toBe(200);
    expect(concertsOnly.body).toMatchObject({
      tour: { name: "Patch Tour" },
      concerts: [replacement],
    });

    const before = String(sqlite.prepare("SELECT payload FROM catalog_drafts WHERE id = ?").get(input.id)?.payload);
    const empty = await api("updateConcertDraft", { resourceId: input.id, input: {}, method: "PATCH" });
    expect(empty.status).toBe(200);
    expect(empty.body).toEqual(concertsOnly.body);
    expect(String(sqlite.prepare("SELECT payload FROM catalog_drafts WHERE id = ?").get(input.id)?.payload)).toBe(before);
  });

  it("rejects mixed shapes, dual identifiers, missing concerts, and concert count boundaries", async () => {
    const concert = concertPart(completeInput());
    const validNew = { tour: null, concerts: [concert] };
    const cases: Record<string, unknown>[] = [
      { ...completeInput(), concerts: [concert] },
      { id: id(), tour: { tourId: id(), name: "Both" }, concerts: [concert] },
      { id: id(), ...validNew, concerts: [{ ...concert, venue: { venueId: id(), name: "Both" } }] },
      { id: id(), ...validNew, concerts: [{ ...concert, artists: [{ artistId: id(), name: "Both" }] }] },
      { id: id(), tour: { name: "Tour", merchSalesInfo: null, officialUrl: null } },
      { id: id(), ...validNew, concerts: [] },
      { id: id(), ...validNew, concerts: Array.from({ length: 51 }, () => concert) },
    ];
    for (const input of cases) {
      const response = await api("createConcertDraft", { input });
      expect(response.status).toBe(422);
      expect(response.body).toMatchObject({ code: "invalid_input" });
    }
    expect(count("catalog_drafts")).toBe(0);
  });

  it("lets a duplicate artist input be stored, then rejects it on confirm without writing", async () => {
    const existingArtist = insertArtist("Main Act");
    const concert = {
      ...concertPart(completeInput()),
      artists: [{ artistId: existingArtist }, { name: "　Ｍａｉｎ　Ａｃｔ　" }],
    };
    const input = { id: id(), tour: null, concerts: [concert] };
    expect((await api("createConcertDraft", { input })).status).toBe(201);
    const response = await api("confirmConcertDraft", { resourceId: input.id, input: { concertIds: [id()] } });
    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({
      code: "invalid_input",
      errors: [{ path: "concerts.0.artists", code: "duplicate" }],
    });
    expect(count("catalog_drafts")).toBe(1);
    expect(count("catalog_concerts")).toBe(0);
    expect(count("catalog_artists")).toBe(1);
  });

  it("returns row paths for every incomplete concert on confirm", async () => {
    const emptyConcert = {
      title: null,
      date: null,
      doorsOpenAt: null,
      startsAt: null,
      officialUrl: null,
      venue: null,
      artists: [],
    };
    const missingDate = { ...concertPart(completeInput()), date: null };
    const input = { id: id(), tour: null, concerts: [emptyConcert, missingDate] };
    expect((await api("createConcertDraft", { input })).status).toBe(201);
    const response = await api("confirmConcertDraft", { resourceId: input.id, input: { concertIds: [id(), id()] } });
    expect(response.status).toBe(422);
    const errors = (response.body as { errors: { path: string; code: string }[] }).errors;
    expect(errors).toEqual(expect.arrayContaining([
      { path: "concerts.0.venue", code: "required" },
      { path: "concerts.0.date", code: "required" },
      { path: "concerts.0.title", code: "required" },
      { path: "concerts.1.date", code: "required" },
    ]));
    expect(count("catalog_concerts")).toBe(0);
    expect(count("catalog_venues")).toBe(0);
    expect(count("catalog_artists")).toBe(0);
  });

  it("treats a create retry of a draft stored in the legacy shape as the same draft", async () => {
    const input = completeInput();
    const { id: draftId, ...legacyPayload } = input;
    sqlite.prepare(`INSERT INTO catalog_drafts (id, group_id, created_by, source, payload, created_at)
      VALUES (?, ?, ?, 'manual', ?, ?)`).run(draftId, groupId, users.a.user, JSON.stringify(legacyPayload), now);

    const repeated = await api("createConcertDraft", { input });
    expect(repeated.status).toBe(200);
    expect(repeated.body).toMatchObject({ id: draftId, ...singleDraftPayload(input) });
    expect(count("catalog_drafts")).toBe(1);
  });

  it("treats a canonically equal new-shape create retry as the same draft", async () => {
    const concert = concertPart(completeInput());
    const input = { id: id(), tour: null, concerts: [concert] };
    const created = await api("createConcertDraft", { input });
    expect(created.status).toBe(201);
    const spaced = {
      ...concert,
      title: `  ${concert.title}  `,
      venue: concert.venue === null || "venueId" in concert.venue ? concert.venue : {
        ...concert.venue,
        name: `  ${concert.venue.name}  `,
      },
    };
    const repeated = await api("createConcertDraft", { input: { id: input.id, tour: null, concerts: [spaced] } });
    expect(repeated.status).toBe(200);
    expect(repeated.body).toEqual(created.body);
    const legacyRepeated = await api("createConcertDraft", { input: { id: input.id, ...concert } });
    expect(legacyRepeated.status).toBe(200);
    expect(legacyRepeated.body).toEqual(created.body);
    const conflict = await api("createConcertDraft", { input, as: "b" });
    expect(conflict.status).toBe(409);
    expect(count("catalog_drafts")).toBe(1);
  });

  it("confirms 50 concerts with 20 artists each and splits name_key reads into 99-value chunks", async () => {
    const sharedVenue = { name: "Big Hall", nearestStation: null, memo: null };
    const concerts = Array.from({ length: 50 }, (_, concertIndex) => ({
      title: `Concert ${concertIndex}`,
      date: "2027-02-01",
      doorsOpenAt: null,
      startsAt: null,
      officialUrl: null,
      venue: sharedVenue,
      artists: Array.from({ length: 20 }, (_, artistIndex) => ({ name: `Artist ${concertIndex}-${artistIndex}` })),
    }));
    const input = { id: id(), tour: null, concerts };
    expect((await api("createConcertDraft", { input })).status).toBe(201);

    const originalPrepare = db.prepare;
    const originalBatch = db.batch;
    const artistNameReadSizes: number[] = [];
    let readQueries = 0;
    let batchQueries = 0;
    const innerStatement = Symbol("innerStatement");
    type MaybeWrappedStatement = GroupStatement & { [innerStatement]?: GroupStatement };
    const wrap = (sql: string, statement: GroupStatement): GroupStatement => {
      const wrapped: MaybeWrappedStatement = {
        bind: (...values: (string | number | null)[]) => {
          if (sql.includes("name_key IN")) artistNameReadSizes.push(values.length - 1);
          return wrap(sql, statement.bind(...values));
        },
        first: async <T>() => {
          readQueries += 1;
          return await statement.first<T>();
        },
        all: async <T>() => {
          readQueries += 1;
          return await statement.all<T>();
        },
      };
      wrapped[innerStatement] = statement;
      return wrapped;
    };
    db.prepare = (sql) => wrap(sql, originalPrepare(sql));
    db.batch = async <T>(statements: GroupStatement[]) => {
      batchQueries += 1;
      const unwrapped = statements.map((statement) => (statement as MaybeWrappedStatement)[innerStatement] ?? statement);
      return await originalBatch<T>(unwrapped);
    };
    const concertIds = Array.from({ length: 50 }, () => id());
    const confirmed = await (async () => {
      try {
        return await api("confirmConcertDraft", { resourceId: input.id, input: { tourId: id(), concertIds } });
      } finally {
        db.prepare = originalPrepare;
        db.batch = originalBatch;
      }
    })();

    expect(confirmed.status).toBe(201);
    expect(artistNameReadSizes).toEqual([...Array.from({ length: 10 }, () => 99), 10]);
    expect(batchQueries).toBe(1);
    expect(readQueries + batchQueries).toBeLessThanOrEqual(27);
    expect(count("catalog_concerts")).toBe(50);
    expect(count("catalog_artists")).toBe(1000);
    expect(count("catalog_concert_artists")).toBe(1000);
    expect(count("catalog_venues")).toBe(1);
  });
});
