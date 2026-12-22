// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { MerchList, MerchListItem, MerchRequestedItem, MerchRequestedList } from "../../src/app/merch-api";
import { renderConcertApp } from "./concert-test-utils";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const groupId = "band";
const concertId = "00000000-0000-7000-8000-000000000201";
const requestedPath = `/groups/${groupId}/concerts/${concertId}/merch/requested`;

function wholeText(text: string) {
  return (_content: string, element: Element | null) => element?.textContent === text;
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

    expect(await screen.findByText(wholeText("Tシャツ × 2"))).toBeTruthy();
    expect(screen.getByText(wholeText("タオル × 1"))).toBeTruthy();
    expect(screen.getByText(wholeText("缶バッジ × 1"))).toBeTruthy();
    expect(screen.getAllByText("しろ").length).toBeGreaterThan(0);
    expect(screen.getByText("まつ")).toBeTruthy();
    expect(screen.getByText("担当未定")).toBeTruthy();
    expect(screen.getByText("買えた")).toBeTruthy();
    expect(screen.getByText("未購入")).toBeTruthy();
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

    expect(await screen.findByText(wholeText("リストバンド × 1"))).toBeTruthy();
    expect(screen.getByText("¥3,000")).toBeTruthy();
    expect(screen.getByText("価格なしの品目は合計に入っていません")).toBeTruthy();
    expect(screen.getByText("価格なし")).toBeTruthy();
  });

  test("画像の停止中は案内を出し、品目の画像を要求しない（MW-26）", async () => {
    renderRequestedList({ list: merchList({ imagesPaused: true }) });

    expect(await screen.findByText("今月は画像を表示できません")).toBeTruthy();
    expect(screen.queryByRole("img", { name: "Tシャツの写真" })).toBeNull();
    expect(screen.getByText("T")).toBeTruthy();
  });
});
