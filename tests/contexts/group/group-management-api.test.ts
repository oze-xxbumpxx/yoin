import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { groupRequest } from "../../../routes/api/_group.ts";
import { erasureRunner } from "../../../src/erasure.ts";
import { requeueStuckErasureJobs } from "../../../src/erasure-cron.ts";
import { disbandErasureJobId, leaveErasureJobId, withdrawErasureJobId } from "../../../src/erasure-types.ts";
import type { ErasureJobId } from "../../../src/erasure-types.ts";
import { groupRegistration, newUuid7, registrationAuth } from "../../../src/contexts/group/index.ts";
import type { GroupDatabase, GroupStatement, RegistrationSession } from "../../../src/contexts/group/index.ts";
import { merchDraftObjectsPrefix } from "../../../src/contexts/merch/index.ts";
import type { MerchStorage } from "../../../src/contexts/merch/index.ts";
import { createCatalogFixture, sqliteDatabase, start } from "../catalog/write-test-utils.ts";

const origin = "https://yoin.test";
const migrations = "db/migrations";
const sendLogMigrations = join(migrations, "send-log");
const secrets = { auth: "fixture-auth", invite: "fixture-invite", setup: "fixture-setup" };

type UserKey = "a" | "b" | "c" | "d";
type Operation = Parameters<typeof groupRequest>[0];
type TestQueue = NonNullable<Parameters<typeof groupRequest>[2]["QUEUE_ERASURE"]>;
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

function env(database: GroupDatabase = fixture.catalog.db, queue?: TestQueue): Parameters<typeof groupRequest>[2] {
  return {
    DB: database,
    SEND_LOG_DB: sendDb,
    BETTER_AUTH_SECRET: secrets.auth,
    INVITE_TOKEN_SECRET: secrets.invite,
    RECOVERY_TOKEN_SECRET: "fixture-recovery",
    SETUP_PASSPHRASE: secrets.setup,
    MAINTENANCE: "0",
    QUEUE_ERASURE: queue,
  };
}

