import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { groupRequest } from "../../../routes/api/_group.ts";
import { catalogService } from "../../../src/contexts/catalog/index.ts";
import { newUuid7 } from "../../../src/contexts/group/index.ts";
import type { GroupDatabase, GroupStatement, RegistrationSession } from "../../../src/contexts/group/index.ts";
import { countAttendancesByConcert, createAttendanceFixture, insertConcert } from "../attendance/write-test-utils.ts";
import type { AttendanceFixture } from "../attendance/write-test-utils.ts";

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
      blockers: { ticketApplications: 1, setlistItems: 0, attendances: 0, merchItems: 0, merchLists: 0 },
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


function attendanceCatalogService(fixture: AttendanceFixture) {
  return catalogService({
    db: fixture.db,
    now: () => fixture.now,
    countAttendances: (group, concert) => countAttendancesByConcert(fixture.db, group, concert),
  });
}

async function settledResult<T>(promise: Promise<T>) {
  return promise.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
}

type AttendanceBatchKind = "create" | "delete" | "other";

function controlAttendanceBatches(fixture: AttendanceFixture) {
  const entries: { kind: AttendanceBatchKind; release: () => void }[] = [];
  const originalBatch = fixture.db.batch.bind(fixture.db);
  let notifyTwo: () => void = () => undefined;
  const twoBatches = new Promise<void>((resolve) => { notifyTwo = resolve; });
  fixture.db.batch = async <T,>(statements: GroupStatement[]) => {
    const sql = statements.map((statement) => (statement as { sql?: string }).sql ?? "");
    const kind: AttendanceBatchKind = sql.some((text) => text.includes("INSERT INTO attendance_attendances")) ? "create" :
      sql.some((text) => text.includes("DELETE FROM catalog_concerts")) ? "delete" : "other";
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    entries.push({ kind, release });
    if (entries.length === 2) notifyTwo();
    await gate;
    return originalBatch<T>(statements);
  };
  return {
    twoBatches,
    release(kind: AttendanceBatchKind) {
      const entry = entries.find((controlled) => controlled.kind === kind);
      if (entry === undefined) throw new Error(`${kind} batch missing`);
      entry.release();
    },
  };
}

