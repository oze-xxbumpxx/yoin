import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  allDistributionItems, api, applicationVersion, createSmartApplication, distributionInputItem, distributionRows, distributionState,
  patch, putDistributions, setupTicketDistributionFixtures, users,
} from "./ticket-distribution-test-utils.ts";

setupTicketDistributionFixtures();

describe("TR01 ticket distribution properties", () => {
it("TP-01 never leaves distributions beyond the quantity or under convenience pickup", async () => {
    const recipient = fc.constantFrom("member", "guest", "none");
    const assignment = fc.record({ recipient, distributed: fc.boolean() });
    const command = fc.oneof(
      fc.record({
        kind: fc.constant("patch"), quantity: fc.integer({ min: 1, max: 6 }),
        pickupMethod: fc.constantFrom("smart", "convenience"),
      }),
      fc.record({ kind: fc.constant("save"), assignments: fc.array(assignment, { minLength: 6, maxLength: 6 }) }),
    );
    await fc.assert(fc.asyncProperty(fc.array(command, { minLength: 1, maxLength: 12 }), async (commands) => {
      const applicationId = await createSmartApplication({ quantity: 3 }, "a");
      let quantity = 3;
      let pickupMethod: "smart" | "convenience" = "smart";
      for (const command of commands) {
        if (command.kind === "patch") {
          const response = await patch(applicationId, { quantity: command.quantity, pickupMethod: command.pickupMethod }, "a");
          expect(response.status).toBe(200);
          quantity = command.quantity;
          pickupMethod = command.pickupMethod;
        } else {
          const items = allDistributionItems(quantity).map((item, index) => {
            const generated = command.assignments[index];
            if (generated === undefined || generated.recipient === "none") return { ...item, distributed: generated?.distributed ?? false };
            return {
              ...item,
              userId: generated.recipient === "member" ? users.a.user : null,
              guestName: generated.recipient === "guest" ? `ゲスト${item.seq}` : null,
              distributed: generated.distributed,
            };
          });
          const response = await putDistributions(applicationId, items, { as: "a" });
          expect(response.status).toBe(pickupMethod === "smart" ? 200 : 422);
        }
        const rows = distributionRows(applicationId);
        expect(rows.every((row) => row.seq <= quantity)).toBe(true);
        if (pickupMethod === "convenience") expect(rows).toEqual([]);
      }
    }), { numRuns: 15 });
  });

  it("TP-02 leaves state unchanged when the exact same body is resent", async () => {
    const recipient = fc.constantFrom("member", "guest", "none");
    const assignment = fc.record({ recipient, distributed: fc.boolean() });
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 1, max: 5 }), fc.array(assignment, { minLength: 5, maxLength: 5 }),
      async (quantity, assignments) => {
        const applicationId = await createSmartApplication({ quantity }, "a");
        const items = allDistributionItems(quantity).map((item, index) => {
          const generated = assignments[index];
          if (generated === undefined || generated.recipient === "none") return { ...item, distributed: generated?.distributed ?? false };
          return {
            ...item,
            userId: generated.recipient === "member" ? users.a.user : null,
            guestName: generated.recipient === "guest" ? `ゲスト${item.seq}` : null,
            distributed: generated.distributed,
          };
        });
        const detail = await api("ticketApplication", { as: "a", resourceId: applicationId });
        const updatedAt = (detail.body as { updatedAt: string }).updatedAt;
        const first = await putDistributions(applicationId, items, { as: "a", updatedAt });
        expect(first.status).toBe(200);
        const before = distributionState(applicationId);
        const second = await putDistributions(applicationId, items, { as: "a", updatedAt });
        expect(second.status).toBe(409);
        expect(second.body).toMatchObject({ code: "stale_version" });
        expect(distributionState(applicationId)).toEqual(before);
      },
    ), { numRuns: 15 });
  });

  it("TP-03 never stores a row where member and guest coexist", async () => {
    await fc.assert(fc.asyncProperty(fc.boolean(), fc.boolean(), fc.boolean(), async (useUser, useGuest, distributed) => {
      const applicationId = await createSmartApplication({ quantity: 1 }, "a");
      const item = distributionInputItem(1, {
        userId: useUser ? users.b.user : null,
        guestName: useGuest ? "ゲスト" : null,
        distributed,
      });
      const response = await putDistributions(applicationId, [item], { as: "a" });
      const rows = distributionRows(applicationId);
      if (useUser && useGuest) {
        expect(response.status).toBe(422);
        expect(rows).toEqual([]);
      } else {
        expect(response.status).toBe(200);
        expect(rows.every((row) => !(row.userId !== null && row.guestName !== null))).toBe(true);
        if (!useUser && !useGuest && !distributed) {
          expect(rows).toEqual([]);
        } else if (!useUser && !useGuest && distributed) {
          expect(rows).toEqual([{ seq: 1, userId: null, guestName: null, distributedAt: expect.any(Number) }]);
        } else {
          expect(rows).toHaveLength(1);
          expect(rows[0]).toMatchObject({ seq: 1, userId: useUser ? users.b.user : null, guestName: useGuest ? "ゲスト" : null });
        }
      }
    }), { numRuns: 20 });
  });

  it("TP-04 is idempotent when the same items are saved again with the latest version", async () => {
    const recipient = fc.constantFrom("member", "guest", "none");
    const assignment = fc.record({ recipient, distributed: fc.boolean() });
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 1, max: 5 }), fc.array(assignment, { minLength: 5, maxLength: 5 }),
      async (quantity, assignments) => {
        const applicationId = await createSmartApplication({ quantity }, "a");
        const items = allDistributionItems(quantity).map((item, index) => {
          const generated = assignments[index];
          if (generated === undefined || generated.recipient === "none") return { ...item, distributed: generated?.distributed ?? false };
          return {
            ...item,
            userId: generated.recipient === "member" ? users.a.user : null,
            guestName: generated.recipient === "guest" ? `ゲスト${item.seq}` : null,
            distributed: generated.distributed,
          };
        });
        expect((await putDistributions(applicationId, items, { as: "a" })).status).toBe(200);
        const beforeRows = distributionRows(applicationId);
        const beforeVersion = applicationVersion(applicationId);
        expect((await putDistributions(applicationId, items, { as: "a" })).status).toBe(200);
        expect(distributionRows(applicationId)).toEqual(beforeRows);
        expect(applicationVersion(applicationId)).toBeGreaterThan(beforeVersion);
      },
    ), { numRuns: 15 });
  });
});
