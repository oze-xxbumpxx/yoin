// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MerchDraft, MerchList, MerchListItem, MerchItemPatchInput } from "../../src/app/merch-api";
import type { Member } from "../../src/app/registration";
import { concertDetail, renderConcertApp } from "./concert-test-utils";

const concertId = "00000000-0000-7000-8000-000000000101";
const tourId = "00000000-0000-7000-8000-000000000201";
const otherConcertId = "00000000-0000-7000-8000-000000000102";
const tourDraftId = "00000000-0000-7000-8000-000000000301";
const concertDraftId = "00000000-0000-7000-8000-000000000302";
const otherDraftId = "00000000-0000-7000-8000-000000000303";

const cropperMock = vi.hoisted(() => {
  const blob = new Blob(["jpeg"], { type: "image/jpeg" });
  return {
    cropResult: {
      blob,
      width: 320,
      height: 240,
      source: blob,
      sourceWidth: 1600,
      sourceHeight: 800,
      crop: { x: 100, y: 100, width: 640, height: 480 },
    },
  };
});

vi.mock("../../src/components/merch/image-cropper", () => ({
  ImageCropper: (props: { onCrop: (result: typeof cropperMock.cropResult) => void }) => (
    <button type="button" onClick={() => props.onCrop(cropperMock.cropResult)}>切り抜き結果を使う</button>
  ),
}));

function tourConcert() {
  return concertDetail({
    id: concertId,
    tour: { id: tourId, name: "NIGHTFALL", merchSalesInfo: null, officialUrl: null },
  });
}

function member(overrides: Partial<Member> = {}): Member {
  return {
    userId: "user-a",
    displayName: "Aya",
    joinedAt: "2027-01-01T00:00:00+09:00",
    isOwner: true,
    ...overrides,
  };
}

const members = [
  member(),
  member({ userId: "user-b", displayName: "Ben", isOwner: false }),
  member({ userId: "user-c", displayName: "Coco", isOwner: false }),
];

function merchItem(overrides: Partial<MerchListItem> = {}): MerchListItem {
  return {
    id: "00000000-0000-7000-8000-000000000401",
    name: "Tシャツ",
    price: 5000,
    imageUrl: "/api/groups/band/images/groups/band/items/shirt/image",
    owner: { kind: "tour", id: tourId },
    position: 1,
    totalQuantity: 3,
    myQuantity: 1,
    requests: [{ userId: "user-a", displayName: "Aya", quantity: 1 }],
    buyer: null,
    purchaseStatus: null,
    ...overrides,
  };
}

function merchList(overrides: Partial<MerchList> = {}): MerchList {
  return {
    tourItems: [merchItem()],
    concertItems: [],
    imagesPaused: false,
    myDraftCount: 0,
    ...overrides,
  };
}

function merchDraft(overrides: Partial<MerchDraft> = {}): MerchDraft {
  return {
    id: tourDraftId,
    name: "ツアータオル",
    price: 2000,
    owner: { kind: "tour", id: tourId },
    imageUrl: null,
    createdAt: "2027-01-01T10:00:00+09:00",
    ...overrides,
  };
}

function renderMerchList({
  concert = tourConcert(),
  list = merchList(),
  drafts = [] as MerchDraft[],
  overrides = {} as Parameters<typeof renderConcertApp>[1],
} = {}) {
  return renderConcertApp(`/groups/band/concerts/${concertId}/merch`, {
    concert: async () => concert,
    merchList: async () => list,
    merchDrafts: async () => drafts,
    members: async () => members,
    ...overrides,
  });
}