async function api(operation: Operation, options: {
  as?: UserKey | null;
  id?: string;
  resourceId?: string;
  method?: Method;
  input?: unknown;
  rawBody?: string;
  cookie?: string;
  database?: GroupDatabase;
  session?: RegistrationSession;
  queue?: TestQueue;
} = {}) {
  const ungrouped = operation === "myGroups" || operation === "createGroup" || operation === "completeSetup" ||
    operation === "myAttendance" || operation === "withdrawalPreview" || operation === "withdraw" ||
    operation === "deleteSnapshotAttendance";
  const method = options.method ?? (options.input === undefined ? "GET" : "POST");
  const headers = new Headers({ Origin: origin });
  if (options.input !== undefined || options.rawBody !== undefined) headers.set("Content-Type", "application/json");
  if (options.cookie !== undefined) headers.set("Cookie", options.cookie);
  const response = await groupRequest(
    operation,
    new Request(`${origin}/api/test`, {
      method,
      headers,
      ...(options.rawBody !== undefined ? { body: options.rawBody } : options.input === undefined ? {} : { body: JSON.stringify(options.input) }),
    }),
    env(options.database, options.queue),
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

function removeMember(
  as: UserKey | null,
  groupId: string,
  targetUserId: string,
  input?: unknown,
  options: { database?: GroupDatabase; queue?: TestQueue } = {},
) {
  return api("removeMember", {
    as, id: groupId, resourceId: targetUserId, input, method: "DELETE",
    database: options.database, queue: options.queue,
  });
}

function withdraw(
  as: UserKey | null,
  options: { database?: GroupDatabase; queue?: TestQueue; input?: unknown; rawBody?: string } = {},
) {
  return api("withdraw", {
    as, method: "DELETE", input: options.input, rawBody: options.rawBody,
    database: options.database, queue: options.queue,
  });
}

function disband(
  as: UserKey | null,
  groupId: string,
  input?: unknown,
  options: { database?: GroupDatabase; queue?: TestQueue } = {},
) {
  return api("disbandGroup", {
    as, id: groupId, input, method: "DELETE",
    database: options.database, queue: options.queue,
  });
}

function recordingQueue() {
  const sent: { jobId: string }[] = [];
  const queue: TestQueue = {
    async send(message) {
      sent.push(message);
    },
  };
  return { queue, sent };
}

const emptyStorage: MerchStorage = {
  async put() { return null; },
  async get() { return null; },
  async delete() {},
  async list() { return { objects: [], truncated: false }; },
};

async function finishErasureJob(jobId: ErasureJobId) {
  const runner = erasureRunner({
    db: fixture.catalog.db,
    sendLogDb: sendDb,
    storage: emptyStorage,
    now: () => start + 20_000,
  });
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const result = await runner.advance(jobId);
    if (result.outcome === "completed") return;
    if (result.outcome === "failed" || result.outcome === "retry" || result.outcome === "missing") {
      throw new Error(`erasure job did not complete: ${result.outcome}`);
    }
  }
  throw new Error("erasure job did not finish within 30 advances");
}

function storedMember(groupId: string, userId: string) {
  return fixture.catalog.sqlite.prepare("SELECT status, joined_at AS joinedAt FROM groups_members WHERE group_id = ? AND user_id = ?")
    .get(groupId, userId) as { status: string; joinedAt: number } | undefined;
}

function storedJob(jobId: string) {
  return fixture.catalog.sqlite.prepare(`SELECT kind, group_id AS groupId, user_id AS userId, drafts_prefixes AS draftsPrefixes,
    step, status, attempts, last_error AS lastError FROM groups_erasure_jobs WHERE id = ?`).get(jobId) as
    { kind: string; groupId: string; userId: string; draftsPrefixes: string; step: string; status: string; attempts: number; lastError: string | null } | undefined;
}

function jobCount() {
  return Number(fixture.catalog.sqlite.prepare("SELECT count(*) AS count FROM groups_erasure_jobs").get()?.count);
}

async function issueInvite(groupId = fixture.catalog.groupId, as: UserKey = "a") {
  const input = { id: fixture.catalog.id(), expiresInDays: 7, maxUses: 2 };
  const response = await api("issueInvite", { as, id: groupId, input, method: "POST" });
  expect(response.status).toBe(201);
  if (response.body === null || Array.isArray(response.body) || typeof response.body !== "object" ||
    !("url" in response.body) || typeof response.body.url !== "string") throw new Error("invite url missing");
  const token = new URL(response.body.url).searchParams.get("token");
  if (token === null) throw new Error("invite token missing");
  return { ...input, token };
}

function insertRecoveryLink(userId: string, groupId = fixture.catalog.groupId) {
  const id = fixture.catalog.id();
  const createdBy = userId === fixture.catalog.users.a.user ? fixture.catalog.users.b.user : fixture.catalog.users.a.user;
  fixture.catalog.sqlite.prepare(`INSERT INTO groups_recovery_links
    (id, user_id, group_id, created_by, token_hash, expires_at, recovery_attempts, created_at)
    VALUES (?, ?, ?, ?, ?, ?, '{}', ?)`).run(id, userId, groupId, createdBy, `hash-${id}`, start + 60_000, start);
  return id;
}

function inviteRevokedAt(inviteId: string) {
  return fixture.catalog.sqlite.prepare("SELECT revoked_at AS revokedAt FROM groups_invite_links WHERE id = ?").get(inviteId)?.revokedAt ?? null;
}

function recoveryRevokedAt(recoveryId: string) {
  return fixture.catalog.sqlite.prepare("SELECT revoked_at AS revokedAt FROM groups_recovery_links WHERE id = ?").get(recoveryId)?.revokedAt ?? null;
}

function storedGroupName(groupId: string) {
  return fixture.catalog.sqlite.prepare("SELECT name FROM groups_groups WHERE id = ?").get(groupId)?.name;
}

function storedGroupRow(groupId: string) {
  return fixture.catalog.sqlite.prepare("SELECT status, owner_user_id AS ownerUserId, kind, name FROM groups_groups WHERE id = ?")
    .get(groupId) as { status: string; ownerUserId: string; kind: string; name: string } | undefined;
}

function totalChanges() {
  const row = fixture.catalog.sqlite.prepare("SELECT total_changes() AS count").get() as { count: number };
  return row.count;
}

function seedPreviewRows() {
  const sqlite = fixture.catalog.sqlite;
  const groupId = fixture.catalog.groupId;
  const owner = fixture.catalog.users.a.user;
  const target = fixture.catalog.users.b.user;
  const pastConcert = fixture.catalog.id();
  const futureConcert = fixture.catalog.id();
  sqlite.prepare(`INSERT INTO catalog_concerts (id, group_id, tour_id, venue_id, title, date)
    VALUES (?, ?, NULL, ?, 'Past preview', '2000-01-10')`).run(pastConcert, groupId, fixture.catalog.venueId);
  sqlite.prepare(`INSERT INTO catalog_concerts (id, group_id, tour_id, venue_id, title, date)
    VALUES (?, ?, NULL, ?, 'Future preview', '2999-01-10')`).run(futureConcert, groupId, fixture.catalog.venueId);

  const targetPastAttendance = fixture.catalog.id();
  const targetFutureAttendance = fixture.catalog.id();
  const ownerFutureAttendance = fixture.catalog.id();
  sqlite.prepare("INSERT INTO attendance_attendances (id, user_id, group_id, concert_id, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(targetPastAttendance, target, groupId, pastConcert, start);
  sqlite.prepare("INSERT INTO attendance_attendance_records (attendance_id, seat, comment, hidden_companion_count, recorded_at) VALUES (?, NULL, NULL, 0, ?)")
    .run(targetPastAttendance, start);
  sqlite.prepare("INSERT INTO attendance_companions (id, attendance_id, user_id, name) VALUES (?, ?, ?, NULL)")
    .run(fixture.catalog.id(), targetPastAttendance, owner);
  sqlite.prepare("INSERT INTO attendance_attendances (id, user_id, group_id, concert_id, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(targetFutureAttendance, target, groupId, futureConcert, start);
  sqlite.prepare("INSERT INTO attendance_attendances (id, user_id, group_id, concert_id, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(ownerFutureAttendance, owner, groupId, futureConcert, start);
  sqlite.prepare("INSERT INTO attendance_attendance_records (attendance_id, seat, comment, hidden_companion_count, recorded_at) VALUES (?, NULL, NULL, 0, ?)")
    .run(ownerFutureAttendance, start);
  sqlite.prepare("INSERT INTO attendance_companions (id, attendance_id, user_id, name) VALUES (?, ?, ?, NULL)")
    .run(fixture.catalog.id(), ownerFutureAttendance, target);

  const targetApplication = fixture.catalog.id();
  const otherApplication = fixture.catalog.id();
  for (const [applicationId, applicant, status] of [
    [targetApplication, target, "won"],
    [otherApplication, owner, "applied"],
  ] as const) {
    sqlite.prepare(`INSERT INTO ticket_ticket_applications
      (id, group_id, concert_id, applicant_user_id, sale_name, quantity, pickup_method, status,
        result_announced_at, payment_deadline, pickup_starts_at, seat_or_entry_number, created_at, updated_at)
      VALUES (?, ?, ?, ?, NULL, 2, 'smart', ?, NULL, NULL, NULL, NULL, ?, ?)`)
      .run(applicationId, groupId, futureConcert, applicant, status, start, start);
  }
  sqlite.prepare("INSERT INTO ticket_distributions (ticket_application_id, seq, user_id, guest_name, distributed_at) VALUES (?, 1, ?, NULL, NULL)")
    .run(targetApplication, owner);
  sqlite.prepare("INSERT INTO ticket_distributions (ticket_application_id, seq, user_id, guest_name, distributed_at) VALUES (?, 2, NULL, '母', NULL)")
    .run(targetApplication);
  sqlite.prepare("INSERT INTO ticket_distributions (ticket_application_id, seq, user_id, guest_name, distributed_at) VALUES (?, 1, ?, NULL, NULL)")
    .run(otherApplication, target);
  sqlite.prepare("INSERT INTO ticket_distributions (ticket_application_id, seq, user_id, guest_name, distributed_at) VALUES (?, 2, ?, NULL, ?)")
    .run(otherApplication, target, start + 10_000);

  const merchList = fixture.catalog.id();
  const merchItem = fixture.catalog.id();
  sqlite.prepare("INSERT INTO merch_lists (id, group_id, concert_id) VALUES (?, ?, ?)").run(merchList, groupId, futureConcert);
  sqlite.prepare(`INSERT INTO merch_items (id, group_id, tour_id, concert_id, name, price, image_key, position)
    VALUES (?, ?, NULL, ?, 'Towel', 1000, NULL, 1)`).run(merchItem, groupId, futureConcert);
  sqlite.prepare("INSERT INTO merch_requests (id, merch_list_id, merch_item_id, requested_by, quantity) VALUES (?, ?, ?, ?, 1)")
    .run(fixture.catalog.id(), merchList, merchItem, target);
  sqlite.prepare("INSERT INTO merch_buyers (merch_list_id, merch_item_id, user_id, purchase_status) VALUES (?, ?, ?, NULL)")
    .run(merchList, merchItem, target);
  sqlite.prepare("INSERT INTO merch_drafts (id, group_id, created_by, source, payload, created_at) VALUES (?, ?, ?, 'manual', ?, ?)")
    .run(fixture.catalog.id(), groupId, target, '{"name":"Draft goods"}', start);
  sqlite.prepare("INSERT INTO catalog_drafts (id, group_id, created_by, source, payload, created_at) VALUES (?, ?, ?, 'manual', ?, ?)")
    .run(fixture.catalog.id(), groupId, target, '{"title":"Draft concert"}', start);
  sqlite.prepare("INSERT INTO catalog_concert_change_notices (concert_id, user_id, group_id, changed, changed_at) VALUES (?, ?, ?, 1, ?)")
    .run(futureConcert, target, groupId, start);
}

function seedWithdrawalPreviewRows() {
  const sqlite = fixture.catalog.sqlite;
  const groupId = fixture.catalog.otherGroupId;
  const actor = fixture.catalog.users.c.user;
  const successor = fixture.catalog.users.b.user;
  fixture.catalog.addMember("b", groupId, start + 1_000);

  const concertId = fixture.catalog.id();
  sqlite.prepare(`INSERT INTO catalog_concerts (id, group_id, tour_id, venue_id, title, date)
    VALUES (?, ?, NULL, ?, 'Withdraw future', '2999-01-10')`).run(concertId, groupId, fixture.catalog.otherVenueId);

  const actorAttendance = fixture.catalog.id();
  const successorAttendance = fixture.catalog.id();
  for (const [attendanceId, userId] of [
    [actorAttendance, actor],
    [successorAttendance, successor],
  ] as const) {
    sqlite.prepare("INSERT INTO attendance_attendances (id, user_id, group_id, concert_id, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(attendanceId, userId, groupId, concertId, start);
    sqlite.prepare("INSERT INTO attendance_attendance_records (attendance_id, seat, comment, hidden_companion_count, recorded_at) VALUES (?, NULL, NULL, 0, ?)")
      .run(attendanceId, start);
  }
  sqlite.prepare("INSERT INTO attendance_companions (id, attendance_id, user_id, name) VALUES (?, ?, ?, NULL)")
    .run(fixture.catalog.id(), successorAttendance, actor);

  const applicationId = fixture.catalog.id();
  const successorApplicationId = fixture.catalog.id();
  for (const [id, applicant, status] of [
    [applicationId, actor, "won"],
    [successorApplicationId, successor, "applied"],
  ] as const) {
    sqlite.prepare(`INSERT INTO ticket_ticket_applications
      (id, group_id, concert_id, applicant_user_id, sale_name, quantity, pickup_method, status,
        result_announced_at, payment_deadline, pickup_starts_at, seat_or_entry_number, created_at, updated_at)
      VALUES (?, ?, ?, ?, NULL, 2, 'smart', ?, NULL, NULL, NULL, NULL, ?, ?)`)
      .run(id, groupId, concertId, applicant, status, start, start);
  }
  sqlite.prepare("INSERT INTO ticket_distributions (ticket_application_id, seq, user_id, guest_name, distributed_at) VALUES (?, 1, ?, NULL, NULL)")
    .run(applicationId, successor);
  sqlite.prepare("INSERT INTO ticket_distributions (ticket_application_id, seq, user_id, guest_name, distributed_at) VALUES (?, 2, NULL, '母', NULL)")
    .run(applicationId);
  sqlite.prepare("INSERT INTO ticket_distributions (ticket_application_id, seq, user_id, guest_name, distributed_at) VALUES (?, 1, ?, NULL, NULL)")
    .run(successorApplicationId, actor);
  sqlite.prepare("INSERT INTO ticket_distributions (ticket_application_id, seq, user_id, guest_name, distributed_at) VALUES (?, 2, ?, NULL, ?)")
    .run(successorApplicationId, actor, start + 10_000);

  const merchList = fixture.catalog.id();
  const merchItem = fixture.catalog.id();
  sqlite.prepare("INSERT INTO merch_lists (id, group_id, concert_id) VALUES (?, ?, ?)").run(merchList, groupId, concertId);
  sqlite.prepare(`INSERT INTO merch_items (id, group_id, tour_id, concert_id, name, price, image_key, position)
    VALUES (?, ?, NULL, ?, 'Withdraw towel', 1000, NULL, 1)`).run(merchItem, groupId, concertId);
  sqlite.prepare("INSERT INTO merch_requests (id, merch_list_id, merch_item_id, requested_by, quantity) VALUES (?, ?, ?, ?, 1)")
    .run(fixture.catalog.id(), merchList, merchItem, actor);
  sqlite.prepare("INSERT INTO merch_buyers (merch_list_id, merch_item_id, user_id, purchase_status) VALUES (?, ?, ?, NULL)")
    .run(merchList, merchItem, actor);
  sqlite.prepare("INSERT INTO merch_drafts (id, group_id, created_by, source, payload, created_at) VALUES (?, ?, ?, 'manual', ?, ?)")
    .run(fixture.catalog.id(), groupId, actor, '{"name":"Withdraw draft goods"}', start);
  sqlite.prepare("INSERT INTO catalog_drafts (id, group_id, created_by, source, payload, created_at) VALUES (?, ?, ?, 'manual', ?, ?)")
    .run(fixture.catalog.id(), groupId, actor, '{"title":"Withdraw draft concert"}', start);
  sqlite.prepare("INSERT INTO catalog_concert_change_notices (concert_id, user_id, group_id, changed, changed_at) VALUES (?, ?, ?, 1, ?)")
    .run(concertId, actor, groupId, start);
  sqlite.prepare(`INSERT INTO notification_reminders
    (id, user_id, dedupe_key, send_at, recover_until, title, body, status)
    VALUES (?, ?, ?, ?, ?, 'fixture title', 'fixture body', 'scheduled')`)
    .run(fixture.catalog.id(), actor, `withdrawal-preview-${fixture.catalog.id()}`, start + 20_000, start + 30_000);
  sqlite.prepare(`INSERT INTO notification_push_subscriptions
    (id, user_id, endpoint, p256dh, auth, label, created_at)
    VALUES (?, ?, ?, 'fixture-p256dh', 'fixture-auth', 'fixture label', ?)`)
    .run(fixture.catalog.id(), actor, `https://push.example.invalid/${fixture.catalog.id()}`, start);
}

function insertSnapshotAttendance(user: UserKey) {
  const sqlite = fixture.catalog.sqlite;
  const attendanceId = fixture.catalog.id();
  sqlite.prepare("INSERT INTO attendance_attendances (id, user_id, group_id, concert_id, created_at) VALUES (?, ?, NULL, NULL, ?)")
    .run(attendanceId, fixture.catalog.users[user].user, start);
  sqlite.prepare("INSERT INTO attendance_attendance_records (attendance_id, seat, comment, hidden_companion_count, recorded_at) VALUES (?, NULL, NULL, 1, ?)")
    .run(attendanceId, start);
  sqlite.prepare(`INSERT INTO attendance_concert_snapshots
    (attendance_id, title, date, venue_name, artist_names, artist_name_keys, setlist, taken_at)
    VALUES (?, 'Snapshot concert', '2027-01-10', 'Snapshot hall', '[]', '[]', '[]', ?)`)
    .run(attendanceId, start);
  return attendanceId;
}

function withdrawalPreview(as: UserKey | null) {
  return api("withdrawalPreview", { as, method: "GET" });
}

function deleteSnapshot(as: UserKey | null, attendanceId: string) {
  return api("deleteSnapshotAttendance", { as, resourceId: attendanceId, method: "DELETE" });
}

function removalPreview(as: UserKey | null, groupId: string, targetUserId: string) {
  return api("removalPreview", { as, id: groupId, resourceId: targetUserId, method: "GET" });
}

function disbandPreview(as: UserKey | null, groupId: string) {
  return api("disbandPreview", { as, id: groupId, method: "GET" });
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

describe("GAPI removal preview", () => {
  it("GAPI-08 returns the same removal counts to the target and the owner without writing", async () => {
    seedPreviewRows();
    const beforeChanges = totalChanges();

    const asTarget = await removalPreview("b", fixture.catalog.groupId, fixture.catalog.users.b.user);
    const asOwner = await removalPreview("a", fixture.catalog.groupId, fixture.catalog.users.b.user);

    const expected = {
      lost: {
        attendances: 1,
        companions: 2,
        ticketApplications: 1,
        ticketDistributions: 2,
        merchRequests: 1,
        merchDrafts: 1,
        merchBuyerAssignments: 1,
        catalogDrafts: 1,
        changeNotices: 1,
        concerts: 0,
        merchItems: 0,
        members: 0,
        reminders: 0,
        pushSubscriptions: 0,
      },
      kept: { attendances: 1 },
      activeTickets: [
        {
          concertName: "Future preview",
          date: "2999-01-10",
          quantity: 2,
          recipientDisplayName: "Aya、母",
        },
      ],
      nextOwnerCandidates: null,
    };
    expect(asTarget.status).toBe(200);
    expect(asTarget.body).toEqual(expected);
    expect(asOwner.status).toBe(200);
    expect(asOwner.body).toEqual(expected);
    expect(totalChanges()).toBe(beforeChanges);
  });

  it("GAPI-08 returns owner candidates in joined_at then user_id order", async () => {
    const groupId = fixture.catalog.groupId;
    fixture.catalog.addMember("c", groupId, start + 3_000);
    fixture.catalog.sqlite.prepare("UPDATE groups_members SET status = 'active', joined_at = ? WHERE group_id = ? AND user_id = ?")
      .run(start + 3_000, groupId, fixture.catalog.users.d.user);

    const response = await removalPreview("a", groupId, fixture.catalog.users.a.user);
    const tiedUsers = [
      { userId: fixture.catalog.users.c.user, displayName: "Coco" },
      { userId: fixture.catalog.users.d.user, displayName: "Dana" },
    ].sort((left, right) => left.userId.localeCompare(right.userId));

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      nextOwnerCandidates: [
        { userId: fixture.catalog.users.b.user, displayName: "Ben" },
        tiedUsers[0],
        tiedUsers[1],
      ],
    });
  });

  it("GAPI-08 returns an empty candidate array to the only owner", async () => {
    const groupId = fixture.catalog.id();
    const created = await api("createGroup", { as: "a", input: { id: groupId, name: "Only owner" }, method: "POST" });
    expect(created.status).toBe(201);

    const response = await removalPreview("a", groupId, fixture.catalog.users.a.user);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ nextOwnerCandidates: [] });
  });

  it("returns removal contents only to the target or the owner", async () => {
    seedPreviewRows();
    const target = fixture.catalog.users.b.user;

    const outsider = await removalPreview("c", fixture.catalog.groupId, target);
    expect(outsider.status).toBe(404);
    expect(outsider.body).toMatchObject({ code: "not_found" });

    fixture.catalog.addMember("c");
    const beforeChanges = totalChanges();
    const nonOwner = await removalPreview("c", fixture.catalog.groupId, target);
    expect(nonOwner.status).toBe(403);
    expect(nonOwner.body).toMatchObject({ code: "forbidden" });

    const targetResponse = await removalPreview("b", fixture.catalog.groupId, target);
    expect(targetResponse.status).toBe(200);
    const ownerResponse = await removalPreview("a", fixture.catalog.groupId, target);
    expect(ownerResponse.status).toBe(200);

    const personal = await removalPreview("a", fixture.ids.personalA, fixture.catalog.users.a.user);
    expect(personal.status).toBe(403);
    expect(personal.body).toMatchObject({ code: "forbidden" });
    expect(totalChanges()).toBe(beforeChanges);
  });

  it("returns not_found for a missing or inactive removal target", async () => {
    const groupId = fixture.catalog.groupId;
    const target = fixture.catalog.users.b.user;

    const missing = await removalPreview("a", groupId, fixture.catalog.id());
    expect(missing.status).toBe(404);
    expect(missing.body).toMatchObject({ code: "not_found" });

    fixture.catalog.sqlite.prepare("UPDATE groups_members SET status = 'leaving' WHERE group_id = ? AND user_id = ?")
      .run(groupId, target);
    const leaving = await removalPreview("a", groupId, target);
    expect(leaving.status).toBe(404);
    expect(leaving.body).toMatchObject({ code: "not_found" });

    fixture.catalog.sqlite.prepare("UPDATE groups_members SET status = 'active' WHERE group_id = ? AND user_id = ?")
      .run(groupId, target);
    fixture.catalog.sqlite.prepare("UPDATE groups_users SET status = 'withdrawing' WHERE id = ?").run(target);
    const withdrawing = await removalPreview("a", groupId, target);
    expect(withdrawing.status).toBe(404);
    expect(withdrawing.body).toMatchObject({ code: "not_found" });
  });
});

describe("GAPI member removal", () => {
  it("GAPI-09 lets the owner remove a member, revokes invitations, and allows rejoining after erasure", async () => {
    const groupId = fixture.catalog.groupId;
    const target = fixture.catalog.users.b.user;
    const joinedAt = storedMember(groupId, target)?.joinedAt;
    const oldInvite = await issueInvite();
    const recoveryId = insertRecoveryLink(target);
    const producer = recordingQueue();

    const response = await removeMember("a", groupId, target, undefined, { queue: producer.queue });

    const jobId = leaveErasureJobId(groupId, target);
    expect(response.status).toBe(202);
    expect(response.body).toEqual({ accepted: true });
    expect(producer.sent).toEqual([{ jobId }]);
    expect(storedMember(groupId, target)).toMatchObject({ status: "leaving", joinedAt });
    expect(storedJob(jobId)).toMatchObject({
      kind: "leave",
      groupId,
      userId: target,
      draftsPrefixes: JSON.stringify([merchDraftObjectsPrefix(groupId, target, joinedAt ?? 0)]),
      step: "attendance",
      status: "running",
      attempts: 0,
      lastError: null,
    });
    expect(inviteRevokedAt(oldInvite.id)).not.toBeNull();
    expect(recoveryRevokedAt(recoveryId)).not.toBeNull();
    const oldInviteRead = await api("readInvite", { as: null, id: oldInvite.token });
    expect(oldInviteRead.status).toBe(409);
    expect(oldInviteRead.body).toMatchObject({ code: "invite_unusable" });

    await finishErasureJob(jobId);
    expect(storedMember(groupId, target)).toBeUndefined();
    expect(storedJob(jobId)).toBeUndefined();

    const newInvite = await issueInvite();
    const accepted = await api("acceptInvite", { as: "b", id: newInvite.token, input: {}, method: "POST" });
    expect(accepted.status).toBe(200);
    expect(accepted.body).toEqual({ groupId });
    expect(storedMember(groupId, target)).toMatchObject({ status: "active" });
  });

  it("GAPI-10 lets a member leave without revoking invitation links", async () => {
    const groupId = fixture.catalog.groupId;
    const target = fixture.catalog.users.b.user;
    const joinedAt = storedMember(groupId, target)?.joinedAt;
    const invite = await issueInvite();
    const recoveryId = insertRecoveryLink(target);
    const producer = recordingQueue();

    const response = await removeMember("b", groupId, target, undefined, { queue: producer.queue });

    const jobId = leaveErasureJobId(groupId, target);
    expect(response.status).toBe(202);
    expect(producer.sent).toEqual([{ jobId }]);
    expect(storedMember(groupId, target)).toMatchObject({ status: "leaving", joinedAt });
    expect(storedJob(jobId)).toMatchObject({
      kind: "leave",
      draftsPrefixes: JSON.stringify([merchDraftObjectsPrefix(groupId, target, joinedAt ?? 0)]),
    });
    expect(inviteRevokedAt(invite.id)).toBeNull();
    expect(recoveryRevokedAt(recoveryId)).not.toBeNull();
  });

  it("GAPI-11 treats the owner deleting themselves as leaving and keeps invitations usable", async () => {
    const groupId = fixture.catalog.groupId;
    const owner = fixture.catalog.users.a.user;
    const nextOwner = fixture.catalog.users.b.user;
    const invite = await issueInvite();

    const response = await removeMember("a", groupId, owner, { nextOwnerUserId: nextOwner }, { queue: recordingQueue().queue });

    expect(response.status).toBe(202);
    expect(storedMember(groupId, owner)?.status).toBe("leaving");
    expect(fixture.catalog.sqlite.prepare("SELECT owner_user_id AS owner FROM groups_groups WHERE id = ?").get(groupId))
      .toMatchObject({ owner: nextOwner });
    expect(inviteRevokedAt(invite.id)).toBeNull();
  });

  it("GAPI-12 transfers ownership to an active member who can issue invitations", async () => {
    const groupId = fixture.catalog.groupId;
    const owner = fixture.catalog.users.a.user;
    const nextOwner = fixture.catalog.users.b.user;
    fixture.catalog.addMember("c");

    const response = await removeMember("a", groupId, owner, { nextOwnerUserId: nextOwner }, { queue: recordingQueue().queue });

    expect(response.status).toBe(202);
    expect(fixture.catalog.sqlite.prepare("SELECT owner_user_id AS owner FROM groups_groups WHERE id = ?").get(groupId))
      .toMatchObject({ owner: nextOwner });
    const invite = await issueInvite(groupId, "b");
    expect(invite.token).not.toBe("");
  });

  it("GAPI-13 rejects invalid next owners without changing ownership or creating a job", async () => {
    const groupId = fixture.catalog.groupId;
    const owner = fixture.catalog.users.a.user;
    const nextOwner = fixture.catalog.users.b.user;
    const cases: { input?: unknown; status: number; code: string }[] = [
      { input: undefined, status: 422, code: "invalid_input" },
      { input: null, status: 422, code: "invalid_input" },
      { input: { nextOwnerUserId: owner }, status: 422, code: "invalid_input" },
      { input: { nextOwnerUserId: fixture.catalog.users.c.user }, status: 404, code: "not_found" },
      { input: { nextOwnerUserId: fixture.catalog.users.d.user }, status: 404, code: "not_found" },
    ];
    for (const item of cases) {
      const response = await removeMember("a", groupId, owner, item.input, { queue: recordingQueue().queue });
      expect(response.status).toBe(item.status);
      expect(response.body).toMatchObject({ code: item.code });
    }

    fixture.catalog.sqlite.prepare("UPDATE groups_members SET status = 'leaving' WHERE group_id = ? AND user_id = ?").run(groupId, nextOwner);
    const leaving = await removeMember("a", groupId, owner, { nextOwnerUserId: nextOwner }, { queue: recordingQueue().queue });
    expect(leaving.status).toBe(404);
    expect(leaving.body).toMatchObject({ code: "not_found" });
    fixture.catalog.sqlite.prepare("UPDATE groups_members SET status = 'active' WHERE group_id = ? AND user_id = ?").run(groupId, nextOwner);

    fixture.catalog.sqlite.prepare("UPDATE groups_users SET status = 'withdrawing' WHERE id = ?").run(nextOwner);
    const withdrawing = await removeMember("a", groupId, owner, { nextOwnerUserId: nextOwner }, { queue: recordingQueue().queue });
    expect(withdrawing.status).toBe(404);
    expect(withdrawing.body).toMatchObject({ code: "not_found" });

    expect(fixture.catalog.sqlite.prepare("SELECT owner_user_id AS owner FROM groups_groups WHERE id = ?").get(groupId))
      .toMatchObject({ owner });
    expect(storedMember(groupId, owner)?.status).toBe("active");
    expect(jobCount()).toBe(0);
  });

  it("GAPI-14 returns last_member to the only owner and does not create a job", async () => {
    const groupId = fixture.catalog.id();
    const created = await api("createGroup", { as: "a", input: { id: groupId, name: "Only owner" }, method: "POST" });
    expect(created.status).toBe(201);

    const response = await removeMember("a", groupId, fixture.catalog.users.a.user, undefined, { queue: recordingQueue().queue });

    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({ code: "last_member" });
    expect(storedMember(groupId, fixture.catalog.users.a.user)?.status).toBe("active");
    expect(jobCount()).toBe(0);
  });

  it("GAPI-15 returns 202 to the owner retrying a removal and does not expose it to others", async () => {
    const groupId = fixture.catalog.groupId;
    const target = fixture.catalog.users.b.user;
    const producer = recordingQueue();
    const first = await removeMember("a", groupId, target, undefined, { queue: producer.queue });
    expect(first.status).toBe(202);

    const retry = await removeMember("a", groupId, target, undefined, { queue: producer.queue });

    expect(retry.status).toBe(202);
    expect(retry.body).toEqual({ accepted: true });
    expect(jobCount()).toBe(1);
    expect(producer.sent).toEqual([{ jobId: leaveErasureJobId(groupId, target) }, { jobId: leaveErasureJobId(groupId, target) }]);

    const outsider = await removeMember("c", groupId, target, undefined, { queue: recordingQueue().queue });
    expect(outsider.status).toBe(404);
    fixture.catalog.addMember("c");
    const nonOwner = await removeMember("c", groupId, target, undefined, { queue: recordingQueue().queue });
    expect(nonOwner.status).toBe(403);
    expect(jobCount()).toBe(1);
  });

  it("GAPI-15 returns 202 to the same member retrying their own leave", async () => {
    const groupId = fixture.catalog.groupId;
    const target = fixture.catalog.users.b.user;
    const producer = recordingQueue();
    const first = await removeMember("b", groupId, target, undefined, { queue: producer.queue });
    expect(first.status).toBe(202);

    const retry = await removeMember("b", groupId, target, undefined, { queue: producer.queue });

    expect(retry.status).toBe(202);
    expect(jobCount()).toBe(1);
    expect(producer.sent).toEqual([{ jobId: leaveErasureJobId(groupId, target) }, { jobId: leaveErasureJobId(groupId, target) }]);
    const outsider = await removeMember("c", groupId, target, undefined, { queue: recordingQueue().queue });
    expect(outsider.status).toBe(404);
  });

  it("GAPI-16 rejects non-owners, outsiders and personal groups", async () => {
    const groupId = fixture.catalog.groupId;
    const target = fixture.catalog.users.b.user;

    const nonOwner = await removeMember("b", groupId, fixture.catalog.users.a.user, undefined, { queue: recordingQueue().queue });
    expect(nonOwner.status).toBe(403);
    expect(nonOwner.body).toMatchObject({ code: "forbidden" });

    const outsider = await removeMember("c", groupId, target, undefined, { queue: recordingQueue().queue });
    expect(outsider.status).toBe(404);
    expect(outsider.body).toMatchObject({ code: "not_found" });

    const personal = await removeMember("a", fixture.ids.personalA, fixture.catalog.users.a.user, undefined, { queue: recordingQueue().queue });
    expect(personal.status).toBe(403);
    expect(personal.body).toMatchObject({ code: "forbidden" });
    expect(jobCount()).toBe(0);
  });

  it.each([
    { race: "status", expectedStatus: 409, expectedCode: "group_closing" },
    { race: "owner", expectedStatus: 403, expectedCode: "forbidden" },
    { race: "membership", expectedStatus: 404, expectedCode: "not_found" },
  ] as const)("GAPI-16 checks the $race again in the remove batch", async ({ race, expectedStatus, expectedCode }) => {
    const groupId = fixture.catalog.groupId;
    const target = fixture.catalog.users.b.user;
    const db = fixture.catalog.db;
    const racingDb: GroupDatabase = {
      prepare: (sql) => db.prepare(sql),
      async batch<T>(statements: GroupStatement[]) {
        if (race === "status") {
          fixture.catalog.sqlite.prepare("UPDATE groups_groups SET status = 'disbanding' WHERE id = ?").run(groupId);
        } else if (race === "owner") {
          fixture.catalog.sqlite.prepare("UPDATE groups_groups SET owner_user_id = ? WHERE id = ?").run(target, groupId);
        } else {
          fixture.catalog.sqlite.prepare("UPDATE groups_members SET status = 'leaving' WHERE group_id = ? AND user_id = ?").run(groupId, target);
        }
        return db.batch<T>(statements);
      },
    };

    const response = await removeMember("a", groupId, target, undefined, { database: racingDb, queue: recordingQueue().queue });

    expect(response.status).toBe(expectedStatus);
    expect(response.body).toMatchObject({ code: expectedCode });
    expect(jobCount()).toBe(0);
    if (race !== "membership") expect(storedMember(groupId, target)?.status).toBe("active");
  });

  it("GAPI-16 rejects a leave when the member becomes owner before the batch", async () => {
    const groupId = fixture.catalog.groupId;
    const owner = fixture.catalog.users.a.user;
    const target = fixture.catalog.users.b.user;
    fixture.catalog.addMember("c");
    const db = fixture.catalog.db;
    const racingDb: GroupDatabase = {
      prepare: (sql) => db.prepare(sql),
      async batch<T>(statements: GroupStatement[]) {
        fixture.catalog.sqlite.prepare("UPDATE groups_groups SET owner_user_id = ? WHERE id = ?").run(target, groupId);
        fixture.catalog.sqlite.prepare("UPDATE groups_members SET status = 'leaving' WHERE group_id = ? AND user_id = ?").run(groupId, owner);
        return db.batch<T>(statements);
      },
    };

    const response = await removeMember("b", groupId, target, undefined, { database: racingDb, queue: recordingQueue().queue });

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({ code: "invalid_input" });
    expect(storedMember(groupId, target)?.status).toBe("active");
    expect(jobCount()).toBe(0);
  });

  it("returns 202 and leaves the job when queue sending fails, logging only the event kind", async () => {
    const groupId = fixture.catalog.groupId;
    const target = fixture.catalog.users.b.user;
    const queue: TestQueue = {
      async send() {
        throw new Error("sensitive queue failure fixture");
      },
    };
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const response = await removeMember("a", groupId, target, undefined, { queue });

      expect(response.status).toBe(202);
      expect(storedJob(leaveErasureJobId(groupId, target))).toMatchObject({ status: "running" });
      expect(log).toHaveBeenCalledTimes(1);
      expect(log).toHaveBeenCalledWith("erasure_queue_send_failed");
    } finally {
      log.mockRestore();
    }
  });

  it("GAPI-32 makes a leaving member unable to read or write that group while another active group remains usable", async () => {
    const groupId = fixture.catalog.groupId;
    const target = fixture.catalog.users.b.user;
    const otherGroup = fixture.catalog.id();
    fixture.catalog.sqlite.prepare("INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at) VALUES (?, 'Other active', ?, 'shared', 'active', ?)")
      .run(otherGroup, fixture.catalog.users.c.user, start);
    for (const user of [fixture.catalog.users.c.user, target] as const) {
      fixture.catalog.sqlite.prepare("INSERT INTO groups_members (group_id, user_id, joined_at, status) VALUES (?, ?, ?, 'active')")
        .run(otherGroup, user, start);
    }
    const removed = await removeMember("a", groupId, target, undefined, { queue: recordingQueue().queue });
    expect(removed.status).toBe(202);

    const read = await api("group", { as: "b", id: groupId });
    expect(read.status).toBe(404);
    const write = await api("updateArtist", {
      as: "b", id: groupId, resourceId: fixture.catalog.artistId, method: "PATCH", input: { name: "Blocked" },
    });
    expect(write.status).toBe(404);

    const otherRead = await api("group", { as: "b", id: otherGroup });
    expect(otherRead.status).toBe(200);
    const otherWrite = await api("createArtist", {
      as: "b", id: otherGroup, input: { id: fixture.catalog.id(), name: "Other Act" }, method: "POST",
    });
    expect(otherWrite.status).toBe(201);
  });

  it("GAPI-30 rejects malformed removal input without changing members or jobs", async () => {
    const groupId = fixture.catalog.groupId;
    const target = fixture.catalog.users.b.user;
    for (const input of [
      { nextOwnerUserId: fixture.catalog.users.c.user },
      { unknown: true },
      [],
      null,
      { nextOwnerUserId: 42 },
    ]) {
      const response = await removeMember("a", groupId, target, input, { queue: recordingQueue().queue });
      expect(response.status).toBe(422);
      expect(response.body).toMatchObject({ code: "invalid_input" });
    }

    const broken = await api("removeMember", {
      as: "a", id: groupId, resourceId: target, method: "DELETE", rawBody: "not-json", queue: recordingQueue().queue,
    });
    expect(broken.status).toBe(422);
    expect(broken.body).toMatchObject({ code: "invalid_input" });
    expect(storedMember(groupId, target)?.status).toBe("active");
    expect(jobCount()).toBe(0);
  });
});

describe("GAPI disband preview", () => {
  it("GAPI-17 returns disband counts including concerts, items and members without writing", async () => {
    seedPreviewRows();
    const beforeChanges = totalChanges();

    const response = await disbandPreview("a", fixture.catalog.groupId);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      lost: {
        attendances: 2,
        companions: 1,
        ticketApplications: 2,
        ticketDistributions: 0,
        merchRequests: 1,
        merchDrafts: 1,
        merchBuyerAssignments: 1,
        catalogDrafts: 1,
        changeNotices: 1,
        concerts: 3,
        merchItems: 1,
        members: 3,
        reminders: 0,
        pushSubscriptions: 0,
      },
      kept: { attendances: 1 },
      activeTickets: [
        {
          concertName: "Future preview",
          date: "2999-01-10",
          quantity: 2,
          recipientDisplayName: "Aya、母",
        },
      ],
    });
    expect(totalChanges()).toBe(beforeChanges);
  });

  it("returns disband contents only to the owner", async () => {
    seedPreviewRows();
    const beforeChanges = totalChanges();

    const nonOwner = await disbandPreview("b", fixture.catalog.groupId);
    expect(nonOwner.status).toBe(403);
    expect(nonOwner.body).toMatchObject({ code: "forbidden" });

    const outsider = await disbandPreview("c", fixture.catalog.groupId);
    expect(outsider.status).toBe(404);
    expect(outsider.body).toMatchObject({ code: "not_found" });

    const personal = await disbandPreview("a", fixture.ids.personalA);
    expect(personal.status).toBe(403);
    expect(personal.body).toMatchObject({ code: "forbidden" });

    const owner = await disbandPreview("a", fixture.catalog.groupId);
    expect(owner.status).toBe(200);
    expect(totalChanges()).toBe(beforeChanges);
  });

  it("returns group_closing after the group starts closing", async () => {
    const removal = await removalPreview("a", fixture.ids.disbandingGroup, fixture.catalog.users.b.user);
    const disband = await disbandPreview("a", fixture.ids.disbandingGroup);

    expect(removal.status).toBe(409);
    expect(removal.body).toMatchObject({ code: "group_closing" });
    expect(disband.status).toBe(409);
    expect(disband.body).toMatchObject({ code: "group_closing" });
  });
});

