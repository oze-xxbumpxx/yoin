import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { groupRequest } from "../../../routes/api/_group.ts";
import { canTransitionTicketStatus, countTicketApplicationsByConcert, ticketStatuses } from "../../../src/contexts/ticket/index.ts";
import type { TicketStatus } from "../../../src/contexts/ticket/index.ts";
import { newUuid7 } from "../../../src/contexts/group/index.ts";
import type { GroupDatabase, GroupStatement, RegistrationSession } from "../../../src/contexts/group/index.ts";

const migrations = "db/migrations";
const start = Date.UTC(2027, 0, 1);
const origin = "https://yoin.test";
const hour = 60 * 60_000;
const day = 24 * hour;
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
let concertId: string;
let otherConcertId: string;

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
  concertId = id();
  otherConcertId = id();
  for (const [group, concert, title] of [[groupId, concertId, "Spring Live"], [otherGroupId, otherConcertId, "Other Live"]] as const) {
    const venue = id();
    sqlite.prepare("INSERT INTO catalog_venues (id, group_id, name) VALUES (?, ?, 'Hall')").run(venue, group);
    sqlite.prepare(`INSERT INTO catalog_concerts (id, group_id, tour_id, venue_id, title, date, doors_open_at, starts_at, official_url)
      VALUES (?, ?, NULL, ?, ?, '2027-01-18', '17:30', '18:30', NULL)`).run(concert, group, venue, title);
  }
}

