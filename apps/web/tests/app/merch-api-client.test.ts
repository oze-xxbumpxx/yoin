import { describe, expect, it, vi } from "vitest";
import { createRegistrationApi } from "../../src/app/registration";
import { appQueryKeys, merchInvalidationKeys } from "../../src/app/app-cache";
import { createSessionStore } from "../../src/app/session";
import {
  formatMerchAmount,
  formatMerchItemQuantity,
  formatMerchQuantity,
  formatMerchTotalQuantity,
  merchImagesPausedMessage,
  merchItemInitial,
} from "../../src/app/merch-utils";

const origin = "https://yoin.example";
const owner = { kind: "concert" as const, id: "concert" };

describe("merch API client", () => {
  it("uses the merch paths, methods, bodies, and headers", async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const request = input as Request;
      if (request.method === "DELETE") return new Response(null, { status: 204 });
      if (request.url.includes("/images/")) {
        return new Response(new Blob(["image-body"], { type: "image/jpeg" }), {
          status: 200,
          headers: { "Content-Type": "image/jpeg" },
        });
      }
      return Response.json({});
    });
    const api = createRegistrationApi(origin, fetcher);
    const imageBytes = new TextEncoder().encode("fake-image").buffer;

    await api.uploadMerchImage("group", imageBytes, "image/jpeg");
    const image = await api.readMerchImage("group", "groups/group/items/item/upload id");
    await api.merchDrafts("group");
    await api.createMerchDraft("group", {
      id: "draft",
      name: "Tシャツ",
      price: 5000,
      owner,
      uploadKey: "uploads/group/user/upload",
    });
    await api.updateMerchDraft("group", "draft", { name: "タオル", price: null, owner, uploadKey: null });
    await api.deleteMerchDraft("group", "draft");
    await api.confirmMerchDraft("group", "draft", { itemId: "item" });
    await api.updateMerchItem("group", "item", { name: "タオル", price: null, uploadKey: null });
    await api.deleteMerchItem("group", "item");
    await api.merchItemDeletionImpact("group", "item");
    await api.merchSummary("group", "concert");
    await api.merchList("group", "concert");
    await api.putMerchRequest("group", "concert", "item", { quantity: 3 });
    await api.deleteMerchRequest("group", "concert", "item");
    await api.putMerchBuyer("group", "concert", "item", { userId: "member" });
    await api.deleteMerchBuyer("group", "concert", "item");
    await api.putMerchPurchaseStatus("group", "concert", "item", { purchaseStatus: null });
    await api.myMerchPurchases("group", "concert");
    await api.myMerchRequests("group", "concert");

    expect(image.contentType).toBe("image/jpeg");
    expect(await image.body.text()).toBe("image-body");
    const requests = fetcher.mock.calls.map(([request]) => request as Request);
    expect(requests.map(({ url, method }) => [url, method])).toEqual([
      [origin + "/api/groups/group/image-uploads", "POST"],
      [origin + "/api/groups/group/images/groups/group/items/item/upload%20id", "GET"],
      [origin + "/api/groups/group/merch-drafts", "GET"],
      [origin + "/api/groups/group/merch-drafts", "POST"],
      [origin + "/api/groups/group/merch-drafts/draft", "PATCH"],
      [origin + "/api/groups/group/merch-drafts/draft", "DELETE"],
      [origin + "/api/groups/group/merch-drafts/draft/confirm", "POST"],
      [origin + "/api/groups/group/merch-items/item", "PATCH"],
      [origin + "/api/groups/group/merch-items/item", "DELETE"],
      [origin + "/api/groups/group/merch-items/item/deletion-impact", "GET"],
      [origin + "/api/groups/group/concerts/concert/merch-summary", "GET"],
      [origin + "/api/groups/group/concerts/concert/merch-list", "GET"],
      [origin + "/api/groups/group/concerts/concert/merch-list/requests/item", "PUT"],
      [origin + "/api/groups/group/concerts/concert/merch-list/requests/item", "DELETE"],
      [origin + "/api/groups/group/concerts/concert/merch-list/buyers/item", "PUT"],
      [origin + "/api/groups/group/concerts/concert/merch-list/buyers/item", "DELETE"],
      [origin + "/api/groups/group/concerts/concert/merch-list/buyers/item/purchase-status", "PUT"],
      [origin + "/api/groups/group/concerts/concert/merch-list/my-purchases", "GET"],
      [origin + "/api/groups/group/concerts/concert/merch-list/my-requests", "GET"],
    ]);

    expect(requests[0].headers.get("content-type")).toBe("image/jpeg");
    expect(await requests[0].text()).toBe("fake-image");
    expect(requests[3].headers.get("content-type")).toBe("application/json");
    expect(await requests[3].json()).toEqual({
      id: "draft",
      name: "Tシャツ",
      price: 5000,
      owner,
      uploadKey: "uploads/group/user/upload",
    });
    expect(await requests[4].json()).toEqual({ name: "タオル", price: null, owner, uploadKey: null });
    expect(requests[5].body).toBeNull();
    expect(await requests[6].json()).toEqual({ itemId: "item" });
    expect(await requests[7].json()).toEqual({ name: "タオル", price: null, uploadKey: null });
    expect(requests[8].body).toBeNull();
    expect(await requests[12].json()).toEqual({ quantity: 3 });
    expect(requests[13].body).toBeNull();
    expect(await requests[14].json()).toEqual({ userId: "member" });
    expect(requests[15].body).toBeNull();
    expect(await requests[16].json()).toEqual({ purchaseStatus: null });
  });

  it("posts a Blob as the image body instead of converting it to JSON", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ uploadKey: "uploads/group/user/upload" }));
    const api = createRegistrationApi(origin, fetcher);
    const blob = new Blob(["blob-image"], { type: "image/png" });

    await expect(api.uploadMerchImage("group", blob, "image/png")).resolves.toEqual({ uploadKey: "uploads/group/user/upload" });
    const [request] = fetcher.mock.calls.map(([input]) => input as Request);
    expect(request.headers.get("content-type")).toBe("image/png");
    expect(await request.text()).toBe("blob-image");
  });

  it("keeps limit_reached and retry_later problem responses readable", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({
        code: "limit_reached",
        errors: [{ path: "image", code: "too_big" }],
        blockers: { ticketApplications: 1, setlistItems: 2, attendances: 3, merchItems: 4, merchLists: 5 },
      }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ code: "retry_later" }, { status: 409 }));
    const api = createRegistrationApi(origin, fetcher);

    await expect(api.uploadMerchImage("group", new ArrayBuffer(1), "image/jpeg")).rejects.toMatchObject({
      status: 409,
      code: "limit_reached",
      errors: [{ path: "image", code: "too_big" }],
      blockers: { ticketApplications: 1, setlistItems: 2, attendances: 3, merchItems: 4, merchLists: 5 },
    });
    await expect(api.confirmMerchDraft("group", "draft", { itemId: "item" })).rejects.toMatchObject({
      status: 409,
      code: "retry_later",
    });
  });

  it("returns session-scoped query keys and the invalidation key set shared by merch screens", () => {
    const store = createSessionStore();
    const session = store.startSession("user");
    expect(appQueryKeys.merchList(session, "group", "concert")).toEqual(["user", "user", "group", "group", "merch-list", "concert"]);
    expect(appQueryKeys.merchMyPurchases(session, "group", "concert")).toEqual(["user", "user", "group", "group", "merch-my-purchases", "concert"]);
    expect(appQueryKeys.merchMyRequests(session, "group", "concert")).toEqual(["user", "user", "group", "group", "merch-my-requests", "concert"]);
    expect(appQueryKeys.merchSummary(session, "group", "concert")).toEqual(["user", "user", "group", "group", "merch-summary", "concert"]);
    expect(appQueryKeys.merchDrafts(session, "group")).toEqual(["user", "user", "group", "group", "merch-drafts"]);
    expect(merchInvalidationKeys(session, "group", "concert")).toEqual([
      ["user", "user", "group", "group", "merch-list", "concert"],
      ["user", "user", "group", "group", "merch-my-purchases", "concert"],
      ["user", "user", "group", "group", "merch-my-requests", "concert"],
      ["user", "user", "group", "group", "merch-summary", "concert"],
    ]);
    store.stopSession();
  });
});

describe("merch display utils", () => {
  it("formats amounts, quantities, item initials, and the paused-image message", () => {
    expect(formatMerchAmount(12500)).toBe("¥12,500");
    expect(formatMerchAmount(0)).toBe("¥0");
    expect(formatMerchAmount(null)).toBe("価格なし");
    expect(formatMerchQuantity(3)).toBe("3点");
    expect(formatMerchItemQuantity(3)).toBe("× 3");
    expect(formatMerchTotalQuantity(3)).toBe("欲しい数 3");
    expect(merchItemInitial(" タオル")).toBe("タ");
    expect(merchItemInitial("😀グッズ")).toBe("😀");
    expect(merchImagesPausedMessage()).toBe("今月は画像を表示できません");
  });
});
