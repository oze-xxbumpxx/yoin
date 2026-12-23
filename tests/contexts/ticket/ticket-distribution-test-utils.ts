import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, vi } from "vitest";
import { groupRequest } from "../../../routes/api/_group.ts";
import { newUuid7 } from "../../../src/contexts/group/index.ts";
import type { GroupDatabase, GroupStatement, RegistrationSession } from "../../../src/contexts/group/index.ts";

const migrations = "db/migrations";
export const start = Date.UTC(2027, 0, 1);
const origin = "https://yoin.test";
export let sqlite: DatabaseSync;
let sendSqlite: DatabaseSync;
export let db: GroupDatabase;
let sendDb: GroupDatabase;
export let now: number;
let idClock: number;

function database(sqliteDatabase: DatabaseSync): GroupDatabase {
  class Statement implements GroupStatement {
    constructor(readonly sql: string, readonly values: (string | number | null)[] = []) {}
    bind(...values: (string | number | null)[]): Statement { return new Statement(this.sql, values); }
    assertD1BindLimit() {
      if (this.values.length > 100) throw new Error(`D1 bind limit exceeded: ${this.values.length}`);
    }
    async first<T>(): Promise<T | null> {
      this.assertD1BindLimit();
      return (sqliteDatabase.prepare(this.sql).get(...this.values) as T | undefined) ?? null;
    }
    async all<T>(): Promise<{ results: T[] }> { return this.execute<T>(); }
    execute<T>(): { results: T[] } {
      this.assertD1BindLimit();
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

export function id() {
  idClock += 1;
  return newUuid7(start + idClock);
}

function session(name: "a" | "b" | "c"): RegistrationSession {
  return { authSessionId: `session-${name}`, authUserId: `auth-${name}`, registrationTicketId: null, recoveryId: null };
}

export const users = {
  a: { auth: "auth-a", user: "", name: "Aya" },
  b: { auth: "auth-b", user: "", name: "Ben" },
  c: { auth: "auth-c", user: "", name: "Coco" },
};
export let groupId: string;
export let otherGroupId: string;
export let concertId: string;
export let otherConcertId: string;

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

export function setupTicketDistributionFixtures() {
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
}

export async function api(operation: Parameters<typeof groupRequest>[0], options: {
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

export function count(table: string, where = "1") {
  return Number(sqlite.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${where}`).get()?.n);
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

export async function create(overrides: Record<string, unknown> = {}, as: "a" | "b" = "b") {
  const input = inputFor(overrides);
  const response = await api("createTicketApplication", { as, input });
  return { input, response };
}

export async function patch(resourceId: string, input: Record<string, unknown>, as: "a" | "b" = "b") {
  const detail = await api("ticketApplication", { as, resourceId });
  if (detail.status !== 200) throw new Error(`failed to read application before patch: ${detail.status}`);
  const updatedAt = (detail.body as { updatedAt: string }).updatedAt;
  return api("updateTicketApplication", {
    as, resourceId, method: "PATCH", input: { ...input, updatedAt },
  });
}

export type DistributionInputItem = { seq: number; userId: string | null; guestName: string | null; distributed: boolean };
export type DistributionResponseItem = DistributionInputItem & { displayName: string | null; distributedAt: string | null };

export function distributionInputItem(seq: number, overrides: Partial<DistributionInputItem> = {}): DistributionInputItem {
  return { seq, userId: null, guestName: null, distributed: false, ...overrides };
}

export function allDistributionItems(quantity: number, overrides: Partial<DistributionInputItem> = {}): DistributionInputItem[] {
  return Array.from({ length: quantity }, (_, index) => distributionInputItem(index + 1, overrides));
}

export async function createSmartApplication(overrides: Record<string, unknown> = {}, as: "a" | "b" = "b") {
  const { input, response } = await create({
    pickupMethod: "smart", status: "won", quantity: 3, resultAnnouncedAt: null, paymentDeadline: null, pickupStartsAt: null,
    ...overrides,
  }, as);
  expect(response.status).toBe(201);
  return input.id;
}

export async function putDistributions(applicationId: string, items: DistributionInputItem[], options: {
  as?: "a" | "b" | "c" | null; id?: string; updatedAt?: string;
} = {}) {
  let updatedAt = options.updatedAt;
  if (updatedAt === undefined) {
    const detail = await api("ticketApplication", { as: options.as ?? "b", id: options.id, resourceId: applicationId });
    if (detail.status !== 200) throw new Error(`failed to read application before distributions: ${detail.status}`);
    updatedAt = (detail.body as { updatedAt: string }).updatedAt;
  }
  return api("saveTicketDistributions", {
    as: options.as ?? "b", id: options.id, resourceId: applicationId, method: "PUT", input: { updatedAt, items },
  });
}

export function distributionRows(applicationId: string) {
  return sqlite.prepare(`SELECT seq, user_id AS userId, guest_name AS guestName, distributed_at AS distributedAt
    FROM ticket_distributions WHERE ticket_application_id = ? ORDER BY seq`).all(applicationId) as {
      seq: number; userId: string | null; guestName: string | null; distributedAt: number | null;
    }[];
}

export function applicationVersion(applicationId: string) {
  return Number(sqlite.prepare("SELECT updated_at AS updatedAt FROM ticket_ticket_applications WHERE id = ?").get(applicationId)?.updatedAt);
}

export function distributionState(applicationId: string) {
  return { rows: distributionRows(applicationId), updatedAt: applicationVersion(applicationId), applications: count("ticket_ticket_applications", `id = '${applicationId}'`) };
}
