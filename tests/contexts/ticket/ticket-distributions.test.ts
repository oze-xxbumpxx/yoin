import { describe, expect, it, vi } from "vitest";
import type { GroupStatement } from "../../../src/contexts/group/index.ts";
import {
  api, allDistributionItems, count, createSmartApplication, db, distributionInputItem, distributionRows, distributionState, groupId,
  id, now, patch, putDistributions, setupTicketDistributionFixtures, sqlite, start, users,
} from "./ticket-distribution-test-utils.ts";
import type { DistributionResponseItem } from "./ticket-distribution-test-utils.ts";

setupTicketDistributionFixtures();

function addActiveMembers(countToAdd: number) {
  return Array.from({ length: countToAdd }, (_, index) => {
    const authUserId = id();
    const userId = id();
    sqlite.prepare("INSERT INTO auth_user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 0, ?, ?)")
      .run(authUserId, `Member ${index + 1}`, `member-${index + 1}@example.invalid`, now, now);
    sqlite.prepare("INSERT INTO groups_users (id, auth_user_id, display_name, status, created_at) VALUES (?, ?, ?, 'active', ?)")
      .run(userId, authUserId, `Member ${index + 1}`, now);
    sqlite.prepare("INSERT INTO groups_members (group_id, user_id, joined_at, status) VALUES (?, ?, ?, 'active')")
      .run(groupId, userId, now);
    return userId;
  });
}