async function openFirstItem(name = "Tシャツ") {
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(name, "u") }));
  return await screen.findByRole("dialog", { name });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("MW-14 S-15 scope sections and entries", () => {
  it("shows tour merch by default, its totals and buyer state, and entries to add, buy, and requested lists", async () => {
    renderMerchList({
      list: merchList({
        concertItems: [merchItem({
          id: "00000000-0000-7000-8000-000000000402",
          name: "大阪限定タオル",
          owner: { kind: "concert", id: concertId },
        })],
      }),
    });

    expect(await screen.findByRole("heading", { name: "ツアーグッズ" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "ツアー" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("Tシャツ")).toBeTruthy();
    expect(screen.getByText("¥5,000・希望数 3")).toBeTruthy();
    expect(screen.getByText("担当未定")).toBeTruthy();
    expect(screen.queryByText("大阪限定タオル")).toBeNull();
    expect(screen.getByRole("link", { name: "品目を追加" }).getAttribute("href")).toBe(`/groups/band/concerts/${concertId}/merch-drafts/new`);
    expect(screen.getByRole("link", { name: "買う物" }).getAttribute("href")).toBe(`/groups/band/concerts/${concertId}/merch/buy`);
    expect(screen.getByRole("link", { name: "頼んだ物" }).getAttribute("href")).toBe(`/groups/band/concerts/${concertId}/merch/requested`);
    expect(document.querySelector(`img[src="/api/groups/band/images/groups/band/items/shirt/image"]`)).not.toBeNull();
  });

  it("switches to concert-only merch and omits the scope control when the concert has no tour", async () => {
    const concertItems = [merchItem({
      id: "00000000-0000-7000-8000-000000000402",
      name: "大阪限定タオル",
      owner: { kind: "concert", id: concertId },
    })];
    renderMerchList({ list: merchList({ concertItems }) });

    fireEvent.click(await screen.findByRole("radio", { name: "この公演" }));
    expect(await screen.findByRole("heading", { name: "公演限定グッズ" })).toBeTruthy();
    expect(screen.getByText("大阪限定タオル")).toBeTruthy();
    expect(screen.queryByText("Tシャツ")).toBeNull();

    cleanup();
    renderMerchList({ concert: concertDetail({ id: concertId, tour: null }), list: merchList({ tourItems: [], concertItems }) });
    expect(await screen.findByRole("heading", { name: "公演限定グッズ" })).toBeTruthy();
    expect(screen.queryByRole("radiogroup", { name: "グッズの範囲" })).toBeNull();
  });
});

describe("MW-15 S-15 item images", () => {
  it("uses the first character for an item without a photo and does not render image URLs while images are paused", async () => {
    renderMerchList({
      list: merchList({
        tourItems: [merchItem({ name: "タオル", imageUrl: null })],
      }),
    });

    expect((await screen.findAllByText("タ")).length).toBeGreaterThan(0);
    expect(document.querySelector('img[src^="/api/groups/band/images/"]')).toBeNull();

    cleanup();
    renderMerchList({
      list: merchList({ imagesPaused: true }),
      drafts: [merchDraft({ imageUrl: "/api/groups/band/images/groups/band/drafts/draft/image" })],
    });
    expect(await screen.findByText("今月は画像を表示できません")).toBeTruthy();
    expect(document.querySelector('img[src^="/api/groups/band/images/"]')).toBeNull();
  });
});

describe("MW-16 S-15 own requested quantity", () => {
  it("saves quantities from 1 to 99 with PUT, deletes with DELETE, and has no control for another member's quantity", async () => {
    const putMerchRequest = vi.fn(async () => ({ itemId: merchItem().id, quantity: 2 }));
    const deleteMerchRequest = vi.fn(async () => null);
    renderMerchList({ overrides: { putMerchRequest, deleteMerchRequest } });

    const dialog = await openFirstItem();
    const input = within(dialog).getByLabelText("自分の欲しい数") as HTMLInputElement;
    expect(input.value).toBe("1");
    fireEvent.click(within(dialog).getByRole("button", { name: "欲しい数を増やす" }));
    expect(input.value).toBe("2");
    fireEvent.click(within(dialog).getByRole("button", { name: "数を保存" }));
    await waitFor(() => expect(putMerchRequest).toHaveBeenCalledWith("band", concertId, merchItem().id, { quantity: 2 }));

    fireEvent.change(input, { target: { value: "99" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "数を保存" }));
    await waitFor(() => expect(putMerchRequest).toHaveBeenLastCalledWith("band", concertId, merchItem().id, { quantity: 99 }));
    fireEvent.click(within(dialog).getByRole("button", { name: "欲しい数を消す" }));
    await waitFor(() => expect(deleteMerchRequest).toHaveBeenCalledWith("band", concertId, merchItem().id));
    expect(within(dialog).getAllByLabelText("自分の欲しい数")).toHaveLength(1);
  });
});

describe("MW-17 S-15 buyer assignment", () => {
  it("assigns a current member with PUT and clears the buyer with DELETE", async () => {
    let list = merchList();
    const putMerchBuyer = vi.fn(async (_group: string, _concert: string, _item: string, input: { userId: string }) => {
      const buyer = members.find((entry) => entry.userId === input.userId) ?? members[0];
      list = merchList({
        tourItems: [merchItem({ buyer: { userId: buyer.userId, displayName: buyer.displayName } })],
      });
      return { itemId: merchItem().id, buyer: { userId: buyer.userId, displayName: buyer.displayName }, purchaseStatus: null };
    });
    const deleteMerchBuyer = vi.fn(async () => {
      list = merchList();
      return null;
    });
    renderMerchList({
      overrides: {
        merchList: async () => list,
        putMerchBuyer,
        deleteMerchBuyer,
      },
    });

    const dialog = await openFirstItem();
    fireEvent.click(within(dialog).getByRole("radio", { name: "Ben" }));
    await waitFor(() => expect(putMerchBuyer).toHaveBeenCalledWith("band", concertId, merchItem().id, { userId: "user-b" }));
    fireEvent.click(await within(dialog).findByRole("radio", { name: "Coco" }));
    await waitFor(() => expect(putMerchBuyer).toHaveBeenLastCalledWith("band", concertId, merchItem().id, { userId: "user-c" }));
    fireEvent.click(await within(dialog).findByRole("button", { name: "担当を外す" }));
    await waitFor(() => expect(deleteMerchBuyer).toHaveBeenCalledWith("band", concertId, merchItem().id));
  });
});

describe("MW-18 S-15 item deletion", () => {
  it("aggregates deletion impact across concerts and confirms before deleting", async () => {
    let list = merchList();
    const merchItemDeletionImpact = vi.fn(async () => ({
      impacts: [
        {
          concertId,
          requests: [
            { userId: "user-yuki", displayName: "ゆき", quantity: 1 },
            { userId: "user-ken", displayName: "けん", quantity: 1 },
          ],
          buyer: { userId: "user-shiro", displayName: "しろ" },
        },
        {
          concertId: otherConcertId,
          requests: [{ userId: "user-yuki", displayName: "ゆき", quantity: 1 }],
          buyer: { userId: "user-shiro", displayName: "しろ" },
        },
      ],
    }));
    const deleteMerchItem = vi.fn(async () => {
      list = merchList({ tourItems: [] });
      return null;
    });
    renderMerchList({
      overrides: {
        merchList: async () => list,
        merchItemDeletionImpact,
        deleteMerchItem,
      },
    });

    const dialog = await openFirstItem();
    fireEvent.click(within(dialog).getByRole("button", { name: "品目を消す" }));
    expect(await screen.findByText("ゆき 2点、けん 1点の欲しい数と、購入担当のしろが消えます")).toBeTruthy();
    expect(deleteMerchItem).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "品目を消す" }));
    await waitFor(() => expect(deleteMerchItem).toHaveBeenCalledWith("band", merchItem().id));
    expect(merchItemDeletionImpact).toHaveBeenCalledTimes(1);
  });

  it("deletes immediately when nothing is affected", async () => {
    const merchItemDeletionImpact = vi.fn(async () => ({ impacts: [] }));
    const deleteMerchItem = vi.fn(async () => null);
    renderMerchList({ overrides: { merchItemDeletionImpact, deleteMerchItem } });

    const dialog = await openFirstItem();
    fireEvent.click(within(dialog).getByRole("button", { name: "品目を消す" }));
    await waitFor(() => expect(deleteMerchItem).toHaveBeenCalledWith("band", merchItem().id));
    expect(screen.queryByText("この品目を消しますか。")).toBeNull();
  });
});

