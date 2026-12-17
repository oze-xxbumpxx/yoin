import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { newUuid7 } from "../../../src/contexts/group/index.ts";
import type { GroupDatabase, GroupStatement } from "../../../src/contexts/group/index.ts";
import { stringifyJsonArray } from "../../../src/contexts/attendance/shared.ts";
import type { SnapshotSetlistItem } from "../../../src/contexts/attendance/shared.ts";
export { countAttendancesByConcert } from "../../../src/contexts/attendance/concert-counts.ts";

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

export type TestUser = { auth: string; user: string; name: string };
export type UserKey = "a" | "b" | "c" | "d";

export function insertUser(
  sqlite: DatabaseSync,
  { id, authUserId, displayName, status = "active", createdAt = 0 }: {
    id: string;
    authUserId: string;
    displayName: string;
    status?: "active" | "withdrawing";
    createdAt?: number;
  },
) {
  sqlite.prepare("INSERT INTO groups_users (id, auth_user_id, display_name, status, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(id, authUserId, displayName, status, createdAt);
}

export function insertGroup(
  sqlite: DatabaseSync,
  { id, name, ownerUserId, kind = "shared", status = "active", createdAt = 0 }: {
    id: string;
    name: string;
    ownerUserId: string;
    kind?: "shared" | "personal";
    status?: "active" | "disbanding";
    createdAt?: number;
  },
) {
  sqlite.prepare("INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(id, name, ownerUserId, kind, status, createdAt);
}

export function insertMember(
  sqlite: DatabaseSync,
  { groupId, userId, joinedAt = 0, status = "active" }: {
    groupId: string;
    userId: string;
    joinedAt?: number;
    status?: "active" | "leaving";
  },
) {
  sqlite.prepare("INSERT INTO groups_members (group_id, user_id, joined_at, status) VALUES (?, ?, ?, ?)")
    .run(groupId, userId, joinedAt, status);
}

export function insertVenue(
  sqlite: DatabaseSync,
  { id, groupId, name, nearestStation = null, memo = null }: {
    id: string;
    groupId: string;
    name: string;
    nearestStation?: string | null;
    memo?: string | null;
  },
) {
  sqlite.prepare("INSERT INTO catalog_venues (id, group_id, name, nearest_station, memo) VALUES (?, ?, ?, ?, ?)")
    .run(id, groupId, name, nearestStation, memo);
}

export function insertArtist(
  sqlite: DatabaseSync,
  { id, groupId, name, nameKey, color = "#C2185B" }: {
    id: string;
    groupId: string;
    name: string;
    nameKey: string;
    color?: string;
  },
) {
  sqlite.prepare("INSERT INTO catalog_artists (id, group_id, name, name_key, color) VALUES (?, ?, ?, ?, ?)")
    .run(id, groupId, name, nameKey, color);
}

export function insertConcert(
  sqlite: DatabaseSync,
  { id, groupId, venueId, title = "Concert", date, tourId = null, doorsOpenAt = null, startsAt = null, officialUrl = null }: {
    id: string;
    groupId: string;
    venueId: string;
    title?: string | null;
    date: string;
    tourId?: string | null;
    doorsOpenAt?: string | null;
    startsAt?: string | null;
    officialUrl?: string | null;
  },
) {
  sqlite.prepare(`INSERT INTO catalog_concerts (id, group_id, tour_id, venue_id, title, date, doors_open_at, starts_at, official_url)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, groupId, tourId, venueId, title, date, doorsOpenAt, startsAt, officialUrl);
}

export function insertAttendance(
  sqlite: DatabaseSync,
  { id, userId, groupId, concertId, createdAt = 0 }: {
    id: string;
    userId: string;
    groupId: string | null;
    concertId: string | null;
    createdAt?: number;
  },
) {
  sqlite.prepare("INSERT INTO attendance_attendances (id, user_id, group_id, concert_id, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(id, userId, groupId, concertId, createdAt);
}

export function insertAttendanceRecord(
  sqlite: DatabaseSync,
  { attendanceId, seat = null, comment = null, hiddenCompanionCount = 0, recordedAt = 0 }: {
    attendanceId: string;
    seat?: string | null;
    comment?: string | null;
    hiddenCompanionCount?: number;
    recordedAt?: number;
  },
) {
  sqlite.prepare(`INSERT INTO attendance_attendance_records
    (attendance_id, seat, comment, hidden_companion_count, recorded_at) VALUES (?, ?, ?, ?, ?)`)
    .run(attendanceId, seat, comment, hiddenCompanionCount, recordedAt);
}

export function insertCompanion(
  sqlite: DatabaseSync,
  { id, attendanceId, userId = null, name = null }: {
    id: string;
    attendanceId: string;
    userId?: string | null;
    name?: string | null;
  },
) {
  sqlite.prepare("INSERT INTO attendance_companions (id, attendance_id, user_id, name) VALUES (?, ?, ?, ?)")
    .run(id, attendanceId, userId, name);
}

export function insertConcertSnapshot(
  sqlite: DatabaseSync,
  { attendanceId, title, date, venueName, artistNames, artistNameKeys, setlist, takenAt = 0 }: {
    attendanceId: string;
    title: string;
    date: string;
    venueName: string;
    artistNames: string[];
    artistNameKeys: string[];
    setlist: SnapshotSetlistItem[];
    takenAt?: number;
  },
) {
  sqlite.prepare(`INSERT INTO attendance_concert_snapshots
    (attendance_id, title, date, venue_name, artist_names, artist_name_keys, setlist, taken_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(
      attendanceId,
      title,
      date,
      venueName,
      stringifyJsonArray(artistNames),
      stringifyJsonArray(artistNameKeys),
      stringifyJsonArray(setlist),
      takenAt,
    );
}

export type AttendanceFixture = ReturnType<typeof createAttendanceFixture>;

export function createAttendanceFixture() {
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
  const users: Record<UserKey, TestUser> = {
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
    insertUser(sqlite, {
      id: users[key].user,
      authUserId: users[key].auth,
      displayName: users[key].name,
      createdAt: now,
    });
  }
  const groupId = id();
  const otherGroupId = id();
  insertGroup(sqlite, { id: groupId, name: "G", ownerUserId: users.a.user, createdAt: now });
  insertGroup(sqlite, { id: otherGroupId, name: "J", ownerUserId: users.c.user, createdAt: now });
  insertMember(sqlite, { groupId, userId: users.a.user, joinedAt: now });
  insertMember(sqlite, { groupId, userId: users.b.user, joinedAt: now + 1 });
  insertMember(sqlite, { groupId: otherGroupId, userId: users.c.user, joinedAt: now });

  const venueId = id();
  const secondVenueId = id();
  const otherVenueId = id();
  insertVenue(sqlite, { id: venueId, groupId, name: "Hall", nearestStation: "Shibuya" });
  insertVenue(sqlite, { id: secondVenueId, groupId, name: "Arena" });
  insertVenue(sqlite, { id: otherVenueId, groupId: otherGroupId, name: "Other hall" });
  const artistId = id();
  const secondArtistId = id();
  const otherArtistId = id();
  insertArtist(sqlite, { id: artistId, groupId, name: "First Act", nameKey: "firstact", color: "#C2185B" });
  insertArtist(sqlite, { id: secondArtistId, groupId, name: "Second Act", nameKey: "secondact", color: "#1565C0" });
  insertArtist(sqlite, { id: otherArtistId, groupId: otherGroupId, name: "Other Act", nameKey: "otheract", color: "#2E7D32" });
  const concertId = id();
  insertConcert(sqlite, {
    id: concertId,
    groupId,
    venueId,
    title: "Spring Live",
    date: "2027-01-10",
    doorsOpenAt: "17:30",
    startsAt: "18:00",
    officialUrl: "https://example.test/live",
  });
  sqlite.prepare("INSERT INTO catalog_concert_artists (concert_id, artist_id, position) VALUES (?, ?, 1)")
    .run(concertId, artistId);

  function addMember(user: UserKey, group = groupId, joinedAt = now) {
    insertMember(sqlite, { groupId: group, userId: users[user].user, joinedAt });
  }

  function insertNormalAttendance(attendanceId = id(), user: UserKey = "a", concert = concertId, group = groupId) {
    insertAttendance(sqlite, {
      id: attendanceId,
      userId: users[user].user,
      groupId: group,
      concertId: concert,
      createdAt: now,
    });
    return attendanceId;
  }

  function insertSnapshotAttendance(attendanceId = id(), user: UserKey = "a") {
    insertAttendance(sqlite, { id: attendanceId, userId: users[user].user, groupId: null, concertId: null, createdAt: now });
    insertConcertSnapshot(sqlite, {
      attendanceId,
      title: "Snapshot Live",
      date: "2024-05-01",
      venueName: "Old Hall",
      artistNames: ["First Act"],
      artistNameKeys: ["firstact"],
      setlist: [{ title: "Song", position: 1, artistName: "First Act", note: null }],
      takenAt: now,
    });
    return attendanceId;
  }

  function count(table: string, where = "1 = 1") {
    return Number(sqlite.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${where}`).get()?.n);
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
    addMember,
    insertNormalAttendance,
    insertSnapshotAttendance,
    count,
    get now() { return now; },
    setNow(value: number) { now = value; },
    close() { sqlite.close(); },
  };
}
