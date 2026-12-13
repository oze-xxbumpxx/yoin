import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { catalogService } from "../../../src/contexts/catalog/index.ts";
import { newUuid7 } from "../../../src/contexts/group/index.ts";
import type { GroupDatabase, GroupStatement } from "../../../src/contexts/group/index.ts";
import { countTicketApplicationsByConcert } from "../../../src/contexts/ticket/index.ts";

const migrations = "db/migrations";
export const start = Date.UTC(2027, 0, 1);

export function sqliteDatabase(sqliteDatabaseSync: DatabaseSync): GroupDatabase {
  class Statement implements GroupStatement {
    constructor(readonly sql: string, readonly values: (string | number | null)[] = []) {}
    bind(...values: (string | number | null)[]): Statement { return new Statement(this.sql, values); }
    async first<T>(): Promise<T | null> {
      return (sqliteDatabaseSync.prepare(this.sql).get(...this.values) as T | undefined) ?? null;
    }
    async all<T>(): Promise<{ results: T[] }> { return this.execute<T>(); }
    execute<T>(): { results: T[] } {
      return { results: sqliteDatabaseSync.prepare(this.sql).all(...this.values) as T[] };
    }
  }
  return {
    prepare: (sql) => new Statement(sql),
    async batch<T>(statements: GroupStatement[]) {
      sqliteDatabaseSync.exec("BEGIN");
      try {
        const results = statements.map((stmt) => (stmt as Statement).execute<T>());
        sqliteDatabaseSync.exec("COMMIT");
        return results;
      } catch (error) {
        sqliteDatabaseSync.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

export type CatalogFixture = ReturnType<typeof createCatalogFixture>;

export function createCatalogFixture() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync(migrations).filter((file) => file.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(join(migrations, file), "utf8"));
  }
  const db = sqliteDatabase(sqlite);
  let now = start;
  let idClock = 0;
  const id = () => {
    idClock += 1;
    return newUuid7(start + idClock);
  };
  const users = {
    a: { auth: "auth-a", user: id(), name: "Aya" },
    b: { auth: "auth-b", user: id(), name: "Ben" },
    c: { auth: "auth-c", user: id(), name: "Coco" },
    d: { auth: "auth-d", user: id(), name: "Dana" },
  };
  for (const key of ["a", "b", "c", "d"] as const) {
    sqlite.prepare("INSERT INTO auth_user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 0, ?, ?)")
      .run(users[key].auth, users[key].name, `${key}@example.invalid`, now, now);
    sqlite.prepare("INSERT INTO auth_session (id, userId, token, expiresAt, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)")
      .run(`session-${key}`, users[key].auth, `token-${key}`, now + 60_000, now, now);
    sqlite.prepare("INSERT INTO groups_users (id, auth_user_id, display_name, status, created_at) VALUES (?, ?, ?, 'active', ?)")
      .run(users[key].user, users[key].auth, users[key].name, now);
  }
  const groupId = id();
  const otherGroupId = id();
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
  const secondVenueId = id();
  const otherVenueId = id();
  sqlite.prepare("INSERT INTO catalog_venues (id, group_id, name, nearest_station, memo) VALUES (?, ?, 'Hall', 'Shibuya', NULL)")
    .run(venueId, groupId);
  sqlite.prepare("INSERT INTO catalog_venues (id, group_id, name) VALUES (?, ?, 'Arena')").run(secondVenueId, groupId);
  sqlite.prepare("INSERT INTO catalog_venues (id, group_id, name) VALUES (?, ?, 'Other hall')").run(otherVenueId, otherGroupId);
  const artistId = id();
  const secondArtistId = id();
  const otherArtistId = id();
  sqlite.prepare("INSERT INTO catalog_artists (id, group_id, name, name_key, color) VALUES (?, ?, 'First Act', 'firstact', '#C2185B')")
    .run(artistId, groupId);
  sqlite.prepare("INSERT INTO catalog_artists (id, group_id, name, name_key, color) VALUES (?, ?, 'Second Act', 'secondact', '#1565C0')")
    .run(secondArtistId, groupId);
  sqlite.prepare("INSERT INTO catalog_artists (id, group_id, name, name_key, color) VALUES (?, ?, 'Other Act', 'otheract', '#2E7D32')")
    .run(otherArtistId, otherGroupId);
  const concertId = id();
  sqlite.prepare(`INSERT INTO catalog_concerts (id, group_id, tour_id, venue_id, title, date, doors_open_at, starts_at, official_url)
    VALUES (?, ?, NULL, ?, 'Spring Live', '2027-01-10', '17:30', '18:00', 'https://example.test/live')`)
    .run(concertId, groupId, venueId);
  sqlite.prepare("INSERT INTO catalog_concert_artists (concert_id, artist_id, position) VALUES (?, ?, 1)")
    .run(concertId, artistId);

  function service() {
    return catalogService({
      db,
      now: () => now,
      countTicketApplications: (group, concert) => countTicketApplicationsByConcert(db, group, concert),
    });
  }

  function count(table: string, where = "1 = 1") {
    return Number(sqlite.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${where}`).get()?.n);
  }

  function addMember(user: "a" | "b" | "c" | "d", group = groupId, joinedAt = now) {
    sqlite.prepare("INSERT INTO groups_members (group_id, user_id, joined_at, status) VALUES (?, ?, ?, 'active')")
      .run(group, users[user].user, joinedAt);
  }

  function insertSetlist(items: { id?: string; title: string; artistId?: string | null; note?: string | null }[]) {
    sqlite.prepare("INSERT INTO catalog_setlists (concert_id, version, updated_by, updated_at) VALUES (?, 1, ?, ?)")
      .run(concertId, users.a.user, now);
    items.forEach((item, index) => {
      sqlite.prepare(`INSERT INTO catalog_setlist_items (id, concert_id, position, title, artist_id, note)
        VALUES (?, ?, ?, ?, ?, ?)`).run(item.id ?? id(), concertId, index + 1, item.title, item.artistId ?? null, item.note ?? null);
    });
  }

  function insertApplication(applicationId = id(), applicant: "a" | "b" | "c" | "d" = "b", concert = concertId) {
    sqlite.prepare(`INSERT INTO ticket_ticket_applications
      (id, group_id, concert_id, applicant_user_id, sale_name, quantity, pickup_method, status,
        result_announced_at, payment_deadline, pickup_starts_at, seat_or_entry_number, created_at, updated_at)
      VALUES (?, ?, ?, ?, NULL, 1, 'smart', 'applied', NULL, NULL, NULL, NULL, ?, ?)`)
      .run(applicationId, groupId, concert, users[applicant].user, now, now);
    return applicationId;
  }

  return {
    sqlite,
    db,
    users,
    groupId,
    otherGroupId,
    venueId,
    secondVenueId,
    otherVenueId,
    artistId,
    secondArtistId,
    otherArtistId,
    concertId,
    id,
    service,
    count,
    addMember,
    insertSetlist,
    insertApplication,
    get now() { return now; },
    setNow(value: number) { now = value; },
    close() { sqlite.close(); },
  };
}