describe("MW-19 S-15 item edit", () => {
  it("uploads a replacement photo before PATCH and sends only editable fields", async () => {
    const calls: string[] = [];
    const uploadMerchImage = vi.fn(async () => {
      calls.push("upload");
      return { uploadKey: "uploads/band/user/photo" };
    });
    const updateMerchItem = vi.fn(async (_group: string, _itemId: string, patch: MerchItemPatchInput) => {
      calls.push("patch");
      return merchItem({
        name: typeof patch.name === "string" ? patch.name : merchItem().name,
        price: patch.price === undefined ? merchItem().price : patch.price,
        imageUrl: "/api/groups/band/images/groups/band/items/shirt/new-image",
      });
    });
    renderMerchList({ overrides: { uploadMerchImage, updateMerchItem } });

    const dialog = await openFirstItem();
    fireEvent.change(within(dialog).getByLabelText("品名"), { target: { value: "直したTシャツ" } });
    fireEvent.change(within(dialog).getByLabelText("価格（円）"), { target: { value: "4500" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "切り抜き結果を使う" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "品目を保存" }));

    await waitFor(() => expect(updateMerchItem).toHaveBeenCalledTimes(1));
    expect(calls).toEqual(["upload", "patch"]);
    expect(uploadMerchImage).toHaveBeenCalledWith("band", cropperMock.cropResult.blob, "image/jpeg");
    expect(updateMerchItem).toHaveBeenCalledWith("band", merchItem().id, {
      name: "直したTシャツ",
      price: 4500,
      uploadKey: "uploads/band/user/photo",
    });
  });
});

