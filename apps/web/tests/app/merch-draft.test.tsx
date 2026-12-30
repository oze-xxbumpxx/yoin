// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MerchDraft, MerchDraftCreateInput, MerchDraftPatchInput } from "../../src/app/merch-api";
import { appQueryKeys, merchInvalidationKeys } from "../../src/app/app-cache";
import { RegistrationError } from "../../src/app/registration";
import { concertDetail, renderConcertApp } from "./concert-test-utils";

const concertId = "00000000-0000-7000-8000-000000000101";
const tourId = "00000000-0000-7000-8000-000000000201";
const existingDraftId = "00000000-0000-7000-8000-000000000301";
const uuid7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

const cropperMock = vi.hoisted(() => {
  const blob = new Blob(["jpeg"], { type: "image/jpeg" });
  const cropResult = {
    blob,
    width: 320,
    height: 240,
    source: blob,
    sourceWidth: 1600,
    sourceHeight: 800,
    crop: { x: 100, y: 100, width: 640, height: 480 },
  };
  return { cropResult, props: [] as { initialImage?: unknown }[] };
});

vi.mock("../../src/components/merch/image-cropper", () => ({
  ImageCropper: (props: { initialImage?: unknown; onCrop: (result: typeof cropperMock.cropResult) => void }) => {
    cropperMock.props.push({ initialImage: props.initialImage });
    return <button type="button" onClick={() => props.onCrop(cropperMock.cropResult)}>切り抜き結果を使う</button>;
  },
}));

function tourConcert() {
  return concertDetail({
    id: concertId,
    tour: { id: tourId, name: "NIGHTFALL", merchSalesInfo: null, officialUrl: null },
  });
}

function singleConcert() {
  return concertDetail({ id: concertId, tour: null });
}

function merchDraft(overrides: Partial<MerchDraft> = {}): MerchDraft {
  return {
    id: existingDraftId,
    name: "Tシャツ",
    price: 5000,
    owner: { kind: "tour", id: tourId },
    imageUrl: `/api/groups/band/images/groups/band/drafts/${existingDraftId}/image`,
    createdAt: "2027-01-01T10:00:00+09:00",
    ...overrides,
  };
}

function confirmedItem(owner: MerchDraft["owner"] = { kind: "concert", id: concertId }) {
  return {
    item: {
      id: "00000000-0000-7000-8000-000000000401",
      name: "Tシャツ",
      price: 5000,
      imageUrl: null,
      owner,
      position: 1,
    },
  };
}

function renderNewDraft(overrides: Parameters<typeof renderConcertApp>[1] = {}, concert = tourConcert()) {
  return renderConcertApp(`/groups/band/concerts/${concertId}/merch-drafts/new`, {
    concert: async () => concert,
    merchDrafts: async () => [],
    merchList: async () => ({ tourItems: [], concertItems: [], imagesPaused: false, myDraftCount: 0 }),
    members: async () => [],
    ...overrides,
  });
}

async function fillRequiredFields(price = "5000") {
  fireEvent.change(await screen.findByLabelText("品名"), { target: { value: "Tシャツ" } });
  fireEvent.change(screen.getByLabelText("価格（円）"), { target: { value: price } });
}

function createInputOf(mock: ReturnType<typeof vi.fn>) {
  return mock.mock.calls[0]?.[1] as MerchDraftCreateInput;
}

function patchInputOf(mock: ReturnType<typeof vi.fn>) {
  return mock.mock.calls[0]?.[2] as MerchDraftPatchInput;
}

