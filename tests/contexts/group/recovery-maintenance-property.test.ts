import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { groupRecovery } from "../../../src/contexts/group/index.ts";
import type { GroupDatabase, GroupStatement } from "../../../src/contexts/group/index.ts";

const migrations = "db/migrations";
const start = Date.UTC(2027, 0, 1);

function database(sqlite: DatabaseSync): GroupDatabase {
  class Statement implements GroupStatement {
    constructor(readonly sql: string, readonly values: (string | number | null)[] = []) {}
    bind(...values: (string | number | null)[]): Statement { return new Statement(this.sql, values); }
    async first<T>(): Promise<T | null> {
      return (sqlite.prepare(this.sql).get(...this.values) as T | undefined) ?? null;
    }
    async all<T>(): Promise<{ results: T[] }> { return this.execute<T>(); }
    execute<T>(): { results: T[] } {
      return { results: sqlite.prepare(this.sql).all(...this.values) as T[] };
    }
  }
  return {
    prepare: (sql) => new Statement(sql),
    async batch<T>(statements: GroupStatement[]) {
      sqlite.exec("BEGIN");
      try {
        const results = statements.map((statement) => (statement as Statement).execute<T>());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

function applyMigrations(sqlite: DatabaseSync, directory: string) {
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync(directory).filter((name) => name.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(join(directory, file), "utf8"));
  }
}

function fixture() {
  const sqlite = new DatabaseSync(":memory:");
  applyMigrations(sqlite, migrations);
  const sendSqlite = new DatabaseSync(":memory:");
  applyMigrations(sendSqlite, join(migrations, "send-log"));
  sqlite.prepare("INSERT INTO groups_users (id, auth_user_id, display_name, status, created_at) VALUES ('owner-user', 'auth-owner', 'Owner', 'active', 0)").run();
  sqlite.prepare("INSERT INTO groups_users (id, auth_user_id, display_name, status, created_at) VALUES ('member-user', 'auth-member', 'Member', 'active', 0)").run();
  sqlite.prepare("INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at) VALUES ('group', 'Group', 'owner-user', 'shared', 'active', 0)").run();
  sqlite.prepare("INSERT INTO groups_members (group_id, user_id, joined_at, status) VALUES ('group', 'owner-user', 0, 'active')").run();
  sqlite.prepare("INSERT INTO groups_members (group_id, user_id, joined_at, status) VALUES ('group', 'member-user', 0, 'active')").run();
  return {
    sqlite,
    sendSqlite,
    recovery: groupRecovery({
      db: database(sqlite), sendLogDb: database(sendSqlite),
      secrets: { auth: "fixture-auth", recovery: "fixture-recovery" }, now: () => start,
    }),
  };
}

function snapshot(sqlite: DatabaseSync, sendSqlite: DatabaseSync) {
  const read = (target: DatabaseSync, table: string) => target.prepare(`SELECT * FROM ${table} ORDER BY 1`).all();
  return JSON.stringify({
    links: read(sqlite, "groups_recovery_links"),
    attempts: read(sqlite, "groups_setup_state"),
    revocations: read(sendSqlite, "revocations"),
  });
}

describe("N09 revocation maintenance properties", () => {
  it("never revives terminal records and is idempotent for generated pending rounds", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await fc.assert(fc.asyncProperty(
        fc.array(fc.constantFrom("complete", "abort", "stuck"), { minLength: 0, maxLength: 8 }),
        async (branches) => {
          const { sqlite, sendSqlite, recovery } = fixture();
          try {
            const expected = new Map<string, string>();
            branches.forEach((branch, index) => {
              const recoveryId = `recovery-${index}`;
              expected.set(recoveryId, branch === "complete" ? "completed" : branch === "abort" ? "aborted" : "pending");
              sendSqlite.prepare(`INSERT INTO revocations (id, auth_user_id, kept_passkey_id, session_id, recovery_link_id, status, created_at)
                VALUES (?, ?, ?, ?, ?, 'pending', ?)`)
                .run(recoveryId, `auth-member-${index}`, `missing-passkey-${index}`, `missing-session-${index}`, branch === "abort" ? null : `link-${index}`, start - 1);
              if (branch !== "abort") {
                const attempts = branch === "stuck" ? JSON.stringify({
                  [recoveryId]: { ticket_issued_at: start - 1, passkey_id: `missing-passkey-${index}`, session_id: `missing-session-${index}` },
                }) : "{}";
                sqlite.prepare(`INSERT INTO groups_recovery_links
                  (id, user_id, group_id, created_by, token_hash, expires_at, used_at, recovery_attempts, completed_recovery_id, created_at)
                  VALUES (?, 'member-user', 'group', 'owner-user', ?, ?, ?, ?, ?, 0)`)
                  .run(`link-${index}`, `hash-${index}`, start + 60_000, branch === "complete" ? start : null,
                    attempts, branch === "complete" ? recoveryId : null);
              }
            });

            await recovery.runMaintenance({ cleanup: false });
            for (const [recoveryId, status] of expected) {
              expect(sendSqlite.prepare("SELECT status FROM revocations WHERE id = ?").get(recoveryId)?.status).toBe(status);
            }
            const first = snapshot(sqlite, sendSqlite);
            await recovery.runMaintenance({ cleanup: false });
            expect(snapshot(sqlite, sendSqlite)).toBe(first);
            expect(sendSqlite.prepare("SELECT COUNT(*) AS count FROM revocations").get()?.count).toBe(branches.length);
            for (const row of sendSqlite.prepare("SELECT status FROM revocations").all() as { status: string }[]) {
              expect(["pending", "completed", "aborted"]).toContain(row.status);
            }
          } finally {
            sqlite.close();
            sendSqlite.close();
          }
        },
      ), { numRuns: 20 });
    } finally {
      error.mockRestore();
    }
  });
});
