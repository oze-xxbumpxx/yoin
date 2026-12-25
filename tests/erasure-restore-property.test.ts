import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { replayErasureAfterRollback } from "../src/erasure-restore.ts";
import type { ErasureJobId } from "../src/erasure-types.ts";
import {
  disbandErasureJobId,
  leaveErasureJobId,
  withdrawErasureJobId,
} from "../src/erasure-types.ts";
import {
  createAttendanceFixture,
  insertGroup,
  insertMember,
  sqliteDatabase,
  start,
} from "./contexts/attendance/write-test-utils.ts";
import type { UserKey } from "./contexts/attendance/write-test-utils.ts";

const sendLogMigrations = join("db", "migrations", "send-log");
const userKeys: UserKey[] = ["a", "b", "c", "d"];

const generatedArbitrary = fc.array(fc.record({
  kind: fc.constantFrom("disband", "leave", "withdraw"),
  user: fc.constantFrom(...userKeys),
}), { minLength: 0, maxLength: 4 });

function applySendLogMigrations(sqlite: DatabaseSync) {
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync(sendLogMigrations).filter((name) => name.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(join(sendLogMigrations, file), "utf8"));
  }
}

function snapshot(sqlite: DatabaseSync) {
  const read = (sql: string) => sqlite.prepare(sql).all() as Record<string, unknown>[];
  return JSON.stringify({
    jobs: read("SELECT * FROM groups_erasure_jobs ORDER BY id"),
    groups: read("SELECT * FROM groups_groups ORDER BY id"),
    members: read("SELECT * FROM groups_members ORDER BY group_id, user_id"),
    inviteLinks: read("SELECT * FROM groups_invite_links ORDER BY id"),
    recoveryLinks: read("SELECT * FROM groups_recovery_links ORDER BY id"),
    users: read("SELECT * FROM groups_users ORDER BY id"),
    sessions: read("SELECT * FROM auth_session ORDER BY id"),
  });
}

describe("erasure restore properties", () => {
  it("GP-07: 復元の再現を重ねてもジョブ、状態、キュー送信が増えない", async () => {
    await fc.assert(fc.asyncProperty(generatedArbitrary, async (generated) => {
      const main = createAttendanceFixture();
      const sendSqlite = new DatabaseSync(":memory:");
      applySendLogMigrations(sendSqlite);
      const sent: ErasureJobId[] = [];
      try {
        const replay = (input: { pausedAt: number }) => replayErasureAfterRollback({
          db: main.db,
          sendLogDb: sqliteDatabase(sendSqlite),
          queue: { async send(message) { sent.push(message.jobId); } },
          now: () => start + 20_000,
          pausedAt: input.pausedAt,
        });
        for (const [index, event] of generated.entries()) {
          const groupId = main.id();
          const ownerKey = userKeys[index % userKeys.length];
          insertGroup(main.sqlite, {
            id: groupId,
            name: `Generated ${index}`,
            ownerUserId: main.users[ownerKey].user,
            createdAt: start,
          });
          for (const [userIndex, userKey] of userKeys.entries()) {
            insertMember(main.sqlite, {
              groupId,
              userId: main.users[userKey].user,
              joinedAt: start + index * 100 + userIndex,
            });
          }
          main.sqlite.prepare(`INSERT INTO groups_invite_links
            (id, group_id, created_by, token_hash, expires_at, max_uses, used_count, revoked_at)
            VALUES (?, ?, ?, ?, ?, 3, 0, NULL)`)
            .run(`generated-invite-${index}`, groupId, main.users[ownerKey].user,
              `generated-invite-hash-${index}`, start + 100_000);
          const targetUserId = main.users[event.user].user;
          const targetJoinedAt = start + index * 100 + userKeys.indexOf(event.user);
          const acceptedAt = start + 1_000 + index;
          const jobId = event.kind === "disband"
            ? disbandErasureJobId(groupId)
            : event.kind === "leave"
              ? leaveErasureJobId(groupId, targetUserId)
              : withdrawErasureJobId(targetUserId);
          sendSqlite.prepare(`INSERT INTO erasure_log (job_id, accepted_at, group_id, user_id, joined_at)
            VALUES (?, ?, ?, ?, ?)`)
            .run(jobId, acceptedAt,
              event.kind === "withdraw" ? null : groupId,
              event.kind === "disband" ? null : targetUserId,
              event.kind === "leave" ? targetJoinedAt : null);
        }

        const pausedAt = start + 5_000;
        await replay({ pausedAt });
        const afterFirst = snapshot(main.sqlite);
        const jobsAfterFirst = main.sqlite.prepare("SELECT count(*) AS count FROM groups_erasure_jobs").get()?.count;
        const sentAfterFirst = sent.length;

        const second = await replay({ pausedAt });
        expect(snapshot(main.sqlite)).toBe(afterFirst);
        expect(main.sqlite.prepare("SELECT count(*) AS count FROM groups_erasure_jobs").get()?.count).toBe(jobsAfterFirst);
        expect(sent).toHaveLength(sentAfterFirst);
        expect(second.recreated).toBe(0);
        expect(second.queued).toBe(0);
      } finally {
        main.close();
        sendSqlite.close();
      }
    }), { numRuns: 12 });
  });
});