beforeEach(() => {
  cropperMock.props.length = 0;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("MW-09 S-14 registration target and required name", () => {
  it("shows the tour and concert segmented control for a concert in a tour, and does not send an empty name", async () => {
    const createMerchDraft = vi.fn(async () => merchDraft());
    renderNewDraft({ createMerchDraft });

    expect((await screen.findByRole("radio", { name: "ツアー" })).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: "この公演" }).getAttribute("aria-checked")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "追加する" }));

    expect(await screen.findByText("品名を入力してください。")).toBeTruthy();
    expect((screen.getByLabelText("品名") as HTMLInputElement).getAttribute("aria-invalid")).toBe("true");
    expect(createMerchDraft).not.toHaveBeenCalled();
  });


  it("accepts 999999 yen and rejects 1000000 yen before sending", async () => {
    const createMerchDraft = vi.fn(async (_group: string, input: MerchDraftCreateInput) => merchDraft({
      id: input.id,
      name: input.name,
      price: input.price,
      owner: input.owner,
      imageUrl: null,
    }));
    const confirmMerchDraft = vi.fn(async () => confirmedItem());
    renderNewDraft({ createMerchDraft, confirmMerchDraft }, singleConcert());

    fireEvent.change(await screen.findByLabelText("品名"), { target: { value: "タオル" } });
    fireEvent.change(screen.getByLabelText("価格（円）"), { target: { value: "1000000" } });
    fireEvent.click(screen.getByRole("button", { name: "追加する" }));
    expect(await screen.findByText("価格は0〜999,999円で入力してください。")).toBeTruthy();
    expect(createMerchDraft).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("価格（円）"), { target: { value: "999999" } });
    fireEvent.click(screen.getByRole("button", { name: "追加する" }));
    await waitFor(() => expect(confirmMerchDraft).toHaveBeenCalledTimes(1));
    expect(createInputOf(createMerchDraft).price).toBe(999999);
  });

  it("rejects a name over 200 Unicode code points and accepts exactly 200", async () => {
    const createMerchDraft = vi.fn(async (_group: string, input: MerchDraftCreateInput) => merchDraft({
      id: input.id,
      name: input.name,
      price: input.price,
      owner: input.owner,
      imageUrl: null,
    }));
    const confirmMerchDraft = vi.fn(async () => confirmedItem());
    renderNewDraft({ createMerchDraft, confirmMerchDraft }, singleConcert());

    fireEvent.change(await screen.findByLabelText("品名"), { target: { value: "😀".repeat(201) } });
    expect(Array.from((screen.getByLabelText("品名") as HTMLInputElement).value)).toHaveLength(201);
    fireEvent.click(screen.getByRole("button", { name: "追加する" }));
    expect(await screen.findByText("品名は200字までです。")).toBeTruthy();
    expect(createMerchDraft).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("品名"), { target: { value: "😀".repeat(200) } });
    fireEvent.click(screen.getByRole("button", { name: "追加する" }));
    await waitFor(() => expect(confirmMerchDraft).toHaveBeenCalledTimes(1));
    expect(createInputOf(createMerchDraft).name).toBe("😀".repeat(200));
  });

  it("omits the segmented control for a concert without a tour and confirms a photo-less item as concert merch", async () => {
    const createMerchDraft = vi.fn(async (_group: string, input: MerchDraftCreateInput) => merchDraft({
      id: input.id,
      name: input.name,
      price: input.price,
      owner: input.owner,
      imageUrl: null,
    }));
    const confirmMerchDraft = vi.fn(async () => confirmedItem());
    const uploadMerchImage = vi.fn();
    const { router } = renderNewDraft({ createMerchDraft, confirmMerchDraft, uploadMerchImage }, singleConcert());

    await screen.findByLabelText("品名");
    expect(screen.queryByRole("radiogroup", { name: "登録先" })).toBeNull();
    expect(screen.getByText("この公演")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("品名"), { target: { value: "ペンライト" } });
    fireEvent.click(screen.getByRole("button", { name: "追加する" }));

    await waitFor(() => expect(confirmMerchDraft).toHaveBeenCalledTimes(1));
    expect(uploadMerchImage).not.toHaveBeenCalled();
    const input = createInputOf(createMerchDraft);
    expect(input).toMatchObject({
      name: "ペンライト",
      price: null,
      owner: { kind: "concert", id: concertId },
    });
    expect(input.id).toMatch(uuid7);
    expect("uploadKey" in input).toBe(false);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/groups/band/concerts/${concertId}/merch`));
    expect(await screen.findByText("公演限定グッズはありません。")).toBeTruthy();
  });
});

describe("MW-10 S-14 confirm order and retry", () => {
  it("uploads the image, creates the draft, and confirms it in order with client-generated UUIDv7 ids", async () => {
    const calls: string[] = [];
    const uploadMerchImage = vi.fn(async () => {
      calls.push("upload");
      return { uploadKey: "uploads/band/user/00000000-0000-7000-8000-000000000501" };
    });
    const createMerchDraft = vi.fn(async () => {
      calls.push("create");
      return merchDraft({ imageUrl: null });
    });
    const confirmMerchDraft = vi.fn(async () => {
      calls.push("confirm");
      return confirmedItem({ kind: "tour", id: tourId });
    });
    renderNewDraft({ uploadMerchImage, createMerchDraft, confirmMerchDraft });

    fireEvent.click(await screen.findByRole("button", { name: "切り抜き結果を使う" }));
    await fillRequiredFields();
    fireEvent.click(screen.getByRole("button", { name: "追加する" }));

    await waitFor(() => expect(confirmMerchDraft).toHaveBeenCalledTimes(1));
    expect(calls).toEqual(["upload", "create", "confirm"]);
    expect(uploadMerchImage).toHaveBeenCalledWith("band", cropperMock.cropResult.blob, "image/jpeg");
    const createInput = createInputOf(createMerchDraft);
    expect(createInput.id).toMatch(uuid7);
    expect(createInput).toMatchObject({
      name: "Tシャツ",
      price: 5000,
      owner: { kind: "tour", id: tourId },
      uploadKey: "uploads/band/user/00000000-0000-7000-8000-000000000501",
    });
    const confirmInput = (confirmMerchDraft.mock.calls[0] as unknown as [string, string, { itemId: string }])[2];
    expect(confirmInput.itemId).toMatch(uuid7);
  });

  it("saves a changed draft before retrying confirm when the first confirm response is lost", async () => {
    const order: string[] = [];
    const createMerchDraft = vi.fn(async (_group: string, input: MerchDraftCreateInput) => merchDraft({
      id: input.id,
      name: input.name,
      price: input.price,
      owner: input.owner,
      imageUrl: null,
    }));
    const updateMerchDraft = vi.fn(async () => {
      order.push("update");
      return merchDraft({ price: 2800, imageUrl: null });
    });
    const confirmMerchDraft = vi.fn(async () => {
      order.push("confirm");
      if (order.length === 1) throw new TypeError("network response was lost");
      return confirmedItem({ kind: "concert", id: concertId });
    });
    renderNewDraft({ createMerchDraft, updateMerchDraft, confirmMerchDraft }, singleConcert());

    await fillRequiredFields();
    fireEvent.click(screen.getByRole("button", { name: "追加する" }));
    expect(await screen.findByText("通信を確かめて、時間をおいてもう一度お試しください。")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("価格（円）"), { target: { value: "2800" } });
    fireEvent.click(screen.getByRole("button", { name: "追加する" }));
    await waitFor(() => expect(confirmMerchDraft).toHaveBeenCalledTimes(2));
    expect(order).toEqual(["confirm", "update", "confirm"]);
    expect(patchInputOf(updateMerchDraft)).toEqual({ price: 2800 });
  });

  it("recovers a lost confirm response with the same item id when the changed draft is already gone", async () => {
    const createMerchDraft = vi.fn(async (_group: string, input: MerchDraftCreateInput) => merchDraft({
      id: input.id,
      name: input.name,
      price: input.price,
      owner: input.owner,
      imageUrl: null,
    }));
    const updateMerchDraft = vi.fn(async () => {
      throw new RegistrationError(404, "not_found");
    });
    const confirmMerchDraft = vi.fn()
      .mockRejectedValueOnce(new TypeError("network response was lost"))
      .mockResolvedValueOnce(confirmedItem({ kind: "concert", id: concertId }));
    renderNewDraft({ createMerchDraft, updateMerchDraft, confirmMerchDraft }, singleConcert());

    await fillRequiredFields();
    fireEvent.click(screen.getByRole("button", { name: "追加する" }));
    expect(await screen.findByText("通信を確かめて、時間をおいてもう一度お試しください。")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("品名"), { target: { value: "直したTシャツ" } });
    fireEvent.click(screen.getByRole("button", { name: "追加する" }));
    await waitFor(() => expect(confirmMerchDraft).toHaveBeenCalledTimes(2));
    expect(updateMerchDraft).toHaveBeenCalledTimes(1);
    const firstConfirm = confirmMerchDraft.mock.calls[0] as unknown as [string, string, { itemId: string }];
    const secondConfirm = confirmMerchDraft.mock.calls[1] as unknown as [string, string, { itemId: string }];
    expect(secondConfirm[1]).toBe(firstConfirm[1]);
    expect(secondConfirm[2].itemId).toBe(firstConfirm[2].itemId);
  });

  it("does not confirm stale content when a not_found update leaves the draft in the list", async () => {
    const draft = merchDraft({ imageUrl: null });
    let createdDraft = draft;
    const createMerchDraft = vi.fn(async (_group: string, input: MerchDraftCreateInput) => {
      createdDraft = merchDraft({
        ...draft,
        id: input.id,
        name: input.name,
        price: input.price,
        owner: input.owner,
      });
      return createdDraft;
    });
    const updateMerchDraft = vi.fn(async () => {
      throw new RegistrationError(404, "not_found");
    });
    const confirmMerchDraft = vi.fn()
      .mockRejectedValueOnce(new TypeError("network response was lost"))
      .mockResolvedValueOnce(confirmedItem({ kind: "concert", id: concertId }));
    const merchDrafts = vi.fn(async () => [createdDraft]);
    renderNewDraft({ createMerchDraft, updateMerchDraft, confirmMerchDraft, merchDrafts }, singleConcert());

    await fillRequiredFields();
    fireEvent.click(screen.getByRole("button", { name: "追加する" }));
    expect(await screen.findByText("通信を確かめて、時間をおいてもう一度お試しください。")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("価格（円）"), { target: { value: "2800" } });
    fireEvent.click(screen.getByRole("button", { name: "追加する" }));
    expect(await screen.findByText("下書きか公演が見つかりません。")).toBeTruthy();
    expect(merchDrafts).toHaveBeenCalledTimes(1);
    expect(confirmMerchDraft).toHaveBeenCalledTimes(1);
  });

  it("reuses the same draft id and item id when confirm fails after the draft is saved", async () => {
    const uploadMerchImage = vi.fn(async () => ({ uploadKey: "uploads/band/user/00000000-0000-7000-8000-000000000501" }));
    const createMerchDraft = vi.fn(async () => merchDraft({ imageUrl: null }));
    const confirmMerchDraft = vi.fn()
      .mockRejectedValueOnce(new RegistrationError(500, "internal"))
      .mockResolvedValueOnce(confirmedItem({ kind: "tour", id: tourId }));
    renderNewDraft({ uploadMerchImage, createMerchDraft, confirmMerchDraft });

    fireEvent.click(await screen.findByRole("button", { name: "切り抜き結果を使う" }));
    await fillRequiredFields();
    fireEvent.click(screen.getByRole("button", { name: "追加する" }));
    expect(await screen.findByText("処理できませんでした。時間をおいて、もう一度お試しください。")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "追加する" }));
    await waitFor(() => expect(confirmMerchDraft).toHaveBeenCalledTimes(2));
    expect(uploadMerchImage).toHaveBeenCalledTimes(1);
    expect(createMerchDraft).toHaveBeenCalledTimes(1);
    const firstDraftId = createInputOf(createMerchDraft).id;
    const firstConfirm = confirmMerchDraft.mock.calls[0] as unknown as [string, string, { itemId: string }];
    const secondConfirm = confirmMerchDraft.mock.calls[1] as unknown as [string, string, { itemId: string }];
    expect(firstConfirm[1]).toBe(firstDraftId);
    expect(secondConfirm[1]).toBe(firstDraftId);
    expect(secondConfirm[2].itemId).toBe(firstConfirm[2].itemId);
  });
});

describe("MW-11 S-14 image failures", () => {
  it("shows the image limit message and can confirm without the photo on the next try", async () => {
    const uploadMerchImage = vi.fn(async () => {
      throw new RegistrationError(409, "limit_reached");
    });
    const createMerchDraft = vi.fn(async (_group: string, input: MerchDraftCreateInput) => merchDraft({
      id: input.id,
      name: input.name,
      price: input.price,
      owner: input.owner,
      imageUrl: null,
    }));
    const confirmMerchDraft = vi.fn(async () => confirmedItem({ kind: "tour", id: tourId }));
    renderNewDraft({ uploadMerchImage, createMerchDraft, confirmMerchDraft });

    fireEvent.click(await screen.findByRole("button", { name: "切り抜き結果を使う" }));
    await fillRequiredFields();
    fireEvent.click(screen.getByRole("button", { name: "追加する" }));
    expect(await screen.findByText("今は写真を追加できません")).toBeTruthy();
    expect(createMerchDraft).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "追加する" }));
    await waitFor(() => expect(confirmMerchDraft).toHaveBeenCalledTimes(1));
    expect(uploadMerchImage).toHaveBeenCalledTimes(1);
    expect("uploadKey" in createInputOf(createMerchDraft)).toBe(false);
  });


  it("clears the existing draft image and confirms without it when copying the image reaches the limit", async () => {
    const draft = merchDraft();
    let confirmCalls = 0;
    const confirmMerchDraft = vi.fn(async () => {
      confirmCalls += 1;
      if (confirmCalls === 1) throw new RegistrationError(409, "limit_reached");
      return confirmedItem({ kind: "tour", id: tourId });
    });
    const createMerchDraft = vi.fn(async () => draft);
    const updateMerchDraft = vi.fn(async () => ({ ...draft, imageUrl: null }));
    renderConcertApp(`/groups/band/concerts/${concertId}/merch-drafts/${existingDraftId}`, {
      concert: async () => tourConcert(),
      merchDrafts: async () => [draft],
      createMerchDraft,
      updateMerchDraft,
      confirmMerchDraft,
    });

    fireEvent.click(await screen.findByRole("button", { name: "追加する" }));
    expect(await screen.findByText("今は写真を追加できません")).toBeTruthy();
    expect(updateMerchDraft).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "追加する" }));
    await waitFor(() => expect(confirmMerchDraft).toHaveBeenCalledTimes(2));
    expect(createMerchDraft).not.toHaveBeenCalled();
    expect(updateMerchDraft).toHaveBeenCalledTimes(1);
    expect(patchInputOf(updateMerchDraft).uploadKey).toBeNull();
  });


  it("shows the storage failure message without exposing the exception message", async () => {
    const uploadMerchImage = vi.fn(async () => {
      throw new RegistrationError(503, "unavailable");
    });
    renderNewDraft({ uploadMerchImage });

    fireEvent.click(await screen.findByRole("button", { name: "切り抜き結果を使う" }));
    await fillRequiredFields();
    fireEvent.click(screen.getByRole("button", { name: "追加する" }));

    expect(await screen.findByText("写真を読み書きできませんでした。時間をおいて、もう一度お試しください。")).toBeTruthy();
  });

  it("shows the retry-later message when the image API asks to retry", async () => {
    const uploadMerchImage = vi.fn(async () => {
      throw new RegistrationError(409, "retry_later");
    });
    const createMerchDraft = vi.fn(async () => merchDraft());
    renderNewDraft({ uploadMerchImage, createMerchDraft });

    fireEvent.click(await screen.findByRole("button", { name: "切り抜き結果を使う" }));
    await fillRequiredFields();
    fireEvent.click(screen.getByRole("button", { name: "追加する" }));

    expect(await screen.findByText("時間をおいて、もう一度お試しください。")).toBeTruthy();
    expect(createMerchDraft).not.toHaveBeenCalled();
  });
});

describe("MW-12 S-14 next crop from the same screenshot", () => {
  it("keeps the photo memory and owner while clearing only the name and price", async () => {
    const uploadMerchImage = vi.fn(async () => ({ uploadKey: "uploads/band/user/00000000-0000-7000-8000-000000000501" }));
    const createMerchDraft = vi.fn(async () => merchDraft({ imageUrl: null }));
    const confirmMerchDraft = vi.fn(async () => confirmedItem({ kind: "concert", id: concertId }));
    renderNewDraft({ uploadMerchImage, createMerchDraft, confirmMerchDraft });

    fireEvent.click(await screen.findByRole("button", { name: "切り抜き結果を使う" }));
    await fillRequiredFields();
    fireEvent.click(screen.getByRole("radio", { name: "この公演" }));
    fireEvent.click(screen.getByRole("button", { name: "追加する" }));
    await screen.findByRole("dialog");

    fireEvent.click(screen.getByRole("button", { name: "同じスクショで次を切り抜く" }));
    await waitFor(() => expect((screen.getByLabelText("品名") as HTMLInputElement).value).toBe(""));
    expect((screen.getByLabelText("価格（円）") as HTMLInputElement).value).toBe("");
    expect(screen.getByRole("radio", { name: "この公演" }).getAttribute("aria-checked")).toBe("true");
    expect(cropperMock.props.at(-1)?.initialImage).toBe(cropperMock.cropResult.source);
  });

  it("navigates to the merch list when the user chooses not to continue", async () => {
    const uploadMerchImage = vi.fn(async () => ({ uploadKey: "uploads/band/user/00000000-0000-7000-8000-000000000501" }));
    const createMerchDraft = vi.fn(async () => merchDraft({ imageUrl: null }));
    const confirmMerchDraft = vi.fn(async () => confirmedItem({ kind: "concert", id: concertId }));
    const { router } = renderNewDraft({ uploadMerchImage, createMerchDraft, confirmMerchDraft });

    fireEvent.click(await screen.findByRole("button", { name: "切り抜き結果を使う" }));
    await fillRequiredFields();
    fireEvent.click(screen.getByRole("button", { name: "追加する" }));
    await screen.findByRole("dialog");

    fireEvent.click(screen.getByRole("button", { name: "グッズリストへ" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/groups/band/concerts/${concertId}/merch`));
    expect(await screen.findByText("ツアーグッズはありません。")).toBeTruthy();
  });

  it("does not ask to crop again when the next item is confirmed without cropping", async () => {
    const uploadMerchImage = vi.fn(async () => ({ uploadKey: "uploads/band/user/00000000-0000-7000-8000-000000000501" }));
    const createMerchDraft = vi.fn(async () => merchDraft({ imageUrl: null }));
    const confirmMerchDraft = vi.fn(async () => confirmedItem({ kind: "concert", id: concertId }));
    const { router } = renderNewDraft({ uploadMerchImage, createMerchDraft, confirmMerchDraft });

    fireEvent.click(await screen.findByRole("button", { name: "切り抜き結果を使う" }));
    await fillRequiredFields();
    fireEvent.click(screen.getByRole("button", { name: "追加する" }));
    await screen.findByRole("dialog");
    fireEvent.click(screen.getByRole("button", { name: "同じスクショで次を切り抜く" }));
    await waitFor(() => expect((screen.getByLabelText("品名") as HTMLInputElement).value).toBe(""));

    await fillRequiredFields("3000");
    fireEvent.click(screen.getByRole("button", { name: "追加する" }));
    await waitFor(() => expect(confirmMerchDraft).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(router.state.location.pathname).toBe(`/groups/band/concerts/${concertId}/merch`));
    expect(await screen.findByText("ツアーグッズはありません。")).toBeTruthy();
    expect(uploadMerchImage).toHaveBeenCalledTimes(1);
    const secondCreate = (createMerchDraft.mock.calls[1] as unknown as [string, MerchDraftCreateInput])[1];
    expect("uploadKey" in secondCreate).toBe(false);
  });
});