describe("TR01 ticket distribution API", () => {
it("TD-01/TD-06/TD-07 saves members, guests, empty tickets and time-only rows", async () => {
    const applicationId = await createSmartApplication();
    const response = await putDistributions(applicationId, [
      distributionInputItem(1, { userId: users.b.user, distributed: true }),
      distributionInputItem(2, { guestName: " 母 " }),
      distributionInputItem(3, { distributed: true }),
    ]);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      id: applicationId,
      distributions: [
        { seq: 1, userId: users.b.user, displayName: "Ben", guestName: null, distributedAt: expect.any(String) },
        { seq: 2, userId: null, displayName: null, guestName: "母", distributedAt: null },
        { seq: 3, userId: null, displayName: null, guestName: null, distributedAt: expect.any(String) },
      ],
    });
    expect(distributionRows(applicationId)).toEqual([
      { seq: 1, userId: users.b.user, guestName: null, distributedAt: now },
      { seq: 2, userId: null, guestName: "母", distributedAt: null },
      { seq: 3, userId: null, guestName: null, distributedAt: now },
    ]);

    const emptyMiddle = await putDistributions(applicationId, [
      distributionInputItem(1, { userId: users.b.user }),
      distributionInputItem(2),
      distributionInputItem(3, { distributed: true }),
    ]);
    expect(emptyMiddle.status).toBe(200);
    expect(distributionRows(applicationId).map((row) => row.seq)).toEqual([1, 3]);
  });

  it("TD-02 saves distributions for paid, expired and picked-up applications", async () => {
    const paidId = await createSmartApplication();
    const paid = await api("changeTicketApplicationStatus", { as: "b", resourceId: paidId, method: "PUT", input: { status: "paid" } });
    expect(paid.status).toBe(200);
    expect((await putDistributions(paidId, [distributionInputItem(1, { guestName: "入金済み" })])).status).toBe(200);

    const expiredDeadline = start + 60 * 60_000;
    const expiredId = await createSmartApplication({ paymentDeadline: new Date(expiredDeadline).toISOString() });
    vi.mocked(Date.now).mockReturnValue(expiredDeadline + 1);
    expect((await putDistributions(expiredId, [distributionInputItem(1, { guestName: "期限切れ" })])).status).toBe(200);

    const pickedUpId = await createSmartApplication();
    for (const status of ["paid", "picked_up"] as const) {
      expect((await api("changeTicketApplicationStatus", { as: "b", resourceId: pickedUpId, method: "PUT", input: { status } })).status).toBe(200);
    }
    expect((await putDistributions(pickedUpId, [distributionInputItem(1, { guestName: "受取済み" })])).status).toBe(200);
  });

  it("TD-03 replaces all distributions with empty rows or an empty items array", async () => {
    const applicationId = await createSmartApplication();
    expect((await putDistributions(applicationId, [
      distributionInputItem(1, { userId: users.b.user }), distributionInputItem(2, { guestName: "母" }),
    ])).status).toBe(200);
    expect(distributionRows(applicationId)).toHaveLength(2);

    const emptyRows = await putDistributions(applicationId, allDistributionItems(3));
    expect(emptyRows.status).toBe(200);
    expect(distributionRows(applicationId)).toEqual([]);
    expect(count("ticket_ticket_applications", `id = '${applicationId}'`)).toBe(1);

    expect((await putDistributions(applicationId, [distributionInputItem(1, { guestName: "母" })])).status).toBe(200);
    const emptyItems = await putDistributions(applicationId, []);
    expect(emptyItems.status).toBe(200);
    expect(distributionRows(applicationId)).toEqual([]);
    expect(count("ticket_ticket_applications", `id = '${applicationId}'`)).toBe(1);
  });

  it("TD-04/TD-05 preserves distributedAt while distributed stays true and clears it when false", async () => {
    const applicationId = await createSmartApplication();
    const first = await putDistributions(applicationId, [distributionInputItem(1, { userId: users.a.user, distributed: true })]);
    expect(first.status).toBe(200);
    const original = distributionRows(applicationId)[0].distributedAt;
    expect(original).not.toBeNull();

    vi.mocked(Date.now).mockReturnValue(now + 10_000);
    const kept = await putDistributions(applicationId, [distributionInputItem(1, { userId: users.a.user, distributed: true })]);
    expect(kept.status).toBe(200);
    expect(distributionRows(applicationId)[0].distributedAt).toBe(original);

    const cleared = await putDistributions(applicationId, [distributionInputItem(1, { userId: users.a.user, distributed: false })]);
    expect(cleared.status).toBe(200);
    expect(distributionRows(applicationId)).toEqual([{ seq: 1, userId: users.a.user, guestName: null, distributedAt: null }]);
  });

  it("TD-08/TD-09 rejects a non-applicant and outsiders without changing the database", async () => {
    const applicationId = await createSmartApplication();
    const before = distributionState(applicationId);
    const nonApplicant = await putDistributions(applicationId, [distributionInputItem(1, { guestName: "他人" })], { as: "a" });
    expect(nonApplicant.status).toBe(403);
    expect(nonApplicant.body).toMatchObject({ code: "forbidden" });

    const applicantDetail = await api("ticketApplication", { as: "b", resourceId: applicationId });
    const applicantVersion = (applicantDetail.body as { updatedAt: string }).updatedAt;
    const outsider = await putDistributions(applicationId, [distributionInputItem(1, { guestName: "部外者" })], { as: "c", updatedAt: applicantVersion });
    expect(outsider.status).toBe(404);
    expect(outsider.body).toMatchObject({ code: "not_found" });
    const missing = await putDistributions(id(), [distributionInputItem(1, { guestName: "不在" })], { updatedAt: new Date(start).toISOString() });
    expect(missing.status).toBe(404);
    expect(missing.body).toMatchObject({ code: "not_found" });
    expect(distributionState(applicationId)).toEqual(before);
  });

  it("TD-10/TD-11/TD-12 rejects pre-won, lost and convenience applications with field paths", async () => {
    for (const [overrides, path] of [
      [{ status: "applied" }, "status"],
      [{ pickupMethod: "convenience" }, "pickupMethod"],
    ] as const) {
      const applicationId = await createSmartApplication(overrides);
      const before = distributionState(applicationId);
      const response = await putDistributions(applicationId, [distributionInputItem(1, { guestName: "母" })]);
      expect(response.status).toBe(422);
      expect(response.body).toMatchObject({ code: "invalid_input", errors: [{ path, code: "invalid" }] });
      expect(distributionState(applicationId)).toEqual(before);
    }

    const lostId = await createSmartApplication({ status: "applied" });
    expect((await api("changeTicketApplicationStatus", { as: "b", resourceId: lostId, method: "PUT", input: { status: "lost" } })).status).toBe(200);
    const before = distributionState(lostId);
    const lost = await putDistributions(lostId, [distributionInputItem(1, { guestName: "母" })]);
    expect(lost.status).toBe(422);
    expect(lost.body).toMatchObject({ code: "invalid_input", errors: [{ path: "status", code: "invalid" }] });
    expect(distributionState(lostId)).toEqual(before);
  });

  it("TD-13/TD-14 rejects stale and repeated versions without changing rows", async () => {
    const applicationId = await createSmartApplication();
    const detail = await api("ticketApplication", { as: "b", resourceId: applicationId });
    const originalVersion = (detail.body as { updatedAt: string }).updatedAt;
    const items = [distributionInputItem(1, { userId: users.b.user, distributed: true })];
    expect((await putDistributions(applicationId, items, { updatedAt: originalVersion })).status).toBe(200);
    const before = distributionState(applicationId);

    const stale = await putDistributions(applicationId, [distributionInputItem(1, { guestName: "古い" })], { updatedAt: originalVersion });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ code: "stale_version" });
    expect(distributionState(applicationId)).toEqual(before);

    const repeated = await putDistributions(applicationId, items, { updatedAt: originalVersion });
    expect(repeated.status).toBe(409);
    expect(repeated.body).toMatchObject({ code: "stale_version" });
    expect(distributionState(applicationId)).toEqual(before);

    const reducedId = await createSmartApplication();
    const reducedDetail = await api("ticketApplication", { as: "b", resourceId: reducedId });
    const reducedOriginalVersion = (reducedDetail.body as { updatedAt: string }).updatedAt;
    expect((await patch(reducedId, { quantity: 2 })).status).toBe(200);
    const reducedBefore = distributionState(reducedId);
    const staleOverflow = await putDistributions(reducedId, allDistributionItems(3), { updatedAt: reducedOriginalVersion });
    expect(staleOverflow.status).toBe(409);
    expect(staleOverflow.body).toMatchObject({ code: "stale_version" });
    expect(distributionState(reducedId)).toEqual(reducedBefore);
  });

  it("TD-15〜TD-22 validates seq, duplicate seq, exclusivity and guest-name boundaries", async () => {
    for (const bad of [
      distributionInputItem(0, { guestName: "母" }),
      distributionInputItem(4, { guestName: "母" }),
      { ...distributionInputItem(1, { userId: users.b.user }), guestName: "母" },
      distributionInputItem(1, { guestName: "   " }),
      distributionInputItem(1, { guestName: "あ".repeat(51) }),
    ]) {
      const applicationId = await createSmartApplication();
      const before = distributionState(applicationId);
      const response = await putDistributions(applicationId, [bad]);
      expect(response.status).toBe(422);
      expect(response.body).toMatchObject({ code: "invalid_input" });
      expect(distributionState(applicationId)).toEqual(before);
    }

    const nulId = await createSmartApplication();
    const nulBefore = distributionState(nulId);
    const nul = await putDistributions(nulId, [distributionInputItem(1, { guestName: "\0x" })]);
    expect(nul.status).toBe(422);
    expect(nul.body).toMatchObject({ code: "invalid_input", errors: [{ path: "items.0.guestName", code: "invalid" }] });
    expect(distributionState(nulId)).toEqual(nulBefore);

    const duplicateId = await createSmartApplication({ quantity: 2 });
    const duplicateBefore = distributionState(duplicateId);
    const duplicate = await putDistributions(duplicateId, [
      distributionInputItem(1, { guestName: "母" }), distributionInputItem(1, { guestName: "父" }),
    ]);
    expect(duplicate.status).toBe(422);
    expect(duplicate.body).toMatchObject({ code: "invalid_input" });
    expect(distributionState(duplicateId)).toEqual(duplicateBefore);

    const validId = await createSmartApplication({ quantity: 2 });
    const valid = await putDistributions(validId, [
      distributionInputItem(1, { userId: users.b.user }),
      distributionInputItem(2, { userId: users.b.user, guestName: null }),
    ]);
    expect(valid.status).toBe(200);
    expect(distributionRows(validId)).toEqual([
      { seq: 1, userId: users.b.user, guestName: null, distributedAt: null },
      { seq: 2, userId: users.b.user, guestName: null, distributedAt: null },
    ]);

    const boundaryId = await createSmartApplication();
    const boundary = await putDistributions(boundaryId, [distributionInputItem(1, { guestName: "あ".repeat(50) })]);
    expect(boundary.status).toBe(200);
    expect(distributionRows(boundaryId)[0]).toMatchObject({ guestName: "あ".repeat(50) });
  });

  it("TD-23/TD-24 rejects missing recipients as not_found and does not expose guest names", async () => {
    const missingUserId = id();
    for (const recipientId of [users.c.user, missingUserId]) {
      const applicationId = await createSmartApplication();
      const before = distributionState(applicationId);
      const response = await putDistributions(applicationId, [distributionInputItem(1, { userId: recipientId })]);
      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({ code: "not_found" });
      expect(distributionState(applicationId)).toEqual(before);
    }

    const leavingId = await createSmartApplication();
    sqlite.prepare("UPDATE groups_members SET status = 'leaving' WHERE group_id = ? AND user_id = ?").run(groupId, users.a.user);
    const leaving = await putDistributions(leavingId, [distributionInputItem(1, { userId: users.a.user })]);
    expect(leaving.status).toBe(404);
    expect(leaving.body).toMatchObject({ code: "not_found" });
    expect(distributionRows(leavingId)).toEqual([]);

    const secretName = "秘密のゲスト名";
    const invalidId = await createSmartApplication();
    const invalidName = await putDistributions(invalidId, [distributionInputItem(1, { guestName: secretName.repeat(8) })]);
    expect(invalidName.status).toBe(422);
    expect(JSON.stringify(invalidName.body)).not.toContain(secretName);
  });


  it("TD-25 returns distributions in seq order to a non-applicant member", async () => {
    const applicationId = await createSmartApplication();
    expect((await putDistributions(applicationId, [
      distributionInputItem(1, { userId: users.b.user, distributed: true }),
      distributionInputItem(2, { guestName: "母" }),
    ])).status).toBe(200);

    const detail = await api("ticketApplication", { as: "a", resourceId: applicationId });
    expect(detail.status).toBe(200);
    const distributions = (detail.body as { distributions: DistributionResponseItem[] }).distributions;
    expect(distributions).toEqual([
      expect.objectContaining({
        seq: 1, userId: users.b.user, displayName: "Ben", guestName: null,
        distributedAt: expect.stringMatching(/^2027-01-01T09:00:00\.000\+09:00$/u),
      }),
      expect.objectContaining({ seq: 2, userId: null, displayName: null, guestName: "母", distributedAt: null }),
    ]);
    expect(distributions).toHaveLength(2);
  });

  it("TD-26/TD-27 counts only the viewer's distributions in one list query", async () => {
    sqlite.prepare("INSERT INTO groups_members (group_id, user_id, joined_at, status) VALUES (?, ?, ?, 'active')")
      .run(groupId, users.c.user, now);
    const applicationId = await createSmartApplication({ quantity: 5 }, "a");
    expect((await putDistributions(applicationId, [
      distributionInputItem(1, { userId: users.a.user }),
      distributionInputItem(2, { userId: users.b.user }),
      distributionInputItem(3, { userId: users.b.user, distributed: true }),
      distributionInputItem(4, { userId: users.c.user }),
      distributionInputItem(5, { guestName: "母" }),
    ], { as: "a" })).status).toBe(200);
    const otherApplicationId = await createSmartApplication({ quantity: 1 }, "a");
    expect((await putDistributions(otherApplicationId, [distributionInputItem(1, { userId: users.b.user })], { as: "a" })).status).toBe(200);

    const originalPrepare = db.prepare.bind(db);
    let countQueries = 0;
    db.prepare = ((sql: string) => {
      if (sql.includes("LEFT JOIN ticket_distributions")) countQueries += 1;
      return originalPrepare(sql);
    }) as typeof db.prepare;
    try {
      for (const [member, expected] of [["a", 1], ["b", 2], ["c", 1]] as const) {
        const response = await api("ticketApplications", { as: member });
        expect(response.status).toBe(200);
        const rows = response.body as { id: string; myDistributionCount: number }[];
        expect(rows.find((row) => row.id === applicationId)).toMatchObject({ myDistributionCount: expected });
        expect(rows.find((row) => row.id === otherApplicationId))
          .toMatchObject({ myDistributionCount: member === "b" ? 1 : 0 });
      }
    } finally {
      db.prepare = originalPrepare;
    }
    expect(countQueries).toBe(3);

    const undistributedId = await createSmartApplication();
    const undistributed = await api("ticketApplications", { as: "b" });
    expect((undistributed.body as { id: string; myDistributionCount: number }[])
      .find((row) => row.id === undistributedId)).toMatchObject({ myDistributionCount: 0 });
  });

  it("TD-28/TD-29/TD-31 removes only overflow rows or no rows when quantity changes", async () => {
    const applicationId = await createSmartApplication();
    expect((await putDistributions(applicationId, [
      distributionInputItem(1, { userId: users.b.user }),
      distributionInputItem(2, { guestName: "母" }),
      distributionInputItem(3, { guestName: "父" }),
    ])).status).toBe(200);

    const decreased = await patch(applicationId, { quantity: 2 });
    expect(decreased.status).toBe(200);
    expect(decreased.body).toMatchObject({ quantity: 2, removedDistributions: 1 });
    expect(distributionRows(applicationId).map((row) => row.seq)).toEqual([1, 2]);

    const unchanged = await patch(applicationId, { saleName: "名前だけ変更" });
    expect(unchanged.status).toBe(200);
    expect(unchanged.body).toMatchObject({ removedDistributions: 0 });
    expect(distributionRows(applicationId).map((row) => row.seq)).toEqual([1, 2]);

    const increased = await patch(applicationId, { quantity: 3 });
    expect(increased.status).toBe(200);
    expect(increased.body).toMatchObject({ removedDistributions: 0 });
    expect(distributionRows(applicationId).map((row) => row.seq)).toEqual([1, 2]);
  });

  it("TD-30/TD-34 removes every distribution when pickup changes to convenience", async () => {
    for (const patchInput of [{ pickupMethod: "convenience" }, { pickupMethod: "convenience", quantity: 2 }] as const) {
      const applicationId = await createSmartApplication();
      expect((await putDistributions(applicationId, [
        distributionInputItem(1, { userId: users.b.user }),
        distributionInputItem(2, { guestName: "母" }),
        distributionInputItem(3, { guestName: "父" }),
      ])).status).toBe(200);

      const response = await patch(applicationId, patchInput);
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ pickupMethod: "convenience", removedDistributions: 3 });
      expect(distributionRows(applicationId)).toEqual([]);
    }
  });

  it("TD-32 rejects a stale quantity decrease without changing the application or distributions", async () => {
    const applicationId = await createSmartApplication();
    expect((await putDistributions(applicationId, [distributionInputItem(3, { guestName: "母" })])).status).toBe(200);
    const detail = await api("ticketApplication", { as: "b", resourceId: applicationId });
    const staleVersion = new Date(start).toISOString();
    expect((detail.body as { updatedAt: string }).updatedAt).not.toBe(staleVersion);
    const before = distributionState(applicationId);
    const beforeQuantity = Number(sqlite.prepare("SELECT quantity FROM ticket_ticket_applications WHERE id = ?").get(applicationId)?.quantity);

    const response = await api("updateTicketApplication", {
      as: "b", resourceId: applicationId, method: "PATCH", input: { quantity: 2, updatedAt: staleVersion },
    });
    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({ code: "stale_version" });
    expect(distributionState(applicationId)).toEqual(before);
    expect(Number(sqlite.prepare("SELECT quantity FROM ticket_ticket_applications WHERE id = ?").get(applicationId)?.quantity)).toBe(beforeQuantity);
  });

  it("TD-33 rolls back the application update and distribution deletion when a later statement fails", async () => {
    const applicationId = await createSmartApplication();
    expect((await putDistributions(applicationId, [distributionInputItem(3, { guestName: "母" })])).status).toBe(200);
    const before = distributionState(applicationId);
    const originalBatch = db.batch.bind(db);
    db.batch = async <T,>(statements: GroupStatement[]): Promise<{ results: T[] }[]> =>
      originalBatch<T>([...statements, db.prepare("INSERT INTO missing_table VALUES (1)")]);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let response: Awaited<ReturnType<typeof api>>;
    try {
      response = await patch(applicationId, { quantity: 2 });
      expect(log).toHaveBeenCalledExactlyOnceWith("api_unhandled_error", "updateTicketApplication", "Error");
    } finally {
      db.batch = originalBatch;
      log.mockRestore();
    }

    expect(response.status).not.toBe(200);
    expect(distributionState(applicationId)).toEqual(before);
    expect(Number(sqlite.prepare("SELECT quantity FROM ticket_ticket_applications WHERE id = ?").get(applicationId)?.quantity)).toBe(3);
  });

  it("TD-35 lets only one overlapping application write or distribution save win", async () => {
    const applicationId = await createSmartApplication();
    const detail = await api("ticketApplication", { as: "b", resourceId: applicationId });
    const version = (detail.body as { updatedAt: string }).updatedAt;
    const [patched, saved] = await Promise.all([
      api("updateTicketApplication", {
        as: "b", resourceId: applicationId, method: "PATCH", input: { saleName: "同時に直す", updatedAt: version },
      }),
      api("saveTicketDistributions", {
        as: "b", resourceId: applicationId, method: "PUT",
        input: { updatedAt: version, items: [distributionInputItem(1, { userId: users.b.user })] },
      }),
    ]);

    expect([patched.status, saved.status].sort()).toEqual([200, 409]);
    const loser = patched.status === 200 ? saved : patched;
    expect(loser.body).toMatchObject({ code: "stale_version" });
    const stored = sqlite.prepare("SELECT sale_name AS saleName FROM ticket_ticket_applications WHERE id = ?")
      .get(applicationId) as { saleName: string };
    if (patched.status === 200) {
      expect(stored.saleName).toBe("同時に直す");
      expect(distributionRows(applicationId)).toEqual([]);
    } else {
      expect(stored.saleName).toBe("FC先行");
      expect(distributionRows(applicationId)).toEqual([{ seq: 1, userId: users.b.user, guestName: null, distributedAt: null }]);
    }
  });

  it("TD-36 rejects malformed request shapes before any database write", async () => {
    const applicationId = await createSmartApplication();
    const detail = await api("ticketApplication", { as: "b", resourceId: applicationId });
    const updatedAt = (detail.body as { updatedAt: string }).updatedAt;
    const before = distributionState(applicationId);
    for (const input of [
      { items: [] },
      { updatedAt, items: {} },
      { updatedAt, items: [], unknown: true },
      { updatedAt, items: [{ ...distributionInputItem(1), unknown: true }] },
      { updatedAt, items: [{ ...distributionInputItem(1), seq: 1.5 }] },
    ]) {
      const response = await api("saveTicketDistributions", {
        as: "b", resourceId: applicationId, method: "PUT", input,
      });
      expect(response.status).toBe(422);
      expect(response.body).toMatchObject({ code: "invalid_input" });
    }
    expect(distributionState(applicationId)).toEqual(before);
  });

  it("TD-37 rolls back deletion, insertion and version update when a later statement fails", async () => {
    const applicationId = await createSmartApplication();
    expect((await putDistributions(applicationId, [distributionInputItem(1, { guestName: "母", distributed: true })])).status).toBe(200);
    const before = distributionState(applicationId);
    const originalBatch = db.batch.bind(db);
    db.batch = async <T,>(statements: GroupStatement[]): Promise<{ results: T[] }[]> =>
      originalBatch<T>([...statements, db.prepare("INSERT INTO missing_table VALUES (1)")]);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let response: Awaited<ReturnType<typeof api>>;
    try {
      response = await putDistributions(applicationId, [distributionInputItem(2, { userId: users.b.user })]);
      expect(log).toHaveBeenCalledExactlyOnceWith("api_unhandled_error", "saveTicketDistributions", "Error");
    } finally {
      db.batch = originalBatch;
      log.mockRestore();
    }

    expect(response.status).not.toBe(200);
    expect(distributionState(applicationId)).toEqual(before);
  });

  it("regression: saves 95 and 99 distinct member recipients within the D1 bind limit", async () => {
    const recipientIds = [users.a.user, users.b.user, ...addActiveMembers(97)];
    expect(new Set(recipientIds).size).toBe(99);

    for (const recipientCount of [95, 99]) {
      const applicationId = await createSmartApplication({ quantity: 99 });
      const items = allDistributionItems(99).map((item, index) => ({
        ...item,
        userId: index < recipientCount ? recipientIds[index] : null,
      }));
      const response = await putDistributions(applicationId, items);
      expect(response.status).toBe(200);
      expect(distributionRows(applicationId)).toHaveLength(recipientCount);
      expect(distributionRows(applicationId).filter((row) => row.userId !== null)).toHaveLength(recipientCount);
    }
  });
});
