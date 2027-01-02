// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { appQueryKeys, merchInvalidationKeys } from "../../src/app/app-cache";
import type { MerchList, MerchPurchaseItem, MerchPurchaseList, MerchPurchaseStatusInput } from "../../src/app/merch-api";
import { RegistrationError } from "../../src/app/registration";
import { renderConcertApp } from "./concert-test-utils";

const concertId = "00000000-0000-7000-8000-000000000101";
const itemId = "00000000-0000-7000-8000-000000000401";
const towelId = "00000000-0000-7000-8000-000000000402";
const path = `/groups/band/concerts/${concertId}/merch/buy`;

function purchaseItem(overrides: Partial<MerchPurchaseItem> = {}): MerchPurchaseItem {
  return {
    id: itemId,
    name: "Tシャツ",
    price: 2000,
    imageUrl: "/api/groups/band/images/groups/band/items/tshirt/image",
    owner: { kind: "tour", id: "00000000-0000-7000-8000-000000000201" },
    position: 1,
    totalQuantity: 4,
    requests: [
      { userId: "user", displayName: "User", quantity: 1 },
      { userId: "b", displayName: "B", quantity: 2 },
      { userId: "c", displayName: "C", quantity: 1 },
    ],
    purchaseStatus: null,
    amount: 8000,
    ...overrides,
  };
}

function purchaseList(overrides: Partial<MerchPurchaseList> = {}): MerchPurchaseList {
  return {
    items: [purchaseItem()],
    total: 8000,
    totalExcludingSoldOut: 8000,
    unpricedCount: 0,
    ...overrides,
  };
}

function merchList(overrides: Partial<MerchList> = {}): MerchList {
  return {
    tourItems: [],
    concertItems: [],
    imagesPaused: false,
    myDraftCount: 0,
    ...overrides,
  };
}

function renderBuyList(overrides: Parameters<typeof renderConcertApp>[1] = {}) {
  return renderConcertApp(path, {
    merchList: async () => merchList(),
    myMerchPurchases: async () => purchaseList(),
    ...overrides,
  });
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolvePromise) => { resolve = resolvePromise; });
  return { promise, resolve };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("MW-21 S-16 totals", () => {
  it("shows the total excluding sold-out items, the total for all items, and the unpriced count", async () => {
    renderBuyList({
      myMerchPurchases: async () => purchaseList({
        items: [
          purchaseItem(),
          purchaseItem({ id: towelId, name: "タオル", price: 0, totalQuantity: 2, amount: 0, position: 2 }),
          purchaseItem({
            id: "00000000-0000-7000-8000-000000000403",
            name: "ペンライト",
            price: null,
            imageUrl: null,
            totalQuantity: 1,
            amount: null,
            position: 3,
          }),
          purchaseItem({
            id: "00000000-0000-7000-8000-000000000404",
            name: "パンフレット",
            price: 3000,
            totalQuantity: 1,
            amount: 3000,
            purchaseStatus: "sold_out",
            position: 4,
          }),
        ],
        total: 11000,
        totalExcludingSoldOut: 8000,
        unpricedCount: 1,
      }),
    });

    expect(await screen.findByText("売り切れを除いた合計")).toBeTruthy();
    const totals = within(screen.getByRole("region", { name: "合計" }));
    expect(totals.getByText("¥8,000")).toBeTruthy();
    expect(totals.getByText("全品の合計")).toBeTruthy();
    expect(totals.getByText("¥11,000")).toBeTruthy();
    expect(screen.getByText("価格なしの1件は合計に入っていません")).toBeTruthy();
    expect(screen.getByText("価格なし")).toBeTruthy();
  });
});

describe("MW-22 S-16 requester breakdown", () => {
  it("shows the total quantity, the own row as 自分, other requester rows, and the amount", async () => {
    renderBuyList();

    expect(await screen.findByRole("heading", { name: /Tシャツ/ })).toBeTruthy();
    expect(screen.getByText("× 4")).toBeTruthy();
    expect(screen.getByText("自分 1・B 2・C 1")).toBeTruthy();
    expect(screen.getAllByText("¥8,000").length).toBeGreaterThan(0);
  });

  it("uses the item image URL when images are not paused", async () => {
    renderBuyList();

    const image = await screen.findByRole("img", { name: "Tシャツの写真" });
    expect(image.getAttribute("src")).toBe("/api/groups/band/images/groups/band/items/tshirt/image");
  });
});

