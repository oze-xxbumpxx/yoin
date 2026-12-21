import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import runFirstSlice, { cron } from "../../../crons/first-slice.ts";
import { deleteAbandonedAuthUsers } from "../../../src/contexts/group/registration-cleanup.ts";
import type { GroupDatabase, GroupStatement } from "../../../src/contexts/group/index.ts";

const migrations = "db/migrations";
const hour = 60 * 60_000;
const day = 24 * hour;
const start = Date.UTC(2027, 0, 1);
let sqlite: DatabaseSync;
let sendSqlite: DatabaseSync;
let db: GroupDatabase;
let sendDb: GroupDatabase;
let sqlLog: string[];

function database(target: DatabaseSync, shouldFail: (sql: string) => boolean = () => false): GroupDatabase {
  class Statement implements GroupStatement {
    constructor(readonly sql: string, readonly values: (string | number | null)[] = []) {}
    bind(...values: (string | number | null)[]): Statement { return new Statement(this.sql, values); }
    async first<T>(): Promise<T | null> {
      if (shouldFail(this.sql)) throw new Error("d1_query_budget_exceeded");
      return (target.prepare(this.sql).get(...this.values) as T | undefined) ?? null;
    }
    async all<T>(): Promise<{ results: T[] }> { return this.execute<T>(); }
    execute<T>(): { results: T[] } {
      if (shouldFail(this.sql)) throw new Error("d1_query_budget_exceeded");
      return { results: target.prepare(this.sql).all(...this.values) as T[] };
    }
  }
  return {
    prepare: (sql) => {
      sqlLog.push(sql);
      return new Statement(sql);
    },
    async batch<T>(statements: GroupStatement[]) {
      target.exec("BEGIN");
      try {
        const results = statements.map((stmt) => (stmt as Statement).execute<T>());
        target.exec("COMMIT");
        return results;
      } catch (error) {
        target.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

function applyMigrations(target: DatabaseSync, directory: string) {
  target.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync(directory).filter((name) => name.endsWith(".sql")).sort()) {
    target.exec(readFileSync(join(directory, file), "utf8"));
  }
}

const objectlessStorage = {
  async put() {},
  async get() { return null; },
  async delete() {},
  async list() { return { objects: [], truncated: false }; },
};

beforeEach(() => {
  sqlLog = [];
  sqlite = new DatabaseSync(":memory:");
  applyMigrations(sqlite, migrations);
  sendSqlite = new DatabaseSync(":memory:");
  applyMigrations(sendSqlite, join(migrations, "send-log"));
  db = database(sqlite);
  sendDb = database(sendSqlite);
});

afterEach(() => { sqlite.close(); sendSqlite.close(); });

function ids(table: string): string[] {
  return (sqlite.prepare(`SELECT id FROM ${table} ORDER BY id`).all() as { id: string }[]).map((row) => row.id);
}

function insertAuth(id: string, createdAt: number, member: "active" | "withdrawing" | null = null) {
  sqlite.prepare(`INSERT INTO auth_user (id, name, email, emailVerified, createdAt, updatedAt)
    VALUES (?, 'Fixture', ?, 0, ?, ?)`).run(id, `${id}@example.invalid`, createdAt, createdAt);
  sqlite.prepare(`INSERT INTO auth_passkey (id, userId, publicKey, credentialID, counter, deviceType, backedUp)
    VALUES (?, ?, ?, ?, 0, 'singleDevice', 0)`).run(`passkey-${id}`, id, `pk-${id}`, `cred-${id}`);
  sqlite.prepare(`INSERT INTO auth_session (id, userId, token, expiresAt, createdAt, updatedAt)
    VALUES (?, ?, ?, ?, ?, ?)`).run(`session-${id}`, id, `token-${id}`, createdAt + day, createdAt, createdAt);
  sqlite.prepare(`INSERT INTO auth_account (id, accountId, providerId, userId, createdAt, updatedAt)
    VALUES (?, ?, 'credential', ?, ?, ?)`).run(`account-${id}`, `account-${id}`, id, createdAt, createdAt);
  if (member !== null) {
    sqlite.prepare(`INSERT INTO groups_users (id, auth_user_id, display_name, status, created_at)
      VALUES (?, ?, 'Fixture', ?, ?)`).run(`member-${id}`, id, member, createdAt);
  }
}

describe("abandoned registration auth users", () => {
  it("keeps an auth user created less than one hour ago when no groups_users row points at them", async () => {
    insertAuth("young", start - hour + 1);
    expect(await deleteAbandonedAuthUsers(db, () => start)).toBe(0);
    expect(ids("auth_user")).toEqual(["young"]);
    expect(ids("auth_passkey")).toEqual(["passkey-young"]);
    expect(ids("auth_session")).toEqual(["session-young"]);
    expect(ids("auth_account")).toEqual(["account-young"]);
  });

  it("deletes auth users created more than one hour ago only when no groups_users row points at them", async () => {
    insertAuth("young", start - hour + 1);
    insertAuth("old-a", start - hour - 1);
    insertAuth("old-b", start - 2 * hour);
    insertAuth("member", start - 2 * hour, "active");
    expect(await deleteAbandonedAuthUsers(db, () => start)).toBe(2);
    expect(ids("auth_user")).toEqual(["member", "young"]);
    expect(ids("auth_passkey")).toEqual(["passkey-member", "passkey-young"]);
    expect(ids("auth_session")).toEqual(["session-member", "session-young"]);
    expect(ids("auth_account")).toEqual(["account-member", "account-young"]);
    expect(ids("groups_users")).toEqual(["member-member"]);
    expect(await deleteAbandonedAuthUsers(db, () => start)).toBe(0);
    expect(ids("auth_user")).toEqual(["member", "young"]);
  });

  it("keeps auth users that a groups_users row points at, including withdrawing users", async () => {
    insertAuth("active-member", start - 2 * hour, "active");
    insertAuth("withdrawing-member", start - 2 * hour, "withdrawing");
    expect(await deleteAbandonedAuthUsers(db, () => start)).toBe(0);
    expect(ids("auth_user")).toEqual(["active-member", "withdrawing-member"]);
    expect(ids("auth_passkey")).toEqual(["passkey-active-member", "passkey-withdrawing-member"]);
    expect(ids("auth_session")).toEqual(["session-active-member", "session-withdrawing-member"]);
    expect(ids("auth_account")).toEqual(["account-active-member", "account-withdrawing-member"]);
    expect(ids("groups_users")).toEqual(["member-active-member", "member-withdrawing-member"]);
  });

  it("keeps an auth user created exactly one hour ago", async () => {
    insertAuth("exact", start - hour);
    expect(await deleteAbandonedAuthUsers(db, () => start)).toBe(0);
    expect(ids("auth_user")).toEqual(["exact"]);
    expect(ids("auth_passkey")).toEqual(["passkey-exact"]);
  });

  it("does not log names, email addresses, or credential material", async () => {
    const secretName = "DoNotLogName";
    const secretEmail = "do-not-log@example.invalid";
    const secretKey = "DoNotLogPublicKey";
    const secretToken = "DoNotLogSessionToken";
    sqlite.prepare(`INSERT INTO auth_user (id, name, email, emailVerified, createdAt, updatedAt)
      VALUES ('secret-user', ?, ?, 0, ?, ?)`).run(secretName, secretEmail, start - 2 * hour, start - 2 * hour);
    sqlite.prepare(`INSERT INTO auth_passkey (id, userId, publicKey, credentialID, counter, deviceType, backedUp)
      VALUES ('secret-passkey', 'secret-user', ?, 'secret-credential', 0, 'singleDevice', 0)`).run(secretKey);
    sqlite.prepare(`INSERT INTO auth_session (id, userId, token, expiresAt, createdAt, updatedAt)
      VALUES ('secret-session', 'secret-user', ?, ?, ?, ?)`).run(secretToken, start + day, start, start);
    const calls: unknown[][] = [];
    const methods = ["log", "info", "warn", "error", "debug"] as const;
    const spies = methods.map((method) => vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      calls.push(args);
    }));
    try {
      expect(await deleteAbandonedAuthUsers(db, () => start)).toBe(1);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    expect(ids("auth_user")).toEqual([]);
    const logged = JSON.stringify(calls);
    expect(logged).not.toContain(secretName);
    expect(logged).not.toContain(secretEmail);
    expect(logged).not.toContain(secretKey);
    expect(logged).not.toContain(secretToken);
    expect(calls).toEqual([]);
  });

  it("skips hourly cleanup outside the first minute of an hour", async () => {
    expect(cron).toBe("* * * * *");
    const now = Date.now();
    insertAuth("orphan", now - 2 * hour);
    insertAuth("owner", now - 2 * hour, "active");
    insertAuth("subject", now - 2 * hour, "active");
    sqlite.prepare(`INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at)
      VALUES ('group-1', 'Fixture', 'member-owner', 'shared', 'active', ?)`).run(now);
    sqlite.prepare(`INSERT INTO groups_recovery_links
      (id, user_id, group_id, created_by, token_hash, expires_at, recovery_attempts, created_at)
      VALUES ('link-old', 'member-subject', 'group-1', 'member-owner', 'hash-old', ?, '{}', ?)`).run(now - 8 * day, now);
    sqlLog = [];
    const env = {
      DB: db,
      SEND_LOG_DB: sendDb,
      BETTER_AUTH_SECRET: "fixture-auth",
      RECOVERY_TOKEN_SECRET: "fixture-recovery",
      STORAGE: objectlessStorage,
    };
    const hourStart = Math.floor(now / hour) * hour;
    const clock = vi.spyOn(Date, "now").mockReturnValue(hourStart + 60_000);
    try {
      await runFirstSlice(
        {} as Parameters<typeof runFirstSlice>[0],
        env as unknown as Parameters<typeof runFirstSlice>[1],
        {} as Parameters<typeof runFirstSlice>[2],
      );
    } finally {
      clock.mockRestore();
    }
    expect(sqlLog.some((sql) => sql.includes("DELETE FROM groups_recovery_links"))).toBe(false);
    expect(sqlLog.some((sql) => sql.includes("DELETE FROM auth_user"))).toBe(false);
    expect(sqlLog.some((sql) => sql.includes("DELETE FROM send_log"))).toBe(false);
    expect(ids("groups_recovery_links")).toEqual(["link-old"]);
    expect(ids("auth_user")).toEqual(["orphan", "owner", "subject"]);
  });

  it("runs recovery maintenance before deleting abandoned auth users", async () => {
    expect(cron).toBe("* * * * *");
    const now = Date.now();
    insertAuth("orphan", now - 2 * hour);
    insertAuth("young", now - 30 * 60_000);
    insertAuth("subject", now - 2 * hour, "active");
    insertAuth("owner", now - 2 * hour, "active");
    sqlite.prepare(`INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at)
      VALUES ('group-1', 'Fixture', 'member-owner', 'shared', 'active', ?)`).run(now);
    sqlite.prepare(`INSERT INTO groups_recovery_links
      (id, user_id, group_id, created_by, token_hash, expires_at, recovery_attempts, created_at)
      VALUES ('link-old', 'member-subject', 'group-1', 'member-owner', 'hash-old', ?, '{}', ?)`).run(now - 8 * day, now);
    sqlLog = [];
    const env = {
      DB: db,
      SEND_LOG_DB: sendDb,
      BETTER_AUTH_SECRET: "fixture-auth",
      RECOVERY_TOKEN_SECRET: "fixture-recovery",
      STORAGE: objectlessStorage,
    };
    const clock = vi.spyOn(Date, "now").mockReturnValue(Math.floor(now / hour) * hour);
    try {
      await runFirstSlice(
        {} as Parameters<typeof runFirstSlice>[0],
        env as unknown as Parameters<typeof runFirstSlice>[1],
        {} as Parameters<typeof runFirstSlice>[2],
      );
    } finally {
      clock.mockRestore();
    }
    const recoveryDelete = sqlLog.findIndex((sql) => sql.includes("DELETE FROM groups_recovery_links"));
    const authDelete = sqlLog.findIndex((sql) => sql.includes("DELETE FROM auth_user"));
    const imageCleanup = sqlLog.findIndex((sql) => sql.includes("FROM merch_object_deletions"));
    expect(recoveryDelete).toBeGreaterThanOrEqual(0);
    expect(authDelete).toBeGreaterThan(recoveryDelete);
    expect(imageCleanup).toBeGreaterThanOrEqual(0);
    expect(authDelete).toBeLessThan(imageCleanup);
    expect(ids("groups_recovery_links")).toEqual([]);
    expect(ids("auth_user")).toEqual(["owner", "subject", "young"]);
    expect(ids("auth_passkey")).toEqual(["passkey-owner", "passkey-subject", "passkey-young"]);
    expect(ids("groups_users")).toEqual(["member-owner", "member-subject"]);
  });
  it("deletes abandoned auth users before image cleanup can exhaust the invocation query budget", async () => {
    const now = Date.now();
    insertAuth("orphan-before-merch", now - 2 * hour);
    const limitedDb = database(sqlite, (sql) => sql.includes("FROM merch_object_deletions"));
    const env = {
      DB: limitedDb,
      SEND_LOG_DB: sendDb,
      BETTER_AUTH_SECRET: "fixture-auth",
      RECOVERY_TOKEN_SECRET: "fixture-recovery",
      VAPID_PRIVATE_KEY: "broken-vapid-fixture",
      VAPID_PUBLIC_KEY: "",
      VAPID_SUBJECT: "mailto:fixture@example.invalid",
      MAINTENANCE: "0",
      STORAGE: objectlessStorage,
    };
    const clock = vi.spyOn(Date, "now").mockReturnValue(Math.floor(now / hour) * hour);
    try {
      await expect(runFirstSlice(
        {} as Parameters<typeof runFirstSlice>[0],
        env as unknown as Parameters<typeof runFirstSlice>[1],
        {} as Parameters<typeof runFirstSlice>[2],
      )).rejects.toThrow("first_slice_cron_failed");
    } finally {
      clock.mockRestore();
    }
    expect(ids("auth_user")).toEqual([]);
  });

  it("cleans an expired recovery attempt outside the first minute of an hour", async () => {
    const now = Date.now();
    insertAuth("subject", now - 2 * hour, "active");
    insertAuth("owner", now - 2 * hour, "active");
    sqlite.prepare(`INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at)
      VALUES ('group-1', 'Fixture', 'member-owner', 'shared', 'active', ?)`).run(now);
    const ticketIssuedAt = now - 11 * 60_000 - 1;
    sqlite.prepare(`INSERT INTO groups_recovery_links
      (id, user_id, group_id, created_by, token_hash, expires_at, recovery_attempts, created_at)
      VALUES ('link-attempt', 'member-subject', 'group-1', 'member-owner', 'hash-attempt', ?, ?, ?)`)
      .run(now + hour, JSON.stringify({
        "recovery-expired": { ticket_issued_at: ticketIssuedAt, passkey_id: "passkey-subject", session_id: "session-subject" },
      }), now);
    const env = {
      DB: db,
      SEND_LOG_DB: sendDb,
      BETTER_AUTH_SECRET: "fixture-auth",
      RECOVERY_TOKEN_SECRET: "fixture-recovery",
      STORAGE: objectlessStorage,
    };
    const hourStart = Math.floor(now / hour) * hour;
    const clock = vi.spyOn(Date, "now").mockReturnValue(hourStart + 60_000);
    try {
      await runFirstSlice(
        {} as Parameters<typeof runFirstSlice>[0],
        env as unknown as Parameters<typeof runFirstSlice>[1],
        {} as Parameters<typeof runFirstSlice>[2],
      );
    } finally {
      clock.mockRestore();
    }
    expect(sqlite.prepare("SELECT recovery_attempts AS attempts FROM groups_recovery_links WHERE id = 'link-attempt'").get()?.attempts).toBe("{}");
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM auth_passkey WHERE id = 'passkey-subject'").get()?.count).toBe(0);
    expect(sqlite.prepare("SELECT COUNT(*) AS count FROM auth_session WHERE id = 'session-subject'").get()?.count).toBe(0);
  });

  it("continues recovery maintenance and registration cleanup when notification sending fails", async () => {
    const now = Date.now();
    insertAuth("orphan", now - 2 * hour);
    insertAuth("owner", now - 2 * hour, "active");
    insertAuth("subject", now - 2 * hour, "active");
    sqlite.prepare(`INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at)
      VALUES ('group-1', 'Fixture', 'member-owner', 'shared', 'active', ?)`).run(now);
    sqlite.prepare(`INSERT INTO groups_recovery_links
      (id, user_id, group_id, created_by, token_hash, expires_at, recovery_attempts, created_at)
      VALUES ('link-old', 'member-subject', 'group-1', 'member-owner', 'hash-old', ?, '{}', ?)`).run(now - 8 * day, now);
    const cronTime = Math.floor(now / hour) * hour;
    sqlite.prepare(`INSERT INTO notification_reminders
      (id, user_id, dedupe_key, send_at, attempts, retry_at, recover_until, title, body, url, status, claimed_at, sent_at)
      VALUES ('reminder-due', 'member-subject', 'fixture-due', ?, 0, NULL, ?, 'fixture', 'fixture', NULL, 'scheduled', NULL, NULL)`)
      .run(cronTime - 1, cronTime + hour);
    sqlLog = [];
    const env = {
      DB: db,
      SEND_LOG_DB: sendDb,
      BETTER_AUTH_SECRET: "fixture-auth",
      RECOVERY_TOKEN_SECRET: "fixture-recovery",
      VAPID_PRIVATE_KEY: "broken-vapid-fixture",
      VAPID_PUBLIC_KEY: "",
      VAPID_SUBJECT: "mailto:fixture@example.invalid",
      STORAGE: objectlessStorage,
    };
    const errors: unknown[][] = [];
    const errorLog = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => { errors.push(args); });
    const clock = vi.spyOn(Date, "now").mockReturnValue(cronTime);
    try {
      await expect(runFirstSlice(
        {} as Parameters<typeof runFirstSlice>[0],
        env as unknown as Parameters<typeof runFirstSlice>[1],
        {} as Parameters<typeof runFirstSlice>[2],
      )).rejects.toThrow("first_slice_cron_failed");
    } finally {
      clock.mockRestore();
      errorLog.mockRestore();
    }
    expect(errors).toEqual([["notification_send_failed"]]);
    expect(JSON.stringify(errors)).not.toContain("broken-vapid-fixture");
    expect(sqlite.prepare(`SELECT status, claimed_at AS claimedAt FROM notification_reminders WHERE id = 'reminder-due'`).get())
      .toMatchObject({ status: "scheduled", claimedAt: null });
    expect(ids("groups_recovery_links")).toEqual([]);
    expect(ids("auth_user")).toEqual(["owner", "subject"]);
    const recoveryDelete = sqlLog.findIndex((sql) => sql.includes("DELETE FROM groups_recovery_links"));
    const notificationCandidate = sqlLog.findIndex((sql) => sql.includes("FROM notification_reminders"));
    const authDelete = sqlLog.findIndex((sql) => sql.includes("DELETE FROM auth_user"));
    expect(recoveryDelete).toBeGreaterThanOrEqual(0);
    expect(notificationCandidate).toBeGreaterThan(recoveryDelete);
    expect(authDelete).toBeGreaterThan(notificationCandidate);
  });

});