beforeEach(() => {
  sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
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
  as?: "a" | "b" | "c" | null; id?: string; resourceId?: string; input?: unknown; method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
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

function count(table: string, where = "1") {
  return Number(sqlite.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${where}`).get()?.n);
}

function activeReminders(applicationId: string) {
  return sqlite.prepare(`SELECT id, dedupe_key AS dedupeKey, send_at AS sendAt, recover_until AS recoverUntil, title, body, status, sent_at AS sentAt
    FROM notification_reminders WHERE dedupe_key LIKE ? AND dedupe_key NOT LIKE 'history:%' ORDER BY dedupe_key`)
    .all(`ticket:${applicationId}:%`) as {
      id: string; dedupeKey: string; sendAt: number; recoverUntil: number; title: string; body: string; status: string; sentAt: number | null;
    }[];
}

function inputFor(overrides: Record<string, unknown> = {}) {
  return {
    id: id(),
    concertId,
    saleName: "FC先行",
    quantity: 2,
    pickupMethod: "convenience",
    status: "applied",
    resultAnnouncedAt: "2027-01-05T12:00:00+09:00",
    paymentDeadline: null,
    pickupStartsAt: null,
    seatOrEntryNumber: null,
    ...overrides,
  };
}

async function create(overrides: Record<string, unknown> = {}, as: "a" | "b" = "b") {
  const input = inputFor(overrides);
  const response = await api("createTicketApplication", { as, input });
  return { input, response };
}

async function patch(resourceId: string, input: Record<string, unknown>, as: "a" | "b" = "b") {
  const detail = await api("ticketApplication", { as, resourceId });
  if (detail.status !== 200) throw new Error(`failed to read application before patch: ${detail.status}`);
  const updatedAt = (detail.body as { updatedAt: string }).updatedAt;
  return api("updateTicketApplication", {
    as, resourceId, method: "PATCH", input: { ...input, updatedAt },
  });
}

describe("A08 ticket application API authorization, validation and idempotency", () => {
  it("lets members read, shows reminders only to the applicant, and protects writes by applicant and group", async () => {
    const { input, response } = await create();
    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      id: input.id, concertId, saleName: "FC先行", quantity: 2, pickupMethod: "convenience", status: "applied",
      displayStatus: "applied", concertTitle: "Spring Live", concertDate: "2027-01-18", applicantDisplayName: "Ben",
    });

    const ownerRead = await api("ticketApplication", { resourceId: input.id });
    expect(ownerRead.status).toBe(200);
    expect(ownerRead.body).toMatchObject({ id: input.id, applicantDisplayName: "Ben" });
    expect(ownerRead.body).not.toHaveProperty("reminders");
    const applicantRead = await api("ticketApplication", { as: "b", resourceId: input.id });
    expect(applicantRead.status).toBe(200);
    expect(applicantRead.body).toHaveProperty("reminders");
    expect((applicantRead.body as { reminders: unknown[] }).reminders).toHaveLength(1);

    for (const operation of ["ticketApplications", "ticketApplication"] as const) {
      const denied = await api(operation, { as: "c", resourceId: input.id });
      expect(denied.status).toBe(404);
      expect(denied.body).toMatchObject({ code: "not_found" });
    }
    for (const [operation, method, body] of [
      ["updateTicketApplication", "PATCH", { quantity: 3 }],
      ["changeTicketApplicationStatus", "PUT", { status: "won" }],
      ["deleteTicketApplication", "DELETE", {}],
    ] as const) {
      const denied = await api(operation, { as: "a", resourceId: input.id, input: body, method });
      expect(denied.status).toBe(403);
      expect(denied.body).toMatchObject({ code: "forbidden" });
    }
    expect((await api("createTicketApplication", { input: inputFor({ concertId: otherConcertId }) })).status).toBe(404);
    expect((await api("ticketApplication", { resourceId: id() })).status).toBe(404);
    expect((await api("ticketApplications", { query: `?concertId=${otherConcertId}` })).status).toBe(404);
    expect((await api("ticketApplication", { as: null, resourceId: input.id })).status).toBe(401);
  });

  it("validates code point boundaries, blank values and timezone-bearing datetimes", async () => {
    const supplementary100 = "あ".repeat(99) + "🎫";
    const supplementary101 = supplementary100 + "い";
    const seat200 = "A".repeat(199) + "🎫";
    const seat201 = seat200 + "B";
    for (const bad of [
      { quantity: 0 }, { quantity: 100 }, { saleName: supplementary101 }, { seatOrEntryNumber: seat201 },
      { resultAnnouncedAt: "2027-01-05T12:00" }, { resultAnnouncedAt: "2027-02-30T12:00:00+09:00" },
      { pickupMethod: "counter" }, { status: "paid" }, { unknown: true },
    ]) {
      const response = await api("createTicketApplication", { input: inputFor(bad) });
      expect(response.status).toBe(422);
      expect(response.body).toMatchObject({ code: "invalid_input" });
    }
    expect(count("ticket_ticket_applications")).toBe(0);

    for (const quantity of [1, 99]) {
      const created = await create({ quantity, saleName: supplementary100, seatOrEntryNumber: seat200 });
      expect(created.response.status).toBe(201);
    }
    const blanks = await create({
      saleName: "   ", seatOrEntryNumber: "", resultAnnouncedAt: " ", paymentDeadline: "2027-01-05T03:00:00Z",
      pickupStartsAt: "2027-01-16T01:00:00Z",
    });
    expect(blanks.response.status).toBe(201);
    expect(blanks.response.body).toMatchObject({ saleName: null, seatOrEntryNumber: null, resultAnnouncedAt: null });
    expect(blanks.response.body).toMatchObject({
      paymentDeadline: expect.stringMatching(/^2027-01-05T12:00:00\.000\+09:00$/u),
      pickupStartsAt: expect.stringMatching(/^2027-01-16T10:00:00\.000\+09:00$/u),
    });
  });

  it("rejects payment and pickup datetimes at or before now and accepts future or empty values", async () => {
    const response = await api("createTicketApplication", {
      input: inputFor({
        resultAnnouncedAt: null,
        paymentDeadline: new Date(now).toISOString(),
        pickupStartsAt: new Date(now - 1).toISOString(),
      }),
    });
    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({
      code: "invalid_input",
      errors: [
        { path: "paymentDeadline", code: "past" },
        { path: "pickupStartsAt", code: "past" },
      ],
    });
    expect(count("ticket_ticket_applications")).toBe(0);

    const future = await create({
      resultAnnouncedAt: null,
      paymentDeadline: new Date(now + 1).toISOString(),
      pickupStartsAt: null,
    });
    expect(future.response.status).toBe(201);
    const empty = await create({ resultAnnouncedAt: null, paymentDeadline: null, pickupStartsAt: null });
    expect(empty.response.status).toBe(201);
  });

  it("keeps the concert day and the result time as boundaries and rejects dates outside them", async () => {
    const concertDate = sqlite.prepare("SELECT date FROM catalog_concerts WHERE id = ?").get(concertId)?.date as string;
    const concertDayEnd = `${concertDate}T23:59:59+09:00`;
    const concertDay = await create({
      resultAnnouncedAt: null,
      paymentDeadline: concertDayEnd,
      pickupStartsAt: concertDayEnd,
    });
    expect(concertDay.response.status).toBe(201);

    const [year, month, date] = concertDate.split("-").map(Number);
    const nextDate = new Date(Date.UTC(year, month - 1, date + 1)).toISOString().slice(0, 10);
    const afterConcert = await api("createTicketApplication", {
      input: inputFor({ resultAnnouncedAt: null, paymentDeadline: `${nextDate}T00:00:00+09:00` }),
    });
    expect(afterConcert.status).toBe(422);
    expect(afterConcert.body).toMatchObject({
      code: "invalid_input",
      errors: [{ path: "paymentDeadline", code: "after_concert" }],
    });

    const resultAt = now + 5 * day;
    const beforeResult = await api("createTicketApplication", {
      input: inputFor({
        resultAnnouncedAt: new Date(resultAt).toISOString(),
        paymentDeadline: new Date(resultAt - 1).toISOString(),
        pickupStartsAt: null,
      }),
    });
    expect(beforeResult.status).toBe(422);
    expect(beforeResult.body).toMatchObject({
      code: "invalid_input",
      errors: [{ path: "paymentDeadline", code: "before_result" }],
    });
    const sameTime = await create({
      resultAnnouncedAt: new Date(resultAt).toISOString(),
      paymentDeadline: new Date(resultAt).toISOString(),
      pickupStartsAt: new Date(resultAt).toISOString(),
    });
    expect(sameTime.response.status).toBe(201);
  });

  it("keeps an unchanged expired deadline editable and rejects it only when the value changes", async () => {
    const deadline = now + hour;
    const { input, response } = await create({
      status: "won",
      resultAnnouncedAt: null,
      paymentDeadline: new Date(deadline).toISOString(),
      pickupStartsAt: null,
    });
    expect(response.status).toBe(201);
    vi.mocked(Date.now).mockReturnValue(deadline + 1);

    const detail = await api("ticketApplication", { as: "b", resourceId: input.id });
    expect(detail.status).toBe(200);
    const current = detail.body as {
      resultAnnouncedAt: string | null; paymentDeadline: string | null; pickupStartsAt: string | null;
    };
    const saved = await patch(input.id, {
      seatOrEntryNumber: "A12",
      resultAnnouncedAt: current.resultAnnouncedAt,
      paymentDeadline: current.paymentDeadline,
      pickupStartsAt: current.pickupStartsAt,
    });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ seatOrEntryNumber: "A12" });

    const rejected = await patch(input.id, {
      seatOrEntryNumber: "B34",
      paymentDeadline: new Date(deadline - 1).toISOString(),
    });
    expect(rejected.status).toBe(422);
    expect(rejected.body).toMatchObject({
      code: "invalid_input",
      errors: [{ path: "paymentDeadline", code: "past" }],
    });
    expect(sqlite.prepare("SELECT seat_or_entry_number AS seatOrEntryNumber FROM ticket_ticket_applications WHERE id = ?")
      .get(input.id)).toMatchObject({ seatOrEntryNumber: "A12" });
  });

  it("checks before_result when either side changes and after_concert only when the deadline changes", async () => {
    const resultAt = now + 2 * day;
    const paymentAt = now + 5 * day;
    const { input, response } = await create({
      resultAnnouncedAt: new Date(resultAt).toISOString(),
      paymentDeadline: new Date(paymentAt).toISOString(),
      pickupStartsAt: null,
    });
    expect(response.status).toBe(201);

    const resultAfterPayment = new Date(paymentAt + hour).toISOString();
    const rejected = await patch(input.id, { resultAnnouncedAt: resultAfterPayment });
    expect(rejected.status).toBe(422);
    expect(rejected.body).toMatchObject({
      code: "invalid_input",
      errors: [{ path: "paymentDeadline", code: "before_result" }],
    });
    expect(sqlite.prepare("SELECT result_announced_at AS resultAnnouncedAt FROM ticket_ticket_applications WHERE id = ?")
      .get(input.id)).toMatchObject({ resultAnnouncedAt: resultAt });

    const movedTogether = await patch(input.id, {
      resultAnnouncedAt: resultAfterPayment,
      paymentDeadline: new Date(paymentAt + 2 * hour).toISOString(),
    });
    expect(movedTogether.status).toBe(200);

    const concertDateBeforePayment = new Date(paymentAt + 2 * hour + 9 * hour - day).toISOString().slice(0, 10);
    sqlite.prepare("UPDATE catalog_concerts SET date = ? WHERE id = ?").run(concertDateBeforePayment, concertId);
    const detail = await api("ticketApplication", { as: "b", resourceId: input.id });
    const current = detail.body as { resultAnnouncedAt: string | null; paymentDeadline: string | null; pickupStartsAt: string | null };
    const unrelatedEdit = await patch(input.id, {
      saleName: "日付は変えない",
      resultAnnouncedAt: current.resultAnnouncedAt,
      paymentDeadline: current.paymentDeadline,
      pickupStartsAt: current.pickupStartsAt,
    });
    expect(unrelatedEdit.status).toBe(200);
    const changedDeadline = await patch(input.id, { paymentDeadline: new Date(paymentAt + 3 * hour).toISOString() });
    expect(changedDeadline.status).toBe(422);
    expect(changedDeadline.body).toMatchObject({
      code: "invalid_input",
      errors: [{ path: "paymentDeadline", code: "after_concert" }],
    });
  });

  it("replays an identical create without revalidating dates after time or the concert date changes", async () => {
    const deadline = now + hour;
    const input = inputFor({
      status: "won",
      resultAnnouncedAt: null,
      paymentDeadline: new Date(deadline).toISOString(),
      pickupStartsAt: null,
    });
    const first = await api("createTicketApplication", { as: "b", input });
    expect(first.status).toBe(201);
    vi.mocked(Date.now).mockReturnValue(deadline);
    const japanDateBeforeDeadline = new Date(deadline + 9 * hour - day).toISOString().slice(0, 10);
    sqlite.prepare("UPDATE catalog_concerts SET date = ? WHERE id = ?").run(japanDateBeforeDeadline, concertId);

    const second = await api("createTicketApplication", { as: "b", input });
    expect(second.status).toBe(200);
    expect(second.body).toMatchObject({ id: input.id, displayStatus: "expired" });
    expect(count("ticket_ticket_applications")).toBe(1);
  });

  it("returns stale_version before validating dates in a patch from an old version", async () => {
    const oldDeadline = now + hour;
    const oldDeadlineText = new Date(oldDeadline).toISOString();
    const { input, response } = await create({
      status: "won",
      resultAnnouncedAt: null,
      paymentDeadline: oldDeadlineText,
      pickupStartsAt: null,
    });
    expect(response.status).toBe(201);
    const staleUpdatedAt = (response.body as { updatedAt: string }).updatedAt;

    const extended = await patch(input.id, { paymentDeadline: new Date(now + 2 * hour).toISOString() });
    expect(extended.status).toBe(200);
    vi.mocked(Date.now).mockReturnValue(oldDeadline + 1);

    const stale = await api("updateTicketApplication", {
      as: "b", resourceId: input.id, method: "PATCH",
      input: {
        seatOrEntryNumber: "A12",
        resultAnnouncedAt: null,
        paymentDeadline: oldDeadlineText,
        pickupStartsAt: null,
        updatedAt: staleUpdatedAt,
      },
    });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ code: "stale_version" });
    expect(sqlite.prepare("SELECT payment_deadline AS paymentDeadline, seat_or_entry_number AS seatOrEntryNumber FROM ticket_ticket_applications WHERE id = ?")
      .get(input.id)).toMatchObject({ paymentDeadline: now + 2 * hour, seatOrEntryNumber: null });
  });

  it("requires the editing version and rejects a patch from an old version without changing deadlines or reminders", async () => {
    const deadline = Date.UTC(2027, 0, 10, 12);
    const deadlineText = new Date(deadline).toISOString();
    const { input, response } = await create({ status: "won", resultAnnouncedAt: null, paymentDeadline: null });
    expect(response.status).toBe(201);
    const staleUpdatedAt = (response.body as { updatedAt: string }).updatedAt;

    const missing = await api("updateTicketApplication", {
      as: "b", resourceId: input.id, method: "PATCH", input: { paymentDeadline: deadlineText },
    });
    expect(missing.status).toBe(422);
    expect(missing.body).toMatchObject({ code: "invalid_input", errors: [{ path: "updatedAt", code: "required" }] });

    const first = await patch(input.id, { paymentDeadline: deadlineText });
    expect(first.status).toBe(200);
    const remindersBefore = activeReminders(input.id);
    expect(remindersBefore).toHaveLength(2);

    const stale = await api("updateTicketApplication", {
      as: "b", resourceId: input.id, method: "PATCH",
      input: { paymentDeadline: null, seatOrEntryNumber: "A12", updatedAt: staleUpdatedAt },
    });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ code: "stale_version" });
    expect(sqlite.prepare("SELECT payment_deadline AS paymentDeadline, seat_or_entry_number AS seatOrEntryNumber FROM ticket_ticket_applications WHERE id = ?")
      .get(input.id)).toMatchObject({ paymentDeadline: deadline, seatOrEntryNumber: null });
    expect(activeReminders(input.id)).toEqual(remindersBefore);
  });

  it("replays identical creates without adding applications or reminders and rejects changed reuse", async () => {
    const input = inputFor();
    const first = await api("createTicketApplication", { as: "b", input });
    const second = await api("createTicketApplication", { as: "b", input });
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.body).toEqual(first.body);
    expect(count("ticket_ticket_applications")).toBe(1);
    expect(activeReminders(input.id)).toHaveLength(1);

    const before = await api("ticketApplication", { as: "b", resourceId: input.id });
    const changed = await api("createTicketApplication", {
      as: "b", input: {
        ...input,
        resultAnnouncedAt: "2027-01-06T12:00:00+09:00",
        paymentDeadline: new Date(now - hour).toISOString(),
      },
    });
    expect(changed.status).toBe(409);
    expect(changed.body).toMatchObject({ code: "id_conflict" });
    const anotherCreator = await api("createTicketApplication", { input });
    expect(anotherCreator.status).toBe(409);
    expect(anotherCreator.body).toMatchObject({ code: "id_conflict" });
    const anotherGroup = await api("createTicketApplication", {
      as: "c", id: otherGroupId, input: { ...input, concertId: otherConcertId },
    });
    expect(anotherGroup.status).toBe(409);
    expect(anotherGroup.body).toMatchObject({ code: "id_conflict" });
    expect(await api("ticketApplication", { as: "b", resourceId: input.id })).toEqual(before);
    expect(activeReminders(input.id)).toHaveLength(1);

    const concurrentInput = inputFor();
    const originalBatch = db.batch.bind(db);
    let reachedFirstWrite: () => void = () => undefined;
    let releaseFirstWrite: () => void = () => undefined;
    const firstReached = new Promise<void>((resolve) => { reachedFirstWrite = resolve; });
    const firstMayWrite = new Promise<void>((resolve) => { releaseFirstWrite = resolve; });
    let intercepted = 0;
    db.batch = async <T,>(statements: GroupStatement[]) => {
      intercepted += 1;
      if (intercepted === 1) {
        reachedFirstWrite();
        await firstMayWrite;
      }
      return originalBatch<T>(statements);
    };
    const delayed = api("createTicketApplication", { as: "b", input: concurrentInput });
    await firstReached;
    const immediate = await api("createTicketApplication", { as: "b", input: concurrentInput });
    releaseFirstWrite();
    const one = await delayed;
    expect([one.status, immediate.status]).toEqual([200, 201]);
    expect(count("ticket_ticket_applications", `id = '${concurrentInput.id}'`)).toBe(1);
    expect(activeReminders(concurrentInput.id)).toHaveLength(1);
  });

  it("returns reminder timing and display state only in the applicant detail", async () => {
    const { input } = await create();
    const first = await api("ticketApplication", { as: "b", resourceId: input.id });
    expect(first.status).toBe(200);
    expect((first.body as { reminders: unknown[] }).reminders).toEqual([
      expect.objectContaining({
        kind: "result", sendAt: expect.stringMatching(/^2027-01-05T12:00:00\.000\+09:00$/u),
        status: "scheduled", sentToAnyDevice: false,
      }),
    ]);
    expect((await api("ticketApplication", { resourceId: input.id })).body).not.toHaveProperty("reminders");

    const [row] = activeReminders(input.id);
    sqlite.prepare("UPDATE notification_reminders SET recover_until = ? WHERE id = ?").run(start, row.id);
    const recovered = await api("ticketApplication", { as: "b", resourceId: input.id });
    expect((recovered.body as { reminders: unknown[] }).reminders).toEqual([
      expect.objectContaining({ kind: "result", status: "sent", sentToAnyDevice: false }),
    ]);
    sqlite.prepare("UPDATE notification_reminders SET sent_at = ? WHERE id = ?").run(start, row.id);
    const accepted = await api("ticketApplication", { as: "b", resourceId: input.id });
    expect((accepted.body as { reminders: unknown[] }).reminders).toEqual([
      expect.objectContaining({ kind: "result", status: "sent", sentToAnyDevice: true }),
    ]);
  });

  it("computes expired and pickup availability at the exact deadline", async () => {
    const deadline = start + hour;
    const deadlineText = new Date(deadline).toISOString();
    const { input, response } = await create({
      status: "won", resultAnnouncedAt: null, paymentDeadline: deadlineText, pickupStartsAt: deadlineText,
    });
    expect(response.status).toBe(201);
    vi.mocked(Date.now).mockReturnValue(deadline);
    const detail = await api("ticketApplication", { as: "b", resourceId: input.id });
    expect(detail.body).toMatchObject({ displayStatus: "expired", pickupAvailable: true });
  });
});

describe("CC07 ticket application counts and concert deletion races", () => {
  it("counts rows only for the requested group and concert as a number", async () => {
    expect(await countTicketApplicationsByConcert(db, groupId, concertId)).toBe(0);

    const sameGroupOtherConcertId = id();
    const sameGroupOtherVenueId = id();
    sqlite.prepare("INSERT INTO catalog_venues (id, group_id, name) VALUES (?, ?, 'Hall')")
      .run(sameGroupOtherVenueId, groupId);
    sqlite.prepare(`INSERT INTO catalog_concerts (id, group_id, tour_id, venue_id, title, date, doors_open_at, starts_at, official_url)
      VALUES (?, ?, NULL, ?, 'Another Spring Live', '2027-01-19', '17:30', '18:30', NULL)`)
      .run(sameGroupOtherConcertId, groupId, sameGroupOtherVenueId);
    const insertApplication = (applicationId: string, group: string, concert: string, applicant: string) => {
      sqlite.prepare(`INSERT INTO ticket_ticket_applications
        (id, group_id, concert_id, applicant_user_id, sale_name, quantity, pickup_method, status,
          result_announced_at, payment_deadline, pickup_starts_at, seat_or_entry_number, created_at, updated_at)
        VALUES (?, ?, ?, ?, NULL, 1, 'convenience', 'applied', NULL, NULL, NULL, NULL, ?, ?)`)
        .run(applicationId, group, concert, applicant, now, now);
    };
    insertApplication(id(), groupId, concertId, users.b.user);
    insertApplication(id(), groupId, sameGroupOtherConcertId, users.b.user);
    insertApplication(id(), otherGroupId, otherConcertId, users.c.user);

    const result = await countTicketApplicationsByConcert(db, groupId, concertId);
    expect(result).toBe(1);
    expect(typeof result).toBe("number");
    expect(await countTicketApplicationsByConcert(db, groupId, sameGroupOtherConcertId)).toBe(1);
    expect(await countTicketApplicationsByConcert(db, otherGroupId, otherConcertId)).toBe(1);
    expect(await countTicketApplicationsByConcert(db, groupId, otherConcertId)).toBe(0);
    expect(await countTicketApplicationsByConcert(db, otherGroupId, concertId)).toBe(0);
  });

  it("never returns 500 or leaves applications and reminders when concert deletion races creation", async () => {
    await fc.assert(fc.asyncProperty(
      fc.constantFrom("a", "b"),
      fc.constantFrom("applied", "won"),
      fc.integer({ min: 1, max: 99 }),
      fc.boolean(),
      async (applicant, status, quantity, hasResultDeadline) => {
        const raceConcertId = id();
        const raceVenueId = id();
        sqlite.prepare("INSERT INTO catalog_venues (id, group_id, name) VALUES (?, ?, 'Hall')")
          .run(raceVenueId, groupId);
        sqlite.prepare(`INSERT INTO catalog_concerts (id, group_id, tour_id, venue_id, title, date, doors_open_at, starts_at, official_url)
          VALUES (?, ?, NULL, ?, 'Race Live', '2027-01-20', '17:30', '18:30', NULL)`)
          .run(raceConcertId, groupId, raceVenueId);
        const input = inputFor({
          concertId: raceConcertId,
          status,
          quantity,
          resultAnnouncedAt: hasResultDeadline ? "2027-01-05T12:00:00+09:00" : null,
        });
        const originalBatch = db.batch.bind(db);
        let intercepted = false;
        let batchSql: string[] = [];
        db.batch = async <T,>(statements: GroupStatement[]) => {
          batchSql = statements.map((statement) => (statement as { sql?: string }).sql ?? "");
          if (!intercepted) {
            intercepted = true;
            sqlite.prepare("DELETE FROM catalog_concerts WHERE id = ?").run(raceConcertId);
          }
          return originalBatch<T>(statements);
        };
        let response: Awaited<ReturnType<typeof api>>;
        try {
          response = await api("createTicketApplication", { as: applicant, input });
        } finally {
          db.batch = originalBatch;
        }

        expect(response.status).toBe(404);
        expect(response.status).not.toBe(500);
        expect(response.body).toMatchObject({ code: "not_found" });
        expect(JSON.stringify(response.body)).not.toContain("CHECK constraint");
        expect(JSON.stringify(response.body)).not.toContain("FOREIGN KEY");
        expect(batchSql.some((sql) => sql.includes("INSERT INTO write_guards") && sql.includes("FROM catalog_concerts") &&
          sql.includes("group_id"))).toBe(true);
        expect(count("ticket_ticket_applications", `id = '${input.id}'`)).toBe(0);
        expect(count("notification_reminders", `dedupe_key LIKE 'ticket:${input.id}:%'`)).toBe(0);
      },
    ), { numRuns: 20 });
  });

  it("maps a foreign-key rejection after concert deletion to not_found without the database message", async () => {
    const input = inputFor();
    const originalBatch = db.batch.bind(db);
    db.batch = async <T,>(_statements: GroupStatement[]): Promise<{ results: T[] }[]> => {
      sqlite.prepare("DELETE FROM catalog_concerts WHERE id = ?").run(concertId);
      throw new Error("FOREIGN KEY constraint failed");
    };
    let response: Awaited<ReturnType<typeof api>>;
    try {
      response = await api("createTicketApplication", { as: "b", input });
    } finally {
      db.batch = originalBatch;
    }

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: "not_found" });
    expect(JSON.stringify(response.body)).not.toContain("FOREIGN KEY");
    expect(count("ticket_ticket_applications", `id = '${input.id}'`)).toBe(0);
    expect(count("notification_reminders", `dedupe_key LIKE 'ticket:${input.id}:%'`)).toBe(0);
  });
});

describe("N03 reminder alignment in the same D1 batch", () => {
  it("aligns create, edit, status changes and delete without mixing old deadlines into detail", async () => {
    const { input, response } = await create();
    expect(response.status).toBe(201);
    const [resultReminder] = activeReminders(input.id);
    expect(resultReminder).toMatchObject({ dedupeKey: `ticket:${input.id}:result`, status: "scheduled" });

    await patch(input.id, { saleName: "名前だけ変更" });
    const [unchanged] = activeReminders(input.id);
    expect(unchanged).toMatchObject({
      id: resultReminder.id, sendAt: resultReminder.sendAt, title: resultReminder.title, body: resultReminder.body,
      status: "scheduled",
    });

    const newResult = Date.UTC(2027, 0, 6, 3);
    const edited = await patch(input.id, { resultAnnouncedAt: new Date(newResult).toISOString() });
    expect(edited.status).toBe(200);
    const [moved] = activeReminders(input.id);
    expect(moved).toMatchObject({ id: resultReminder.id, dedupeKey: `ticket:${input.id}:result`, sendAt: newResult });

    const won = await api("changeTicketApplicationStatus", { as: "b", resourceId: input.id, method: "PUT", input: { status: "won" } });
    expect(won.status).toBe(200);
    expect(activeReminders(input.id)).toHaveLength(0);

    const paymentDeadline = Date.UTC(2027, 0, 10, 12);
    await patch(input.id, { paymentDeadline: new Date(paymentDeadline).toISOString(), pickupStartsAt: "2027-01-16T10:00:00+09:00" });
    const paymentRows = activeReminders(input.id);
    expect(paymentRows.map((row) => row.dedupeKey)).toEqual([
      `ticket:${input.id}:payment:3h`, `ticket:${input.id}:payment:eve`,
    ]);
    expect(paymentRows.every((row) => row.status === "scheduled")).toBe(true);

    const paid = await api("changeTicketApplicationStatus", { as: "b", resourceId: input.id, method: "PUT", input: { status: "paid" } });
    expect(paid.status).toBe(200);
    expect(activeReminders(input.id).map((row) => row.dedupeKey)).toEqual([`ticket:${input.id}:pickup`]);
    for (const paymentRow of paymentRows) {
      expect(sqlite.prepare("SELECT dedupe_key AS key, status FROM notification_reminders WHERE id = ?").get(paymentRow.id))
        .toMatchObject({ key: `history:${paymentRow.id}`, status: "canceled" });
    }

    for (const target of ["picked_up"] as const) {
      const changed = await api("changeTicketApplicationStatus", { as: "b", resourceId: input.id, method: "PUT", input: { status: target } });
      expect(changed.status).toBe(200);
      expect(activeReminders(input.id)).toHaveLength(0);
    }
    const detail = await api("ticketApplication", { as: "b", resourceId: input.id });
    expect((detail.body as { reminders: unknown[] }).reminders).toEqual([]);
    const deleted = await api("deleteTicketApplication", { as: "b", resourceId: input.id, method: "DELETE", input: {} });
    expect(deleted.status).toBe(204);
    expect(activeReminders(input.id)).toHaveLength(0);
  });

  it("creates reminders when deadlines are added and cancels them when deadlines are removed", async () => {
    const { input, response } = await create({ resultAnnouncedAt: null });
    expect(response.status).toBe(201);
    expect(activeReminders(input.id)).toHaveLength(0);

    const added = await patch(input.id, { resultAnnouncedAt: "2027-01-05T12:00:00+09:00" });
    expect(added.status).toBe(200);
    expect(activeReminders(input.id).map((row) => row.dedupeKey)).toEqual([`ticket:${input.id}:result`]);

    const removed = await patch(input.id, { resultAnnouncedAt: null });
    expect(removed.status).toBe(200);
    expect(activeReminders(input.id)).toHaveLength(0);
    const history = sqlite.prepare("SELECT dedupe_key AS key, status FROM notification_reminders WHERE dedupe_key LIKE ?")
      .all(`history:%`) as { key: string; status: string }[];
    expect(history).toHaveLength(1);
    expect(history[0].status).toBe("canceled");
  });

  it("updates a same-time previous-evening reminder when the payment deadline changes", async () => {
    const { input } = await create({
      status: "won", resultAnnouncedAt: null, paymentDeadline: "2027-01-10T21:00:00+09:00",
    });
    const before = activeReminders(input.id);
    const eveBefore = before.find((row) => row.dedupeKey.endsWith(":payment:eve"));
    expect(eveBefore?.title).toBe("入金期限は1/10 21:00です");

    const edited = await patch(input.id, { paymentDeadline: "2027-01-10T12:00:00+09:00" });
    expect(edited.status).toBe(200);
    const after = activeReminders(input.id);
    const eveAfter = after.find((row) => row.dedupeKey.endsWith(":payment:eve"));
    expect(eveAfter).toMatchObject({ id: eveBefore?.id, sendAt: eveBefore?.sendAt, title: "入金期限は1/10 12:00です" });
  });

  it("does not rewrite or recreate a sent reminder when only the sale name changes", async () => {
    const { input } = await create();
    const [sentRow] = activeReminders(input.id);
    sqlite.prepare("UPDATE notification_reminders SET status = 'sent', sent_at = ? WHERE id = ?").run(now, sentRow.id);
    const edited = await patch(input.id, { saleName: "名前だけ変更" });
    expect(edited.status).toBe(200);
    expect(activeReminders(input.id)).toMatchObject([{
      id: sentRow.id, dedupeKey: sentRow.dedupeKey, sendAt: sentRow.sendAt, title: sentRow.title, body: sentRow.body,
      status: "sent", sentAt: now,
    }]);
    expect(count("notification_reminders", `dedupe_key LIKE 'ticket:${input.id}:%'`)).toBe(1);
  });

  it("rejects a stale same-millisecond write without changing the application or reminders", async () => {
    const { input } = await create();
    const [before] = activeReminders(input.id);
    const [first, second] = await Promise.all([
      api("updateTicketApplication", {
        as: "b", resourceId: input.id, method: "PATCH", input: { saleName: "one", updatedAt: new Date(start).toISOString() },
      }),
      api("updateTicketApplication", {
        as: "b", resourceId: input.id, method: "PATCH", input: { saleName: "two", updatedAt: new Date(start).toISOString() },
      }),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    const stored = sqlite.prepare("SELECT sale_name AS saleName, updated_at AS updatedAt FROM ticket_ticket_applications WHERE id = ?")
      .get(input.id) as { saleName: string; updatedAt: number };
    expect(["one", "two"]).toContain(stored.saleName);
    expect(stored.updatedAt).toBeGreaterThan(start);
    expect(activeReminders(input.id)).toMatchObject([before]);
  });

  it("rejects a delete that races with another write and leaves one consistent outcome", async () => {
    const { input } = await create();
    const [updated, deleted] = await Promise.all([
      api("updateTicketApplication", {
        as: "b", resourceId: input.id, method: "PATCH", input: { saleName: "同時に直す", updatedAt: new Date(start).toISOString() },
      }),
      api("deleteTicketApplication", { as: "b", resourceId: input.id, method: "DELETE", input: {} }),
    ]);
    expect([updated.status, deleted.status].filter((status) => status === 409)).toHaveLength(1);
    expect([updated.status, deleted.status].filter((status) => status === 200 || status === 204)).toHaveLength(1);
    if (deleted.status === 204) {
      expect(count("ticket_ticket_applications", `id = '${input.id}'`)).toBe(0);
      expect(activeReminders(input.id)).toHaveLength(0);
    } else {
      expect(count("ticket_ticket_applications", `id = '${input.id}'`)).toBe(1);
      const stored = sqlite.prepare("SELECT sale_name AS saleName FROM ticket_ticket_applications WHERE id = ?")
        .get(input.id) as { saleName: string };
      expect(stored.saleName).toBe(updated.status === 200 ? "同時に直す" : "FC先行");
    }
  });

  it("updates and cancels a held row without making it scheduled", async () => {
    const resultAt = Date.UTC(2027, 0, 5, 3);
    const { input } = await create({ resultAnnouncedAt: new Date(resultAt).toISOString() });
    const [row] = activeReminders(input.id);
    sqlite.prepare("UPDATE notification_reminders SET status = 'held' WHERE id = ?").run(row.id);

    const changed = await patch(input.id, { resultAnnouncedAt: new Date(resultAt + hour).toISOString() });
    expect(changed.status).toBe(200);
    expect(activeReminders(input.id)).toMatchObject([{
      id: row.id, dedupeKey: row.dedupeKey, sendAt: resultAt + hour, status: "held",
    }]);

    const canceled = await api("changeTicketApplicationStatus", {
      as: "b", resourceId: input.id, method: "PUT", input: { status: "lost" },
    });
    expect(canceled.status).toBe(200);
    expect(activeReminders(input.id)).toHaveLength(0);
    expect(sqlite.prepare("SELECT dedupe_key AS key, status FROM notification_reminders WHERE id = ?").get(row.id))
      .toMatchObject({ key: `history:${row.id}`, status: "canceled" });
  });

  it("returns reminder_conflict without changing the application or reminders when a deadline change finds a sending row", async () => {
    const deadline = Date.UTC(2027, 0, 10, 12);
    const { input } = await create({
      status: "won", resultAnnouncedAt: null, paymentDeadline: new Date(deadline).toISOString(),
    });
    const [claimed] = activeReminders(input.id);
    sqlite.prepare("UPDATE notification_reminders SET status = 'sending', claimed_at = ? WHERE id = ?").run(now, claimed.id);
    const sendingRows = activeReminders(input.id);
    const response = await patch(input.id, { paymentDeadline: new Date(deadline + hour).toISOString() });
    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({ code: "reminder_conflict" });
    const application = sqlite.prepare("SELECT payment_deadline AS paymentDeadline FROM ticket_ticket_applications WHERE id = ?")
      .get(input.id) as { paymentDeadline: number };
    expect(application.paymentDeadline).toBe(deadline);
    expect(activeReminders(input.id)).toEqual(sendingRows);
  });

  it("allows a sale-name-only edit during sending but rejects a status change that finds a sending row", async () => {
    const deadline = Date.UTC(2027, 0, 10, 12);
    const { input } = await create({
      status: "won", resultAnnouncedAt: null, paymentDeadline: new Date(deadline).toISOString(),
      pickupStartsAt: "2027-01-16T10:00:00+09:00",
    });
    const [claimed] = activeReminders(input.id);
    sqlite.prepare("UPDATE notification_reminders SET status = 'sending', claimed_at = ? WHERE id = ?").run(now, claimed.id);
    const edited = await patch(input.id, { saleName: "名前だけ変更" });
    expect(edited.status).toBe(200);
    expect(sqlite.prepare("SELECT dedupe_key AS dedupeKey, status FROM notification_reminders WHERE id = ?").get(claimed.id))
      .toMatchObject({ dedupeKey: claimed.dedupeKey, status: "sending" });
    const beforeStatusChange = activeReminders(input.id);

    const response = await api("changeTicketApplicationStatus", {
      as: "b", resourceId: input.id, method: "PUT", input: { status: "paid" },
    });
    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({ code: "reminder_conflict" });
    expect(sqlite.prepare("SELECT status FROM ticket_ticket_applications WHERE id = ?").get(input.id))
      .toMatchObject({ status: "won" });
    expect(activeReminders(input.id)).toEqual(beforeStatusChange);
  });

  it("returns reminder_conflict without deleting the application or changing reminders when delete finds a sending row", async () => {
    const deadline = Date.UTC(2027, 0, 10, 12);
    const { input } = await create({
      status: "won", resultAnnouncedAt: null, paymentDeadline: new Date(deadline).toISOString(),
    });
    const [claimed] = activeReminders(input.id);
    sqlite.prepare("UPDATE notification_reminders SET status = 'sending', claimed_at = ? WHERE id = ?").run(now, claimed.id);
    const before = activeReminders(input.id);
    const response = await api("deleteTicketApplication", {
      as: "b", resourceId: input.id, method: "DELETE", input: {},
    });
    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({ code: "reminder_conflict" });
    expect(count("ticket_ticket_applications", `id = '${input.id}'`)).toBe(1);
    expect(sqlite.prepare("SELECT status, payment_deadline AS paymentDeadline FROM ticket_ticket_applications WHERE id = ?").get(input.id))
      .toMatchObject({ status: "won", paymentDeadline: deadline });
    expect(activeReminders(input.id)).toEqual(before);
  });

  it("returns reminder_conflict and rolls back both writes when a time change races with claiming", async () => {
    const deadline = Date.UTC(2027, 0, 10, 12);
    const { input } = await create({
      status: "won", resultAnnouncedAt: null, paymentDeadline: new Date(deadline).toISOString(),
    });
    const [claimed] = activeReminders(input.id);
    const originalBatch = db.batch.bind(db);
    db.batch = async <T,>(statements: GroupStatement[]) => {
      sqlite.prepare("UPDATE notification_reminders SET status = 'sending', claimed_at = ? WHERE id = ?").run(now, claimed.id);
      return originalBatch<T>(statements);
    };
    const response = await patch(input.id, { paymentDeadline: new Date(deadline + hour).toISOString() });
    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({ code: "reminder_conflict" });
    const application = sqlite.prepare("SELECT payment_deadline AS paymentDeadline FROM ticket_ticket_applications WHERE id = ?")
      .get(input.id) as { paymentDeadline: number };
    expect(application.paymentDeadline).toBe(deadline);
    const reminder = sqlite.prepare("SELECT send_at AS sendAt, status FROM notification_reminders WHERE id = ?")
      .get(claimed.id) as { sendAt: number; status: string };
    expect(reminder).toMatchObject({ sendAt: claimed.sendAt, status: "sending" });
  });

  it("returns reminder_conflict and rolls back both writes when canceling races with claiming", async () => {
    const deadline = Date.UTC(2027, 0, 10, 12);
    const { input } = await create({
      status: "won", resultAnnouncedAt: null, paymentDeadline: new Date(deadline).toISOString(),
    });
    const [claimed] = activeReminders(input.id);
    const originalBatch = db.batch.bind(db);
    db.batch = async <T,>(statements: GroupStatement[]) => {
      sqlite.prepare("UPDATE notification_reminders SET status = 'sending', claimed_at = ? WHERE id = ?").run(now, claimed.id);
      return originalBatch<T>(statements);
    };
    const response = await api("changeTicketApplicationStatus", {
      as: "b", resourceId: input.id, method: "PUT", input: { status: "paid" },
    });
    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({ code: "reminder_conflict" });
    const application = sqlite.prepare("SELECT status FROM ticket_ticket_applications WHERE id = ?")
      .get(input.id) as { status: string };
    expect(application.status).toBe("won");
    const reminder = sqlite.prepare("SELECT dedupe_key AS dedupeKey, status FROM notification_reminders WHERE id = ?")
      .get(claimed.id) as { dedupeKey: string; status: string };
    expect(reminder).toMatchObject({ dedupeKey: claimed.dedupeKey, status: "sending" });
  });

  it("moves finished rows to history instead of blocking a changed deadline", async () => {
    const deadline = Date.UTC(2027, 0, 10, 12);
    const { input } = await create({
      status: "won", resultAnnouncedAt: null, paymentDeadline: new Date(deadline).toISOString(),
    });
    const [row] = activeReminders(input.id);
    sqlite.prepare("UPDATE notification_reminders SET status = 'sent', sent_at = ? WHERE id = ?").run(now, row.id);
    const changed = await patch(input.id, { paymentDeadline: new Date(deadline + hour).toISOString() });
    expect(changed.status).toBe(200);
    const history = sqlite.prepare("SELECT dedupe_key AS key, status, sent_at AS sentAt FROM notification_reminders WHERE id = ?")
      .get(row.id) as { key: string; status: string; sentAt: number };
    expect(history).toMatchObject({ key: `history:${row.id}`, status: "sent", sentAt: now });
    const active = activeReminders(input.id);
    expect(active).toHaveLength(2);
    expect(active.map((item) => item.id)).not.toContain(row.id);
  });
});

describe("N02 ticket status state machine properties", () => {
  it("allows only documented transitions and preserves state otherwise", async () => {
    const statusArbitrary = fc.constantFrom(...ticketStatuses);
    await fc.assert(fc.asyncProperty(
      statusArbitrary,
      fc.array(statusArbitrary, { maxLength: 5 }),
      async (initial, actions) => {
        const applicationId = id();
        sqlite.prepare(`INSERT INTO ticket_ticket_applications
          (id, group_id, concert_id, applicant_user_id, sale_name, quantity, pickup_method, status,
            result_announced_at, payment_deadline, pickup_starts_at, seat_or_entry_number, created_at, updated_at)
          VALUES (?, ?, ?, ?, NULL, 1, 'convenience', ?, NULL, NULL, NULL, NULL, ?, ?)`)
          .run(applicationId, groupId, concertId, users.b.user, initial, now, now);
        let current: TicketStatus = initial;
        for (const target of actions) {
          const response = await api("changeTicketApplicationStatus", {
            as: "b", resourceId: applicationId, method: "PUT", input: { status: target },
          });
          if (canTransitionTicketStatus(current, target)) {
            expect(response.status).toBe(200);
            current = target;
          } else {
            expect(response.status).toBe(409);
            expect(response.body).toMatchObject({ code: "invalid_transition" });
          }
          const stored = sqlite.prepare("SELECT status FROM ticket_ticket_applications WHERE id = ?")
            .get(applicationId) as { status: TicketStatus };
          expect(stored.status).toBe(current);
        }
      },
    ), { numRuns: 50 });
  });

  it("does not store expired and still allows won to become paid after the deadline", async () => {
    const deadline = start + hour;
    const { input, response } = await create({
      status: "won", resultAnnouncedAt: null, paymentDeadline: new Date(deadline).toISOString(),
    });
    expect(response.status).toBe(201);
    vi.mocked(Date.now).mockReturnValue(deadline + 1);
    const detail = await api("ticketApplication", { as: "b", resourceId: input.id });
    expect(detail.body).toMatchObject({ status: "won", displayStatus: "expired" });
    const paid = await api("changeTicketApplicationStatus", { as: "b", resourceId: input.id, method: "PUT", input: { status: "paid" } });
    expect(paid.status).toBe(200);
    expect(paid.body).toMatchObject({ status: "paid", displayStatus: "paid" });
  });
});