describe("GAPI withdrawal preview", () => {
  it("GAPI-22 returns withdrawal counts and owner group outcomes without writing", async () => {
    seedWithdrawalPreviewRows();
    const beforeChanges = totalChanges();

    const response = await withdrawalPreview("c");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      lost: {
        attendances: 1,
        companions: 1,
        ticketApplications: 1,
        ticketDistributions: 2,
        merchRequests: 1,
        merchDrafts: 1,
        merchBuyerAssignments: 1,
        catalogDrafts: 1,
        changeNotices: 1,
        concerts: 0,
        merchItems: 0,
        members: 0,
        reminders: 1,
        pushSubscriptions: 1,
      },
      kept: { attendances: 0 },
      activeTickets: [
        {
          concertName: "Withdraw future",
          date: "2999-01-10",
          quantity: 2,
          recipientDisplayName: "Ben、母",
        },
      ],
      ownerGroups: [
        {
          groupId: fixture.catalog.otherGroupId,
          groupName: "J",
          nextOwnerDisplayName: "Ben",
        },
        {
          groupId: fixture.ids.leavingGroup,
          groupName: "Leaving",
          nextOwnerDisplayName: null,
        },
      ],
    });
    expect(totalChanges()).toBe(beforeChanges);
  });

  it("GAPI-31 returns withdrawal contents only for the signed-in user", async () => {
    seedWithdrawalPreviewRows();

    const unauthenticated = await withdrawalPreview(null);
    expect(unauthenticated.status).toBe(401);
    expect(unauthenticated.body).toMatchObject({ code: "unauthenticated" });

    fixture.catalog.sqlite.prepare("UPDATE groups_users SET status = 'withdrawing' WHERE id = ?")
      .run(fixture.catalog.users.a.user);
    const closing = await withdrawalPreview("a");
    expect(closing.status).toBe(403);
    expect(closing.body).toMatchObject({ code: "account_closing" });

    const owner = await withdrawalPreview("c");
    expect(owner.status).toBe(200);
    const anotherUser = await withdrawalPreview("b");
    expect(anotherUser.status).toBe(200);
    expect(anotherUser.body).toMatchObject({
      activeTickets: [],
      ownerGroups: [
        {
          groupId: fixture.ids.personalB,
          groupName: "Ben personal",
          nextOwnerDisplayName: null,
        },
      ],
    });
  });
});

