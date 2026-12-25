import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { groupRequest } from "../../../routes/api/_group.ts";
import { groupRegistration, newUuid7 } from "../../../src/contexts/group/index.ts";
import type { GroupDatabase, GroupStatement, RegistrationSession } from "../../../src/contexts/group/index.ts";
import { createCatalogFixture, sqliteDatabase, start } from "../catalog/write-test-utils.ts";

const origin = "https://yoin.test";
const migrations = "db/migrations";
const sendLogMigrations = join(migrations, "send-log");
const secrets = { auth: "fixture-auth", invite: "fixture-invite", setup: "fixture-setup" };

type UserKey = "a" | "b" | "c" | "d";
type Operation = Parameters<typeof groupRequest>[0];
type Method = "GET" | "POST" | "PATCH" | "DELETE";
type ApiBody = Record<string, unknown> | unknown[] | null;

function applyMigrations(sqlite: DatabaseSync, directory: string) {
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync(directory).filter((name) => name.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(join(directory, file), "utf8"));
  }
}

function createFixture() {
  const catalog = createCatalogFixture();
  const { sqlite, users } = catalog;
  const personalA = catalog.id();
  const personalB = catalog.id();
  const disbandingGroup = catalog.id();
  const leavingGroup = catalog.id();
  const longNameGroup = catalog.id();
  const personalVenue = catalog.id();
  const personalConcert = catalog.id();
  const personalAttendance = catalog.id();
  sqlite.prepare("INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at) VALUES (?, 'Aya personal', ?, 'personal', 'active', ?)")
    .run(personalA, users.a.user, start);
  sqlite.prepare("INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at) VALUES (?, 'Ben personal', ?, 'personal', 'active', ?)")
    .run(personalB, users.b.user, start);
  sqlite.prepare("INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at) VALUES (?, 'Closing', ?, 'shared', 'disbanding', ?)")
    .run(disbandingGroup, users.a.user, start);
  sqlite.prepare("INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at) VALUES (?, 'Leaving', ?, 'shared', 'active', ?)")
    .run(leavingGroup, users.c.user, start);
  sqlite.prepare("INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at) VALUES (?, ?, ?, 'shared', 'active', ?)")
    .run(longNameGroup, "既".repeat(51), users.a.user, start);
  for (const [groupId, userId, joinedAt, status] of [
    [personalA, users.a.user, start + 1_000, "active"],
    [personalB, users.b.user, start + 1_000, "active"],
    [disbandingGroup, users.a.user, start + 2_000, "active"],
    [disbandingGroup, users.b.user, start + 3_000, "active"],
    [leavingGroup, users.c.user, start + 1_000, "active"],
    [leavingGroup, users.a.user, start + 2_000, "leaving"],
    [longNameGroup, users.a.user, start + 4_000, "active"],
    [catalog.groupId, users.d.user, start + 5_000, "leaving"],
  ] as const) {
    sqlite.prepare("INSERT INTO groups_members (group_id, user_id, joined_at, status) VALUES (?, ?, ?, ?)")
      .run(groupId, userId, joinedAt, status);
  }
  sqlite.prepare("UPDATE groups_members SET joined_at = ? WHERE group_id = ? AND user_id = ?")
    .run(start + 1_000, catalog.groupId, users.a.user);
  sqlite.prepare("UPDATE groups_members SET joined_at = ? WHERE group_id = ? AND user_id = ?")
    .run(start + 2_000, catalog.groupId, users.b.user);
  sqlite.prepare("INSERT INTO catalog_venues (id, group_id, name) VALUES (?, ?, 'Personal hall')")
    .run(personalVenue, personalA);
  sqlite.prepare(`INSERT INTO catalog_concerts (id, group_id, tour_id, venue_id, title, date)
    VALUES (?, ?, NULL, ?, 'Personal concert', '2027-01-10')`)
    .run(personalConcert, personalA, personalVenue);
  sqlite.prepare("INSERT INTO attendance_attendances (id, user_id, group_id, concert_id, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(personalAttendance, users.a.user, personalA, personalConcert, start);
  return {
    catalog,
    ids: { personalA, personalB, disbandingGroup, leavingGroup, longNameGroup, personalConcert, personalAttendance },
    close() { catalog.close(); },
  };
}

let fixture: ReturnType<typeof createFixture>;
let sendSqlite: DatabaseSync;
let sendDb: GroupDatabase;

beforeEach(() => {
  fixture = createFixture();
  sendSqlite = new DatabaseSync(":memory:");
  applyMigrations(sendSqlite, sendLogMigrations);
  sendDb = sqliteDatabase(sendSqlite);
});

afterEach(() => {
  fixture.close();
  sendSqlite.close();
});

function session(user: UserKey): RegistrationSession {
  return {
    authSessionId: `session-${user}`,
    authUserId: `auth-${user}`,
    registrationTicketId: null,
    recoveryId: null,
  };
}

function env(database: GroupDatabase = fixture.catalog.db): Parameters<typeof groupRequest>[2] {
  return {
    DB: database,
    SEND_LOG_DB: sendDb,
    BETTER_AUTH_SECRET: secrets.auth,
    INVITE_TOKEN_SECRET: secrets.invite,
    RECOVERY_TOKEN_SECRET: "fixture-recovery",
    SETUP_PASSPHRASE: secrets.setup,
    MAINTENANCE: "0",
  };
}

async function api(operation: Operation, options: {
  as?: UserKey | null;
  id?: string;
  resourceId?: string;
  method?: Method;
  input?: unknown;
  cookie?: string;
  database?: GroupDatabase;
  session?: RegistrationSession;
} = {}) {
  const ungrouped = operation === "myGroups" || operation === "createGroup" || operation === "completeSetup" ||
    operation === "myAttendance";
  const method = options.method ?? (options.input === undefined ? "GET" : "POST");
  const headers = new Headers({ Origin: origin });
  if (options.input !== undefined) headers.set("Content-Type", "application/json");
  if (options.cookie !== undefined) headers.set("Cookie", options.cookie);
  const response = await groupRequest(
    operation,
    new Request(`${origin}/api/test`, {
      method,
      headers,
      ...(options.input === undefined ? {} : { body: JSON.stringify(options.input) }),
    }),
    env(options.database),
    options.session ?? (options.as === null ? null : session(options.as ?? "a")),
    options.id ?? (ungrouped ? "" : fixture.catalog.groupId),
    options.resourceId ?? "",
    undefined,
    !ungrouped,
  );
  const text = await response.text();
  return {
    status: response.status,
    text,
    body: (text === "" ? null : JSON.parse(text)) as ApiBody,
    headers: response.headers,
  };
}

function rename(as: UserKey, groupId: string, input: unknown, database?: GroupDatabase) {
  return api("renameGroup", { as, id: groupId, input, method: "PATCH", database });
}

function storedGroupName(groupId: string) {
  return fixture.catalog.sqlite.prepare("SELECT name FROM groups_groups WHERE id = ?").get(groupId)?.name;
}

function totalChanges() {
  const row = fixture.catalog.sqlite.prepare("SELECT total_changes() AS count").get() as { count: number };
  return row.count;
}

async function completeSetupWithName(groupName: string) {
  const setupSqlite = new DatabaseSync(":memory:");
  applyMigrations(setupSqlite, migrations);
  const setupDb = sqliteDatabase(setupSqlite);
  try {
    const clock = Date.now();
    const register = groupRegistration({
      db: setupDb,
      secrets,
      now: () => clock,
      discardRegistration: async () => {},
    });
    const setup = await register.verifySetup({ passphrase: secrets.setup });
    if (setup.ticket === null) throw new Error("fixture ticket missing");
    const proof = await register.verifyTicket(setup.ticket);
    if (proof === null) throw new Error("fixture proof missing");
    setupSqlite.prepare(`INSERT INTO auth_user (id, name, email, emailVerified, createdAt, updatedAt, ticketId)
      VALUES ('setup-owner', 'Fixture', 'setup@example.invalid', 0, ?, ?, ?)`).run(clock, clock, proof.ticketId);
    setupSqlite.prepare(`INSERT INTO auth_session (id, userId, token, expiresAt, createdAt, updatedAt, registrationTicketId)
      VALUES ('session-setup-owner', 'setup-owner', 'token-setup-owner', ?, ?, ?, ?)`)
      .run(clock + 60_000, clock, clock, proof.ticketId);
    const setupSession: RegistrationSession = {
      authSessionId: "session-setup-owner",
      authUserId: "setup-owner",
      registrationTicketId: proof.ticketId,
      recoveryId: null,
    };
    const response = await api("completeSetup", {
      session: setupSession,
      database: setupDb,
      cookie: `__Host-yoin.registration=${setup.ticket}`,
      input: { groupId: newUuid7(start + 9_000), groupName, displayName: "Owner" },
      method: "POST",
    });
    const group = setupSqlite.prepare("SELECT name FROM groups_groups WHERE kind = 'shared'").get() as { name: string } | undefined;
    return { ...response, groupName: group?.name ?? null, userCount: setupSqlite.prepare("SELECT count(*) AS count FROM groups_users").get()?.count };
  } finally {
    setupSqlite.close();
  }
}

describe("GAPI group rename and group list", () => {
  it("GAPI-01 lets the owner rename a shared group and shows the new name in another member's list", async () => {
    const response = await rename("a", fixture.catalog.groupId, { name: "  新しい名前  " });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ id: fixture.catalog.groupId, name: "新しい名前", kind: "shared", isOwner: true });
    expect(storedGroupName(fixture.catalog.groupId)).toBe("新しい名前");

    const list = await api("myGroups", { as: "b" });
    expect(list.status).toBe(200);
    expect(Array.isArray(list.body) ? list.body.find((row) => (row as { id?: unknown }).id === fixture.catalog.groupId) : null)
      .toMatchObject({ name: "新しい名前", memberCount: 2 });
  });

  it("GAPI-02 accepts one to fifty code points after trimming and rejects blank or fifty-one", async () => {
    for (const [input, stored] of [
      ["あ", "あ"],
      [` ${"🙂".repeat(50)} `, "🙂".repeat(50)],
    ] as const) {
      const response = await rename("a", fixture.catalog.groupId, { name: input });
      expect(response.status).toBe(200);
      expect(storedGroupName(fixture.catalog.groupId)).toBe(stored);
    }

    for (const input of ["   ", "x".repeat(51), "🙂".repeat(51)]) {
      const before = storedGroupName(fixture.catalog.groupId);
      const response = await rename("a", fixture.catalog.groupId, { name: input });
      expect(response.status).toBe(422);
      expect(response.body).toMatchObject({ code: "invalid_input" });
      expect(storedGroupName(fixture.catalog.groupId)).toBe(before);
    }
  });

  it("GAPI-03 rejects non-owners, outsiders, personal groups and closing groups without changing the name", async () => {
    const before = storedGroupName(fixture.catalog.groupId);
    const nonOwner = await rename("b", fixture.catalog.groupId, { name: "Changed" });
    expect(nonOwner.status).toBe(403);
    expect(nonOwner.body).toMatchObject({ code: "forbidden" });

    const outsider = await rename("c", fixture.catalog.groupId, { name: "Changed" });
    expect(outsider.status).toBe(404);
    expect(outsider.body).toMatchObject({ code: "not_found" });

    const personal = await rename("a", fixture.ids.personalA, { name: "Changed" });
    expect(personal.status).toBe(403);
    expect(personal.body).toMatchObject({ code: "forbidden" });
    const invite = await api("issueInvite", {
      as: "a", id: fixture.ids.personalA,
      input: { id: newUuid7(start + 8_000), expiresInDays: 1, maxUses: 1 }, method: "POST",
    });
    expect(invite.status).toBe(403);
    expect(invite.body).toMatchObject({ code: "forbidden" });

    fixture.catalog.sqlite.prepare("UPDATE groups_groups SET status = 'disbanding' WHERE id = ?").run(fixture.catalog.groupId);
    const closing = await rename("a", fixture.catalog.groupId, { name: "Changed" });
    expect(closing.status).toBe(409);
    expect(closing.body).toMatchObject({ code: "group_closing" });
    expect(storedGroupName(fixture.catalog.groupId)).toBe(before);
    expect(storedGroupName(fixture.ids.personalA)).toBe("Aya personal");
  });

  it.each([
    { race: "status", expectedStatus: 409, expectedCode: "group_closing" },
    { race: "owner", expectedStatus: 403, expectedCode: "forbidden" },
    { race: "kind", expectedStatus: 403, expectedCode: "forbidden" },
  ] as const)("checks the $race again in the rename batch", async ({ race, expectedStatus, expectedCode }) => {
    const db = fixture.catalog.db;
    const as = race === "kind" ? "c" : "a";
    const groupId = race === "kind" ? fixture.ids.leavingGroup : fixture.catalog.groupId;
    const originalName = race === "kind" ? "Leaving" : "G";
    const racingDb: GroupDatabase = {
      prepare: (sql) => db.prepare(sql),
      async batch<T>(statements: GroupStatement[]) {
        if (race === "status") {
          fixture.catalog.sqlite.prepare("UPDATE groups_groups SET status = 'disbanding' WHERE id = ?").run(groupId);
        } else if (race === "owner") {
          fixture.catalog.sqlite.prepare("UPDATE groups_groups SET owner_user_id = ? WHERE id = ?")
            .run(fixture.catalog.users.b.user, groupId);
        } else {
          fixture.catalog.sqlite.prepare("UPDATE groups_groups SET kind = 'personal' WHERE id = ?").run(groupId);
        }
        return db.batch<T>(statements);
      },
    };

    const response = await rename(as, groupId, { name: "Changed" }, racingDb);

    expect(response.status).toBe(expectedStatus);
    expect(response.body).toMatchObject({ code: expectedCode });
    expect(storedGroupName(groupId)).toBe(originalName);
  });

  it("GAPI-04 returns 200 for the same name without writing or creating a job", async () => {
    const beforeChanges = totalChanges();

    const response = await rename("a", fixture.catalog.groupId, { name: " G " });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ name: "G" });
    expect(storedGroupName(fixture.catalog.groupId)).toBe("G");
    expect(totalChanges()).toBe(beforeChanges);
    expect(fixture.catalog.sqlite.prepare("SELECT count(*) AS count FROM groups_erasure_jobs").get()).toMatchObject({ count: 0 });
  });

  it("GAPI-05 applies the same name rules to creation and initial setup while long existing names remain readable", async () => {
    for (const [offset, invalidName] of ["   ", "x".repeat(51)].entries()) {
      const invalidCreate = await api("createGroup", {
        as: "a", input: { id: newUuid7(start + 8_100 + offset), name: invalidName }, method: "POST",
      });
      expect(invalidCreate.status).toBe(422);
      expect(invalidCreate.body).toMatchObject({ errors: [{ path: "name" }] });
    }
    for (const [offset, input, stored] of [
      [2, "あ", "あ"],
      [3, ` ${"🎸".repeat(50)} `, "🎸".repeat(50)],
    ] as const) {
      const createdId = newUuid7(start + 8_100 + offset);
      const validCreate = await api("createGroup", {
        as: "a", input: { id: createdId, name: input }, method: "POST",
      });
      expect(validCreate.status).toBe(201);
      expect(storedGroupName(createdId)).toBe(stored);
    }

    for (const invalidName of ["   ", "x".repeat(51)]) {
      const invalidSetup = await completeSetupWithName(invalidName);
      expect(invalidSetup.status).toBe(422);
      expect(invalidSetup.body).toMatchObject({ errors: [{ path: "groupName" }] });
      expect(invalidSetup.userCount).toBe(0);
    }
    for (const [input, stored] of [
      ["あ", "あ"],
      [` ${"🎤".repeat(50)} `, "🎤".repeat(50)],
    ] as const) {
      const validSetup = await completeSetupWithName(input);
      expect(validSetup.status).toBe(200);
      expect(validSetup.groupName).toBe(stored);
    }

    const existing = await api("group", { as: "a", id: fixture.ids.longNameGroup });
    expect(existing.status).toBe(200);
    expect(existing.body).toMatchObject({ name: "既".repeat(51) });
  });

  it("GAPI-06 does not reject a user for creating three or more shared groups", async () => {
    for (const offset of [0, 1, 2]) {
      const response = await api("createGroup", {
        as: "a",
        input: { id: newUuid7(start + 8_200 + offset), name: `Extra ${offset}` },
        method: "POST",
      });
      expect(response.status).toBe(201);
    }
  });

  it("GAPI-07 returns only active groups with joinedAt and keeps personal contents invisible to others", async () => {
    const response = await api("myGroups", { as: "a" });

    expect(response.status).toBe(200);
    if (!Array.isArray(response.body)) throw new Error("myGroups response is not an array");
    const rows = response.body as {
      id: string; kind: string; isOwner: boolean; joinedAt: string; memberCount: number; status: string;
    }[];
    expect(rows.map((row) => row.id).sort()).toEqual([
      fixture.catalog.groupId,
      fixture.ids.personalA,
      fixture.ids.longNameGroup,
    ].sort());
    expect(rows.every((row) => row.status === "active")).toBe(true);
    const main = rows.find((row) => row.id === fixture.catalog.groupId);
    expect(main).toMatchObject({
      kind: "shared", isOwner: true, memberCount: 2,
      joinedAt: "2027-01-01T09:00:01.000+09:00",
    });
    const personal = rows.find((row) => row.id === fixture.ids.personalA);
    expect(personal).toMatchObject({ kind: "personal", isOwner: true, memberCount: 1 });
    expect(rows.some((row) => row.id === fixture.ids.disbandingGroup)).toBe(false);
    expect(rows.some((row) => row.id === fixture.ids.leavingGroup)).toBe(false);

    const concert = await api("concert", {
      as: "b", id: fixture.ids.personalA, resourceId: fixture.ids.personalConcert,
    });
    expect(concert.status).toBe(404);
    const attendance = await api("myAttendance", { as: "b", resourceId: fixture.ids.personalAttendance });
    expect(attendance.status).toBe(404);
  });
});