describe("MW-13 S-14 existing draft", () => {
  it("prefills the photo, name, price, and owner, updates the draft, confirms it, and invalidates merch queries", async () => {
    const draft = merchDraft();
    const createMerchDraft = vi.fn(async () => draft);
    const updateMerchDraft = vi.fn(async () => ({ ...draft, name: "タオル", owner: { kind: "concert" as const, id: concertId } }));
    const confirmMerchDraft = vi.fn(async () => confirmedItem({ kind: "concert", id: concertId }));
    const uploadMerchImage = vi.fn();
    const { store } = renderConcertApp(`/groups/band/concerts/${concertId}/merch-drafts/${existingDraftId}`, {
      concert: async () => tourConcert(),
      merchDrafts: async () => [draft],
      createMerchDraft,
      updateMerchDraft,
      confirmMerchDraft,
      uploadMerchImage,
    });

    expect((await screen.findByLabelText("品名") as HTMLInputElement).value).toBe("Tシャツ");
    expect((screen.getByLabelText("価格（円）") as HTMLInputElement).value).toBe("5000");
    expect(screen.getByRole("radio", { name: "ツアー" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("img", { name: "品目の写真" }).getAttribute("src")).toBe(draft.imageUrl);
    await waitFor(() => expect(store.getSnapshot()).not.toBeNull());
    const queryClient = store.getSnapshot()?.queryClient;
    expect(queryClient).toBeDefined();
    const invalidateQueries = vi.spyOn(queryClient!, "invalidateQueries");

    fireEvent.change(screen.getByLabelText("品名"), { target: { value: "タオル" } });
    fireEvent.click(screen.getByRole("radio", { name: "この公演" }));
    fireEvent.click(screen.getByRole("button", { name: "追加する" }));

    await waitFor(() => expect(confirmMerchDraft).toHaveBeenCalledTimes(1));
    expect(createMerchDraft).not.toHaveBeenCalled();
    expect(uploadMerchImage).not.toHaveBeenCalled();
    expect(updateMerchDraft).toHaveBeenCalledTimes(1);
    expect((updateMerchDraft.mock.calls[0] as unknown as [string, string, MerchDraftPatchInput])[1]).toBe(existingDraftId);
    expect(patchInputOf(updateMerchDraft)).toEqual({
      name: "タオル",
      owner: { kind: "concert", id: concertId },
    });
    expect((confirmMerchDraft.mock.calls[0] as unknown as [string, string, { itemId: string }])[2].itemId).toMatch(uuid7);
    const invalidatedKeys = invalidateQueries.mock.calls.map((call) => (call[0] as { queryKey: readonly unknown[] }).queryKey);
    for (const key of [...merchInvalidationKeys(store.getSnapshot()!, "band", concertId), appQueryKeys.merchDrafts(store.getSnapshot() ?? null, "band")]) {
      expect(invalidatedKeys).toContainEqual(key);
    }
  });

  it("stops before confirm and adopts the server draft when another screen changed an untouched field", async () => {
    const draft = merchDraft();
    let serverDraft = draft;
    const updateMerchDraft = vi.fn(async (_group: string, _draftId: string, patch: MerchDraftPatchInput) => {
      serverDraft = { ...serverDraft, ...patch, price: 2800 };
      return serverDraft;
    });
    const confirmMerchDraft = vi.fn(async () => confirmedItem({ kind: "concert", id: concertId }));
    renderConcertApp(`/groups/band/concerts/${concertId}/merch-drafts/${existingDraftId}`, {
      concert: async () => tourConcert(),
      merchDrafts: async () => [serverDraft],
      updateMerchDraft,
      confirmMerchDraft,
    });

    expect((await screen.findByLabelText("価格（円）") as HTMLInputElement).value).toBe("5000");
    fireEvent.click(screen.getByRole("radio", { name: "この公演" }));
    fireEvent.click(screen.getByRole("button", { name: "追加する" }));

    expect(await screen.findByText("ほかの画面で下書きが変わりました。最新の内容を確かめてから、もう一度確定してください。")).toBeTruthy();
    expect(confirmMerchDraft).not.toHaveBeenCalled();
    expect(patchInputOf(updateMerchDraft)).toEqual({ owner: { kind: "concert", id: concertId } });
    expect((screen.getByLabelText("価格（円）") as HTMLInputElement).value).toBe("2800");

    fireEvent.click(screen.getByRole("button", { name: "追加する" }));
    await waitFor(() => expect(confirmMerchDraft).toHaveBeenCalledTimes(1));
  });

  it("treats a draft missing from the own list as not found instead of showing a blank screen", async () => {
    renderConcertApp(`/groups/band/concerts/${concertId}/merch-drafts/${existingDraftId}`, {
      concert: async () => tourConcert(),
      merchDrafts: async () => [],
    });

    expect(await screen.findByText("下書きが見つかりません。すでに確定か削除されています。")).toBeTruthy();
    expect(screen.getByRole("link", { name: "公演へ戻る" })).toBeTruthy();
  });
});

describe("MW-28 S-14 owner capacity", () => {
  it("shows the owner capacity error below the field and lets the user choose the other owner", async () => {
    const createMerchDraft = vi.fn(async (_group: string, input: MerchDraftCreateInput) => merchDraft({
      id: input.id,
      name: input.name,
      price: input.price,
      owner: input.owner,
      imageUrl: null,
    }));
    const updateMerchDraft = vi.fn(async () => merchDraft({ owner: { kind: "concert", id: concertId }, imageUrl: null }));
    const confirmMerchDraft = vi.fn()
      .mockRejectedValueOnce(new RegistrationError(422, "invalid_input", [{ path: "owner", code: "too_big" }]))
      .mockResolvedValueOnce(confirmedItem({ kind: "concert", id: concertId }));
    renderNewDraft({ createMerchDraft, updateMerchDraft, confirmMerchDraft }, tourConcert());

    await fillRequiredFields();
    fireEvent.click(screen.getByRole("button", { name: "追加する" }));
    expect(await screen.findByText("この登録先はこれ以上増やせません。")).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "この公演" }));
    fireEvent.click(screen.getByRole("button", { name: "追加する" }));
    await waitFor(() => expect(confirmMerchDraft).toHaveBeenCalledTimes(2));
    expect(updateMerchDraft).toHaveBeenCalledTimes(1);
    expect(patchInputOf(updateMerchDraft).owner).toEqual({ kind: "concert", id: concertId });
    const firstConfirm = confirmMerchDraft.mock.calls[0] as unknown as [string, string, { itemId: string }];
    const secondConfirm = confirmMerchDraft.mock.calls[1] as unknown as [string, string, { itemId: string }];
    expect(secondConfirm[2].itemId).toBe(firstConfirm[2].itemId);
  });
});