describe("GAPI snapshot attendance deletion", () => {
  it("GAPI-28 deletes only the owner's snapshot attendance and keeps other rows unchanged", async () => {
    const ownSnapshot = insertSnapshotAttendance("a");
    const otherSnapshot = insertSnapshotAttendance("b");
    const countRows = (table: "attendance_attendances" | "attendance_attendance_records" | "attendance_concert_snapshots", attendanceId: string) => {
      const column = table === "attendance_attendances" ? "id" : "attendance_id";
      return Number(fixture.catalog.sqlite.prepare(`SELECT count(*) AS count FROM ${table} WHERE ${column} = ?`)
        .get(attendanceId)?.count);
    };
    const otherBefore = [
      countRows("attendance_attendances", otherSnapshot),
      countRows("attendance_attendance_records", otherSnapshot),
      countRows("attendance_concert_snapshots", otherSnapshot),
    ];

    const unauthenticated = await deleteSnapshot(null, ownSnapshot);
    expect(unauthenticated.status).toBe(401);
    expect(unauthenticated.body).toMatchObject({ code: "unauthenticated" });

    const closingSnapshot = insertSnapshotAttendance("c");
    fixture.catalog.sqlite.prepare("UPDATE groups_users SET status = 'withdrawing' WHERE id = ?")
      .run(fixture.catalog.users.c.user);
    const closing = await deleteSnapshot("c", closingSnapshot);
    expect(closing.status).toBe(403);
    expect(closing.body).toMatchObject({ code: "account_closing" });
    expect(countRows("attendance_attendances", closingSnapshot)).toBe(1);

    const deleted = await deleteSnapshot("a", ownSnapshot);

    expect(deleted.status).toBe(204);
    expect(deleted.text).toBe("");
    expect(countRows("attendance_attendances", ownSnapshot)).toBe(0);
    expect(countRows("attendance_attendance_records", ownSnapshot)).toBe(0);
    expect(countRows("attendance_concert_snapshots", ownSnapshot)).toBe(0);

    for (const attendanceId of [fixture.ids.personalAttendance, otherSnapshot, fixture.catalog.id()]) {
      const response = await deleteSnapshot("a", attendanceId);
      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({ code: "not_found" });
    }
    expect([
      countRows("attendance_attendances", otherSnapshot),
      countRows("attendance_attendance_records", otherSnapshot),
      countRows("attendance_concert_snapshots", otherSnapshot),
    ]).toEqual(otherBefore);
    expect(countRows("attendance_attendances", fixture.ids.personalAttendance)).toBe(1);
  });
});

