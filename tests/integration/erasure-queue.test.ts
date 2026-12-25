import { createHmac, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  maxBatchSize,
  maxConcurrency,
  maxRetries,
  retryDelay,
} from "../../queues/erasure.ts";
import { queryLocalDatabase } from "../../scripts/local-void.ts";
import { newUuid7 } from "../../src/contexts/group/index.ts";

const root = resolve(import.meta.dirname, "../..");
const origin = process.env.YOIN_INTEGRATION_ORIGIN;
const authSecret = process.env.YOIN_INTEGRATION_AUTH_SECRET;
const devTriggerToken = process.env.YOIN_INTEGRATION_DEV_TRIGGER_TOKEN;
if (origin === undefined || authSecret === undefined || devTriggerToken === undefined) {
  throw new Error("integration server environment is missing");
}

type D1Output = { results: Record<string, unknown>[]; success?: boolean }[];

type Account = {
  authUserId: string;
  userId: string;
  cookie: string;
};

function executeD1(binding: "DB" | "SEND_LOG_DB", sql: string): D1Output {
  const output = queryLocalDatabase(root, binding, sql) as D1Output;
  for (const result of output) {
    if (result.success === false) throw new Error(`local D1 query failed for ${binding}`);
  }
  return output;
}

function rows<T extends Record<string, unknown>>(output: D1Output, index = 0): T[] {
  return (output[index]?.results ?? []) as T[];
}

