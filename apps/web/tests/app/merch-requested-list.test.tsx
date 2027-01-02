// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { appQueryKeys } from "../../src/app/app-cache";
import type { MerchList, MerchListItem, MerchRequestedItem, MerchRequestedList } from "../../src/app/merch-api";
import { RegistrationError } from "../../src/app/registration";
import { renderConcertApp } from "./concert-test-utils";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const groupId = "band";
const concertId = "00000000-0000-7000-8000-000000000201";
const requestedPath = `/groups/${groupId}/concerts/${concertId}/merch/requested`;

async function expectItemQuantity(name: string, quantity: string) {
  const nameElement = await screen.findByText(name);
  expect(nameElement.nextElementSibling?.textContent).toBe(quantity);
  return nameElement;
}

function merchItem(overrides: Partial<MerchListItem> = {}): MerchListItem {
  return {
    id: "item-other",
    name: "会場限定ポスター",
    price: 1200,
    imageUrl: null,
    owner: { kind: "concert", id: concertId },
    position: 1,
    totalQuantity: 3,
    myQuantity: 0,
    requests: [{ userId: "other-user", displayName: "ほかの人", quantity: 3 }],
    buyer: null,
    purchaseStatus: null,
    ...overrides,
  };
}

function merchList(overrides: Partial<MerchList> = {}): MerchList {
  return {
    tourItems: [],
    concertItems: [merchItem()],
    imagesPaused: false,
    myDraftCount: 0,
    ...overrides,
  };
}

function requestedItem(overrides: Partial<MerchRequestedItem> = {}): MerchRequestedItem {
  return {
    id: "item-shirt",
    name: "Tシャツ",
    price: 5000,
    imageUrl: "/api/groups/band/images/groups/band/items/item-shirt/image",
    owner: { kind: "concert", id: concertId },
    position: 1,
    quantity: 2,
    buyer: { userId: "user-shiro", displayName: "しろ" },
    purchaseStatus: "bought",
    amount: 10000,
    ...overrides,
  };
}

function requestedList(overrides: Partial<MerchRequestedList> = {}): MerchRequestedList {
  return {
    items: [requestedItem()],
    total: 10000,
    unpricedCount: 0,
    ...overrides,
  };
}

function renderRequestedList({
  list = merchList(),
  requested = requestedList(),
}: {
  list?: MerchList;
  requested?: MerchRequestedList;
} = {}) {
  const merchListApi = vi.fn(async () => list);
  const myMerchRequests = vi.fn(async () => requested);
  renderConcertApp(requestedPath, { merchList: merchListApi, myMerchRequests });
  return { merchListApi, myMerchRequests };
}