describe("MW-20 S-15 drafts", () => {
  it("shows only own drafts for this concert or tour, links to them, deletes them, and reloads", async () => {
    let drafts = [
      merchDraft(),
      merchDraft({ id: concertDraftId, name: "公演タオル", owner: { kind: "concert", id: concertId } }),
      merchDraft({ id: otherDraftId, name: "ほかの公演タオル", owner: { kind: "concert", id: otherConcertId } }),
    ];
    const deleteMerchDraft = vi.fn(async () => {
      drafts = drafts.filter((draft) => draft.id !== tourDraftId);
      return null;
    });
    const merchDrafts = vi.fn(async () => drafts);
    const merchListApi = vi.fn(async () => merchList());
    renderMerchList({ overrides: { merchDrafts, deleteMerchDraft, merchList: merchListApi } });

    expect(await screen.findByText("ツアータオル")).toBeTruthy();
    expect(screen.getByText("公演タオル")).toBeTruthy();
    expect(screen.queryByText("ほかの公演タオル")).toBeNull();
    expect(screen.getByRole("link", { name: "ツアータオルを開く" }).getAttribute("href")).toBe(`/groups/band/concerts/${concertId}/merch-drafts/${tourDraftId}`);

    fireEvent.click(screen.getByRole("button", { name: "ツアータオルの下書きを消す" }));
    await waitFor(() => expect(deleteMerchDraft).toHaveBeenCalledWith("band", tourDraftId));
    await waitFor(() => expect(screen.queryByText("ツアータオル")).toBeNull());
    expect(merchDrafts).toHaveBeenCalledTimes(2);
    expect(merchListApi).toHaveBeenCalledTimes(2);
  });
});