describe("GAPI disband acceptance", () => {
  it("GAPI-18 accepts the owner's matching name and writes the closing state, revoked links and job atomically", async () => {
    const groupId = fixture.catalog.groupId;
    const invite = await issueInvite(groupId, "a");
    const recoveryId = insertRecoveryLink(fixture.catalog.users.b.user, groupId);
    const producer = recordingQueue();

    const response = await disband("a", groupId, { name: "G" }, { queue: producer.queue });

    const jobId = disbandErasureJobId(groupId);
    expect(response.status).toBe(202);
    expect(response.body).toEqual({ accepted: true });
    expect(producer.sent).toEqual([{ jobId }]);
    expect(storedGroupRow(groupId)).toMatchObject({ status: "disbanding", kind: "shared", name: "G" });
    expect(inviteRevokedAt(invite.id)).not.toBeNull();
    expect(recoveryRevokedAt(recoveryId)).not.toBeNull();
    expect(storedJob(jobId)).toMatchObject({
      kind: "disband",
      groupId,
      userId: null,
      draftsPrefixes: null,
      step: "attendance",
      status: "running",
      attempts: 0,
      lastError: null,
    });
  });

  it("GAPI-19 rejects a different name without exposing the current name or changing the database", async () => {
    const groupId = fixture.catalog.groupId;
    const invite = await issueInvite(groupId, "a");
    const recoveryId = insertRecoveryLink(fixture.catalog.users.b.user, groupId);
    const beforeChanges = totalChanges();

    const response = await disband("a", groupId, { name: "Wrong" }, { queue: recordingQueue().queue });

    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({ code: "stale_version" });
    expect(response.body).not.toHaveProperty("current");
    expect(storedGroupRow(groupId)).toMatchObject({ status: "active", name: "G" });
    expect(inviteRevokedAt(invite.id)).toBeNull();
    expect(recoveryRevokedAt(recoveryId)).toBeNull();
    expect(jobCount()).toBe(0);
    expect(totalChanges()).toBe(beforeChanges);
  });

  it("GAPI-20 accepts surrounding whitespace and can disband an existing long name", async () => {
    const spaced = await disband("a", fixture.catalog.groupId, { name: "  G  " }, { queue: recordingQueue().queue });
    expect(spaced.status).toBe(202);
    expect(storedGroupRow(fixture.catalog.groupId)?.status).toBe("disbanding");

    const longName = "既".repeat(51);
    const longResponse = await disband("a", fixture.ids.longNameGroup, { name: ` ${longName} ` }, { queue: recordingQueue().queue });
    expect(longResponse.status).toBe(202);
    expect(storedGroupRow(fixture.ids.longNameGroup)?.status).toBe("disbanding");
  });

  it("GAPI-20 returns stale_version when the name changes between the read and the batch", async () => {
    const groupId = fixture.catalog.groupId;
    const db = fixture.catalog.db;
    const racingDb: GroupDatabase = {
      prepare: (sql) => db.prepare(sql),
      async batch<T>(statements: GroupStatement[]) {
        fixture.catalog.sqlite.prepare("UPDATE groups_groups SET name = 'Renamed' WHERE id = ?").run(groupId);
        return db.batch<T>(statements);
      },
    };

    const response = await disband("a", groupId, { name: "G" }, { database: racingDb, queue: recordingQueue().queue });

    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({ code: "stale_version" });
    expect(storedGroupRow(groupId)).toMatchObject({ status: "active", name: "Renamed" });
    expect(jobCount()).toBe(0);

    const again = await disband("a", groupId, { name: "Renamed" }, { queue: recordingQueue().queue });
    expect(again.status).toBe(202);
    expect(storedGroupRow(groupId)?.status).toBe("disbanding");
    expect(jobCount()).toBe(1);
  });

  it("GAPI-21 rejects non-owners, outsiders and personal groups, then accepts only the owner's retry", async () => {
    const groupId = fixture.catalog.groupId;
    const input = { name: "G" };

    const nonOwner = await disband("b", groupId, input, { queue: recordingQueue().queue });
    expect(nonOwner.status).toBe(403);
    expect(nonOwner.body).toMatchObject({ code: "forbidden" });
    const outsider = await disband("c", groupId, input, { queue: recordingQueue().queue });
    expect(outsider.status).toBe(404);
    expect(outsider.body).toMatchObject({ code: "not_found" });
    const personal = await disband("a", fixture.ids.personalA, { name: "Aya personal" }, { queue: recordingQueue().queue });
    expect(personal.status).toBe(403);
    expect(personal.body).toMatchObject({ code: "forbidden" });
    expect(jobCount()).toBe(0);

    const producer = recordingQueue();
    const first = await disband("a", groupId, input, { queue: producer.queue });
    expect(first.status).toBe(202);
    const retry = await disband("a", groupId, input, { queue: producer.queue });

    const jobId = disbandErasureJobId(groupId);
    expect(retry.status).toBe(202);
    expect(retry.body).toEqual({ accepted: true });
    expect(jobCount()).toBe(1);
    expect(producer.sent).toEqual([{ jobId }, { jobId }]);

    const nonOwnerRetry = await disband("b", groupId, input, { queue: recordingQueue().queue });
    expect(nonOwnerRetry.status).toBe(403);
    const outsiderRetry = await disband("c", groupId, input, { queue: recordingQueue().queue });
    expect(outsiderRetry.status).toBe(404);

    fixture.catalog.sqlite.prepare("UPDATE groups_members SET status = 'leaving' WHERE group_id = ? AND user_id = ?")
      .run(groupId, fixture.catalog.users.a.user);
    const ownerWithoutActiveMembership = await disband("a", groupId, input, { queue: producer.queue });
    expect(ownerWithoutActiveMembership.status).toBe(202);
    expect(jobCount()).toBe(1);
  });

  it("GAPI-21 rechecks the disband job when the first acceptance commits before the retry read", async () => {
    const groupId = fixture.catalog.groupId;
    const jobId = disbandErasureJobId(groupId);
    const db = fixture.catalog.db;
    let lookedForJob = false;
    let committed = false;
    const racingDb: GroupDatabase = {
      prepare: (sql) => {
        if (sql === "SELECT id FROM groups_erasure_jobs WHERE id = ?") lookedForJob = true;
        if (lookedForJob && !committed && sql.includes("FROM groups_users WHERE auth_user_id = ?")) {
          committed = true;
          fixture.catalog.sqlite.prepare("UPDATE groups_groups SET status = 'disbanding' WHERE id = ?").run(groupId);
          fixture.catalog.sqlite.prepare(`INSERT INTO groups_erasure_jobs
            (id, kind, group_id, user_id, drafts_prefixes, step, status, attempts, last_error, created_at, updated_at, queued_at)
            VALUES (?, 'disband', ?, NULL, NULL, 'attendance', 'running', 0, NULL, ?, ?, ?)`)
            .run(jobId, groupId, start, start, start);
        }
        return db.prepare(sql);
      },
      async batch<T>(statements: GroupStatement[]) {
        return db.batch<T>(statements);
      },
    };
    const producer = recordingQueue();

    const response = await disband("a", groupId, { name: "G" }, { database: racingDb, queue: producer.queue });

    expect(committed).toBe(true);
    expect(response.status).toBe(202);
    expect(response.body).toEqual({ accepted: true });
    expect(producer.sent).toEqual([{ jobId }]);
    expect(jobCount()).toBe(1);
    expect(storedJob(jobId)).toMatchObject({ status: "running" });
  });

  it.each([
    { race: "status", expectedStatus: 409, expectedCode: "group_closing" },
    { race: "owner", expectedStatus: 403, expectedCode: "forbidden" },
    { race: "membership", expectedStatus: 404, expectedCode: "not_found" },
  ] as const)("GAPI-21 checks the $race again in the disband batch", async ({ race, expectedStatus, expectedCode }) => {
    const groupId = fixture.catalog.groupId;
    const actor = fixture.catalog.users.a.user;
    const db = fixture.catalog.db;
    const racingDb: GroupDatabase = {
      prepare: (sql) => db.prepare(sql),
      async batch<T>(statements: GroupStatement[]) {
        if (race === "status") {
          fixture.catalog.sqlite.prepare("UPDATE groups_groups SET status = 'disbanding' WHERE id = ?").run(groupId);
        } else if (race === "owner") {
          fixture.catalog.sqlite.prepare("UPDATE groups_groups SET owner_user_id = ? WHERE id = ?")
            .run(fixture.catalog.users.b.user, groupId);
        } else {
          fixture.catalog.sqlite.prepare("UPDATE groups_members SET status = 'leaving' WHERE group_id = ? AND user_id = ?").run(groupId, actor);
        }
        return db.batch<T>(statements);
      },
    };

    const response = await disband("a", groupId, { name: "G" }, { database: racingDb, queue: recordingQueue().queue });

    expect(response.status).toBe(expectedStatus);
    expect(response.body).toMatchObject({ code: expectedCode });
    expect(jobCount()).toBe(0);
  });

  it("GAPI-21 checks the shared kind again in the disband batch", async () => {
    const groupId = fixture.ids.leavingGroup;
    const db = fixture.catalog.db;
    const racingDb: GroupDatabase = {
      prepare: (sql) => db.prepare(sql),
      async batch<T>(statements: GroupStatement[]) {
        fixture.catalog.sqlite.prepare("UPDATE groups_groups SET kind = 'personal' WHERE id = ?").run(groupId);
        return db.batch<T>(statements);
      },
    };

    const response = await disband("c", groupId, { name: "Leaving" }, { database: racingDb, queue: recordingQueue().queue });

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: "forbidden" });
    expect(jobCount()).toBe(0);
  });

  it("GAPI-30 rejects malformed disband input without changing the group or jobs", async () => {
    const groupId = fixture.catalog.groupId;
    for (const input of [
      { name: "G", unknown: true },
      [],
      null,
      {},
      { name: 42 },
      undefined,
    ]) {
      const response = await disband("a", groupId, input, { queue: recordingQueue().queue });
      expect(response.status).toBe(422);
      expect(response.body).toMatchObject({ code: "invalid_input" });
    }

    const broken = await api("disbandGroup", {
      as: "a", id: groupId, method: "DELETE", rawBody: "not-json", queue: recordingQueue().queue,
    });
    expect(broken.status).toBe(422);
    expect(broken.body).toMatchObject({ code: "invalid_input" });
    expect(storedGroupRow(groupId)?.status).toBe("active");
    expect(jobCount()).toBe(0);
  });

  it("GAPI-29 returns 202 and leaves the disband job when queue sending fails, logging only the event kind", async () => {
    const groupId = fixture.catalog.groupId;
    const queue: TestQueue = {
      async send() {
        throw new Error("sensitive queue failure fixture");
      },
    };
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const response = await disband("a", groupId, { name: "G" }, { queue });

      expect(response.status).toBe(202);
      expect(storedJob(disbandErasureJobId(groupId))).toMatchObject({ status: "running" });
      expect(log).toHaveBeenCalledTimes(1);
      expect(log).toHaveBeenCalledWith("erasure_queue_send_failed");
    } finally {
      log.mockRestore();
    }
  });
});