describe("頼んだ物の画面", () => {
  test("自分が頼んだ品目だけを、担当と購入の状態つきで出す（MW-25）", async () => {
    const requested = requestedList({
      items: [
        requestedItem(),
        requestedItem({
          id: "item-towel",
          name: "タオル",
          price: 2500,
          imageUrl: null,
          position: 2,
          quantity: 1,
          buyer: null,
          purchaseStatus: null,
          amount: 2500,
        }),
        requestedItem({
          id: "item-badge",
          name: "缶バッジ",
          price: 800,
          imageUrl: null,
          position: 3,
          quantity: 1,
          buyer: { userId: "user-matsu", displayName: "まつ" },
          purchaseStatus: "sold_out",
          amount: 800,
        }),
      ],
      total: 13300,
    });
    const { merchListApi, myMerchRequests } = renderRequestedList({ requested });

    await expectItemQuantity("Tシャツ", "× 2");
    await expectItemQuantity("タオル", "× 1");
    await expectItemQuantity("缶バッジ", "× 1");
    expect(screen.getAllByText("しろ").length).toBeGreaterThan(0);
    expect(screen.getByText("まつ")).toBeTruthy();
    expect(screen.getByText("担当未定")).toBeTruthy();
    expect(screen.getByText("買えた")).toBeTruthy();
    expect(screen.getByText("まだ")).toBeTruthy();
    expect(screen.getByText("売り切れ")).toBeTruthy();
    expect(screen.getByRole("img", { name: "Tシャツの写真" }).getAttribute("src")).toBe(
      "/api/groups/band/images/groups/band/items/item-shirt/image",
    );
    expect(screen.queryByText(/会場限定ポスター/)).toBeNull();
    await waitFor(() => {
      expect(merchListApi).toHaveBeenCalledWith(groupId, concertId);
      expect(myMerchRequests).toHaveBeenCalledWith(groupId, concertId);
    });
  });

  test("長い品名でも自分の数を残す（MW-25）", async () => {
    const longName = "長".repeat(200);
    renderRequestedList({
      requested: requestedList({
        items: [requestedItem({ name: longName, quantity: 99 })],
      }),
    });

    const nameElement = await expectItemQuantity(longName, "× 99");
    const quantityElement = nameElement.nextElementSibling;
    expect(nameElement.className).toContain("line-clamp-2");
    expect(quantityElement?.className).toContain("shrink-0");
  });

  test("合計を出し、価格なしの品目が合計に入らないことを示す（MW-26）", async () => {
    const requested = requestedList({
      items: [
        requestedItem({ id: "item-band", name: "リストバンド", price: 1000, quantity: 1, amount: 1000 }),
        requestedItem({ id: "item-keychain", name: "キーホルダー", price: 2000, imageUrl: null, quantity: 1, amount: 2000 }),
        requestedItem({
          id: "item-sticker",
          name: "ステッカー",
          price: null,
          imageUrl: null,
          quantity: 1,
          buyer: null,
          purchaseStatus: null,
          amount: null,
        }),
      ],
      total: 3000,
      unpricedCount: 1,
    });
    renderRequestedList({ requested });

    await expectItemQuantity("リストバンド", "× 1");
    expect(screen.getByText("¥3,000")).toBeTruthy();
    expect(screen.getByText("価格なしの品目は合計に入っていません")).toBeTruthy();
    expect(screen.getByText("価格なし")).toBeTruthy();
  });

  test("画像の停止中は案内を出し、品目の画像を要求しない（MW-26）", async () => {
    renderRequestedList({ list: merchList({ imagesPaused: true }) });

    expect(await screen.findByText("今月は写真を表示できません")).toBeTruthy();
    expect(screen.queryByRole("img", { name: "Tシャツの写真" })).toBeNull();
    expect(screen.getByText("T")).toBeTruthy();
  });

  test("頼んだ物が0件のとき、買う物と同じ空の案内を出す", async () => {
    renderRequestedList({ requested: requestedList({ items: [], total: 0 }) });

    expect(await screen.findByRole("heading", { name: "頼んだ物は、まだありません" })).toBeTruthy();
    expect(screen.getByText("自分が頼んだ品目がここに並びます。")).toBeTruthy();
  });

  test("買う物の画面が見つからない結果を残したあとでも、頼んだ物の画面は落ちない", async () => {
    let missing = false;
    const merchListApi = vi.fn(async () => {
      if (missing) throw new RegistrationError(404, "not_found");
      return merchList();
    });
    const { router } = renderConcertApp(requestedPath, {
      merchList: merchListApi,
      myMerchRequests: async () => requestedList(),
      myMerchPurchases: async () => ({
        items: [],
        total: 0,
        totalExcludingSoldOut: 0,
        unpricedCount: 0,
      }),
    });

    expect(await screen.findByText("Tシャツ")).toBeTruthy();
    missing = true;
    await router.navigate(`/groups/${groupId}/concerts/${concertId}/merch/buy`);
    expect(await screen.findByText("公演が見つかりません。すでに削除されている可能性があります。")).toBeTruthy();

    await router.navigate(requestedPath);
    expect(await screen.findByText("公演が見つかりません。すでに削除されている可能性があります。")).toBeTruthy();
    expect(screen.queryByText("Tシャツ")).toBeNull();
  });

  test("取り置きのグッズリストがnullでも、頼んだ物の画面は落ちない", async () => {
    let missing = false;
    const merchListApi = vi.fn(async () => {
      if (missing) throw new RegistrationError(404, "not_found");
      return merchList();
    });
    const { store } = renderConcertApp(requestedPath, {
      merchList: merchListApi,
      myMerchRequests: async () => requestedList(),
    });
    expect(await screen.findByText("Tシャツ")).toBeTruthy();
    await waitFor(() => expect(store.getSnapshot()).not.toBeNull());
    const session = store.getSnapshot();
    const queryClient = session?.queryClient;
    expect(queryClient).toBeDefined();
    missing = true;
    queryClient!.setQueryData(appQueryKeys.merchList(session ?? null, groupId, concertId), null);
    expect(await screen.findByText("公演が見つかりません。すでに削除されている可能性があります。")).toBeTruthy();
    expect(screen.queryByText("Tシャツ")).toBeNull();
  });
});
