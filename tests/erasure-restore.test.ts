import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { replayErasureAfterRollback } from "../src/erasure-restore.ts";
import type { ErasureQueueProducer } from "../src/erasure-restore.ts";
import {
  disbandErasureJobId,
  leaveErasureJobId,
  withdrawErasureJobId,
} from "../src/erasure-types.ts";
import type { ErasureJobId } from "../src/erasure-types.ts";
import { merchDraftObjectsPrefix } from "../src/contexts/merch/index.ts";
import {
  createAttendanceFixture,
  insertGroup,
  insertMember,
  sqliteDatabase,
  start,
} from "./contexts/attendance/write-test-utils.ts";
import type { AttendanceFixture } from "./contexts/attendance/write-test-utils.ts";

const sendLogMigrations = join("db", "migrations", "send-log");
const pausedAt = start + 10_000;
const acceptedAt = start + 5_000;
const fixtures: (() => void)[] = [];

function applySendLogMigrations(sqlite: DatabaseSync) {
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync(sendLogMigrations).filter((name) => name.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(join(sendLogMigrations, file), "utf8"));
  }
}

function createFixture({ queueFails = false }: { queueFails?: boolean } = {}) {
  const main = createAttendanceFixture();
  const sendSqlite = new DatabaseSync(":memory:");
  applySendLogMigrations(sendSqlite);
  const sendDb = sqliteDatabase(sendSqlite);
  const sent: ErasureJobId[] = [];
  const queue: ErasureQueueProducer = {
    async send(message) {
      if (queueFails) throw new Error("queue unavailable");
      sent.push(message.jobId);
    },
  };
  const restoredAt = start + 20_000;
  const replay = (input: { pausedAt: number }) => replayErasureAfterRollback({
    db: main.db,
    sendLogDb: sendDb,
    queue,
    now: () => restoredAt,
    pausedAt: input.pausedAt,
  });
  const close = () => {
    main.close();
    sendSqlite.close();
  };
  fixtures.push(close);
  return { main, sendSqlite, replay, sent, restoredAt, close };
}

afterEach(() => {
  while (fixtures.length > 0) fixtures.pop()?.();
});

function insertErasureLog(sendSqlite: DatabaseSync, input: {
  jobId: string;
  acceptedAt?: number;
  groupId?: string | null;
  userId?: string | null;
  joinedAt?: number | null;
}) {
  sendSqlite.prepare(`INSERT INTO erasure_log (job_id, accepted_at, group_id, user_id, joined_at)
    VALUES (?, ?, ?, ?, ?)`)
    .run(input.jobId, input.acceptedAt ?? acceptedAt, input.groupId ?? null, input.userId ?? null, input.joinedAt ?? null);
}

function insertInvite(main: AttendanceFixture, groupId: string, suffix: string) {
  main.sqlite.prepare(`INSERT INTO groups_invite_links
    (id, group_id, created_by, token_hash, expires_at, max_uses, used_count, revoked_at)
    VALUES (?, ?, ?, ?, ?, 3, 0, NULL)`)
    .run(`invite-${suffix}`, groupId, main.users.a.user, `invite-hash-${suffix}`, start + 100_000);
}

function insertRecoveryLink(main: AttendanceFixture, input: {
  id: string;
  userId: string;
  groupId: string;
  createdBy: string;
}) {
  main.sqlite.prepare(`INSERT INTO groups_recovery_links
    (id, user_id, group_id, created_by, token_hash, expires_at, used_at, revoked_at, recovery_attempts, completed_recovery_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, '{}', NULL, ?)`)
    .run(input.id, input.userId, input.groupId, input.createdBy, `recovery-hash-${input.id}`, start + 100_000, start);
}

function jobRow(main: AttendanceFixture, jobId: string) {
  return main.sqlite.prepare(`SELECT id, kind, group_id AS groupId, user_id AS userId, drafts_prefixes AS draftsPrefixes,
    step, status, attempts, created_at AS createdAt, updated_at AS updatedAt, queued_at AS queuedAt
    FROM groups_erasure_jobs WHERE id = ?`).get(jobId) as Record<string, unknown> | undefined;
}

function inviteRevocations(main: AttendanceFixture, groupId: string) {
  return main.sqlite.prepare("SELECT id, revoked_at AS revokedAt FROM groups_invite_links WHERE group_id = ? ORDER BY id")
    .all(groupId) as { id: string; revokedAt: number | null }[];
}