function sqlText(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function signedCookie(token: string): string {
  const signature = createHmac("sha256", authSecret).update(token).digest("base64");
  return `__Host-yoin.session_token=${encodeURIComponent(`${token}.${signature}`)}`;
}

function seedUuid7User(label: string): Account {
  const now = Date.now();
  const authUserId = newUuid7(now);
  const userId = newUuid7(now + 1);
  const sessionId = newUuid7(now + 2);
  const token = `token-${label}-${randomUUID()}`;
  executeD1(
    "DB",
    `INSERT INTO auth_user (id, name, email, emailVerified, createdAt, updatedAt)
    VALUES (${sqlText(authUserId)}, 'Integration', ${sqlText(`${authUserId}@example.invalid`)}, 0, ${now}, ${now});
INSERT INTO auth_session (id, userId, token, expiresAt, createdAt, updatedAt)
    VALUES (${sqlText(sessionId)}, ${sqlText(authUserId)}, ${sqlText(token)}, ${now + 3_600_000}, ${now}, ${now});
INSERT INTO groups_users (id, auth_user_id, display_name, status, created_at)
    VALUES (${sqlText(userId)}, ${sqlText(authUserId)}, 'Integration', 'active', ${now});`,
  );
  return { authUserId, userId, cookie: signedCookie(token) };
}

function seedMerchTourGroup(account: Account): { groupId: string; tourId: string; joinedAt: number } {
  const now = Date.now();
  const groupId = newUuid7(now + 3);
  const tourId = newUuid7(now + 4);
  executeD1(
    "DB",
    `INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at)
    VALUES (${sqlText(groupId)}, 'Erasure integration', ${sqlText(account.userId)}, 'shared', 'active', ${now});
INSERT INTO groups_members (group_id, user_id, joined_at, status)
    VALUES (${sqlText(groupId)}, ${sqlText(account.userId)}, ${now}, 'active');
INSERT INTO catalog_tours (id, group_id, name)
    VALUES (${sqlText(tourId)}, ${sqlText(groupId)}, 'Erasure integration tour');`,
  );
  return { groupId, tourId, joinedAt: now };
}

function insertGroupMember(groupId: string, userId: string, joinedAt: number) {
  executeD1(
    "DB",
    `INSERT INTO groups_members (group_id, user_id, joined_at, status)
    VALUES (${sqlText(groupId)}, ${sqlText(userId)}, ${joinedAt}, 'active');`,
  );
}

async function api(
  path: string,
  options: { method?: "GET" | "POST" | "DELETE"; cookie: string; input?: unknown },
) {
  const response = await fetch(`${origin}${path}`, {
    method: options.method ?? "GET",
    headers: {
      Connection: "close",
      Cookie: options.cookie,
      Origin: origin,
      ...(options.input === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(options.input === undefined ? {} : { body: JSON.stringify(options.input) }),
  });
  return { status: response.status, body: (await response.json()) as unknown };
}

async function uploadMerchImage(account: Account, groupId: string) {
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
  const response = await fetch(`${origin}/api/groups/${groupId}/image-uploads`, {
    method: "POST",
    headers: {
      Connection: "close",
      Cookie: account.cookie,
      Origin: origin,
      "Content-Type": "image/jpeg",
      "Content-Length": String(bytes.byteLength),
    },
    body: bytes,
  });
  return { status: response.status, body: (await response.json()) as unknown };
}

async function triggerQueue(id: string, jobId: string) {
  const response = await fetch(`${origin}/__void/queue`, {
    method: "POST",
    headers: {
      Connection: "close",
      "Content-Type": "application/json",
      "x-void-dev-trigger": devTriggerToken,
    },
    body: JSON.stringify({
      queue: "erasure",
      messages: [{ id, timestamp: Date.now(), body: { jobId }, attempts: 1 }],
    }),
  });
  return { status: response.status, body: (await response.json()) as unknown };
}

function insertWaitingObjectsJob(input: {
  groupId: string;
  userId: string;
  createdBy: string;
  recoveryId: string;
  now: number;
}): string {
  const jobId = `disband:${input.groupId}`;
  executeD1(
    "DB",
    `INSERT INTO groups_recovery_links
    (id, user_id, group_id, created_by, token_hash, expires_at, recovery_attempts, created_at)
    VALUES (${sqlText(input.recoveryId)}, ${sqlText(input.userId)}, ${sqlText(input.groupId)}, ${sqlText(input.createdBy)},
      ${sqlText(`hash-${input.recoveryId}`)}, ${input.now + 60_000}, '{"pending":1}', ${input.now});
INSERT INTO groups_erasure_jobs
    (id, kind, group_id, user_id, drafts_prefixes, step, status, attempts, last_error, created_at, updated_at, queued_at)
    VALUES (${sqlText(jobId)}, 'disband', ${sqlText(input.groupId)}, NULL, NULL, 'objects', 'running', 1, NULL,
      ${input.now}, ${input.now}, ${input.now});`,
  );
  return jobId;
}

function readJob(jobId: string) {
  return rows<{
    step: string;
    status: string;
    attempts: number;
    updated_at: number;
    queued_at: number;
  }>(
    executeD1(
      "DB",
      `SELECT step, status, attempts, updated_at, queued_at FROM groups_erasure_jobs WHERE id = ${sqlText(jobId)}`,
    ),
  )[0] ?? null;
}

function readMember(groupId: string, userId: string) {
  return rows<{ status: string }>(
    executeD1(
      "DB",
      `SELECT status FROM groups_members WHERE group_id = ${sqlText(groupId)} AND user_id = ${sqlText(userId)}`,
    ),
  )[0] ?? null;
}

function readUserStatus(userId: string) {
  return rows<{ status: string }>(
    executeD1("DB", `SELECT status FROM groups_users WHERE id = ${sqlText(userId)}`),
  )[0]?.status ?? null;
}

function readGroup(groupId: string) {
  return rows<{ status: string; owner_user_id: string }>(
    executeD1("DB", `SELECT status, owner_user_id FROM groups_groups WHERE id = ${sqlText(groupId)}`),
  )[0] ?? null;
}

function readErasureLog(jobId: string) {
  return rows<{ job_id: string; group_id: string | null; user_id: string | null; joined_at: number | null }>(
    executeD1(
      "SEND_LOG_DB",
      `SELECT job_id, group_id, user_id, joined_at FROM erasure_log WHERE job_id = ${sqlText(jobId)}`,
    ),
  )[0] ?? null;
}

describe("erasure queue integration", () => {
  it("GE-17: 受け手の設定どおりに1件ずつ処理し、同じjobIdの2回配信では片方だけが進める", async () => {
    expect(maxBatchSize).toBe(1);
    expect(maxConcurrency).toBe(1);
    expect(maxRetries).toBe(14);
    expect(retryDelay).toBe(60);

    const account = seedUuid7User("erasure-queue");
    const linkedUser = seedUuid7User("erasure-linked");
    const { groupId, tourId } = seedMerchTourGroup(account);
    const uploaded = await uploadMerchImage(account, groupId);
    expect(uploaded.status).toBe(201);
    const uploadKey = (uploaded.body as { uploadKey?: unknown }).uploadKey;
    expect(typeof uploadKey).toBe("string");
    if (typeof uploadKey !== "string") throw new Error("uploadKey missing");
    const draftId = newUuid7(Date.now());
    const draft = await api(`/api/groups/${groupId}/merch-drafts`, {
      method: "POST",
      cookie: account.cookie,
      input: {
        id: draftId,
        name: "結合試験の画像",
        price: null,
        owner: { kind: "tour", id: tourId },
        uploadKey,
      },
    });
    expect(draft.status).toBe(201);

    const now = Date.now();
    const jobId = insertWaitingObjectsJob({
      groupId,
      userId: account.userId,
      createdBy: linkedUser.userId,
      recoveryId: newUuid7(now + 5),
      now,
    });
    const control = seedMerchTourGroup(account);
    const controlUploaded = await uploadMerchImage(account, control.groupId);
    expect(controlUploaded.status).toBe(201);
    const controlUploadKey = (controlUploaded.body as { uploadKey?: unknown }).uploadKey;
    expect(typeof controlUploadKey).toBe("string");
    if (typeof controlUploadKey !== "string") throw new Error("control uploadKey missing");
    const controlDraft = await api(`/api/groups/${control.groupId}/merch-drafts`, {
      method: "POST",
      cookie: account.cookie,
      input: {
        id: newUuid7(Date.now()),
        name: "結合試験の画像",
        price: null,
        owner: { kind: "tour", id: control.tourId },
        uploadKey: controlUploadKey,
      },
    });
    expect(controlDraft.status).toBe(201);
    const controlJobId = insertWaitingObjectsJob({
      groupId: control.groupId,
      userId: account.userId,
      createdBy: linkedUser.userId,
      recoveryId: newUuid7(now + 6),
      now,
    });
    const before = readJob(jobId);
    expect(before).toMatchObject({ step: "objects", status: "running", attempts: 1, queued_at: now });

    const firstId = `erasure-first-${randomUUID()}`;
    const secondId = `erasure-second-${randomUUID()}`;
    const controlId = `erasure-control-${randomUUID()}`;
    const [first, second, controlResponse] = await Promise.all([
      triggerQueue(firstId, jobId),
      triggerQueue(secondId, jobId),
      triggerQueue(controlId, controlJobId),
    ]);
    for (const [response, messageId] of [
      [first, firstId],
      [second, secondId],
      [controlResponse, controlId],
    ] as const) {
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        ok: true,
        decisions: { [messageId]: { action: "ack" } },
      });
    }

    await expect.poll(() => readJob(jobId), { interval: 100, timeout: 10_000 }).toMatchObject({
      step: "group",
      status: "running",
      attempts: 0,
    });
    const after = readJob(jobId);
    expect(after).not.toBeNull();
    expect(Number(after?.queued_at)).toBeGreaterThan(Number(before?.queued_at));
    await expect.poll(() => readJob(controlJobId), { interval: 100, timeout: 10_000 }).toMatchObject({
      step: "group",
      status: "running",
      attempts: 0,
    });
    const controlAfter = readJob(controlJobId);
    expect({ step: after?.step, status: after?.status, attempts: after?.attempts }).toEqual({
      step: controlAfter?.step,
      status: controlAfter?.status,
      attempts: controlAfter?.attempts,
    });
  });

  it("GX-01: DELETE /groups/{g}/members/{userId} の受け付けからleaveジョブの完了まで進む", async () => {
    const owner = seedUuid7User("gx-owner");
    const member = seedUuid7User("gx-member");
    const { groupId } = seedMerchTourGroup(owner);
    insertGroupMember(groupId, member.userId, Date.now());

    const accepted = await api(`/api/groups/${groupId}/members/${member.userId}`, {
      method: "DELETE",
      cookie: owner.cookie,
    });

    expect(accepted.status).toBe(202);
    expect(accepted.body).toEqual({ accepted: true });
    const jobId = `leave:${groupId}:${member.userId}`;
    await expect.poll(() => {
      const job = readJob(jobId);
      const memberRow = readMember(groupId, member.userId);
      if (job === null && memberRow === null) return "done";
      if (job === null) return "job-missing-before-member-removal";
      return `${job.step}:${memberRow?.status ?? "missing"}`;
    }, { interval: 100, timeout: 10_000 }).toBe("done");

    expect(readMember(groupId, member.userId)).toBeNull();
    expect(readErasureLog(jobId)).toMatchObject({ job_id: jobId, group_id: groupId, user_id: member.userId });
    expect(readUserStatus(member.userId)).toBe("active");
    expect(readGroup(groupId)).toMatchObject({ status: "active", owner_user_id: owner.userId });
    expect(readMember(groupId, owner.userId)).toMatchObject({ status: "active" });
  });
});
