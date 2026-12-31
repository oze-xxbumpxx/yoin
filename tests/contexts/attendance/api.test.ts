import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { attendanceInputSchemas } from "../../../routes/api/_catalog-input.ts";
import { groupRequest } from "../../../routes/api/_group.ts";
import type { GroupDatabase, RegistrationSession } from "../../../src/contexts/group/index.ts";
import { applyMigrations } from "../../support/apply-migrations.ts";
import {
  createAttendanceFixture,
  insertAttendance,
  insertAttendanceRecord,
  insertCompanion,
  insertConcert,
  insertConcertSnapshot,
  sqliteDatabase,
} from "./write-test-utils.ts";
import type { AttendanceFixture, UserKey } from "./write-test-utils.ts";

const origin = "https://yoin.test";
const migrations = "db/migrations";
const concertDayStartsAt = Date.UTC(2027, 0, 9, 15);
let fixture: AttendanceFixture;
let sendSqlite: DatabaseSync;
let sendDb: GroupDatabase;

type Operation = Parameters<typeof groupRequest>[0];
type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
type ApiUser = UserKey | "x";

type ApiResult = {
  status: number;
  body: Record<string, unknown> | unknown[] | null;
  headers: Headers;
};

function session(name: ApiUser): RegistrationSession {
  return { authSessionId: `session-${name}`, authUserId: `auth-${name}`, registrationTicketId: null, recoveryId: null };
}

function insertUnregisteredUser() {
  fixture.sqlite.prepare("INSERT INTO auth_user (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('auth-x', 'X', 'x@example.invalid', 0, ?, ?)")
    .run(fixture.now, fixture.now);
  fixture.sqlite.prepare("INSERT INTO auth_session (id, userId, token, expiresAt, createdAt, updatedAt) VALUES ('session-x', 'auth-x', 'token-x', ?, ?, ?)")
    .run(fixture.now + 60_000, fixture.now, fixture.now);
}

const meOperations: ReadonlySet<Operation> = new Set([
  "myAttendances", "attendanceYears", "myAttendance", "artistSummary", "companionNames",
]);

async function api(operation: Operation, options: {
  as?: ApiUser | null;
  id?: string;
  resourceId?: string;
  input?: unknown;
  method?: Method;
  query?: string;
} = {}): Promise<ApiResult> {
  const method = options.method ?? (options.input === undefined ? "GET" : "POST");
  const headers = new Headers({ Origin: origin });
  if (options.input !== undefined) headers.set("Content-Type", "application/json");
  const isGroupRoute = !meOperations.has(operation);
  const response = await groupRequest(operation, new Request(origin + "/api/test" + (options.query ?? ""), {
    method,
    headers,
    ...(options.input === undefined ? {} : { body: JSON.stringify(options.input) }),
  }), {
    DB: fixture.db,
    SEND_LOG_DB: sendDb,
    BETTER_AUTH_SECRET: "fixture-auth",
    INVITE_TOKEN_SECRET: "fixture-invite",
    RECOVERY_TOKEN_SECRET: "fixture-recovery",
    SETUP_PASSPHRASE: "fixture-setup",
    MAINTENANCE: "0",
  }, options.as === null ? null : session(options.as ?? "a"), options.id ?? (isGroupRoute ? fixture.groupId : ""), options.resourceId ?? "",
    attendanceInputSchemas[operation], isGroupRoute);
  return {
    status: response.status,
    body: response.status === 204 ? null : await response.json() as Record<string, unknown> | unknown[],
    headers: response.headers,
  };
}

