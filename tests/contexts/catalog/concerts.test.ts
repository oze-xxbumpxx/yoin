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
  it("lets members read catalog data, shows drafts only to the creator, and returns the same 404 for another member's draft and a missing ID", async () => {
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
      expect.objectContaining({ id: ownInput.id, title: ownInput.title }),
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
      expect(rejected.body).toMatchObject({ code: "invalid_input", errors: [{ path: item.path, code: "too_big" }] });
    }
    expect(count("catalog_drafts")).toBe(cases.length);

    const input = completeInput();
    expect((await api("createConcertDraft", { input })).status).toBe(201);
    const rejectedPatch = await api("updateConcertDraft", { resourceId: input.id, input: { title: overName }, method: "PATCH" });
    expect(rejectedPatch.status).toBe(422);
    expect(rejectedPatch.body).toMatchObject({ code: "invalid_input", errors: [{ path: "title", code: "too_big" }] });
    const stored = sqlite.prepare("SELECT payload FROM catalog_drafts WHERE id = ?").get(input.id);
    expect(JSON.parse(String(stored?.payload))).toMatchObject({ title: input.title });
    const acceptedPatch = await api("updateConcertDraft", { resourceId: input.id, input: { title: exactName }, method: "PATCH" });
    expect(acceptedPatch.status).toBe(200);
    expect(acceptedPatch.body).toMatchObject({ title: exactName });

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
    expect(rejectedCreate.body).toMatchObject({ code: "invalid_input", errors: [{ path: "officialUrl", code: "too_big" }] });
    expect(count("catalog_drafts")).toBe(beforeDrafts);

    const input = { ...completeInput(), officialUrl: exactInputUrl };
    const created = await api("createConcertDraft", { input });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ officialUrl: exactUrl });

    const rejectedPatch = await api("updateConcertDraft", {
      resourceId: input.id, input: { officialUrl: expandingUrl }, method: "PATCH",
    });
    expect(rejectedPatch.status).toBe(422);
    expect(rejectedPatch.body).toMatchObject({ code: "invalid_input", errors: [{ path: "officialUrl", code: "too_big" }] });
    const stored = sqlite.prepare("SELECT payload FROM catalog_drafts WHERE id = ?").get(input.id);
    expect(JSON.parse(String(stored?.payload))).toMatchObject({ officialUrl: exactUrl });

    const acceptedPatch = await api("updateConcertDraft", {
      resourceId: input.id, input: { officialUrl: exactInputUrl }, method: "PATCH",
    });
    expect(acceptedPatch.status).toBe(200);
    expect(acceptedPatch.body).toMatchObject({ officialUrl: exactUrl });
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
      expect(response.body).toMatchObject({ code: "invalid_input", errors: [{ path: mutation.path, code: "too_big" }] });
      expect({
        drafts: count("catalog_drafts"), concerts: count("catalog_concerts"),
        venues: count("catalog_venues"), artists: count("catalog_artists"),
      }).toEqual(before);

      const shortened = await api("updateConcertDraft", { resourceId: draftId, input: mutation.fix, method: "PATCH" });
      expect(shortened.status).toBe(200);
      expect(shortened.body).toMatchObject(mutation.fix);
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