describe("GAPI withdrawal", () => {
  function insertOwnedGroup(groupId: string, name: string, owner: UserKey) {
    fixture.catalog.sqlite.prepare("INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at) VALUES (?, ?, ?, 'shared', 'active', ?)")
      .run(groupId, name, fixture.catalog.users[owner].user, start);
  }

  function insertMembership(groupId: string, user: UserKey, joinedAt: number) {
    fixture.catalog.sqlite.prepare("INSERT INTO groups_members (group_id, user_id, joined_at, status) VALUES (?, ?, ?, 'active')")
      .run(groupId, fixture.catalog.users[user].user, joinedAt);
  }

  function withdrawalOwnedGroups(options: { sameSuccessorJoinedAt?: boolean } = {}) {
    const transferGroup = fixture.catalog.id();
    const soleGroup = fixture.catalog.id();
    insertOwnedGroup(transferGroup, "Transfer", "b");
    insertOwnedGroup(soleGroup, "Sole", "b");
    insertMembership(transferGroup, "b", start + 1_000);
    insertMembership(transferGroup, "c", start + (options.sameSuccessorJoinedAt === true ? 2_000 : 1_500));
    insertMembership(transferGroup, "d", start + 2_000);
    insertMembership(soleGroup, "b", start + 1_000);
    return { transferGroup, soleGroup };
  }

  function withdrawalMembershipRows(userId: string) {
    return fixture.catalog.sqlite.prepare(
      "SELECT group_id AS groupId, joined_at AS joinedAt FROM groups_members WHERE user_id = ? ORDER BY group_id",
    ).all(userId) as { groupId: string; joinedAt: number }[];
  }

  function insertPasskey(user: UserKey, credentialId = `credential-${user}`) {
    fixture.catalog.sqlite.prepare(`INSERT INTO auth_passkey (id, userId, publicKey, credentialID, counter, deviceType, backedUp)
      VALUES (?, ?, 'public', ?, 0, 'singleDevice', 0)`).run(`passkey-${user}`, fixture.catalog.users[user].auth, credentialId);
  }

  function insertSession(user: UserKey) {
    fixture.catalog.sqlite.prepare(`INSERT INTO auth_session (id, userId, token, expiresAt, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?)`).run(`session-${user}`, fixture.catalog.users[user].auth, `token-${user}`, start + 60_000, start, start);
  }

  function registrationCookie(headers: Headers) {
    const header = headers.get("set-cookie") ?? "";
    const match = /(?:^|,\s*)__Host-yoin\.registration=([^;,]+)/u.exec(header);
    if (match?.[1] === undefined) throw new Error("registration cookie missing");
    return `__Host-yoin.registration=${match[1]}`;
  }

  async function persistedRegistration(ticketCookie: string, authUserId: string) {
    const ticket = ticketCookie.slice("__Host-yoin.registration=".length);
    const register = groupRegistration({
      db: fixture.catalog.db,
      secrets,
      discardRegistration: async () => {},
    });
    const proof = await register.verifyTicket(ticket);
    if (proof === null) throw new Error("registration proof missing");
    fixture.catalog.sqlite.prepare(`INSERT INTO auth_user (id, name, email, emailVerified, createdAt, updatedAt, ticketId)
      VALUES (?, 'Fixture', ?, 0, ?, ?, ?)`).run(authUserId, `${authUserId}@example.invalid`, start, start, proof.ticketId);
    fixture.catalog.sqlite.prepare(`INSERT INTO auth_passkey (id, userId, publicKey, credentialID, counter, deviceType, backedUp)
      VALUES (?, ?, 'public', ?, 0, 'singleDevice', 0)`).run(`passkey-${authUserId}`, authUserId, `credential-${authUserId}`);
    fixture.catalog.sqlite.prepare(`INSERT INTO auth_session (id, userId, token, expiresAt, createdAt, updatedAt, registrationTicketId)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(`session-${authUserId}`, authUserId, `token-${authUserId}`, start + 60_000, start, start, proof.ticketId);
    const registrationSession: RegistrationSession = {
      authSessionId: `session-${authUserId}`,
      authUserId,
      registrationTicketId: proof.ticketId,
      recoveryId: null,
    };
    return registrationSession;
  }

  it("GAPI-23 accepts withdrawal, transfers owned groups, closes the rest, and stores all state in one acceptance", async () => {
    const user = fixture.catalog.users.b;
    const { transferGroup, soleGroup } = withdrawalOwnedGroups();
    const recoveryId = insertRecoveryLink(user.user);
    const producer = recordingQueue();

    const response = await withdraw("b", { queue: producer.queue });

    const jobId = withdrawErasureJobId(user.user);
    const childJobIds = [fixture.ids.personalB, soleGroup].sort().map((groupId) => disbandErasureJobId(groupId));
    expect(response.status).toBe(202);
    expect(response.body).toEqual({ accepted: true });
    expect(producer.sent).toEqual([...childJobIds, jobId].map((id) => ({ jobId: id })));
    expect(storedGroupRow(transferGroup)).toMatchObject({ status: "active", ownerUserId: fixture.catalog.users.c.user });
    expect(storedGroupRow(soleGroup)?.status).toBe("disbanding");
    expect(storedGroupRow(fixture.ids.personalB)?.status).toBe("disbanding");
    for (const childJobId of childJobIds) {
      expect(storedJob(childJobId)).toMatchObject({ kind: "disband", step: "attendance", status: "running" });
    }
    const membershipRows = withdrawalMembershipRows(user.user);
    expect(storedJob(jobId)).toMatchObject({
      kind: "withdraw",
      userId: user.user,
      draftsPrefixes: JSON.stringify(membershipRows.map((member) => merchDraftObjectsPrefix(member.groupId, user.user, member.joinedAt))),
      step: "attendance",
      status: "running",
      attempts: 0,
      lastError: null,
    });
    expect(fixture.catalog.sqlite.prepare("SELECT status FROM groups_users WHERE id = ?").get(user.user)?.status).toBe("withdrawing");
    expect(fixture.catalog.sqlite.prepare("SELECT count(*) AS count FROM auth_session WHERE userId = ?").get(user.auth)?.count).toBe(0);
    expect(recoveryRevokedAt(recoveryId)).not.toBeNull();
  });

  it("GAPI-24 makes a repeated withdrawal unauthenticated and does not create another job", async () => {
    const user = fixture.catalog.users.b;
    const first = await withdraw("b", { queue: recordingQueue().queue });
    expect(first.status).toBe(202);
    const count = jobCount();

    const second = await withdraw("b", { queue: recordingQueue().queue });

    expect(second.status).toBe(401);
    expect(jobCount()).toBe(count);
    expect(storedJob(withdrawErasureJobId(user.user))).toMatchObject({ status: "running" });
  });

  it("GAPI-25 chooses the earliest active member and breaks joined_at ties by user id", async () => {
    const user = fixture.catalog.users.b;
    const { transferGroup } = withdrawalOwnedGroups({ sameSuccessorJoinedAt: true });
    const expectedOwner = [fixture.catalog.users.c.user, fixture.catalog.users.d.user].sort()[0];

    const response = await withdraw("b", { queue: recordingQueue().queue });

    expect(response.status).toBe(202);
    expect(storedGroupRow(transferGroup)).toMatchObject({ status: "active", ownerUserId: expectedOwner });
    expect(storedGroupRow(fixture.ids.personalB)?.status).toBe("disbanding");
  });

  it("GAPI-26 keeps a withdrawing user from creating groups or entering through invitation links", async () => {
    const invite = await issueInvite();
    const response = await withdraw("b", { queue: recordingQueue().queue });
    expect(response.status).toBe(202);
    insertSession("b");
    const groupCount = fixture.catalog.count("groups_groups");
    const memberCount = fixture.catalog.count("groups_members");

    const created = await api("createGroup", {
      as: "b", input: { groupId: fixture.catalog.id(), name: "New" }, method: "POST",
    });
    const read = await api("readInvite", { as: "b", id: invite.token });
    const accepted = await api("acceptInvite", { as: "b", id: invite.token, input: {}, method: "POST" });

    expect(created.status).toBe(403);
    expect(created.body).toMatchObject({ code: "account_closing" });
    expect(read.status).toBe(403);
    expect(read.body).toMatchObject({ code: "account_closing" });
    expect(accepted.status).toBe(403);
    expect(accepted.body).toMatchObject({ code: "account_closing" });
    expect(fixture.catalog.count("groups_groups")).toBe(groupCount);
    expect(fixture.catalog.count("groups_members")).toBe(memberCount);
  });

  it("GAPI-27 blocks passkey sign-in and API reads and writes immediately after acceptance", async () => {
    const user = fixture.catalog.users.b;
    const invite = await issueInvite();
    insertPasskey("b");
    const response = await withdraw("b", { queue: recordingQueue().queue });
    expect(response.status).toBe(202);

    const auth = registrationAuth(fixture.catalog.db, sendDb);
    expect(await auth.signInBlock(`credential-b`)).toBe("forbidden");
    expect(fixture.catalog.sqlite.prepare("SELECT count(*) AS count FROM auth_session WHERE userId = ?").get(user.auth)?.count).toBe(0);
    for (const result of [
      await api("me", { as: "b" }),
      await api("createGroup", { as: "b", input: { groupId: fixture.catalog.id(), name: "New" }, method: "POST" }),
      await api("restartInvite", { as: "b", id: invite.token, method: "POST" }),
    ]) {
      expect(result.status).toBe(401);
    }
    insertSession("b");
    const restarted = await api("restartInvite", { as: "b", id: invite.token, method: "POST" });
    expect(restarted.status).toBe(403);
    expect(restarted.body).toMatchObject({ code: "account_closing" });
    expect(fixture.catalog.sqlite.prepare("SELECT count(*) AS count FROM auth_passkey WHERE userId = ?").get(user.auth)?.count).toBe(1);
  });

  it("GAPI-29 returns 202 and leaves withdrawal jobs when one queue send fails, logging only the event kind", async () => {
    const user = fixture.catalog.users.b;
    withdrawalOwnedGroups();
    const withdrawJobId = withdrawErasureJobId(user.user);
    const sent: { jobId: string }[] = [];
    const queue: TestQueue = {
      async send(message) {
        if (message.jobId === withdrawJobId) throw new Error("sensitive queue failure fixture");
        sent.push(message);
      },
    };
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const response = await withdraw("b", { queue });

      expect(response.status).toBe(202);
      expect(sent.length).toBeGreaterThan(0);
      expect(sent.some((message) => message.jobId === withdrawJobId)).toBe(false);
      expect(storedJob(withdrawJobId)).toMatchObject({ status: "running" });
      expect(log).toHaveBeenCalledTimes(1);
      expect(log).toHaveBeenCalledWith("erasure_queue_send_failed");
    } finally {
      log.mockRestore();
    }
  });

  it("GE-14 connects a failed withdrawal queue send to Cron requeueing the stored jobs", async () => {
    const user = fixture.catalog.users.b;
    withdrawalOwnedGroups();
    const failingQueue: TestQueue = {
      async send() {
        throw new Error("sensitive queue failure fixture");
      },
    };
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    let response;
    try {
      response = await withdraw("b", { queue: failingQueue });
    } finally {
      log.mockRestore();
    }
    expect(response.status).toBe(202);
    const storedIds = (fixture.catalog.sqlite.prepare("SELECT id FROM groups_erasure_jobs ORDER BY id").all() as { id: string }[])
      .map((row) => row.id);
    expect(storedIds).toContain(withdrawErasureJobId(user.user));

    const producer = recordingQueue();
    const requeued = await requeueStuckErasureJobs({
      db: fixture.catalog.db,
      sendLogDb: sendDb,
      storage: emptyStorage,
      queue: producer.queue,
      now: () => Date.now() + 16 * 60_000,
    });

    expect(requeued).toEqual({ candidates: storedIds.length, requeued: storedIds.length });
    expect(producer.sent.map((message) => message.jobId).sort()).toEqual(storedIds.sort());
  });

  it("GAPI-30 rejects malformed withdrawal input and accepts an empty object as the empty body", async () => {
    for (const input of [{ unknown: true }, [], null]) {
      const response = await withdraw("b", { input, queue: recordingQueue().queue });
      expect(response.status).toBe(422);
      expect(response.body).toMatchObject({ code: "invalid_input" });
    }
    const broken = await withdraw("b", { rawBody: "not-json", queue: recordingQueue().queue });
    expect(broken.status).toBe(422);
    expect(broken.body).toMatchObject({ code: "invalid_input" });
    expect(jobCount()).toBe(0);

    const emptyObject = await withdraw("b", { input: {}, queue: recordingQueue().queue });
    expect(emptyObject.status).toBe(202);
  });

  it.each([
    ["group status", (groupId: string) => {
      fixture.catalog.sqlite.prepare("UPDATE groups_groups SET status = 'disbanding' WHERE id = ?").run(groupId);
    }],
    ["owner", (groupId: string) => {
      fixture.catalog.sqlite.prepare("UPDATE groups_groups SET owner_user_id = ? WHERE id = ?")
        .run(fixture.catalog.users.c.user, groupId);
    }],
    ["successor status", (groupId: string) => {
      void groupId;
      fixture.catalog.sqlite.prepare("UPDATE groups_users SET status = 'withdrawing' WHERE id = ?").run(fixture.catalog.users.c.user);
    }],
    ["membership set", (groupId: string) => {
      void groupId;
      fixture.catalog.sqlite.prepare("INSERT INTO groups_members (group_id, user_id, joined_at, status) VALUES (?, ?, ?, 'active')")
        .run(fixture.catalog.otherGroupId, fixture.catalog.users.b.user, start + 6_000);
    }],
  ] as const)("GAPI withdrawal rejects a %s change between the read and batch without partial writes", async (_label, change) => {
    const user = fixture.catalog.users.b;
    const { transferGroup } = withdrawalOwnedGroups();
    const db = fixture.catalog.db;
    const racingDb: GroupDatabase = {
      prepare: (sql) => db.prepare(sql),
      async batch<T>(statements: GroupStatement[]) {
        change(transferGroup);
        return db.batch<T>(statements);
      },
    };

    const response = await withdraw("b", { database: racingDb, queue: recordingQueue().queue });

    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({ code: "invalid_transition" });
    expect(jobCount()).toBe(0);
    expect(fixture.catalog.sqlite.prepare("SELECT status FROM groups_users WHERE id = ?").get(user.user)?.status).toBe("active");
    expect(fixture.catalog.sqlite.prepare("SELECT count(*) AS count FROM auth_session WHERE userId = ?").get(user.auth)?.count).toBe(1);
  });

  it("keeps the withdrawal batch size and bind counts constant when the user owns many groups", async () => {
    const { transferGroup } = withdrawalOwnedGroups();
    for (let index = 0; index < 50; index += 1) {
      const authUserId = `auth-extra-${index}`;
      const userId = `user-extra-${index}`;
      fixture.catalog.sqlite.prepare("INSERT INTO auth_user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, 'Extra', ?, 0, ?, ?)")
        .run(authUserId, `${authUserId}@example.invalid`, start, start);
      fixture.catalog.sqlite.prepare("INSERT INTO groups_users (id, auth_user_id, display_name, status, created_at) VALUES (?, ?, 'Extra', 'active', ?)")
        .run(userId, authUserId, start);
      fixture.catalog.sqlite.prepare("INSERT INTO groups_members (group_id, user_id, joined_at, status) VALUES (?, ?, ?, 'active')")
        .run(transferGroup, userId, start + 3_000 + index);
    }
    for (let index = 0; index < 30; index += 1) {
      const groupId = fixture.catalog.id();
      insertOwnedGroup(groupId, `Sole ${index}`, "b");
      insertMembership(groupId, "b", start + 1_000 + index);
    }
    const db = fixture.catalog.db;
    let statementCount = 0;
    let bindCounts: number[] = [];
    let parameterCounts: number[] = [];
    const countingDb: GroupDatabase = {
      prepare(sql) {
        parameterCounts.push((sql.match(/\?/gu) ?? []).length);
        return db.prepare(sql);
      },
      async batch<T>(statements: GroupStatement[]) {
        statementCount = statements.length;
        bindCounts = statements.map((statement) => (statement as unknown as { values?: unknown[] }).values?.length ?? 0);
        return db.batch<T>(statements);
      },
    };

    const response = await withdraw("b", { database: countingDb, queue: recordingQueue().queue });

    expect(response.status).toBe(202);
    expect(statementCount).toBeGreaterThan(0);
    expect(statementCount).toBeLessThanOrEqual(20);
    expect(Math.max(...parameterCounts)).toBeLessThanOrEqual(100);
    expect(Math.max(...bindCounts)).toBeLessThanOrEqual(100);
  });

  it("treats a withdrawal committed during a retry read as the already accepted response", async () => {
    const user = fixture.catalog.users.b;
    const db = fixture.catalog.db;
    let sawReplayLookup = false;
    let committed = false;
    const racingDb: GroupDatabase = {
      prepare(sql) {
        if (!committed && sql.includes("LEFT JOIN groups_erasure_jobs")) {
          sawReplayLookup = true;
        } else if (sawReplayLookup && !committed && sql.includes("SELECT id, status, display_name AS displayName FROM groups_users")) {
          committed = true;
          fixture.catalog.sqlite.prepare("UPDATE groups_users SET status = 'withdrawing' WHERE id = ?").run(user.user);
          fixture.catalog.sqlite.prepare("DELETE FROM auth_session WHERE userId = ?").run(user.auth);
          fixture.catalog.sqlite.prepare(`INSERT INTO groups_erasure_jobs
            (id, kind, group_id, user_id, drafts_prefixes, step, status, attempts, last_error, created_at, updated_at, queued_at)
            VALUES (?, 'withdraw', NULL, ?, '[]', 'attendance', 'running', 0, NULL, ?, ?, ?)`)
            .run(withdrawErasureJobId(user.user), user.user, start, start, start);
        }
        return db.prepare(sql);
      },
      batch: (statements) => db.batch(statements),
    };
    const producer = recordingQueue();

    const response = await withdraw("b", { database: racingDb, queue: producer.queue });

    expect(committed).toBe(true);
    expect(response.status).toBe(202);
    expect(producer.sent).toEqual([{ jobId: withdrawErasureJobId(user.user) }]);
    expect(jobCount()).toBe(1);
  });

  it("GAPI-33 erases the old credentials and allows the same person to register again without linking to them", async () => {
    const user = fixture.catalog.users.b;
    const { transferGroup } = withdrawalOwnedGroups();
    insertPasskey("b");
    const producer = recordingQueue();
    const response = await withdraw("b", { queue: producer.queue });
    expect(response.status).toBe(202);
    const withdrawJobId = withdrawErasureJobId(user.user);
    const childJobIds = producer.sent.map((message) => message.jobId).filter((jobId) => jobId !== withdrawJobId);
    expect(childJobIds.length).toBeGreaterThan(0);

    for (const childJobId of childJobIds) {
      await finishErasureJob(childJobId as ErasureJobId);
    }
    await finishErasureJob(withdrawJobId);

    expect(storedJob(withdrawJobId)).toBeUndefined();
    expect(fixture.catalog.sqlite.prepare("SELECT count(*) AS count FROM groups_users WHERE id = ?").get(user.user)?.count).toBe(0);
    expect(fixture.catalog.sqlite.prepare("SELECT count(*) AS count FROM auth_user WHERE id = ?").get(user.auth)?.count).toBe(0);
    expect(fixture.catalog.sqlite.prepare("SELECT count(*) AS count FROM auth_session WHERE userId = ?").get(user.auth)?.count).toBe(0);
    expect(fixture.catalog.sqlite.prepare("SELECT count(*) AS count FROM auth_passkey WHERE userId = ?").get(user.auth)?.count).toBe(0);
    expect(await registrationAuth(fixture.catalog.db, sendDb).signInBlock("credential-b")).toBe("forbidden");
    const oldSessionRead = await api("me", { as: "b" });
    expect(oldSessionRead.status).toBe(401);

    const invite = await issueInvite(transferGroup, "c");
    const read = await api("readInvite", { as: null, id: invite.token });
    expect(read.status).toBe(200);
    const ticketCookie = registrationCookie(read.headers);
    const registrationSession = await persistedRegistration(ticketCookie, "auth-rejoined");
    const accepted = await api("acceptInvite", {
      session: registrationSession,
      cookie: ticketCookie,
      id: invite.token,
      input: { displayName: "Rejoined" },
      method: "POST",
    });

    expect(accepted.status).toBe(200);
    expect(accepted.body).toEqual({ groupId: transferGroup });
    const newUser = fixture.catalog.sqlite.prepare("SELECT id FROM groups_users WHERE auth_user_id = ?").get("auth-rejoined") as { id: string } | undefined;
    expect(newUser).toBeDefined();
    expect(newUser?.id).not.toBe(user.user);
    expect(storedMember(transferGroup, newUser?.id ?? "")).toMatchObject({ status: "active" });
    expect(fixture.catalog.sqlite.prepare("SELECT count(*) AS count FROM groups_members WHERE user_id = ?").get(user.user)?.count).toBe(0);
  });
});