function count(table: string, where = "1 = 1", ...values: (string | number | null)[]) {
  return Number(fixture.sqlite.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${where}`).get(...values)?.n);
}

function addConcert({ date, title = "Concert", groupId = fixture.groupId, venueId = fixture.venueId }: {
  date: string;
  title?: string | null;
  groupId?: string;
  venueId?: string;
}) {
  const concertId = fixture.id();
  insertConcert(fixture.sqlite, { id: concertId, groupId, venueId, title, date });
  return concertId;
}

function linkArtist(concertId: string, artistId: string, position = 1) {
  fixture.sqlite.prepare("INSERT INTO catalog_concert_artists (concert_id, artist_id, position) VALUES (?, ?, ?)")
    .run(concertId, artistId, position);
}

function addNormalAttendance({ user = "a", concertId = fixture.concertId, groupId = fixture.groupId, attendanceId = fixture.id() }: {
  user?: UserKey;
  concertId?: string;
  groupId?: string;
  attendanceId?: string;
} = {}) {
  insertAttendance(fixture.sqlite, {
    id: attendanceId,
    userId: fixture.users[user].user,
    groupId,
    concertId,
    createdAt: fixture.now,
  });
  return attendanceId;
}

function addSnapshotAttendance({ user = "a", date = "2024-05-01", title = "Snapshot Live", attendanceId = fixture.id() }: {
  user?: UserKey;
  date?: string;
  title?: string;
  attendanceId?: string;
} = {}) {
  insertAttendance(fixture.sqlite, { id: attendanceId, userId: fixture.users[user].user, groupId: null, concertId: null, createdAt: fixture.now });
  insertConcertSnapshot(fixture.sqlite, {
    attendanceId,
    title,
    date,
    venueName: "Old Hall",
    artistNames: ["First Act"],
    artistNameKeys: ["firstact"],
    setlist: [{ title: "Song", position: 1, artistName: "First Act", note: null }],
    takenAt: fixture.now,
  });
  return attendanceId;
}

function expectProblem(result: ApiResult, status: number, code: string) {
  expect(result.status).toBe(status);
  expect(result.headers.get("Content-Type")).toContain("application/problem+json");
  expect(result.headers.get("Cache-Control")).toBe("no-store");
  expect(result.body).toMatchObject({ type: "about:blank", status, code });
  expect(result.body).not.toHaveProperty("message");
}

function expectCleanProblem(result: ApiResult) {
  const serialized = JSON.stringify(result.body);
  expect(serialized).not.toContain("Aya");
  expect(serialized).not.toContain("Ben");
  expect(serialized).not.toContain("座席");
  expect(serialized).not.toContain("ZodError");
  expect(serialized).not.toContain("unrecognized_keys");
}

function objectBody(result: ApiResult) {
  if (result.body === null || Array.isArray(result.body)) throw new Error("object response expected");
  return result.body;
}

function arrayBody(result: ApiResult) {
  if (!Array.isArray(result.body)) throw new Error("array response expected");
  return result.body;
}

function recordInput(overrides: Record<string, unknown> = {}) {
  return { seat: "A-1", comment: "楽しかった", companions: [], ...overrides };
}

beforeEach(() => {
  fixture = createAttendanceFixture();
  sendSqlite = new DatabaseSync(":memory:");
  sendSqlite.exec("PRAGMA foreign_keys = ON");
  applyMigrations(sendSqlite, join(migrations, "send-log"));
  sendDb = sqliteDatabase(sendSqlite);
  vi.spyOn(Date, "now").mockImplementation(() => fixture.now);
});

afterEach(() => {
  vi.restoreAllMocks();
  fixture.close();
  sendSqlite.close();
});

describe("attendance API wiring", () => {
  it("AP-01/AP-03/AE-02 creates, replays and lists attendances through the production request boundary", async () => {
    const attendanceId = fixture.id();
    const created = await api("createAttendance", {
      method: "POST",
      resourceId: fixture.concertId,
      input: { id: attendanceId },
    });
    expect(created.status).toBe(201);
    expect(created.headers.get("Cache-Control")).toBe("no-store");
    expect(created.body).toEqual({
      id: attendanceId,
      userId: fixture.users.a.user,
      groupId: fixture.groupId,
      concertId: fixture.concertId,
      createdAt: "2027-01-01T09:00:00.000+09:00",
    });

    const replay = await api("createAttendance", {
      method: "POST",
      resourceId: fixture.concertId,
      input: { id: attendanceId },
    });
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual(created.body);
    expect(count("attendance_attendances")).toBe(1);

    const list = await api("concertAttendances", { as: "b", resourceId: fixture.concertId });
    expect(list.status).toBe(200);
    expect(list.body).toEqual({
      attendances: [
        { userId: fixture.users.a.user, displayName: "Aya", attendanceId, record: null },
        { userId: fixture.users.b.user, displayName: "Ben", attendanceId: null, record: null },
      ],
      invitedBy: [],
    });

    const secondConcert = addConcert({ date: "2027-01-11" });
    for (const [resourceId, as] of [[secondConcert, "a"], [fixture.concertId, "b"]] as const) {
      const conflict = await api("createAttendance", { as, method: "POST", resourceId, input: { id: attendanceId } });
      expectProblem(conflict, 409, "id_conflict");
      expectCleanProblem(conflict);
    }
    const duplicate = await api("createAttendance", {
      method: "POST",
      resourceId: fixture.concertId,
      input: { id: fixture.id() },
    });
    expectProblem(duplicate, 409, "already_exists");
    expect(objectBody(duplicate)).toMatchObject({ existingId: attendanceId });
    expect(count("attendance_attendances")).toBe(1);
  });

  it("AP-04 cancels attendances with 204 and makes repeated deletes not_found without extra effects", async () => {
    const withRecord = addNormalAttendance();
    insertAttendanceRecord(fixture.sqlite, { attendanceId: withRecord, seat: "A-1", hiddenCompanionCount: 2 });
    insertCompanion(fixture.sqlite, { id: fixture.id(), attendanceId: withRecord, userId: fixture.users.b.user });
    const recordlessConcert = addConcert({ date: "2027-01-12" });
    const recordless = addNormalAttendance({ concertId: recordlessConcert });

    for (const attendanceId of [withRecord, recordless]) {
      const deleted = await api("cancelAttendance", { method: "DELETE", resourceId: attendanceId });
      expect(deleted.status).toBe(204);
      expect(deleted.body).toBeNull();
      const repeated = await api("cancelAttendance", { method: "DELETE", resourceId: attendanceId });
      expectProblem(repeated, 404, "not_found");
    }
    expect(count("attendance_attendances")).toBe(0);
    expect(count("attendance_attendance_records")).toBe(0);
    expect(count("attendance_companions")).toBe(0);
  });

  it("AP-02/AP-09/AP-10 wires my attendance filters, snapshots and year counts", async () => {
    fixture.addMember("a", fixture.otherGroupId);
    const upcomingG = addNormalAttendance();
    const pastConcert = addConcert({ date: "2026-12-20", title: "Past Live" });
    const pastG = addNormalAttendance({ concertId: pastConcert });
    const otherConcert = addConcert({
      date: "2027-01-12",
      title: "Other Live",
      groupId: fixture.otherGroupId,
      venueId: fixture.otherVenueId,
    });
    const upcomingJ = addNormalAttendance({ concertId: otherConcert, groupId: fixture.otherGroupId });
    const snapshot = addSnapshotAttendance();

    const upcoming = await api("myAttendances", { query: "?when=upcoming" });
    expect(upcoming.status).toBe(200);
    expect(arrayBody(upcoming).map((item) => (item as { attendanceId: string }).attendanceId)).toEqual([upcomingG, upcomingJ]);
    expect(arrayBody(upcoming)[0]).toMatchObject({
      title: "Spring Live",
      date: "2027-01-10",
      venueName: "Hall",
      artistColor: "#C2185B",
      concertId: fixture.concertId,
      groupId: fixture.groupId,
      groupName: "G",
      hasRecord: false,
      snapshot: false,
    });
    const defaultList = await api("myAttendances");
    expect(defaultList.body).toEqual(upcoming.body);

    const past = await api("myAttendances", { query: "?when=past" });
    expect(past.status).toBe(200);
    expect(arrayBody(past).map((item) => (item as { attendanceId: string }).attendanceId)).toEqual([pastG, snapshot]);
    expect(arrayBody(past)[1]).toMatchObject({
      title: "Snapshot Live",
      concertId: null,
      groupId: null,
      groupName: null,
      artistColor: null,
      hasRecord: false,
      snapshot: true,
    });

    const filtered = await api("myAttendances", { query: `?when=past&groupId=${fixture.groupId}` });
    expect(arrayBody(filtered).map((item) => (item as { attendanceId: string }).attendanceId)).toEqual([pastG]);
    const yearFiltered = await api("myAttendances", { query: "?when=past&year=2024" });
    expect(arrayBody(yearFiltered).map((item) => (item as { attendanceId: string }).attendanceId)).toEqual([snapshot]);

    const years = await api("attendanceYears");
    expect(years.status).toBe(200);
    expect(years.body).toEqual([
      { year: 2027, upcomingCount: 2, pastCount: 0 },
      { year: 2026, upcomingCount: 0, pastCount: 1 },
      { year: 2024, upcomingCount: 0, pastCount: 1 },
    ]);
  });

  it("AP-05/AP-06/AP-08/AP-17/AB-07/AB-08 saves and deletes records, preserving hidden counts and wiring invitedBy", async () => {
    fixture.setNow(concertDayStartsAt);
    const attendanceId = addNormalAttendance();
    insertAttendanceRecord(fixture.sqlite, { attendanceId, hiddenCompanionCount: 2 });
    const input = recordInput({
      companions: [
        { userId: fixture.users.b.user },
        { name: " 母 " },
        { userId: fixture.users.b.user },
        { name: "母" },
      ],
    });
    const saved = await api("saveAttendanceRecord", { method: "PUT", resourceId: attendanceId, input });
    expect(saved.status).toBe(200);
    expect(saved.body).toEqual({
      seat: "A-1",
      comment: "楽しかった",
      hiddenCompanionCount: 2,
      companions: [
        { userId: fixture.users.b.user, displayName: "Ben" },
        { name: "母" },
      ],
    });

    const list = await api("concertAttendances", { as: "b", resourceId: fixture.concertId });
    expect(list.status).toBe(200);
    expect(objectBody(list)).toMatchObject({
      attendances: [
        {
          userId: fixture.users.a.user,
          attendanceId,
          record: { hiddenCompanionCount: 2, companions: [{ userId: fixture.users.b.user, displayName: "Ben" }, { name: "母" }] },
        },
        { userId: fixture.users.b.user, attendanceId: null, record: null },
      ],
      invitedBy: [{ userId: fixture.users.a.user, displayName: "Aya" }],
    });
    const writerList = await api("concertAttendances", { resourceId: fixture.concertId });
    expect(objectBody(writerList)).toMatchObject({ invitedBy: [] });

    const bAttendanceId = fixture.id();
    const bCreated = await api("createAttendance", { as: "b", method: "POST", resourceId: fixture.concertId, input: { id: bAttendanceId } });
    expect(bCreated.status).toBe(201);
    const afterJoin = await api("concertAttendances", { as: "b", resourceId: fixture.concertId });
    expect(objectBody(afterJoin)).toMatchObject({ invitedBy: [] });

    const deleted = await api("deleteAttendanceRecord", { method: "DELETE", resourceId: attendanceId });
    expect(deleted.status).toBe(204);
    const repeated = await api("deleteAttendanceRecord", { method: "DELETE", resourceId: attendanceId });
    expectProblem(repeated, 404, "not_found");
    expect(count("attendance_attendances", "id = ?", attendanceId)).toBe(1);
    expect(count("attendance_attendance_records", "attendance_id = ?", attendanceId)).toBe(0);
    expect(count("attendance_companions", "attendance_id = ?", attendanceId)).toBe(0);
  });

  it("AP-11/AP-12/AE-07/AE-08 returns owner-only normal and snapshot details, hiding snapshot companions", async () => {
    const attendanceId = addNormalAttendance();
    insertAttendanceRecord(fixture.sqlite, { attendanceId, seat: "2F", comment: "前説あり" });
    insertCompanion(fixture.sqlite, { id: fixture.id(), attendanceId, userId: fixture.users.b.user });
    insertCompanion(fixture.sqlite, { id: fixture.id(), attendanceId, name: "母" });

    const detail = await api("myAttendance", { resourceId: attendanceId });
    expect(detail.status).toBe(200);
    expect(objectBody(detail)).toMatchObject({
      attendanceId,
      title: "Spring Live",
      concertId: fixture.concertId,
      groupId: fixture.groupId,
      groupName: "G",
      artistColor: "#C2185B",
      snapshot: false,
      artistNames: ["First Act"],
      setlist: null,
      record: {
        seat: "2F",
        comment: "前説あり",
        hiddenCompanionCount: 0,
        companions: [{ userId: fixture.users.b.user, displayName: "Ben" }, { name: "母" }],
      },
    });
    const otherRead = await api("myAttendance", { as: "b", resourceId: attendanceId });
    expectProblem(otherRead, 404, "not_found");

    const snapshotId = addSnapshotAttendance();
    insertAttendanceRecord(fixture.sqlite, { attendanceId: snapshotId, hiddenCompanionCount: 2 });
    insertCompanion(fixture.sqlite, { id: fixture.id(), attendanceId: snapshotId, userId: fixture.users.b.user });
    insertCompanion(fixture.sqlite, { id: fixture.id(), attendanceId: snapshotId, name: "母" });
    const snapshot = await api("myAttendance", { resourceId: snapshotId });
    expect(snapshot.status).toBe(200);
    expect(objectBody(snapshot)).toMatchObject({
      attendanceId: snapshotId,
      title: "Snapshot Live",
      concertId: null,
      groupId: null,
      groupName: null,
      artistColor: null,
      snapshot: true,
      artistNames: ["First Act"],
      setlist: [{ title: "Song", position: 1, artistName: "First Act", note: null }],
      record: { hiddenCompanionCount: 2, companions: [], companionCount: 4 },
    });
    expectProblem(await api("myAttendance", { as: "b", resourceId: snapshotId }), 404, "not_found");

    const before = [
      count("attendance_attendances"),
      count("attendance_attendance_records"),
      count("attendance_companions"),
      count("attendance_concert_snapshots"),
    ];
    for (const [operation, method] of [
      ["cancelAttendance", "DELETE"],
      ["saveAttendanceRecord", "PUT"],
      ["deleteAttendanceRecord", "DELETE"],
    ] as const) {
      const denied = await api(operation, {
        method,
        resourceId: snapshotId,
        ...(method === "PUT" ? { input: recordInput() } : {}),
      });
      expectProblem(denied, 404, "not_found");
    }
    expect([
      count("attendance_attendances"),
      count("attendance_attendance_records"),
      count("attendance_companions"),
      count("attendance_concert_snapshots"),
    ]).toEqual(before);
  });

  it("AP-13/AP-14 wires artist summary and companion-name suggestions for the signed-in user only", async () => {
    const firstRecent = addConcert({ date: "2026-12-20", title: "First Recent" });
    const firstOld = addConcert({ date: "2026-12-10", title: "First Old" });
    const second = addConcert({ date: "2026-11-01", title: "Second Live" });
    linkArtist(firstRecent, fixture.artistId);
    linkArtist(firstOld, fixture.artistId);
    linkArtist(second, fixture.secondArtistId);
    const firstRecentAttendance = addNormalAttendance({ concertId: firstRecent });
    const firstOldAttendance = addNormalAttendance({ concertId: firstOld });
    addNormalAttendance({ concertId: second });
    addSnapshotAttendance();

    insertAttendanceRecord(fixture.sqlite, { attendanceId: firstRecentAttendance, recordedAt: fixture.now + 3 });
    insertCompanion(fixture.sqlite, { id: fixture.id(), attendanceId: firstRecentAttendance, name: "母" });
    insertAttendanceRecord(fixture.sqlite, { attendanceId: firstOldAttendance, recordedAt: fixture.now + 2 });
    insertCompanion(fixture.sqlite, { id: fixture.id(), attendanceId: firstOldAttendance, name: "父" });
    const otherAttendance = addNormalAttendance({ user: "b", concertId: firstRecent });
    insertAttendanceRecord(fixture.sqlite, { attendanceId: otherAttendance, recordedAt: fixture.now + 4 });
    insertCompanion(fixture.sqlite, { id: fixture.id(), attendanceId: otherAttendance, name: "弟" });

    const summary = await api("artistSummary");
    expect(summary.status).toBe(200);
    expect(summary.body).toEqual([
      {
        nameKey: "firstact",
        displayName: "First Act",
        count: 3,
        dates: ["2026-12-20", "2026-12-10", "2024-05-01"],
        attendances: [
          { date: "2026-12-20", title: "First Recent", concertId: firstRecent, groupId: fixture.groupId },
          { date: "2026-12-10", title: "First Old", concertId: firstOld, groupId: fixture.groupId },
          { date: "2024-05-01", title: "Snapshot Live", concertId: null, groupId: null },
        ],
        artistColor: "#C2185B",
      },
      {
        nameKey: "secondact",
        displayName: "Second Act",
        count: 1,
        dates: ["2026-11-01"],
        attendances: [
          { date: "2026-11-01", title: "Second Live", concertId: second, groupId: fixture.groupId },
        ],
        artistColor: "#1565C0",
      },
    ]);
    const names = await api("companionNames");
    expect(names.status).toBe(200);
    expect(names.body).toEqual(["母", "父"]);
  });

  it("AP-15/AE-06 wires attendance counts into concert blockers and deletion problem payloads", async () => {
    addNormalAttendance();
    addNormalAttendance({ user: "b" });
    const detail = await api("concert", { resourceId: fixture.concertId });
    expect(detail.status).toBe(200);
    expect(objectBody(detail)).toMatchObject({ blockers: { ticketApplications: 0, setlistItems: 0, attendances: 2 } });

    const deleted = await api("deleteConcert", { method: "DELETE", resourceId: fixture.concertId });
    expectProblem(deleted, 409, "in_use");
    expect(objectBody(deleted)).toMatchObject({ blockers: { ticketApplications: 0, setlistItems: 0, attendances: 2 } });
    expect(count("catalog_concerts", "id = ?", fixture.concertId)).toBe(1);

    fixture.sqlite.prepare("DELETE FROM attendance_attendances WHERE concert_id = ?").run(fixture.concertId);
    const removable = await api("deleteConcert", { method: "DELETE", resourceId: fixture.concertId });
    expect(removable.status).toBe(204);
    expect(count("catalog_concerts", "id = ?", fixture.concertId)).toBe(0);
  });

  it("AP-07 returns concert attendances in member order with records and hidden companion counts", async () => {
    fixture.addMember("d", fixture.groupId, fixture.now + 2);
    const attendanceId = addNormalAttendance();
    insertAttendanceRecord(fixture.sqlite, { attendanceId, seat: "1F", comment: "楽しかった", hiddenCompanionCount: 2 });
    insertCompanion(fixture.sqlite, { id: fixture.id(), attendanceId, userId: fixture.users.b.user });
    insertCompanion(fixture.sqlite, { id: fixture.id(), attendanceId, name: "母" });
    const bAttendance = addNormalAttendance({ user: "b" });

    const list = await api("concertAttendances", { as: "d", resourceId: fixture.concertId });
    expect(list.status).toBe(200);
    expect(list.body).toEqual({
      attendances: [
        {
          userId: fixture.users.a.user,
          displayName: "Aya",
          attendanceId,
          record: {
            seat: "1F",
            comment: "楽しかった",
            hiddenCompanionCount: 2,
            companions: [{ userId: fixture.users.b.user, displayName: "Ben" }, { name: "母" }],
          },
        },
        { userId: fixture.users.b.user, displayName: "Ben", attendanceId: bAttendance, record: null },
        { userId: fixture.users.d.user, displayName: "Dana", attendanceId: null, record: null },
      ],
      invitedBy: [],
    });
  });

  it("AP-16 ticket status changes do not create attendances", async () => {
    const applicationId = fixture.id();
    fixture.sqlite.prepare(`INSERT INTO ticket_ticket_applications
      (id, group_id, concert_id, applicant_user_id, sale_name, quantity, pickup_method, status,
        result_announced_at, payment_deadline, pickup_starts_at, seat_or_entry_number, created_at, updated_at)
      VALUES (?, ?, ?, ?, NULL, 1, 'smart', 'applied', NULL, NULL, NULL, NULL, ?, ?)`)
      .run(applicationId, fixture.groupId, fixture.concertId, fixture.users.a.user, fixture.now, fixture.now);

    const won = await api("changeTicketApplicationStatus", { method: "PUT", resourceId: applicationId, input: { status: "won" } });
    expect(won.status).toBe(200);
    const paid = await api("changeTicketApplicationStatus", { method: "PUT", resourceId: applicationId, input: { status: "paid" } });
    expect(paid.status).toBe(200);
    const list = await api("concertAttendances", { resourceId: fixture.concertId });
    expect(objectBody(list)).toMatchObject({
      attendances: [
        { userId: fixture.users.a.user, attendanceId: null },
        { userId: fixture.users.b.user, attendanceId: null },
      ],
    });
    expect(count("attendance_attendances")).toBe(0);
  });

  it("AE-01 applies authentication, registration, group membership and groupId-filter authorization before reading or writing", async () => {
    insertUnregisteredUser();
    fixture.addMember("d");
    fixture.sqlite.prepare("UPDATE groups_members SET status = 'leaving' WHERE group_id = ? AND user_id = ?")
      .run(fixture.groupId, fixture.users.d.user);
    fixture.sqlite.prepare("UPDATE groups_users SET status = 'withdrawing' WHERE id = ?").run(fixture.users.d.user);
    const attendanceId = addNormalAttendance();
    const cases = [
      ["concertAttendances", "GET", fixture.concertId, undefined],
      ["createAttendance", "POST", fixture.concertId, { id: fixture.id() }],
      ["cancelAttendance", "DELETE", attendanceId, undefined],
      ["saveAttendanceRecord", "PUT", attendanceId, recordInput()],
      ["deleteAttendanceRecord", "DELETE", attendanceId, undefined],
    ] as const;
    for (const [operation, method, resourceId, input] of cases) {
      expectProblem(await api(operation, { as: null, method, resourceId, input }), 401, "unauthenticated");
      expectProblem(await api(operation, { as: "x", method, resourceId, input }), 403, "not_registered");
      expectProblem(await api(operation, { as: "c", method, resourceId, input }), 404, "not_found");
    }
    for (const operation of ["myAttendances", "attendanceYears", "myAttendance", "artistSummary", "companionNames"] as const) {
      expectProblem(await api(operation, { as: null, resourceId: attendanceId }), 401, "unauthenticated");
      expectProblem(await api(operation, { as: "x", resourceId: attendanceId }), 403, "not_registered");
    }
    expectProblem(await api("myAttendances", { as: "c", query: `?groupId=${fixture.groupId}` }), 404, "not_found");
    expectProblem(await api("createAttendance", { as: "d", method: "POST", resourceId: fixture.concertId, input: { id: fixture.id() } }), 403, "account_closing");
    expect(count("attendance_attendances")).toBe(1);
  });

  it("AE-03 forbids another member's cancel, save and record delete without changing rows", async () => {
    fixture.setNow(concertDayStartsAt);
    const attendanceId = addNormalAttendance();
    insertAttendanceRecord(fixture.sqlite, { attendanceId, seat: "A-1" });
    const before = [count("attendance_attendances"), count("attendance_attendance_records"), count("attendance_companions")];

    for (const [operation, method, input] of [
      ["cancelAttendance", "DELETE", undefined],
      ["saveAttendanceRecord", "PUT", recordInput()],
      ["deleteAttendanceRecord", "DELETE", undefined],
    ] as const) {
      const denied = await api(operation, { as: "b", method, resourceId: attendanceId, input });
      expectProblem(denied, 403, "forbidden");
      expectCleanProblem(denied);
    }
    expect([count("attendance_attendances"), count("attendance_attendance_records"), count("attendance_companions")]).toEqual(before);
  });

  it("AE-04 rejects companions outside active members and the actor without partial writes", async () => {
    fixture.setNow(concertDayStartsAt);
    fixture.addMember("d");
    fixture.sqlite.prepare("UPDATE groups_members SET status = 'leaving' WHERE group_id = ? AND user_id = ?")
      .run(fixture.groupId, fixture.users.d.user);
    const attendanceId = addNormalAttendance();
    for (const companion of [
      { userId: fixture.users.c.user },
      { userId: fixture.users.d.user },
      { userId: fixture.users.a.user },
      { userId: fixture.id() },
    ]) {
      const denied = await api("saveAttendanceRecord", {
        method: "PUT",
        resourceId: attendanceId,
        input: recordInput({ companions: [companion] }),
      });
      expectProblem(denied, 422, "invalid_input");
      expectCleanProblem(denied);
    }
    expect(count("attendance_attendance_records")).toBe(0);
    expect(count("attendance_companions")).toBe(0);
  });

  it("group_closing is returned by all group-scoped attendance writes while reads stay available", async () => {
    fixture.setNow(concertDayStartsAt);
    const attendanceId = addNormalAttendance();
    insertAttendanceRecord(fixture.sqlite, { attendanceId });
    fixture.sqlite.prepare("UPDATE groups_groups SET status = 'disbanding' WHERE id = ?").run(fixture.groupId);

    for (const [operation, method, resourceId, input] of [
      ["createAttendance", "POST", fixture.concertId, { id: fixture.id() }],
      ["cancelAttendance", "DELETE", attendanceId, undefined],
      ["saveAttendanceRecord", "PUT", attendanceId, recordInput()],
      ["deleteAttendanceRecord", "DELETE", attendanceId, undefined],
    ] as const) {
      const denied = await api(operation, { method, resourceId, input });
      expectProblem(denied, 409, "group_closing");
    }
    expect((await api("concertAttendances", { resourceId: fixture.concertId })).status).toBe(200);
    expect(count("attendance_attendances")).toBe(1);
    expect(count("attendance_attendance_records")).toBe(1);
  });

  it("AE-09 validates strict bodies and /me query strings without leaking parser details", async () => {
    const attendanceId = addNormalAttendance();
    for (const input of [
      { id: "not-a-uuid" },
      { id: fixture.id(), unknown: true },
      null,
      [],
    ]) {
      const invalid = await api("createAttendance", { method: "POST", resourceId: fixture.concertId, input });
      expectProblem(invalid, 422, "invalid_input");
      expectCleanProblem(invalid);
    }
    for (const input of [
      recordInput({ unknown: true }),
      recordInput({ seat: 1 }),
      recordInput({ companions: {} }),
      recordInput({ companions: [{ userId: "bad" }] }),
      recordInput({ companions: [{ userId: fixture.users.b.user, extra: true }] }),
    ]) {
      const invalid = await api("saveAttendanceRecord", { method: "PUT", resourceId: attendanceId, input });
      expectProblem(invalid, 422, "invalid_input");
      expectCleanProblem(invalid);
    }
    for (const query of ["?when=today", "?year=202", "?groupId=bad", "?unknown=1"]) {
      const invalid = await api("myAttendances", { query });
      expectProblem(invalid, 422, "invalid_input");
      expectCleanProblem(invalid);
    }
    for (const operation of ["cancelAttendance", "deleteAttendanceRecord"] as const) {
      const nonEmptyDelete = await api(operation, { method: "DELETE", resourceId: attendanceId, input: { unexpected: true } });
      expectProblem(nonEmptyDelete, 422, "invalid_input");
      expectCleanProblem(nonEmptyDelete);
    }
    const malformedDetail = await api("myAttendance", { resourceId: "not-a-uuid" });
    expectProblem(malformedDetail, 422, "invalid_input");
    expect(count("attendance_attendances")).toBe(1);
    expect(count("attendance_attendance_records")).toBe(0);
  });

  it("AB-06 uses the concert year at year boundaries in /me attendance queries and year counts", async () => {
    for (const date of ["2019-12-31", "2020-01-01", "2026-12-31", "2027-01-01"]) {
      const concertId = addConcert({ date, title: `Live ${date}` });
      addNormalAttendance({ concertId });
    }

    const years = await api("attendanceYears");
    expect(years.status).toBe(200);
    expect(years.body).toEqual([
      { year: 2027, upcomingCount: 1, pastCount: 0 },
      { year: 2026, upcomingCount: 0, pastCount: 1 },
      { year: 2020, upcomingCount: 0, pastCount: 1 },
      { year: 2019, upcomingCount: 0, pastCount: 1 },
    ]);
    const old = await api("myAttendances", { query: "?when=past&year=2019" });
    expect(arrayBody(old)).toHaveLength(1);
    expect(arrayBody(old)[0]).toMatchObject({ date: "2019-12-31" });
    const boundary = await api("myAttendances", { query: "?when=upcoming&year=2027" });
    expect(arrayBody(boundary)).toHaveLength(1);
    expect(arrayBody(boundary)[0]).toMatchObject({ date: "2027-01-01" });
  });

  it("AB-01/AB-02/AB-03 accepts exact code-point and deduplicated companion limits and rejects one over", async () => {
    fixture.setNow(concertDayStartsAt);
    const attendanceId = addNormalAttendance();
    const seat100 = "あ".repeat(99) + "🎫";
    const comment1000 = "あ".repeat(999) + "🎫";
    const exactCompanions = [
      { userId: fixture.users.b.user },
      ...Array.from({ length: 19 }, (_, index) => ({ name: `同行者${String(index + 1).padStart(2, "0")}` })),
    ];
    const exact = await api("saveAttendanceRecord", {
      method: "PUT",
      resourceId: attendanceId,
      input: recordInput({ seat: seat100, comment: comment1000, companions: exactCompanions }),
    });
    expect(exact.status).toBe(200);
    expect(objectBody(exact)).toMatchObject({ seat: seat100, comment: comment1000 });
    expect((objectBody(exact).companions as unknown[]).length).toBe(20);

    const blank = await api("saveAttendanceRecord", {
      method: "PUT",
      resourceId: attendanceId,
      input: recordInput({ seat: "", comment: "", companions: [{ name: " 母 " }, { name: "母" }] }),
    });
    expect(blank.status).toBe(200);
    expect(blank.body).toMatchObject({ seat: null, comment: null, companions: [{ name: "母" }] });

    const before = count("attendance_companions", "attendance_id = ?", attendanceId);
    for (const input of [
      recordInput({ seat: seat100 + "い" }),
      recordInput({ comment: comment1000 + "い" }),
      recordInput({ companions: [{ name: "" }] }),
      recordInput({ companions: [...exactCompanions, { name: "同行者20" }] }),
    ]) {
      const invalid = await api("saveAttendanceRecord", { method: "PUT", resourceId: attendanceId, input });
      expectProblem(invalid, 422, "invalid_input");
    }
    expect(count("attendance_companions", "attendance_id = ?", attendanceId)).toBe(before);
    const row = fixture.sqlite.prepare("SELECT seat, comment FROM attendance_attendance_records WHERE attendance_id = ?")
      .get(attendanceId) as { seat: string | null; comment: string | null };
    expect(row).toEqual({ seat: null, comment: null });
  });

  it("AB-04/AB-05/AE-05 uses Japan time at the concert-day boundary for writes and upcoming/past reads", async () => {
    const attendanceId = addNormalAttendance();
    fixture.setNow(Date.UTC(2027, 0, 9, 14, 59, 59));
    const early = await api("saveAttendanceRecord", { method: "PUT", resourceId: attendanceId, input: recordInput() });
    expectProblem(early, 422, "invalid_input");
    expect(objectBody(early)).toMatchObject({ errors: [{ path: "concert", code: "not_started" }] });

    fixture.setNow(concertDayStartsAt);
    const saved = await api("saveAttendanceRecord", { method: "PUT", resourceId: attendanceId, input: recordInput() });
    expect(saved.status).toBe(200);
    fixture.setNow(Date.UTC(2027, 0, 10, 14, 59, 59));
    expect(arrayBody(await api("myAttendances", { query: "?when=upcoming" }))).toHaveLength(1);
    expect(arrayBody(await api("myAttendances", { query: "?when=past" }))).toHaveLength(0);
    fixture.setNow(Date.UTC(2027, 0, 10, 15));
    expect(arrayBody(await api("myAttendances", { query: "?when=upcoming" }))).toHaveLength(0);
    const past = await api("myAttendances", { query: "?when=past" });
    expect(arrayBody(past)).toHaveLength(1);
    expect(arrayBody(past)[0]).toMatchObject({ attendanceId, hasRecord: true });
  });
});