describe("erasure restore", () => {
  it("GE-19/GE-24: accepted disband is recreated with rollback-time effects and a rerun changes nothing", async () => {
    const fx = createFixture();
    insertInvite(fx.main, fx.main.groupId, "one");
    insertInvite(fx.main, fx.main.groupId, "two");
    insertRecoveryLink(fx.main, {
      id: "recovery-one",
      userId: fx.main.users.a.user,
      groupId: fx.main.groupId,
      createdBy: fx.main.users.b.user,
    });
    insertErasureLog(fx.sendSqlite, { jobId: disbandErasureJobId(fx.main.groupId), groupId: fx.main.groupId });

    const first = await fx.replay({ pausedAt });
    expect(first).toMatchObject({ scanned: 1, recreated: 1, skipped: 0, remaining: 0, queued: 1, queueFailed: 0 });
    expect(fx.sent).toEqual([disbandErasureJobId(fx.main.groupId)]);
    expect(jobRow(fx.main, disbandErasureJobId(fx.main.groupId))).toMatchObject({
      kind: "disband",
      groupId: fx.main.groupId,
      userId: null,
      step: "attendance",
      status: "running",
      attempts: 0,
      createdAt: acceptedAt,
      updatedAt: fx.restoredAt,
      queuedAt: fx.restoredAt,
    });
    expect(fx.main.sqlite.prepare("SELECT status FROM groups_groups WHERE id = ?").get(fx.main.groupId)?.status).toBe("disbanding");
    expect(inviteRevocations(fx.main, fx.main.groupId)).toEqual([
      { id: "invite-one", revokedAt: acceptedAt },
      { id: "invite-two", revokedAt: acceptedAt },
    ]);
    expect(fx.main.sqlite.prepare("SELECT revoked_at AS revokedAt FROM groups_recovery_links WHERE id = 'recovery-one'").get()?.revokedAt)
      .toBe(acceptedAt);

    const second = await fx.replay({ pausedAt });
    expect(second).toMatchObject({ scanned: 1, recreated: 0, skipped: 1, remaining: 0, queued: 0, queueFailed: 0 });
    expect(fx.sent).toEqual([disbandErasureJobId(fx.main.groupId)]);
    expect(fx.main.sqlite.prepare("SELECT count(*) AS count FROM groups_erasure_jobs").get()?.count).toBe(1);
  });

  it("GE-20: a leave for an old joined_at does not erase a membership created by rejoining", async () => {
    const fx = createFixture();
    insertInvite(fx.main, fx.main.groupId, "rejoin");
    insertErasureLog(fx.sendSqlite, {
      jobId: leaveErasureJobId(fx.main.groupId, fx.main.users.b.user),
      groupId: fx.main.groupId,
      userId: fx.main.users.b.user,
      joinedAt: start,
    });

    const result = await fx.replay({ pausedAt });
    expect(result).toMatchObject({ scanned: 1, recreated: 0, skipped: 1, remaining: 0, queued: 0 });
    expect(jobRow(fx.main, leaveErasureJobId(fx.main.groupId, fx.main.users.b.user))).toBeUndefined();
    expect(fx.main.sqlite.prepare(`SELECT status FROM groups_members
      WHERE group_id = ? AND user_id = ?`).get(fx.main.groupId, fx.main.users.b.user)?.status).toBe("active");
    expect(inviteRevocations(fx.main, fx.main.groupId)).toEqual([{ id: "invite-rejoin", revokedAt: null }]);
  });

  it("GE-21: accepted withdraw recreates the withdrawal, ownership transfer, child disband, and credential effects", async () => {
    const fx = createFixture();
    const personalGroupId = fx.main.id();
    insertGroup(fx.main.sqlite, {
      id: personalGroupId,
      name: "Personal",
      ownerUserId: fx.main.users.a.user,
      kind: "personal",
      createdAt: start,
    });
    insertMember(fx.main.sqlite, { groupId: personalGroupId, userId: fx.main.users.a.user, joinedAt: start + 100 });
    insertRecoveryLink(fx.main, {
      id: "recovery-withdraw",
      userId: fx.main.users.a.user,
      groupId: fx.main.groupId,
      createdBy: fx.main.users.b.user,
    });
    insertErasureLog(fx.sendSqlite, { jobId: withdrawErasureJobId(fx.main.users.a.user), userId: fx.main.users.a.user });

    const result = await fx.replay({ pausedAt });
    expect(result).toMatchObject({ scanned: 1, recreated: 1, remaining: 0, queued: 2, queueFailed: 0 });
    const withdrawJobId = withdrawErasureJobId(fx.main.users.a.user);
    const childDisbandJobId = disbandErasureJobId(personalGroupId);
    expect(new Set(fx.sent)).toEqual(new Set([withdrawJobId, childDisbandJobId]));
    const withdrawJob = jobRow(fx.main, withdrawJobId);
    expect(withdrawJob).toMatchObject({ kind: "withdraw", userId: fx.main.users.a.user, groupId: null, createdAt: acceptedAt });
    expect(jobRow(fx.main, childDisbandJobId)).toMatchObject({ kind: "disband", groupId: personalGroupId, createdAt: acceptedAt });
    expect(JSON.parse(String(withdrawJob?.draftsPrefixes))).toEqual([
      merchDraftObjectsPrefix(fx.main.groupId, fx.main.users.a.user, start),
      merchDraftObjectsPrefix(personalGroupId, fx.main.users.a.user, start + 100),
    ].sort());
    expect(fx.main.sqlite.prepare("SELECT owner_user_id AS ownerUserId, status FROM groups_groups WHERE id = ?")
      .get(fx.main.groupId)).toMatchObject({ ownerUserId: fx.main.users.b.user, status: "active" });
    expect(fx.main.sqlite.prepare("SELECT status FROM groups_groups WHERE id = ?").get(personalGroupId)?.status).toBe("disbanding");
    expect(fx.main.sqlite.prepare("SELECT status FROM groups_users WHERE id = ?").get(fx.main.users.a.user)?.status).toBe("withdrawing");
    expect(fx.main.sqlite.prepare("SELECT count(*) AS count FROM auth_session WHERE userId = ?").get(fx.main.users.a.auth)?.count).toBe(0);
    expect(fx.main.sqlite.prepare("SELECT revoked_at AS revokedAt FROM groups_recovery_links WHERE id = 'recovery-withdraw'").get()?.revokedAt)
      .toBe(acceptedAt);
  });

  it("GE-28: a replayed owner leave chooses the earliest active member, with user_id breaking joined_at ties", async () => {
    const fx = createFixture();
    const tiedJoinedAt = start + 1;
    insertMember(fx.main.sqlite, { groupId: fx.main.groupId, userId: fx.main.users.c.user, joinedAt: tiedJoinedAt });
    insertInvite(fx.main, fx.main.groupId, "owner-leave");
    insertErasureLog(fx.sendSqlite, {
      jobId: leaveErasureJobId(fx.main.groupId, fx.main.users.a.user),
      groupId: fx.main.groupId,
      userId: fx.main.users.a.user,
      joinedAt: start,
    });
    const expectedOwner = [fx.main.users.b.user, fx.main.users.c.user].sort()[0];

    const result = await fx.replay({ pausedAt });
    expect(result).toMatchObject({ recreated: 1, remaining: 0, queued: 1 });
    expect(fx.main.sqlite.prepare("SELECT owner_user_id AS ownerUserId, status FROM groups_groups WHERE id = ?")
      .get(fx.main.groupId)).toMatchObject({ ownerUserId: expectedOwner, status: "active" });
    expect(fx.main.sqlite.prepare("SELECT status FROM groups_users WHERE id = ?").get(expectedOwner)?.status).toBe("active");
    expect(fx.main.sqlite.prepare(`SELECT status FROM groups_members
      WHERE group_id = ? AND user_id = ?`).get(fx.main.groupId, fx.main.users.a.user)?.status).toBe("leaving");
    expect(inviteRevocations(fx.main, fx.main.groupId)).toEqual([{ id: "invite-owner-leave", revokedAt: acceptedAt }]);
    expect(jobRow(fx.main, leaveErasureJobId(fx.main.groupId, fx.main.users.a.user))).toMatchObject({
      kind: "leave",
      createdAt: acceptedAt,
    });
    expect(jobRow(fx.main, disbandErasureJobId(fx.main.groupId))).toBeUndefined();

    const orderedFx = createFixture();
    const [smallerId, largerId] = [orderedFx.main.users.b.user, orderedFx.main.users.c.user].sort();
    insertMember(orderedFx.main.sqlite, {
      groupId: orderedFx.main.groupId,
      userId: orderedFx.main.users.c.user,
      joinedAt: tiedJoinedAt,
    });
    const setJoinedAt = orderedFx.main.sqlite.prepare(
      "UPDATE groups_members SET joined_at = ? WHERE group_id = ? AND user_id = ?",
    );
    setJoinedAt.run(start + 1, orderedFx.main.groupId, largerId);
    setJoinedAt.run(start + 2, orderedFx.main.groupId, smallerId);
    insertErasureLog(orderedFx.sendSqlite, {
      jobId: leaveErasureJobId(orderedFx.main.groupId, orderedFx.main.users.a.user),
      groupId: orderedFx.main.groupId,
      userId: orderedFx.main.users.a.user,
      joinedAt: start,
    });

    const orderedResult = await orderedFx.replay({ pausedAt });
    expect(orderedResult).toMatchObject({ recreated: 1, remaining: 0, queued: 1 });
    expect(orderedFx.main.sqlite.prepare("SELECT owner_user_id AS ownerUserId FROM groups_groups WHERE id = ?")
      .get(orderedFx.main.groupId)?.ownerUserId).toBe(largerId);
    expect(jobRow(orderedFx.main, disbandErasureJobId(orderedFx.main.groupId))).toBeUndefined();
  });

  it("GE-29: a sole owner's replayed leave recreates the child disband job", async () => {
    const fx = createFixture();
    insertErasureLog(fx.sendSqlite, {
      jobId: leaveErasureJobId(fx.main.otherGroupId, fx.main.users.c.user),
      groupId: fx.main.otherGroupId,
      userId: fx.main.users.c.user,
      joinedAt: start,
    });

    const result = await fx.replay({ pausedAt });
    expect(result).toMatchObject({ recreated: 1, remaining: 0, queued: 2 });
    const leaveJobId = leaveErasureJobId(fx.main.otherGroupId, fx.main.users.c.user);
    const childJobId = disbandErasureJobId(fx.main.otherGroupId);
    expect(new Set(fx.sent)).toEqual(new Set([leaveJobId, childJobId]));
    expect(jobRow(fx.main, leaveJobId)).toMatchObject({ kind: "leave", groupId: fx.main.otherGroupId });
    expect(jobRow(fx.main, childJobId)).toMatchObject({ kind: "disband", groupId: fx.main.otherGroupId });
    expect(fx.main.sqlite.prepare("SELECT status FROM groups_groups WHERE id = ?").get(fx.main.otherGroupId)?.status).toBe("disbanding");
    expect(fx.main.sqlite.prepare(`SELECT count(*) AS count FROM groups_groups g
      JOIN groups_users u ON u.id = g.owner_user_id
      WHERE g.status = 'active' AND u.status <> 'active'`).get()?.count).toBe(0);
  });

  it("does not replay entries accepted after the rollback boundary", async () => {
    const fx = createFixture();
    insertErasureLog(fx.sendSqlite, {
      jobId: disbandErasureJobId(fx.main.groupId),
      acceptedAt: pausedAt + 1,
      groupId: fx.main.groupId,
    });

    const result = await fx.replay({ pausedAt });
    expect(result).toMatchObject({ scanned: 0, recreated: 0, skipped: 0, remaining: 0, queued: 0 });
    expect(jobRow(fx.main, disbandErasureJobId(fx.main.groupId))).toBeUndefined();
    expect(fx.main.sqlite.prepare("SELECT status FROM groups_groups WHERE id = ?").get(fx.main.groupId)?.status).toBe("active");
  });

  it("keeps recreated rows for the cron fallback when Queue sending fails", async () => {
    const fx = createFixture({ queueFails: true });
    insertErasureLog(fx.sendSqlite, { jobId: disbandErasureJobId(fx.main.groupId), groupId: fx.main.groupId });

    const result = await fx.replay({ pausedAt });
    expect(result).toMatchObject({ recreated: 1, queued: 0, queueFailed: 1, remaining: 0 });
    expect(jobRow(fx.main, disbandErasureJobId(fx.main.groupId))).toMatchObject({ status: "running", step: "attendance" });
  });
});
