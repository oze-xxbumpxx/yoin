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

describe("concert list and detail", () => {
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


  it("reads notice and blocker fields through the production group request assembly", async () => {
    const venue = id();
    const concert = id();
    sqlite.prepare("INSERT INTO catalog_venues (id, group_id, name) VALUES (?, ?, 'Hall')").run(venue, groupId);
    sqlite.prepare(`INSERT INTO catalog_concerts (id, group_id, venue_id, title, date, doors_open_at, starts_at)
      VALUES (?, ?, ?, 'Notice Live', '2027-01-10', '17:30', '18:00')`).run(concert, groupId, venue);
    sqlite.prepare(`INSERT INTO catalog_concert_change_notices (concert_id, user_id, group_id, changed, changed_at)
      VALUES (?, ?, ?, 4, ?)`).run(concert, users.b.user, groupId, now);
    sqlite.prepare(`INSERT INTO ticket_ticket_applications
      (id, group_id, concert_id, applicant_user_id, sale_name, quantity, pickup_method, status,
        result_announced_at, payment_deadline, pickup_starts_at, seat_or_entry_number, created_at, updated_at)
      VALUES (?, ?, ?, ?, NULL, 2, 'smart', 'applied', NULL, NULL, NULL, NULL, ?, ?)`)
      .run(id(), groupId, concert, users.b.user, now, now);

    const list = await api("concerts", { as: "b", query: "?when=upcoming" });
    expect(list.status).toBe(200);
    expect(list.body).toEqual([expect.objectContaining({ id: concert, changed: ["venue"] })]);
    expect((list.body as Record<string, unknown>[])[0]).not.toHaveProperty("changedAt");

    const detail = await api("concert", { as: "b", resourceId: concert });
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({
      id: concert,
      changed: ["venue"],
      setlistCount: 0,
      blockers: { ticketApplications: 1, setlistItems: 0 },
    });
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
