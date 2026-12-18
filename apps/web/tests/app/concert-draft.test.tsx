// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RegistrationError } from "../../src/app/registration";
import type { ConcertDraftConcert, ConcertDraftPayload } from "../../src/app/registration";
import { concertDraft, renderConcertApp } from "./concert-test-utils";

const uuid7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const existingVenue = { id: "venue-1", name: "Existing Hall", nearestStation: "Station", memo: null, inUse: false };
const existingArtist = { id: "artist-1", name: "Existing Act", color: "#1565C0", inUse: false };
const firstTour = { id: "tour-1", name: "First Tour", merchSalesInfo: null, officialUrl: null };
const secondTour = { id: "tour-2", name: "Second Tour", merchSalesInfo: null, officialUrl: null };

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function concertRow(position: number) {
  return screen.getByRole("region", { name: `${position}行目の公演` });
}

function inputValue(element: HTMLElement) {
  return (element as HTMLInputElement | HTMLSelectElement).value;
}

function emptyConcert(overrides: Partial<ConcertDraftConcert> = {}): ConcertDraftConcert {
  return {
    title: null, date: null, doorsOpenAt: null, startsAt: null, officialUrl: null,
    venue: null, artists: [], ...overrides,
  };
}

describe("W03 concert draft", () => {
  it("creates a draft and confirms it with UUIDv7 ids", async () => {
    const calls: string[] = [];
    const createConcertDraft = vi.fn(async () => {
      calls.push("create");
      return concertDraft();
    });
    const confirmConcertDraft = vi.fn(async () => {
      calls.push("confirm");
      return { concertIds: ["00000000-0000-7000-8000-000000000103"] };
    });
    const router = renderConcertApp("/groups/band/concert-drafts/new", {
      venues: async () => [], artists: async () => [], createConcertDraft, confirmConcertDraft,
    }).router;
    fireEvent.change(await screen.findByLabelText("公演名"), { target: { value: "New Live" } });
    fireEvent.change(screen.getByLabelText("公演日"), { target: { value: "2027-01-10" } });
    fireEvent.change(screen.getByLabelText("開場"), { target: { value: "17:30" } });
    fireEvent.change(screen.getByLabelText("開演"), { target: { value: "18:00" } });
    fireEvent.change(screen.getByLabelText("公演の公式サイトのURL"), { target: { value: "https://example.test/live" } });
    fireEvent.change(screen.getByLabelText("会場の選択"), { target: { value: "new" } });
    fireEvent.change(screen.getByLabelText("会場名"), { target: { value: "New Hall" } });
    fireEvent.change(screen.getByLabelText("メモ"), { target: { value: "1階" } });
    fireEvent.click(screen.getByRole("button", { name: "アーティストを足す" }));
    fireEvent.change(screen.getByLabelText("入力方法"), { target: { value: "new" } });
    fireEvent.change(screen.getByLabelText("アーティスト名"), { target: { value: "New Act" } });
    fireEvent.click(screen.getByRole("button", { name: "公演を確定する" }));
    await waitFor(() => expect(confirmConcertDraft).toHaveBeenCalledTimes(1));
    expect(createConcertDraft).toHaveBeenCalledTimes(1);
    const [, createInput] = createConcertDraft.mock.calls[0] as unknown as [string, ConcertDraftPayload & { id: string }];
    expect(createInput).toMatchObject({
      tour: null,
      concerts: [{
        title: "New Live", date: "2027-01-10", doorsOpenAt: "17:30", startsAt: "18:00", officialUrl: "https://example.test/live",
        venue: { name: "New Hall", nearestStation: null, memo: "1階" }, artists: [{ name: "New Act" }],
      }],
    });
    expect(createInput.id).toMatch(uuid7);
    expect(calls).toEqual(["create", "confirm"]);
    const confirmInput = (confirmConcertDraft.mock.calls[0] as unknown as [string, string, { tourId: string; concertIds: string[] }])[2];
    expect(confirmInput.tourId).toMatch(uuid7);
    expect(confirmInput.concertIds).toHaveLength(1);
    expect(confirmInput.concertIds[0]).toMatch(uuid7);
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band/concerts/00000000-0000-7000-8000-000000000103"));
  });

  it("creates a new tour and multiple concerts in the order shown on screen", async () => {
    const createConcertDraft = vi.fn(async () => concertDraft());
    const confirmConcertDraft = vi.fn(async () => ({ concertIds: ["00000000-0000-7000-8000-000000000201", "00000000-0000-7000-8000-000000000202"] }));
    renderConcertApp("/groups/band/concert-drafts/new", {
      venues: async () => [existingVenue], artists: async () => [existingArtist], tours: async () => [firstTour],
      createConcertDraft, confirmConcertDraft,
    });

    fireEvent.change(await screen.findByLabelText("ツアーの選択"), { target: { value: "new" } });
    fireEvent.change(screen.getByLabelText("ツアー名"), { target: { value: "Winter Tour" } });
    fireEvent.change(screen.getByLabelText("グッズ販売時間"), { target: { value: "16:00から" } });
    fireEvent.change(screen.getByLabelText("ツアーの公式サイトのURL"), { target: { value: "https://example.test/tour" } });
    const firstInputRow = await screen.findByRole("region", { name: "1行目の公演" });
    fireEvent.change(within(firstInputRow).getByLabelText("公演名"), { target: { value: "Second Day" } });
    fireEvent.change(within(firstInputRow).getByLabelText("公演日"), { target: { value: "2027-01-12" } });
    fireEvent.change(within(firstInputRow).getByLabelText("会場の選択"), { target: { value: "new" } });
    fireEvent.change(within(firstInputRow).getByLabelText("会場名"), { target: { value: "Tour Hall" } });
    fireEvent.change(within(firstInputRow).getByLabelText("最寄り駅"), { target: { value: "Shibuya" } });
    fireEvent.click(within(firstInputRow).getByRole("button", { name: "アーティストを足す" }));
    fireEvent.click(screen.getByRole("button", { name: "公演を足す" }));

    const copiedRowElement = await screen.findByRole("region", { name: "2行目の公演" });
    expect(inputValue(within(copiedRowElement).getByLabelText("会場の選択"))).toBe("new");
    expect(inputValue(within(copiedRowElement).getByLabelText("会場名"))).toBe("Tour Hall");
    expect(inputValue(within(copiedRowElement).getByLabelText("最寄り駅"))).toBe("Shibuya");
    expect(inputValue(within(copiedRowElement).getByLabelText("入力方法"))).toBe("existing");
    expect(inputValue(within(copiedRowElement).getByLabelText("登録済みのアーティスト"))).toBe("artist-1");
    fireEvent.change(within(copiedRowElement).getByLabelText("会場名"), { target: { value: "First Hall" } });
    fireEvent.change(within(copiedRowElement).getByLabelText("入力方法"), { target: { value: "new" } });
    fireEvent.change(within(copiedRowElement).getByLabelText("アーティスト名"), { target: { value: "Opening Act" } });
    fireEvent.change(within(copiedRowElement).getByLabelText("公演名"), { target: { value: "First Day" } });
    fireEvent.change(within(copiedRowElement).getByLabelText("公演日"), { target: { value: "2027-01-10" } });
    await waitFor(() => expect(inputValue(within(concertRow(1)).getByLabelText("公演名"))).toBe("First Day"));
    expect(inputValue(within(concertRow(2)).getByLabelText("公演名"))).toBe("Second Day");

    fireEvent.click(screen.getByRole("button", { name: "公演を確定する" }));
    await waitFor(() => expect(confirmConcertDraft).toHaveBeenCalledTimes(1));
    expect(createConcertDraft).toHaveBeenCalledTimes(1);
    const [, createInput] = createConcertDraft.mock.calls[0] as unknown as [string, ConcertDraftPayload & { id: string }];
    expect(createInput).toMatchObject({
      tour: { name: "Winter Tour", merchSalesInfo: "16:00から", officialUrl: "https://example.test/tour" },
      concerts: [
        {
          title: "First Day", date: "2027-01-10",
          venue: { name: "First Hall", nearestStation: "Shibuya", memo: null }, artists: [{ name: "Opening Act" }],
        },
        {
          title: "Second Day", date: "2027-01-12",
          venue: { name: "Tour Hall", nearestStation: "Shibuya", memo: null }, artists: [{ artistId: "artist-1" }],
        },
      ],
    });
    const confirmInput = (confirmConcertDraft.mock.calls[0] as unknown as [string, string, { tourId: string; concertIds: string[] }])[2];
    expect(confirmInput.tourId).toMatch(uuid7);
    expect(confirmInput.concertIds).toHaveLength(2);
    expect(confirmInput.concertIds[0]).toMatch(uuid7);
    expect(confirmInput.concertIds[1]).toMatch(uuid7);
    expect(confirmInput.concertIds[0]).not.toBe(confirmInput.concertIds[1]);
  });

  it("keeps the input order for equal and missing dates in the display and saved arrays", async () => {
    const draft = concertDraft({
      id: "draft-order",
      concerts: [
        emptyConcert({ title: "No Date First" }),
        emptyConcert({ title: "Later Date", date: "2027-01-10" }),
        emptyConcert({ title: "No Date Second" }),
        emptyConcert({ title: "Same Date First", date: "2027-01-09" }),
        emptyConcert({ title: "Same Date Second", date: "2027-01-09" }),
      ],
    });
    const updateConcertDraft = vi.fn(async () => draft);
    renderConcertApp("/groups/band/concert-drafts/draft-order", {
      venues: async () => [], artists: async () => [], concertDrafts: async () => [draft], updateConcertDraft,
    });

    await screen.findByRole("region", { name: "1行目の公演" });
    const displayedTitles = [1, 2, 3, 4, 5].map((position) => inputValue(within(concertRow(position)).getByLabelText("公演名")));
    expect(displayedTitles).toEqual(["Same Date First", "Same Date Second", "Later Date", "No Date First", "No Date Second"]);
    fireEvent.click(screen.getByRole("button", { name: "下書きを保存" }));
    await waitFor(() => expect(updateConcertDraft).toHaveBeenCalledTimes(1));
    const [, , payload] = updateConcertDraft.mock.calls[0] as unknown as [string, string, ConcertDraftPayload];
    expect(payload.concerts.map((concert) => concert.title)).toEqual(displayedTitles);
  });

  it("keeps a tour and every concert when an existing draft is saved", async () => {
    const draft = concertDraft({
      id: "draft-tour",
      tour: { name: "Winter Tour", merchSalesInfo: "16:00から", officialUrl: "https://example.test/tour" },
      concerts: [
        emptyConcert({
          title: "First Day", date: "2027-01-10",
          venue: { name: "First Hall", nearestStation: "Shibuya", memo: null }, artists: [{ name: "Opening Act" }],
        }),
        emptyConcert({ title: "Second Day", date: "2027-01-11" }),
      ],
    });
    const updateConcertDraft = vi.fn(async () => draft);
    renderConcertApp("/groups/band/concert-drafts/draft-tour", {
      venues: async () => [], artists: async () => [], tours: async () => [], concertDrafts: async () => [draft], updateConcertDraft,
    });

    expect(inputValue((await screen.findByLabelText("ツアーの選択")) as HTMLElement)).toBe("new");
    expect(inputValue(screen.getByLabelText("ツアー名"))).toBe("Winter Tour");
    expect(inputValue(within(concertRow(1)).getByLabelText("公演名"))).toBe("First Day");
    expect(inputValue(within(concertRow(2)).getByLabelText("公演名"))).toBe("Second Day");
    fireEvent.click(screen.getByRole("button", { name: "下書きを保存" }));

    await waitFor(() => expect(updateConcertDraft).toHaveBeenCalledTimes(1));
    const [, , payload] = updateConcertDraft.mock.calls[0] as unknown as [string, string, ConcertDraftPayload];
    expect(payload).toEqual({ tour: draft.tour, concerts: draft.concerts });
  });

  it("uses the selected existing tour and accepts a past date with empty times", async () => {
    const createConcertDraft = vi.fn(async () => concertDraft());
    const confirmConcertDraft = vi.fn(async () => ({ concertIds: ["00000000-0000-7000-8000-000000000203"] }));
    renderConcertApp("/groups/band/concert-drafts/new", {
      venues: async () => [existingVenue], artists: async () => [], tours: async () => [firstTour, secondTour],
      createConcertDraft, confirmConcertDraft,
    });

    fireEvent.change(await screen.findByLabelText("ツアーの選択"), { target: { value: "existing" } });
    fireEvent.change(screen.getByLabelText("登録済みのツアー"), { target: { value: "tour-2" } });
    fireEvent.change(screen.getByLabelText("公演名"), { target: { value: "Past Live" } });
    fireEvent.change(screen.getByLabelText("公演日"), { target: { value: "2024-01-10" } });
    fireEvent.change(screen.getByLabelText("会場の選択"), { target: { value: "existing" } });
    fireEvent.click(screen.getByRole("button", { name: "公演を確定する" }));

    await waitFor(() => expect(confirmConcertDraft).toHaveBeenCalledTimes(1));
    const [, createInput] = createConcertDraft.mock.calls[0] as unknown as [string, ConcertDraftPayload & { id: string }];
    expect(createInput.tour).toEqual({ tourId: "tour-2" });
    expect(createInput.concerts[0]).toMatchObject({ date: "2024-01-10", doorsOpenAt: null, startsAt: null });
  });

  it("copies the previous row venue and artists, removes rows, and keeps the last row", async () => {
    renderConcertApp("/groups/band/concert-drafts/new", {
      venues: async () => [existingVenue], artists: async () => [existingArtist],
    });

    const firstInputRow = await screen.findByRole("region", { name: "1行目の公演" });
    fireEvent.change(within(firstInputRow).getByLabelText("会場の選択"), { target: { value: "existing" } });
    fireEvent.click(within(firstInputRow).getByRole("button", { name: "アーティストを足す" }));
    fireEvent.click(screen.getByRole("button", { name: "公演を足す" }));
    const copiedRowElement = await screen.findByRole("region", { name: "2行目の公演" });
    expect(inputValue(within(copiedRowElement).getByLabelText("会場の選択"))).toBe("existing");
    expect(inputValue(within(copiedRowElement).getByLabelText("登録済みの会場"))).toBe("venue-1");
    expect(inputValue(within(copiedRowElement).getByLabelText("入力方法"))).toBe("existing");

    fireEvent.click(within(concertRow(1)).getByRole("button", { name: "この行を消す" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "2行目の公演" })).toBeNull());
    expect(screen.queryByRole("button", { name: "この行を消す" })).toBeNull();
    expect(screen.getByText(/最後の1行は消せません/u)).toBeTruthy();
    expect(screen.getByRole("link", { name: "下書きごと消す" })).toBeTruthy();
  });

  it("does not allow a fifty-first concert row", async () => {
    const draft = concertDraft({
      id: "draft-limit",
      concerts: Array.from({ length: 50 }, (_, index) => emptyConcert({ title: `Concert ${index + 1}` })),
    });
    renderConcertApp("/groups/band/concert-drafts/draft-limit", {
      venues: async () => [], artists: async () => [], concertDrafts: async () => [draft],
    });

    await screen.findByRole("region", { name: "1行目の公演" });
    expect(screen.getAllByRole("region", { name: /行目の公演/u })).toHaveLength(50);
    expect((screen.getByRole("button", { name: "公演を足す" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("公演は50件までです。これ以上は足せません。")).toBeTruthy();
  });

  it("reuses the same draft id when saving the draft ends in a conflict", async () => {
    const createConcertDraft = vi.fn()
      .mockRejectedValueOnce(new RegistrationError(409, "id_conflict"))
      .mockResolvedValueOnce(concertDraft());
    const confirmConcertDraft = vi.fn(async () => ({ concertIds: ["00000000-0000-7000-8000-000000000204"] }));
    renderConcertApp("/groups/band/concert-drafts/new", {
      venues: async () => [], artists: async () => [], createConcertDraft, confirmConcertDraft,
    });

    fireEvent.click(await screen.findByRole("button", { name: "公演を確定する" }));
    await screen.findByRole("alert");
    expect(confirmConcertDraft).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "公演を確定する" }));
    await waitFor(() => expect(confirmConcertDraft).toHaveBeenCalledTimes(1));

    expect(createConcertDraft).toHaveBeenCalledTimes(2);
    const firstCreate = createConcertDraft.mock.calls[0] as unknown as [string, ConcertDraftPayload & { id: string }];
    const secondCreate = createConcertDraft.mock.calls[1] as unknown as [string, ConcertDraftPayload & { id: string }];
    expect(secondCreate[1].id).toBe(firstCreate[1].id);
    expect(secondCreate[1]).toMatchObject({ tour: firstCreate[1].tour, concerts: firstCreate[1].concerts });
  });

  it("updates the same draft when an uncertain save is retried with edited input", async () => {
    const createConcertDraft = vi.fn()
      .mockRejectedValueOnce(new RegistrationError(0, "request_failed"))
      .mockRejectedValueOnce(new RegistrationError(409, "id_conflict"));
    const updateConcertDraft = vi.fn(async (_groupId: string, draftId: string) => concertDraft({ id: draftId }));
    const router = renderConcertApp("/groups/band/concert-drafts/new", {
      venues: async () => [], artists: async () => [], createConcertDraft, updateConcertDraft,
    }).router;

    fireEvent.change(await screen.findByLabelText("公演名"), { target: { value: "Before Retry" } });
    fireEvent.click(screen.getByRole("button", { name: "下書きを保存" }));
    await screen.findByRole("alert");
    fireEvent.change(screen.getByLabelText("公演名"), { target: { value: "After Retry" } });
    fireEvent.click(screen.getByRole("button", { name: "下書きを保存" }));

    await waitFor(() => expect(updateConcertDraft).toHaveBeenCalledTimes(1));
    expect(createConcertDraft).toHaveBeenCalledTimes(2);
    const firstCreate = createConcertDraft.mock.calls[0] as unknown as [string, ConcertDraftPayload & { id: string }];
    const secondCreate = createConcertDraft.mock.calls[1] as unknown as [string, ConcertDraftPayload & { id: string }];
    expect(secondCreate[1].id).toBe(firstCreate[1].id);
    const updateCall = updateConcertDraft.mock.calls[0] as unknown as [string, string, ConcertDraftPayload];
    expect(updateCall[1]).toBe(firstCreate[1].id);
    expect(updateCall[2].concerts[0]?.title).toBe("After Retry");
    await waitFor(() => expect(router.state.location.pathname).toBe(`/groups/band/concert-drafts/${firstCreate[1].id}`));
  });

  it("retries an uncertain confirmation without creating the draft again", async () => {
    const concertId = "00000000-0000-7000-8000-000000000104";
    const createConcertDraft = vi.fn(async () => concertDraft());
    const updateConcertDraft = vi.fn(async () => {
      throw new RegistrationError(404, "not_found");
    });
    const confirmConcertDraft = vi.fn()
      .mockRejectedValueOnce(new RegistrationError(0, "request_failed"))
      .mockResolvedValueOnce({ concertIds: [concertId] });
    const router = renderConcertApp("/groups/band/concert-drafts/new", {
      venues: async () => [], artists: async () => [], createConcertDraft, updateConcertDraft, confirmConcertDraft,
    }).router;
    fireEvent.change(await screen.findByLabelText("公演名"), { target: { value: "New Live" } });
    fireEvent.change(screen.getByLabelText("公演日"), { target: { value: "2027-01-10" } });
    fireEvent.change(screen.getByLabelText("会場の選択"), { target: { value: "new" } });
    fireEvent.change(screen.getByLabelText("会場名"), { target: { value: "New Hall" } });
    fireEvent.click(screen.getByRole("button", { name: "公演を確定する" }));
    await waitFor(() => expect(confirmConcertDraft).toHaveBeenCalledTimes(1));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "公演を確定する" }));
    await waitFor(() => expect(confirmConcertDraft).toHaveBeenCalledTimes(2));
    expect(createConcertDraft).toHaveBeenCalledTimes(1);
    expect(updateConcertDraft).toHaveBeenCalledTimes(1);
    const firstInput = (confirmConcertDraft.mock.calls[0] as unknown as [string, string, { tourId: string; concertIds: string[] }])[2];
    const secondInput = (confirmConcertDraft.mock.calls[1] as unknown as [string, string, { tourId: string; concertIds: string[] }])[2];
    expect(secondInput.concertIds).toEqual(firstInput.concertIds);
    expect(secondInput.tourId).toBe(firstInput.tourId);
    const firstDraftId = (confirmConcertDraft.mock.calls[0] as unknown as [string, string, unknown])[1];
    const secondDraftId = (confirmConcertDraft.mock.calls[1] as unknown as [string, string, unknown])[1];
    expect(secondDraftId).toBe(firstDraftId);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/groups/band/concerts/${concertId}`));
  });

  it("locks the rows after an uncertain confirmation and retries the unchanged ids", async () => {
    const concertIds = ["00000000-0000-7000-8000-000000000105", "00000000-0000-7000-8000-000000000106"];
    const createConcertDraft = vi.fn(async () => concertDraft());
    const updateConcertDraft = vi.fn(async () => concertDraft());
    const confirmConcertDraft = vi.fn()
      .mockRejectedValueOnce(new RegistrationError(0, "request_failed"))
      .mockResolvedValueOnce({ concertIds });
    renderConcertApp("/groups/band/concert-drafts/new", {
      venues: async () => [], artists: async () => [], createConcertDraft, updateConcertDraft, confirmConcertDraft,
    });

    const firstRow = await screen.findByRole("region", { name: "1行目の公演" });
    fireEvent.change(within(firstRow).getByLabelText("公演名"), { target: { value: "First Live" } });
    fireEvent.change(within(firstRow).getByLabelText("公演日"), { target: { value: "2027-01-10" } });
    fireEvent.change(within(firstRow).getByLabelText("会場の選択"), { target: { value: "new" } });
    fireEvent.change(within(firstRow).getByLabelText("会場名"), { target: { value: "First Hall" } });
    fireEvent.click(screen.getByRole("button", { name: "公演を足す" }));
    const secondRow = await screen.findByRole("region", { name: "2行目の公演" });
    fireEvent.change(within(secondRow).getByLabelText("公演名"), { target: { value: "Second Live" } });
    fireEvent.change(within(secondRow).getByLabelText("公演日"), { target: { value: "2027-01-11" } });

    fireEvent.click(screen.getByRole("button", { name: "公演を確定する" }));
    await screen.findByRole("alert");
    await waitFor(() => expect(within(concertRow(2)).getByRole("button", { name: "この行を消す" }).matches(":disabled")).toBe(true));
    fireEvent.click(within(concertRow(2)).getByRole("button", { name: "この行を消す" }));
    expect(screen.getByRole("region", { name: "2行目の公演" })).toBeTruthy();
    expect(within(concertRow(1)).getByLabelText("公演名").matches(":disabled")).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "公演を確定する" }));
    await waitFor(() => expect(confirmConcertDraft).toHaveBeenCalledTimes(2));
    const firstInput = (confirmConcertDraft.mock.calls[0] as unknown as [string, string, { tourId: string; concertIds: string[] }, ConcertDraftPayload]);
    const secondInput = (confirmConcertDraft.mock.calls[1] as unknown as [string, string, { tourId: string; concertIds: string[] }, ConcertDraftPayload]);
    expect(secondInput[2].concertIds).toEqual(firstInput[2].concertIds);
    expect(secondInput[2].concertIds).toHaveLength(2);
    expect(secondInput[2].tourId).toBe(firstInput[2].tourId);
    expect(secondInput[3].concerts).toHaveLength(2);
  });

  it("deletes a draft saved by a failed confirmation from the new form", async () => {
    const created = concertDraft({ id: "draft-created" });
    const createConcertDraft = vi.fn(async () => created);
    const confirmConcertDraft = vi.fn(async () => {
      throw new RegistrationError(422, "invalid_input", [{ path: "concerts.0.venue", code: "required" }]);
    });
    const deleteConcertDraft = vi.fn(async () => null);
    const router = renderConcertApp("/groups/band/concert-drafts/new", {
      venues: async () => [], artists: async () => [], createConcertDraft, confirmConcertDraft, deleteConcertDraft,
    }).router;

    fireEvent.change(await screen.findByLabelText("公演名"), { target: { value: "New Live" } });
    fireEvent.click(screen.getByRole("button", { name: "公演を確定する" }));
    await screen.findByRole("alert");
    expect(createConcertDraft).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("link", { name: "下書きごと消す" })).toBeNull();

    fireEvent.click(await screen.findByRole("button", { name: "下書きごと消す" }));
    await waitFor(() => expect(deleteConcertDraft).toHaveBeenCalledWith("band", "draft-created"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band/concerts"));
  });

  it("shows indexed invalid_input errors on the matching row and field", async () => {
    const confirmConcertDraft = vi.fn(async () => {
      throw new RegistrationError(422, "invalid_input", [{ path: "concerts.1.venue", code: "required" }]);
    });
    renderConcertApp("/groups/band/concert-drafts/new", {
      venues: async () => [], artists: async () => [],
      createConcertDraft: async () => concertDraft(), confirmConcertDraft,
    });

    fireEvent.click(await screen.findByRole("button", { name: "公演を足す" }));
    const secondRow = await screen.findByRole("region", { name: "2行目の公演" });
    fireEvent.change(within(secondRow).getByLabelText("公演名"), { target: { value: "Keep Me" } });
    fireEvent.click(screen.getByRole("button", { name: "公演を確定する" }));

    expect((await screen.findByRole("alert")).textContent).toContain("2行目の会場");
    expect(within(await screen.findByRole("region", { name: "2行目の公演" })).getByText("2行目の会場を確かめてください。")).toBeTruthy();
    expect(inputValue(within(screen.getByRole("region", { name: "2行目の公演" })).getByLabelText("公演名"))).toBe("Keep Me");
  });

  it("shows the missing fields returned by the legacy single-concert API", async () => {
    const confirmConcertDraft = vi.fn(async () => {
      throw new RegistrationError(422, "invalid_input", [{ path: "title", code: "required" }, { path: "venue", code: "required" }]);
    });
    renderConcertApp("/groups/band/concert-drafts/new", {
      venues: async () => [], artists: async () => [],
      createConcertDraft: async () => concertDraft(), confirmConcertDraft,
    });
    fireEvent.click(await screen.findByRole("button", { name: "公演を確定する" }));
    expect((await screen.findByRole("alert")).textContent).toContain("公演名、会場");
    expect(screen.getByText("1行目の公演名を確かめてください。")).toBeTruthy();
    expect(screen.getByText("1行目の会場を確かめてください。")).toBeTruthy();
  });

  it("updates the ticket preview and review summary while typing", async () => {
    renderConcertApp("/groups/band/concert-drafts/new", {
      venues: async () => [], artists: async () => [],
    });

    const preview = await screen.findByRole("region", { name: "公演の券の見本" });
    expect(preview.textContent).toContain("公演名未定");
    fireEvent.change(screen.getByLabelText("公演名"), { target: { value: "New Live" } });
    fireEvent.change(screen.getByLabelText("公演日"), { target: { value: "2027-01-10" } });
    fireEvent.change(screen.getByLabelText("開場"), { target: { value: "17:30" } });
    fireEvent.change(screen.getByLabelText("開演"), { target: { value: "18:00" } });
    fireEvent.change(screen.getByLabelText("公演の公式サイトのURL"), { target: { value: "https://example.test/live" } });
    fireEvent.change(screen.getByLabelText("会場の選択"), { target: { value: "new" } });
    fireEvent.change(screen.getByLabelText("会場名"), { target: { value: "New Hall" } });
    fireEvent.click(screen.getByRole("button", { name: "アーティストを足す" }));
    fireEvent.change(screen.getByLabelText("入力方法"), { target: { value: "new" } });
    fireEvent.change(screen.getByLabelText("アーティスト名"), { target: { value: "余韻アーティスト" } });

    expect(preview.textContent).toContain("New Live");
    expect(preview.textContent).toContain("2027.01.10");
    expect(preview.textContent).toContain("New Hall");
    expect(preview.textContent).toContain("余韻アーティスト");
    expect((preview as HTMLElement).style.getPropertyValue("--ticket-color")).toBe("#1565C0");
    const review = screen.getByRole("region", { name: "確認" });
    expect(review.textContent).toContain("New Live");
    expect(review.textContent).toContain("2027.01.10");
    expect(review.textContent).toContain("New Hall");
    expect(review.textContent).toContain("17:30開場・18:00開演");
    expect(review.textContent).toContain("余韻アーティスト");
    expect(review.textContent).toContain("https://example.test/live");
  });

  it("uses the tour name in the preview and review when the concert title is blank", async () => {
    renderConcertApp("/groups/band/concert-drafts/new", {
      venues: async () => [], artists: async () => [], tours: async () => [firstTour],
    });

    fireEvent.change(await screen.findByLabelText("ツアーの選択"), { target: { value: "new" } });
    fireEvent.change(screen.getByLabelText("ツアー名"), { target: { value: "Winter Tour" } });

    const preview = screen.getByRole("region", { name: "公演の券の見本" });
    expect(preview.textContent).toContain("Winter Tour");
    expect(preview.textContent).not.toContain("公演名未定");
    const review = screen.getByRole("region", { name: "確認" });
    expect(within(review).getAllByText("Winter Tour")).toHaveLength(2);
  });


  it("warns before leaving a dirty concert draft", async () => {
    const router = renderConcertApp("/groups/band/concert-drafts/new", {
      venues: async () => [], artists: async () => [],
    }).router;

    fireEvent.change(await screen.findByLabelText("公演名"), { target: { value: "Unsaved Live" } });
    fireEvent.click(screen.getByRole("link", { name: "ホーム" }));

    expect(await screen.findByRole("alertdialog")).toBeTruthy();
    expect(screen.getByText("保存していない変更は消えます")).toBeTruthy();
    expect(router.state.location.pathname).toBe("/groups/band/concert-drafts/new");
    fireEvent.click(screen.getByRole("button", { name: "この画面に残る" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("opens the single-concert form when the old backend has no tours endpoint", async () => {
    renderConcertApp("/groups/band/concert-drafts/new", {
      venues: async () => [], artists: async () => [],
      tours: async () => { throw new RegistrationError(404, "not_found"); },
    });

    expect(await screen.findByLabelText("公演名")).toBeTruthy();
    expect(screen.queryByLabelText("ツアーの選択")).toBeNull();
    expect(screen.queryByRole("button", { name: "公演を足す" })).toBeNull();
  });
});
