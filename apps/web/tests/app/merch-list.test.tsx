// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { merchInvalidationKeys } from "../../src/app/app-cache";
import type { MerchDraft, MerchList, MerchListItem, MerchItemPatchInput } from "../../src/app/merch-api";
import { RegistrationError } from "../../src/app/registration";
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

vi.mock("../../src/components/merch/image-cropper", async () => {
  const { useState } = await import("react");
  return {
    ImageCropper: (props: { onCrop: (result: typeof cropperMock.cropResult) => void }) => {
      const [imageSelected, setImageSelected] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setImageSelected(true)}>写真を選ぶ</button>
          {imageSelected && <button type="button">切り抜きに戻る</button>}
          <button type="button" onClick={() => props.onCrop(cropperMock.cropResult)}>切り抜き結果を使う</button>
        </div>
      );
    },
  };
});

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

async function openItemEditor(dialog: HTMLElement): Promise<void> {
  fireEvent.click(within(dialog).getByRole("button", { name: "品目を編集" }));
  expect(await within(dialog).findByLabelText("品名")).toBeTruthy();
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("item sheet layout", () => {
  it("shows quantity and buyer first and keeps unsaved item edits when returning", async () => {
    renderMerchList();

    const dialog = await openFirstItem();
    expect(within(dialog).queryByRole("textbox", { name: "品名" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "品目を削除" })).toBeNull();

    const title = within(dialog).getByRole("heading", { name: "Tシャツ" });
    const quantityHeading = within(dialog).getByRole("heading", { name: "欲しい数" });
    const buyerHeading = within(dialog).getByRole("heading", { name: "購入担当" });
    const editButton = within(dialog).getByRole("button", { name: "品目を編集" });
    expect(title.compareDocumentPosition(quantityHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(quantityHeading.compareDocumentPosition(buyerHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(buyerHeading.compareDocumentPosition(editButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const deleteRequestButton = within(dialog).getByRole("button", { name: "欲しい数を削除" });
    expect(deleteRequestButton.className).toContain("text-muted-foreground");
    expect(deleteRequestButton.className).not.toContain("bg-primary");

    fireEvent.click(editButton);
    expect(await within(dialog).findByLabelText("品名")).toBeTruthy();
    expect(within(dialog).queryByRole("spinbutton", { name: "自分の欲しい数" })).toBeNull();
    expect(within(dialog).queryByRole("radio", { name: "Ben" })).toBeNull();
    expect(within(dialog).getByRole("button", { name: "保存" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "品目を削除" })).toBeTruthy();
    expect(document.activeElement).toBe(within(dialog).getByRole("heading", { name: "品目を編集" }));

    fireEvent.change(within(dialog).getByLabelText("品名"), { target: { value: "入力中のTシャツ" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "写真を選ぶ" }));
    expect(within(dialog).getByRole("button", { name: "切り抜きに戻る" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "数と担当へ戻る" }));
    expect(within(dialog).queryByRole("textbox", { name: "品名" })).toBeNull();
    expect(within(dialog).getByRole("spinbutton", { name: "自分の欲しい数" })).toBeTruthy();
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "品目を編集" }));

    fireEvent.click(within(dialog).getByRole("button", { name: "品目を編集" }));
    expect((await within(dialog).findByLabelText("品名") as HTMLInputElement).value).toBe("入力中のTシャツ");
    expect(within(dialog).getByRole("button", { name: "切り抜きに戻る" })).toBeTruthy();
  });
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
    expect(screen.getByText("¥5,000・欲しい数 3")).toBeTruthy();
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
    expect(await screen.findByText("今月は写真を表示できません")).toBeTruthy();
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
    fireEvent.click(within(dialog).getByRole("button", { name: "欲しい数を削除" }));
    await waitFor(() => expect(deleteMerchRequest).toHaveBeenCalledWith("band", concertId, merchItem().id));
    expect(within(dialog).getAllByLabelText("自分の欲しい数")).toHaveLength(1);
  });
});

describe("MW-16 S-15 quantity of the next item", () => {
  it("shows the next item's quantity from the moment its sheet opens", async () => {
    const towel = merchItem({
      id: "00000000-0000-7000-8000-000000000403",
      name: "タオル",
      position: 2,
      myQuantity: 0,
      requests: [],
    });
    renderMerchList({ list: merchList({ tourItems: [merchItem({ myQuantity: 2 }), towel] }) });
    const first = await openFirstItem();
    fireEvent.click(within(first).getByRole("button", { name: "閉じる" }));

    const prototype = HTMLDialogElement.prototype;
    const original = Object.getOwnPropertyDescriptor(prototype, "showModal");
    const valuesAtOpen: string[] = [];
    Object.defineProperty(prototype, "showModal", {
      configurable: true,
      value(this: HTMLDialogElement) {
        const input = this.querySelector<HTMLInputElement>("#merch-quantity-input");
        if (input !== null) valuesAtOpen.push(input.value);
        this.setAttribute("open", "");
      },
    });
    try {
      await openFirstItem("タオル");
    } finally {
      if (original === undefined) Reflect.deleteProperty(prototype, "showModal");
      else Object.defineProperty(prototype, "showModal", original);
    }

    expect(valuesAtOpen).toEqual(["1"]);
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

  it("keeps item edits and a cropped photo when assigning a buyer reloads the list", async () => {
    let list = merchList();
    const putMerchBuyer = vi.fn(async () => {
      list = merchList({
        tourItems: [merchItem({ buyer: { userId: "user-b", displayName: "Ben" } })],
      });
      return { itemId: merchItem().id, buyer: { userId: "user-b", displayName: "Ben" }, purchaseStatus: null };
    });
    const uploadMerchImage = vi.fn(async () => ({ uploadKey: "uploads/band/user/photo" }));
    const updateMerchItem = vi.fn(async () => merchItem());
    renderMerchList({
      overrides: {
        merchList: async () => list,
        putMerchBuyer,
        uploadMerchImage,
        updateMerchItem,
      },
    });

    const dialog = await openFirstItem();
    await openItemEditor(dialog);
    fireEvent.change(within(dialog).getByLabelText("品名"), { target: { value: "入力中のTシャツ" } });
    fireEvent.change(within(dialog).getByLabelText("価格（円）"), { target: { value: "4500" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "切り抜き結果を使う" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "数と担当へ戻る" }));
    fireEvent.click(within(dialog).getByRole("radio", { name: "Ben" }));
    await waitFor(() => expect(putMerchBuyer).toHaveBeenCalled());
    await waitFor(() => expect(within(dialog).getByRole("radio", { name: /^Ben/u }).getAttribute("aria-checked")).toBe("true"));

    await openItemEditor(dialog);
    expect((within(dialog).getByLabelText("品名") as HTMLInputElement).value).toBe("入力中のTシャツ");
    expect((within(dialog).getByLabelText("価格（円）") as HTMLInputElement).value).toBe("4500");
    fireEvent.click(within(dialog).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(updateMerchItem).toHaveBeenCalled());
    expect(uploadMerchImage).toHaveBeenCalledWith("band", cropperMock.cropResult.blob, "image/jpeg");
    expect(updateMerchItem).toHaveBeenCalledWith("band", merchItem().id, {
      name: "入力中のTシャツ",
      price: 4500,
      uploadKey: "uploads/band/user/photo",
    });
  });

  it("follows another member's item update for untouched fields and sends only edited fields", async () => {
    let list = merchList();
    const putMerchBuyer = vi.fn(async () => {
      list = merchList({
        tourItems: [merchItem({
          name: "別の人が直したTシャツ",
          price: 6000,
          buyer: { userId: "user-b", displayName: "Ben" },
        })],
      });
      return { itemId: merchItem().id, buyer: { userId: "user-b", displayName: "Ben" }, purchaseStatus: null };
    });
    const updateMerchItem = vi.fn(async () => merchItem());
    renderMerchList({
      overrides: {
        merchList: async () => list,
        putMerchBuyer,
        updateMerchItem,
      },
    });

    const dialog = await openFirstItem();
    fireEvent.click(within(dialog).getByRole("radio", { name: "Ben" }));
    await waitFor(() => expect(within(dialog).getByRole("radio", { name: /^Ben/u }).getAttribute("aria-checked")).toBe("true"));

    await openItemEditor(dialog);
    expect((within(dialog).getByLabelText("品名") as HTMLInputElement).value).toBe("別の人が直したTシャツ");
    expect((within(dialog).getByLabelText("価格（円）") as HTMLInputElement).value).toBe("6000");
    fireEvent.change(within(dialog).getByLabelText("価格（円）"), { target: { value: "4500" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存" }));

    await waitFor(() => expect(updateMerchItem).toHaveBeenCalledTimes(1));
    expect(updateMerchItem).toHaveBeenCalledWith("band", merchItem().id, { price: 4500 });
  });

  it("keeps a trailing space in the item name while the server value is unchanged", async () => {
    renderMerchList();

    const dialog = await openFirstItem();
    await openItemEditor(dialog);
    fireEvent.change(within(dialog).getByLabelText("品名"), { target: { value: "Tシャツ " } });

    expect((within(dialog).getByLabelText("品名") as HTMLInputElement).value).toBe("Tシャツ ");
  });

  it("follows another member's item update when the open name differs only by whitespace", async () => {
    let list = merchList();
    const putMerchBuyer = vi.fn(async () => {
      list = merchList({
        tourItems: [merchItem({
          name: "別の人が直したTシャツ",
          buyer: { userId: "user-b", displayName: "Ben" },
        })],
      });
      return { itemId: merchItem().id, buyer: { userId: "user-b", displayName: "Ben" }, purchaseStatus: null };
    });
    renderMerchList({
      overrides: {
        merchList: async () => list,
        putMerchBuyer,
      },
    });

    const dialog = await openFirstItem();
    await openItemEditor(dialog);
    fireEvent.change(within(dialog).getByLabelText("品名"), { target: { value: "Tシャツ " } });
    expect((within(dialog).getByLabelText("品名") as HTMLInputElement).value).toBe("Tシャツ ");
    fireEvent.click(within(dialog).getByRole("button", { name: "数と担当へ戻る" }));
    fireEvent.click(within(dialog).getByRole("radio", { name: "Ben" }));

    await waitFor(() => expect(within(dialog).getByRole("radio", { name: /^Ben/u }).getAttribute("aria-checked")).toBe("true"));
    await openItemEditor(dialog);
    expect((within(dialog).getByLabelText("品名") as HTMLInputElement).value).toBe("別の人が直したTシャツ");
  });

  it("treats saved whitespace and leading zeros as unchanged when another member updates the item", async () => {
    let list = merchList();
    const updateMerchItem = vi.fn(async (_group: string, _itemId: string, patch: MerchItemPatchInput) => {
      if (patch.price === 4500) list = merchList({ tourItems: [merchItem({ price: 4500 })] });
      return merchItem();
    });
    const putMerchBuyer = vi.fn(async () => {
      list = merchList({
        tourItems: [merchItem({
          name: "別の人が直したTシャツ",
          price: 6000,
          buyer: { userId: "user-b", displayName: "Ben" },
        })],
      });
      return { itemId: merchItem().id, buyer: { userId: "user-b", displayName: "Ben" }, purchaseStatus: null };
    });
    renderMerchList({
      overrides: {
        merchList: async () => list,
        updateMerchItem,
        putMerchBuyer,
      },
    });

    const dialog = await openFirstItem();
    await openItemEditor(dialog);
    fireEvent.change(within(dialog).getByLabelText("品名"), { target: { value: "Tシャツ " } });
    fireEvent.change(within(dialog).getByLabelText("価格（円）"), { target: { value: "04500" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(updateMerchItem).toHaveBeenCalledWith("band", merchItem().id, { price: 4500 }));

    fireEvent.click(within(dialog).getByRole("button", { name: "数と担当へ戻る" }));
    fireEvent.click(within(dialog).getByRole("radio", { name: "Ben" }));
    await waitFor(() => expect(within(dialog).getByRole("radio", { name: /^Ben/u }).getAttribute("aria-checked")).toBe("true"));

    await openItemEditor(dialog);
    expect((within(dialog).getByLabelText("品名") as HTMLInputElement).value).toBe("別の人が直したTシャツ");
    expect((within(dialog).getByLabelText("価格（円）") as HTMLInputElement).value).toBe("6000");
    fireEvent.change(within(dialog).getByLabelText("価格（円）"), { target: { value: "5000" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存" }));

    await waitFor(() => expect(updateMerchItem).toHaveBeenCalledTimes(2));
    expect(updateMerchItem.mock.calls[1]?.[2]).toEqual({ price: 5000 });
  });

  it("invalidates the list, purchase, request, and summary queries after assigning a buyer", async () => {
    const putMerchBuyer = vi.fn(async (_group: string, _concert: string, _item: string, input: { userId: string }) => (
      { itemId: merchItem().id, buyer: { userId: input.userId, displayName: "Ben" }, purchaseStatus: null }
    ));
    const { store } = renderMerchList({ overrides: { putMerchBuyer } });

    const dialog = await openFirstItem();
    const queryClient = store.getSnapshot()?.queryClient;
    expect(queryClient).toBeDefined();
    const invalidateSpy = vi.spyOn(queryClient!, "invalidateQueries");
    fireEvent.click(within(dialog).getByRole("radio", { name: "Ben" }));

    await waitFor(() => expect(invalidateSpy).toHaveBeenCalled());
    const inputs = invalidateSpy.mock.calls.map((call) => call[0]);
    expect(inputs).toEqual(expect.arrayContaining(
      merchInvalidationKeys(store.getSnapshot()!, "band", concertId).map((queryKey) => ({ queryKey })),
    ));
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
    await openItemEditor(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "品目を削除" }));
    expect(await screen.findByText("ゆきさん（2点）、けんさん（1点）の欲しい数と、購入担当（しろさん）の記録が消えます。")).toBeTruthy();
    expect(deleteMerchItem).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "削除する" }));
    await waitFor(() => expect(deleteMerchItem).toHaveBeenCalledWith("band", merchItem().id));
    expect(merchItemDeletionImpact).toHaveBeenCalledTimes(1);
  });

  it("deletes immediately when nothing is affected", async () => {
    const merchItemDeletionImpact = vi.fn(async () => ({ impacts: [] }));
    const deleteMerchItem = vi.fn(async () => null);
    renderMerchList({ overrides: { merchItemDeletionImpact, deleteMerchItem } });

    const dialog = await openFirstItem();
    await openItemEditor(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "品目を削除" }));
    await waitFor(() => expect(deleteMerchItem).toHaveBeenCalledWith("band", merchItem().id));
    expect(screen.queryByText("この品目を削除しますか。")).toBeNull();
  });

  it("does not show a late deletion impact response on another item", async () => {
    const firstItem = merchItem({ id: "00000000-0000-7000-8000-000000000411", name: "品目A" });
    const secondItem = merchItem({ id: "00000000-0000-7000-8000-000000000412", name: "品目B" });
    let resolveImpact: (impact: { impacts: { concertId: string; requests: { userId: string; displayName: string; quantity: number }[]; buyer: null }[] }) => void = () => undefined;
    const impactPromise = new Promise<Parameters<typeof resolveImpact>[0]>((resolve) => {
      resolveImpact = resolve;
    });
    const merchItemDeletionImpact = vi.fn(() => impactPromise);
    const deleteMerchItem = vi.fn(async () => null);
    renderMerchList({
      list: merchList({ tourItems: [firstItem, secondItem] }),
      overrides: { merchItemDeletionImpact, deleteMerchItem },
    });

    const firstDialog = await openFirstItem("品目A");
    await openItemEditor(firstDialog);
    fireEvent.click(within(firstDialog).getByRole("button", { name: "品目を削除" }));
    await waitFor(() => expect(merchItemDeletionImpact).toHaveBeenCalledWith("band", firstItem.id));
    fireEvent.click(within(firstDialog).getByRole("button", { name: "閉じる" }));
    await openFirstItem("品目B");

    await act(async () => {
      resolveImpact({
        impacts: [{
          concertId,
          requests: [{ userId: "user-yuki", displayName: "ゆき", quantity: 1 }],
          buyer: null,
        }],
      });
      await impactPromise;
    });

    expect(screen.queryByText("この品目を削除しますか。")).toBeNull();
    expect(deleteMerchItem).not.toHaveBeenCalled();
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
    await openItemEditor(dialog);
    fireEvent.change(within(dialog).getByLabelText("品名"), { target: { value: "直したTシャツ" } });
    fireEvent.change(within(dialog).getByLabelText("価格（円）"), { target: { value: "4500" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "切り抜き結果を使う" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "保存" }));

    await waitFor(() => expect(updateMerchItem).toHaveBeenCalledTimes(1));
    expect(calls).toEqual(["upload", "patch"]);
    expect(uploadMerchImage).toHaveBeenCalledWith("band", cropperMock.cropResult.blob, "image/jpeg");
    expect(updateMerchItem).toHaveBeenCalledWith("band", merchItem().id, {
      name: "直したTシャツ",
      price: 4500,
      uploadKey: "uploads/band/user/photo",
    });
  });

  it("removes the cropped photo after the image limit and saves text fields without uploadKey", async () => {
    let rejectUpload: (error: unknown) => void = () => undefined;
    const uploadPromise = new Promise<never>((_resolve, reject) => {
      rejectUpload = reject;
    });
    const uploadMerchImage = vi.fn(() => uploadPromise);
    const updateMerchItem = vi.fn(async () => merchItem());
    renderMerchList({ overrides: { uploadMerchImage, updateMerchItem } });

    const dialog = await openFirstItem();
    await openItemEditor(dialog);
    fireEvent.change(within(dialog).getByLabelText("品名"), { target: { value: "写真なしで保存するTシャツ" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "切り抜き結果を使う" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "保存" }));

    const backButton = within(dialog).getByRole("button", { name: "数と担当へ戻る" }) as HTMLButtonElement;
    expect(backButton.disabled).toBe(true);
    await act(async () => {
      rejectUpload(new RegistrationError(409, "limit_reached"));
      await uploadPromise.catch(() => undefined);
    });

    expect(await within(dialog).findByText("今は写真を追加できません。")).toBeTruthy();
    expect(backButton.disabled).toBe(false);
    expect(uploadMerchImage).toHaveBeenCalledTimes(1);
    fireEvent.click(within(dialog).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(updateMerchItem).toHaveBeenCalledTimes(1));
    expect(updateMerchItem).toHaveBeenCalledWith("band", merchItem().id, { name: "写真なしで保存するTシャツ" });
    expect(uploadMerchImage).toHaveBeenCalledTimes(1);
  });

  it("reuses the upload key when the same cropped photo is saved again", async () => {
    let patchAttempts = 0;
    const uploadMerchImage = vi.fn(async () => ({ uploadKey: "uploads/band/user/reused-photo" }));
    const updateMerchItem = vi.fn(async (_group: string, _itemId: string, _patch: MerchItemPatchInput) => {
      patchAttempts += 1;
      if (patchAttempts === 1) throw new Error("temporary failure");
      return merchItem();
    });
    renderMerchList({ overrides: { uploadMerchImage, updateMerchItem } });

    const dialog = await openFirstItem();
    await openItemEditor(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "切り抜き結果を使う" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(updateMerchItem).toHaveBeenCalledTimes(1));
    fireEvent.click(within(dialog).getByRole("button", { name: "保存" }));

    await waitFor(() => expect(updateMerchItem).toHaveBeenCalledTimes(2));
    expect(uploadMerchImage).toHaveBeenCalledTimes(1);
    expect(updateMerchItem.mock.calls[1]?.[2]).toEqual({ uploadKey: "uploads/band/user/reused-photo" });
  });

  it("does not apply a finished save for another item to the open item", async () => {
    const firstItem = merchItem({ id: "00000000-0000-7000-8000-000000000421", name: "品目A" });
    const secondItem = merchItem({ id: "00000000-0000-7000-8000-000000000422", name: "品目B" });
    let rejectUpdate: (error: unknown) => void = () => undefined;
    const updatePromise = new Promise<MerchListItem>((_resolve, reject) => {
      rejectUpdate = reject;
    });
    const uploadMerchImage = vi.fn(async () => ({ uploadKey: "uploads/band/user/late-photo" }));
    const updateMerchItem = vi.fn(() => updatePromise);
    renderMerchList({
      list: merchList({ tourItems: [firstItem, secondItem] }),
      overrides: { uploadMerchImage, updateMerchItem },
    });

    const firstDialog = await openFirstItem("品目A");
    await openItemEditor(firstDialog);
    fireEvent.click(within(firstDialog).getByRole("button", { name: "切り抜き結果を使う" }));
    fireEvent.click(within(firstDialog).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(updateMerchItem).toHaveBeenCalledWith("band", firstItem.id, { uploadKey: "uploads/band/user/late-photo" }));
    fireEvent.click(within(firstDialog).getByRole("button", { name: "閉じる" }));
    const secondDialog = await openFirstItem("品目B");
    await openItemEditor(secondDialog);
    fireEvent.click(within(secondDialog).getByRole("button", { name: "切り抜き結果を使う" }));

    await act(async () => {
      rejectUpdate(new RegistrationError(409, "limit_reached"));
      await updatePromise.catch(() => undefined);
    });

    expect(within(secondDialog).queryByText("今は写真を追加できません。")).toBeNull();
    expect((within(secondDialog).getByRole("button", { name: "保存" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("shows a price error for non-numeric input when the saved price is empty", async () => {
    const updateMerchItem = vi.fn(async () => merchItem({ price: null }));
    renderMerchList({
      list: merchList({ tourItems: [merchItem({ price: null })] }),
      overrides: { updateMerchItem },
    });

    const dialog = await openFirstItem();
    await openItemEditor(dialog);
    fireEvent.change(within(dialog).getByLabelText("価格（円）"), { target: { value: "abc" } });
    const saveButton = within(dialog).getByRole("button", { name: "保存" }) as HTMLButtonElement;
    expect(saveButton.disabled).toBe(false);
    fireEvent.click(saveButton);

    expect(await within(dialog).findByText("価格は0〜999,999円で入力してください。")).toBeTruthy();
    expect(updateMerchItem).not.toHaveBeenCalled();
  });
});

describe("item sheet focus restore", () => {
  it("returns focus to the opening item button when the sheet closes", async () => {
    renderMerchList();

    const opener = await screen.findByRole("button", { name: /Tシャツ/u });
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole("dialog", { name: "Tシャツ" });
    fireEvent.click(within(dialog).getByRole("button", { name: "閉じる" }));

    await waitFor(() => expect(document.activeElement).toBe(opener));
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

    fireEvent.click(screen.getByRole("button", { name: "ツアータオルの下書きを削除" }));
    expect(deleteMerchDraft).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "下書きを削除" }));
    await waitFor(() => expect(deleteMerchDraft).toHaveBeenCalledWith("band", tourDraftId));
    await waitFor(() => expect(screen.queryByText("ツアータオル")).toBeNull());
    expect(merchDrafts).toHaveBeenCalledTimes(2);
    expect(merchListApi).toHaveBeenCalledTimes(2);
  });
});