describe("AT08 attendance concert blockers", () => {
  it("counts only attendances for the requested group and concert", async () => {
    const fixture = createAttendanceFixture();
    try {
      fixture.insertNormalAttendance(fixture.id(), "a");
      fixture.insertNormalAttendance(fixture.id(), "b");
      const sameGroupOtherConcertId = fixture.id();
      insertConcert(fixture.sqlite, {
        id: sameGroupOtherConcertId,
        groupId: fixture.groupId,
        venueId: fixture.secondVenueId,
        date: "2027-01-11",
      });
      fixture.insertNormalAttendance(fixture.id(), "a", sameGroupOtherConcertId, fixture.groupId);
      const otherGroupConcertId = fixture.id();
      insertConcert(fixture.sqlite, {
        id: otherGroupConcertId,
        groupId: fixture.otherGroupId,
        venueId: fixture.otherVenueId,
        date: "2027-01-11",
      });
      fixture.insertNormalAttendance(fixture.id(), "c", otherGroupConcertId, fixture.otherGroupId);
      fixture.insertSnapshotAttendance(fixture.id(), "a");

      expect(await countAttendancesByConcert(fixture.db, fixture.groupId, fixture.concertId)).toBe(2);
      expect(await countAttendancesByConcert(fixture.db, fixture.groupId, sameGroupOtherConcertId)).toBe(1);
      expect(await countAttendancesByConcert(fixture.db, fixture.otherGroupId, otherGroupConcertId)).toBe(1);
      expect(await countAttendancesByConcert(fixture.db, fixture.groupId, otherGroupConcertId)).toBe(0);
      expect(await countAttendancesByConcert(fixture.db, fixture.otherGroupId, fixture.concertId)).toBe(0);
    } finally {
      fixture.close();
    }
  });

  it("returns attendance blockers when reading and rejecting a concert delete", async () => {
    const fixture = createAttendanceFixture();
    try {
      fixture.insertNormalAttendance(fixture.id(), "a");
      fixture.insertNormalAttendance(fixture.id(), "b");
      const service = attendanceCatalogService(fixture);

      const detail = await service.readConcert(fixture.users.a.auth, fixture.groupId, fixture.concertId);
      expect(detail.blockers).toEqual({ ticketApplications: 0, setlistItems: 0, attendances: 2, merchItems: 0, merchLists: 0 });
      await expect(service.deleteConcert(fixture.users.a.auth, fixture.groupId, fixture.concertId)).rejects.toMatchObject({
        code: "in_use",
        details: { blockers: { ticketApplications: 0, setlistItems: 0, attendances: 2, merchItems: 0, merchLists: 0 } },
      });
      expect(fixture.count("catalog_concerts", `id = '${fixture.concertId}'`)).toBe(1);
      expect(fixture.count("attendance_attendances", `concert_id = '${fixture.concertId}'`)).toBe(2);
    } finally {
      fixture.close();
    }
  });

  it("deletes a concert without attendances when the existing blockers are empty", async () => {
    const fixture = createAttendanceFixture();
    try {
      const service = attendanceCatalogService(fixture);
      const detail = await service.readConcert(fixture.users.a.auth, fixture.groupId, fixture.concertId);
      expect(detail.blockers).toEqual({ ticketApplications: 0, setlistItems: 0, attendances: 0, merchItems: 0, merchLists: 0 });

      await expect(service.deleteConcert(fixture.users.a.auth, fixture.groupId, fixture.concertId)).resolves.toBeUndefined();
      expect(fixture.count("catalog_concerts", `id = '${fixture.concertId}'`)).toBe(0);
      expect(fixture.count("attendance_attendances", `concert_id = '${fixture.concertId}'`)).toBe(0);
    } finally {
      fixture.close();
    }
  });

  it("uses attendance blockers when a setlist guard fails but the setlist is gone on reread", async () => {
    const fixture = createAttendanceFixture();
    try {
      fixture.insertNormalAttendance(fixture.id(), "a");
      fixture.sqlite.prepare("INSERT INTO catalog_setlists (concert_id, version, updated_by, updated_at) VALUES (?, 1, ?, ?)")
        .run(fixture.concertId, fixture.users.a.user, fixture.now);
      fixture.sqlite.prepare(`INSERT INTO catalog_setlist_items (id, concert_id, position, title, artist_id, note)
        VALUES (?, ?, 1, 'Song', NULL, NULL)`).run(fixture.id(), fixture.concertId);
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
      try {
        await expect(attendanceCatalogService(fixture).deleteConcert(fixture.users.a.auth, fixture.groupId, fixture.concertId))
          .rejects.toMatchObject({
            code: "in_use",
            details: { blockers: { ticketApplications: 0, setlistItems: 0, attendances: 1, merchItems: 0, merchLists: 0 } },
          });
      } finally {
        fixture.db.batch = originalBatch;
      }
      expect(fixture.count("catalog_concerts", `id = '${fixture.concertId}'`)).toBe(1);
      expect(fixture.count("attendance_attendances", `concert_id = '${fixture.concertId}'`)).toBe(1);
    } finally {
      fixture.close();
    }
  });

  it("never leaves an attendance after its concert disappears in either batch order", async () => {
    for (const first of ["create", "delete"] as const) {
      const fixture = createAttendanceFixture();
      try {
        const controller = controlAttendanceBatches(fixture);
        const service = attendanceCatalogService(fixture);
        const attendanceId = fixture.id();
        const creation = settledResult(fixture.db.batch([
          fixture.db.prepare(`INSERT INTO attendance_attendances (id, user_id, group_id, concert_id, created_at)
            VALUES (?, ?, ?, ?, ?)`).bind(attendanceId, fixture.users.a.user, fixture.groupId, fixture.concertId, fixture.now),
        ]));
        const deletion = settledResult(service.deleteConcert(fixture.users.a.auth, fixture.groupId, fixture.concertId));
        await controller.twoBatches;
        controller.release(first);
        await Promise.resolve();
        controller.release(first === "create" ? "delete" : "create");
        const [created, deleted] = await Promise.all([creation, deletion]);
        const concerts = fixture.count("catalog_concerts", `id = '${fixture.concertId}'`);
        const attendances = fixture.count("attendance_attendances", `concert_id = '${fixture.concertId}'`);

        expect(!(concerts === 0 && attendances > 0)).toBe(true);
        if (first === "create") {
          expect(created.ok).toBe(true);
          expect(deleted.ok).toBe(false);
          if (!deleted.ok) {
            expect(deleted.error).toMatchObject({
              code: "in_use",
              details: { blockers: { ticketApplications: 0, setlistItems: 0, attendances: 1, merchItems: 0, merchLists: 0 } },
            });
          }
          expect(concerts).toBe(1);
          expect(attendances).toBe(1);
        } else {
          expect(deleted.ok).toBe(true);
          expect(created.ok).toBe(false);
          expect(concerts).toBe(0);
          expect(attendances).toBe(0);
        }
      } finally {
        fixture.close();
      }
    }
  });
});