describe("MW-23 S-16 purchase status", () => {
  it("puts 買えた, reloads the merch queries, and shows the total returned after the change", async () => {
    let purchases = purchaseList();
    const putMerchPurchaseStatus = vi.fn(async (_group: string, _concert: string, _item: string, input: MerchPurchaseStatusInput) => {
      purchases = purchaseList({
        items: [purchaseItem({ purchaseStatus: input.purchaseStatus })],
        total: 8000,
        totalExcludingSoldOut: input.purchaseStatus === "sold_out" ? 0 : 8000,
      });
      return { itemId, purchaseStatus: input.purchaseStatus };
    });
    const { store } = renderBuyList({
      myMerchPurchases: async () => purchases,
      putMerchPurchaseStatus,
    });

    const boughtButton = await screen.findByRole("button", { name: "Tシャツの買えた" });
    const soldOutButton = screen.getByRole("button", { name: "Tシャツの売り切れ" });
    expect(boughtButton.getAttribute("aria-pressed")).toBe("false");
    expect(soldOutButton.getAttribute("aria-pressed")).toBe("false");
    expect(boughtButton.className).toContain("min-h-11");
    expect(soldOutButton.className).toContain("min-h-11");
    await waitFor(() => expect(store.getSnapshot()).not.toBeNull());
    const queryClient = store.getSnapshot()?.queryClient;
    expect(queryClient).toBeDefined();
    const invalidateQueries = vi.spyOn(queryClient!, "invalidateQueries");

    fireEvent.click(boughtButton);

    await waitFor(() => expect(putMerchPurchaseStatus).toHaveBeenCalledTimes(1));
    expect(putMerchPurchaseStatus).toHaveBeenCalledWith("band", concertId, itemId, { purchaseStatus: "bought" });
    const invalidatedKeys = invalidateQueries.mock.calls.map((call) => (call[0] as { queryKey: readonly unknown[] }).queryKey);
    for (const key of merchInvalidationKeys(store.getSnapshot()!, "band", concertId)) {
      expect(invalidatedKeys).toContainEqual(key);
    }
    await waitFor(() => expect(screen.getByRole("button", { name: "Tシャツの買えた" }).getAttribute("aria-pressed")).toBe("true"));
  });

  it("shows the confirmed status and recalculated total before the reload finishes", async () => {
    const reload = deferred<MerchPurchaseList>();
    let purchaseReads = 0;
    const myMerchPurchases = vi.fn(async () => {
      purchaseReads += 1;
      return purchaseReads === 1 ? purchaseList() : reload.promise;
    });
    const putMerchPurchaseStatus = vi.fn(async () => ({ itemId, purchaseStatus: "sold_out" as const }));
    renderBuyList({ myMerchPurchases, putMerchPurchaseStatus });

    fireEvent.click(await screen.findByRole("button", { name: "Tシャツの売り切れ" }));

    await waitFor(() => expect(putMerchPurchaseStatus).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(myMerchPurchases).toHaveBeenCalledTimes(2));
    const totals = within(screen.getByRole("region", { name: "合計" }));
    expect(totals.getByText("¥0")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Tシャツの売り切れ" }).getAttribute("aria-pressed")).toBe("true");

    reload.resolve(purchaseList({
      items: [purchaseItem({ purchaseStatus: "sold_out" })],
      totalExcludingSoldOut: 0,
    }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Tシャツの売り切れ" }).getAttribute("aria-pressed")).toBe("true"));
  });

  it("puts 売り切れ and pressing the selected button again clears the status", async () => {
    let purchases = purchaseList({ items: [purchaseItem({ purchaseStatus: "bought" })] });
    const putMerchPurchaseStatus = vi.fn(async (_group: string, _concert: string, _item: string, input: MerchPurchaseStatusInput) => {
      purchases = purchaseList({ items: [purchaseItem({ purchaseStatus: input.purchaseStatus })] });
      return { itemId, purchaseStatus: input.purchaseStatus };
    });
    renderBuyList({
      myMerchPurchases: async () => purchases,
      putMerchPurchaseStatus,
    });

    const initialBoughtButton = await screen.findByRole("button", { name: "Tシャツの買えた" });
    expect(initialBoughtButton.getAttribute("aria-pressed")).toBe("true");
    expect(initialBoughtButton.className).toContain("bg-status-success");
    expect(screen.getByRole("button", { name: "Tシャツの売り切れ" }).getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(screen.getByRole("button", { name: "Tシャツの売り切れ" }));
    await waitFor(() => expect(putMerchPurchaseStatus).toHaveBeenCalledWith("band", concertId, itemId, { purchaseStatus: "sold_out" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Tシャツの売り切れ" }).getAttribute("aria-pressed")).toBe("true"));
    expect(screen.getByRole("button", { name: "Tシャツの売り切れ" }).className).toContain("bg-status-danger");

    fireEvent.click(screen.getByRole("button", { name: "Tシャツの売り切れ" }));
    await waitFor(() => expect(putMerchPurchaseStatus).toHaveBeenCalledWith("band", concertId, itemId, { purchaseStatus: null }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Tシャツの売り切れ" }).getAttribute("aria-pressed")).toBe("false"));
  });

  it("sends only one update when another button is pressed while the save is pending", async () => {
    const save = deferred<{ itemId: string; purchaseStatus: "bought" }>();
    const putMerchPurchaseStatus = vi.fn(() => save.promise);
    renderBuyList({ putMerchPurchaseStatus });

    fireEvent.click(await screen.findByRole("button", { name: "Tシャツの買えた" }));
    fireEvent.click(screen.getByRole("button", { name: "Tシャツの売り切れ" }));

    expect(putMerchPurchaseStatus).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Tシャツの買えた" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Tシャツの売り切れ" })).toHaveProperty("disabled", true);

    save.resolve({ itemId, purchaseStatus: "bought" });
    await waitFor(() => expect(screen.getByRole("button", { name: "Tシャツの買えた" })).toHaveProperty("disabled", false));
  });

  it("shows an error and does not invalidate the queries when the status update fails", async () => {
    const putMerchPurchaseStatus = vi.fn(async () => {
      throw new RegistrationError(500, "internal");
    });
    const { store } = renderBuyList({ putMerchPurchaseStatus });
    await screen.findByRole("button", { name: "Tシャツの買えた" });
    await waitFor(() => expect(store.getSnapshot()).not.toBeNull());
    const queryClient = store.getSnapshot()?.queryClient;
    expect(queryClient).toBeDefined();
    const invalidateQueries = vi.spyOn(queryClient!, "invalidateQueries");

    fireEvent.click(screen.getByRole("button", { name: "Tシャツの買えた" }));

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText("処理できませんでした。時間をおいて、もう一度お試しください。")).toBeTruthy();
    expect(invalidateQueries).not.toHaveBeenCalled();
  });

  it.each([
    ["not_found", 404],
    ["forbidden", 403],
  ] as const)("reloads the purchase list and explains the change when the status update fails with %s", async (code, status) => {
    let purchases = purchaseList();
    const myMerchPurchases = vi.fn(async () => purchases);
    const putMerchPurchaseStatus = vi.fn(async () => {
      purchases = purchaseList({ items: [], total: 0, totalExcludingSoldOut: 0 });
      throw new RegistrationError(status, code);
    });
    renderBuyList({ myMerchPurchases, putMerchPurchaseStatus });

    fireEvent.click(await screen.findByRole("button", { name: "Tシャツの買えた" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("担当か品目が変わったため、印を付けられませんでした。最新の一覧を確かめてください。");
    expect(alert.textContent).not.toContain("グループが見つかりません。");
    await waitFor(() => expect(screen.getByRole("heading", { name: "買う物は、まだありません" })).toBeTruthy());
    expect(screen.queryByRole("heading", { name: /Tシャツ/ })).toBeNull();
    expect(myMerchPurchases).toHaveBeenCalledTimes(2);
  });
});

describe("S-16 load failure", () => {
  it("keeps the loaded list and offers retry when a later reload fails", async () => {
    let failList = false;
    const merchListMock = vi.fn(async () => {
      if (failList) throw new Error("temporary network failure");
      return merchList();
    });
    const purchasesMock = vi.fn(async () => purchaseList());
    const { store } = renderBuyList({ merchList: merchListMock, myMerchPurchases: purchasesMock });
    expect(await screen.findByRole("heading", { name: /Tシャツ/ })).toBeTruthy();
    await waitFor(() => expect(store.getSnapshot()).not.toBeNull());
    const queryClient = store.getSnapshot()?.queryClient;
    expect(queryClient).toBeDefined();

    failList = true;
    vi.useFakeTimers();
    void queryClient!.invalidateQueries({ queryKey: appQueryKeys.merchList(store.getSnapshot() ?? null, "band", concertId) });
    await vi.advanceTimersByTimeAsync(10_000);

    await vi.waitFor(() => expect(screen.getByRole("alert").textContent).toContain("通信を確かめて、時間をおいてもう一度お試しください。"));
    expect(screen.getByRole("heading", { name: /Tシャツ/ })).toBeTruthy();
    expect(screen.getByText("売り切れを除いた合計")).toBeTruthy();
    expect(purchasesMock).toHaveBeenCalledTimes(1);

    failList = false;
    fireEvent.click(screen.getByRole("button", { name: "もう一度読み込む" }));
    await vi.waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.getByRole("heading", { name: /Tシャツ/ })).toBeTruthy();
  });

  it("does not bring back the cached buy list when a failure follows not_found", async () => {
    let failure: "not_found" | "network" | null = null;
    const merchListMock = vi.fn(async () => {
      if (failure === "not_found") throw new RegistrationError(404, "not_found");
      if (failure === "network") throw new Error("network down");
      return merchList();
    });
    const { store } = renderBuyList({ merchList: merchListMock });
    expect(await screen.findByRole("heading", { name: /Tシャツ/ })).toBeTruthy();
    await waitFor(() => expect(store.getSnapshot()).not.toBeNull());
    const queryClient = store.getSnapshot()?.queryClient;
    expect(queryClient).toBeDefined();

    failure = "not_found";
    await queryClient!.invalidateQueries({ queryKey: appQueryKeys.merchList(store.getSnapshot() ?? null, "band", concertId) });
    expect(await screen.findByText("公演が見つかりません。すでに削除されている可能性があります。")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /Tシャツ/ })).toBeNull();

    failure = "network";
    await queryClient!.invalidateQueries({ queryKey: appQueryKeys.merchList(store.getSnapshot() ?? null, "band", concertId) });
    await waitFor(() => expect(merchListMock.mock.calls.length).toBeGreaterThan(2));
    expect(screen.queryByRole("heading", { name: /Tシャツ/ })).toBeNull();
  });

  it("shows a retry button, reloads only the failed query, and does not expose the exception message", async () => {
    vi.useFakeTimers();
    let listCalls = 0;
    let failList = true;
    const merchListMock = vi.fn(async () => {
      listCalls += 1;
      if (failList) throw new Error("secret-token-in-message");
      return merchList();
    });
    const purchasesMock = vi.fn(async () => purchaseList());
    renderBuyList({ merchList: merchListMock, myMerchPurchases: purchasesMock });
    await vi.advanceTimersByTimeAsync(10_000);

    await vi.waitFor(() => expect(screen.getByRole("alert").textContent).toContain("通信を確かめて、時間をおいてもう一度お試しください。"));
    expect(screen.getByRole("alert").textContent).not.toContain("secret-token-in-message");
    const listCallsBeforeRetry = listCalls;

    failList = false;
    fireEvent.click(screen.getByRole("button", { name: "もう一度読み込む" }));

    await vi.waitFor(() => expect(screen.getByRole("heading", { name: /Tシャツ/ })).toBeTruthy());
    expect(merchListMock).toHaveBeenCalledTimes(listCallsBeforeRetry + 1);
    expect(purchasesMock).toHaveBeenCalledTimes(1);
  });
});

describe("MW-24 S-16 empty and paused images", () => {
  it("shows the empty state from the sample when there are no purchase items", async () => {
    renderBuyList({
      myMerchPurchases: async () => purchaseList({ items: [], total: 0, totalExcludingSoldOut: 0 }),
    });

    expect(await screen.findByRole("heading", { name: "買う物は、まだありません" })).toBeTruthy();
    expect(screen.getByText("購入を担当する品目がここに並びます。")).toBeTruthy();
    expect(screen.queryByText("売り切れを除いた合計")).toBeNull();
  });

  it("reads merch-list on a direct visit, shows the paused-image notice, and does not render the image URL", async () => {
    const merchListMock = vi.fn(async () => merchList({ imagesPaused: true }));
    renderBuyList({
      merchList: merchListMock,
      myMerchPurchases: async () => purchaseList({
        items: [
          purchaseItem(),
          purchaseItem({ id: towelId, name: "タオル", imageUrl: null, price: 0, totalQuantity: 1, amount: 0, position: 2 }),
        ],
      }),
    });

    expect((await screen.findAllByText("今月は写真を表示できません")).length).toBe(1);
    expect(merchListMock).toHaveBeenCalledWith("band", concertId);
    expect(screen.queryByRole("img", { name: "Tシャツの写真" })).toBeNull();
    expect(document.querySelector('img[src^="/api/groups/band/images/"]')).toBeNull();
  });
});
