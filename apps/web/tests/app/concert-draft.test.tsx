// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { appQueryKeys } from "../../src/app/app-cache";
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
  return screen.getByRole("region", { name: `公演${position}` });
}

function inputValue(element: HTMLElement) {
  return (element as HTMLInputElement | HTMLSelectElement).value;
}

function venueInput(row: HTMLElement) {
  return within(row).getByRole("combobox", { name: "会場" });
}

function artistInput(row: HTMLElement) {
  return within(row).getByRole("combobox", { name: "アーティスト名" });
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
    const { router, store } = renderConcertApp("/groups/band/concert-drafts/new", {
      venues: async () => [], artists: async () => [], createConcertDraft, confirmConcertDraft,
    });
    fireEvent.change(await screen.findByLabelText("公演名"), { target: { value: "New Live" } });
    fireEvent.change(screen.getByLabelText("公演日"), { target: { value: "2027-01-10" } });
    fireEvent.change(screen.getByLabelText("開場"), { target: { value: "17:30" } });
    fireEvent.change(screen.getByLabelText("開演"), { target: { value: "18:00" } });
    fireEvent.change(screen.getByLabelText("公演の公式サイトのURL"), { target: { value: "https://example.test/live" } });
    expect(screen.getByText(/公演を確定するには会場が必要です/u)).toBeTruthy();
    const firstRow = concertRow(1);
    fireEvent.change(venueInput(firstRow), { target: { value: "New Hall" } });
    fireEvent.click(within(firstRow).getByRole("button", { name: "＋ 最寄り駅とメモを足す" }));
    fireEvent.change(within(firstRow).getByLabelText("会場メモ"), { target: { value: "1階" } });
    fireEvent.change(artistInput(firstRow), { target: { value: "New Act" } });
    fireEvent.blur(artistInput(firstRow));
    const review = screen.getByRole("region", { name: "確認" });
    expect(review.textContent).toContain("New Live");
    expect(review.textContent).toContain("2027年1月10日（日）");
    expect(review.textContent).not.toContain("2027.01.10");
    expect(review.textContent).toContain("New Hall");
    expect(review.textContent).toContain("17:30開場・18:00開演");
    expect(review.textContent).toContain("アーティスト New Act");
    expect(review.textContent).toContain("https://example.test/live");
    await waitFor(() => expect(store.getSnapshot()).not.toBeNull());
    const session = store.getSnapshot()!;
    const queryClient = session.queryClient;
    const cachedKeys = [
      appQueryKeys.home(session, "band"),
      appQueryKeys.concertList(session, "band"),
    ];
    for (const key of cachedKeys) queryClient.setQueryData(key, "stale");
    fireEvent.click(screen.getByRole("button", { name: "公演を確定する" }));
    await waitFor(() => expect(confirmConcertDraft).toHaveBeenCalledTimes(1));
    for (const key of cachedKeys) expect(queryClient.getQueryData(key)).toBeUndefined();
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

  it("reuses the registered venue and artist when the typed names differ only in width, case, or spaces", async () => {
    const createConcertDraft = vi.fn(async () => concertDraft());
    renderConcertApp("/groups/band/concert-drafts/new", {
      venues: async () => [existingVenue],
      artists: async () => [existingArtist],
      createConcertDraft,
    });

    const row = await screen.findByRole("region", { name: "公演1" });
    fireEvent.change(venueInput(row), {
      target: { value: "Ｅｘｉｓｔｉｎｇ　Ｈａｌｌ" },
    });
    fireEvent.change(artistInput(row), {
      target: { value: "Ｅｘｉｓｔｉｎｇ　Ａｃｔ" },
    });
    fireEvent.blur(artistInput(row));
    fireEvent.click(screen.getByRole("button", { name: "下書きを保存" }));

    await waitFor(() => expect(createConcertDraft).toHaveBeenCalledTimes(1));
    const [, payload] = createConcertDraft.mock.calls[0] as unknown as [
      string,
      ConcertDraftPayload,
    ];
    expect(payload.concerts[0]?.venue).toEqual({ venueId: "venue-1" });
    expect(payload.concerts[0]?.artists).toEqual([{ artistId: "artist-1" }]);
  });

  it("keeps a typed artist name when saving before the input loses focus", async () => {
    const createConcertDraft = vi.fn(async () => concertDraft());
    renderConcertApp("/groups/band/concert-drafts/new", {
      venues: async () => [],
      artists: async () => [],
      createConcertDraft,
    });

    const row = await screen.findByRole("region", { name: "公演1" });
    fireEvent.change(artistInput(row), { target: { value: "Typed Act" } });
    expect(screen.getByRole("region", { name: "確認" }).textContent).toContain("Typed Act");
    fireEvent.click(screen.getByRole("button", { name: "下書きを保存" }));

    await waitFor(() => expect(createConcertDraft).toHaveBeenCalledTimes(1));
    const [, payload] = createConcertDraft.mock.calls[0] as unknown as [
      string,
      ConcertDraftPayload,
    ];
    expect(payload.concerts[0]?.artists).toEqual([{ name: "Typed Act" }]);
  });

  it("adds only the clicked artist candidate and does not add the same normalized name again", async () => {
    renderConcertApp("/groups/band/concert-drafts/new", {
      venues: async () => [],
      artists: async () => [
        existingArtist,
        { ...existingArtist, id: "artist-2", name: "Other Act" },
      ],
    });

    const row = await screen.findByRole("region", { name: "公演1" });
    fireEvent.focus(artistInput(row));
    fireEvent.change(artistInput(row), { target: { value: "Exist" } });
    fireEvent.click(within(row).getByRole("option", { name: /Existing Act/u }));
    expect(
      within(row).getAllByRole("button", { name: /を外す$/u }),
    ).toHaveLength(1);
    expect(inputValue(artistInput(row))).toBe("");
    expect(
      within(row).queryByRole("option", { name: /Existing Act/u }),
    ).toBeNull();

    fireEvent.change(artistInput(row), {
      target: { value: "Ｅｘｉｓｔｉｎｇ　Ａｃｔ" },
    });
    fireEvent.blur(artistInput(row));
    expect(
      within(row).getAllByRole("button", { name: /を外す$/u }),
    ).toHaveLength(1);
  });

  it("stops artist input at twenty artists", async () => {
    const draft = concertDraft({
      id: "draft-artist-limit",
      concerts: [
        emptyConcert({
          artists: Array.from({ length: 20 }, (_, index) => ({
            name: `Act ${index + 1}`,
          })),
        }),
      ],
    });
    renderConcertApp("/groups/band/concert-drafts/draft-artist-limit", {
      venues: async () => [],
      artists: async () => [],
      concertDrafts: async () => [draft],
    });

    const row = await screen.findByRole("region", { name: "公演1" });
    expect((artistInput(row) as HTMLInputElement).disabled).toBe(true);
    expect(within(row).getByText("アーティストは20人までです。")).toBeTruthy();
  });

  it("opens station and memo fields when a saved new venue already has them", async () => {
    const draft = concertDraft({
      id: "draft-venue-details",
      concerts: [
        emptyConcert({
          venue: { name: "New Hall", nearestStation: "Shibuya", memo: "1階" },
        }),
      ],
    });
    renderConcertApp("/groups/band/concert-drafts/draft-venue-details", {
      venues: async () => [],
      artists: async () => [],
      concertDrafts: async () => [draft],
    });

    const row = await screen.findByRole("region", { name: "公演1" });
    expect(inputValue(within(row).getByLabelText("最寄り駅"))).toBe("Shibuya");
    expect(inputValue(within(row).getByLabelText("会場メモ"))).toBe("1階");
  });

  it("creates a new tour and multiple concerts in the order shown on screen", async () => {
    const createConcertDraft = vi.fn(async () => concertDraft());
    const confirmConcertDraft = vi.fn(async () => ({ concertIds: ["00000000-0000-7000-8000-000000000201", "00000000-0000-7000-8000-000000000202"] }));
    renderConcertApp("/groups/band/concert-drafts/new", {
      venues: async () => [existingVenue], artists: async () => [existingArtist], tours: async () => [firstTour],
      createConcertDraft, confirmConcertDraft,
    });

    expect((await screen.findByRole("radio", { name: "単発・フェス" })).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "ツアー" }));
    expect(screen.getByRole("radio", { name: "ツアー" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.change(screen.getByLabelText("ツアー", { selector: "select" }), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("ツアー名"), { target: { value: "Winter Tour" } });
    fireEvent.change(screen.getByLabelText("グッズ販売時間"), { target: { value: "16:00から" } });
    fireEvent.change(screen.getByLabelText("ツアーの公式サイトのURL"), { target: { value: "https://example.test/tour" } });
    const firstInputRow = await screen.findByRole("region", { name: "公演1" });
    fireEvent.change(within(firstInputRow).getByLabelText("公演名"), { target: { value: "Second Day" } });
    fireEvent.change(within(firstInputRow).getByLabelText("公演日"), { target: { value: "2027-01-12" } });
    fireEvent.change(venueInput(firstInputRow), { target: { value: "Tour Hall" } });
    fireEvent.click(within(firstInputRow).getByRole("button", { name: "＋ 最寄り駅とメモを足す" }));
    fireEvent.change(within(firstInputRow).getByLabelText("最寄り駅"), { target: { value: "Shibuya" } });
    fireEvent.change(artistInput(firstInputRow), { target: { value: "Existing" } });
    fireEvent.click(within(firstInputRow).getByRole("option", { name: /Existing Act/u }));
    fireEvent.click(screen.getByRole("button", { name: "公演をもう1件追加" }));

    const copiedRowElement = await screen.findByRole("region", { name: "公演2" });
    expect(inputValue(venueInput(copiedRowElement))).toBe("Tour Hall");
    expect(inputValue(within(copiedRowElement).getByLabelText("最寄り駅"))).toBe("Shibuya");
    expect(within(copiedRowElement).getByText("Existing Act")).toBeTruthy();
    fireEvent.change(venueInput(copiedRowElement), { target: { value: "First Hall" } });
    fireEvent.click(within(copiedRowElement).getByRole("button", { name: "Existing Actを外す" }));
    fireEvent.change(artistInput(copiedRowElement), { target: { value: "Opening Act" } });
    fireEvent.blur(artistInput(copiedRowElement));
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

    await screen.findByRole("region", { name: "公演1" });
    const displayedTitles = [1, 2, 3, 4, 5].map((position) => inputValue(within(concertRow(position)).getByLabelText("公演名")));
    expect(displayedTitles).toEqual(["Same Date First", "Same Date Second", "Later Date", "No Date First", "No Date Second"]);
    fireEvent.click(screen.getByRole("button", { name: "下書きを保存" }));
    await waitFor(() => expect(updateConcertDraft).toHaveBeenCalledTimes(1));
    const [, , payload] = updateConcertDraft.mock.calls[0] as unknown as [string, string, ConcertDraftPayload];
    expect(payload.concerts.map((concert) => concert.title)).toEqual(displayedTitles);
  });

  it("keeps the second same-named venue when an existing draft is saved without touching the venue input", async () => {
    const firstHall = {
      ...existingVenue,
      id: "venue-first",
      name: "Shared Hall",
      nearestStation: "First Station",
    };
    const secondHall = {
      ...existingVenue,
      id: "venue-second",
      name: "Shared Hall",
      nearestStation: "Second Station",
    };
    const draft = concertDraft({
      id: "draft-duplicate-venue",
      concerts: [
        emptyConcert({
          title: "Draft Live",
          venue: { venueId: "venue-second" },
        }),
      ],
    });
    const updateConcertDraft = vi.fn(async () => draft);
    renderConcertApp("/groups/band/concert-drafts/draft-duplicate-venue", {
      venues: async () => [firstHall, secondHall],
      artists: async () => [],
      concertDrafts: async () => [draft],
      updateConcertDraft,
    });

    const row = await screen.findByRole("region", { name: "公演1" });
    expect(inputValue(venueInput(row))).toBe("Shared Hall");
    fireEvent.click(screen.getByRole("button", { name: "下書きを保存" }));

    await waitFor(() => expect(updateConcertDraft).toHaveBeenCalledTimes(1));
    const [, , payload] = updateConcertDraft.mock.calls[0] as unknown as [
      string,
      string,
      ConcertDraftPayload,
    ];
    expect(payload.concerts[0]?.venue).toEqual({ venueId: "venue-second" });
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

    expect(inputValue((await screen.findByLabelText("ツアー", { selector: "select" })) as HTMLElement)).toBe("");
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

    fireEvent.click(await screen.findByRole("radio", { name: "ツアー" }));
    fireEvent.change(screen.getByLabelText("ツアー", { selector: "select" }), { target: { value: "tour-2" } });
    fireEvent.change(screen.getByLabelText("公演名"), { target: { value: "Past Live" } });
    fireEvent.change(screen.getByLabelText("公演日"), { target: { value: "2024-01-10" } });
    fireEvent.change(venueInput(concertRow(1)), { target: { value: "Existing Hall" } });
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

    const firstInputRow = await screen.findByRole("region", { name: "公演1" });
    fireEvent.change(venueInput(firstInputRow), { target: { value: "Existing Hall" } });
    fireEvent.change(artistInput(firstInputRow), { target: { value: "Existing Act" } });
    fireEvent.blur(artistInput(firstInputRow));
    fireEvent.click(screen.getByRole("button", { name: "公演をもう1件追加" }));
    const copiedRowElement = await screen.findByRole("region", { name: "公演2" });
    expect(inputValue(venueInput(copiedRowElement))).toBe("Existing Hall");
    expect(within(copiedRowElement).getByText("Existing Act")).toBeTruthy();

    fireEvent.click(within(concertRow(1)).getByRole("button", { name: "この公演を削除" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "公演2" })).toBeNull());
    expect(screen.queryByRole("button", { name: "この公演を削除" })).toBeNull();
    expect(screen.getByText(/公演は1件以上必要です/u)).toBeTruthy();
    expect(screen.getByRole("link", { name: "下書きごと削除" })).toBeTruthy();
  });

  it("does not allow a fifty-first concert row", async () => {
    const draft = concertDraft({
      id: "draft-limit",
      concerts: Array.from({ length: 50 }, (_, index) => emptyConcert({ title: `Concert ${index + 1}` })),
    });
    renderConcertApp("/groups/band/concert-drafts/draft-limit", {
      venues: async () => [], artists: async () => [], concertDrafts: async () => [draft],
    });

    await screen.findByRole("region", { name: "公演1" });
    expect(screen.getAllByRole("region", { name: /^公演\d+$/u })).toHaveLength(50);
    expect((screen.getByRole("button", { name: "公演をもう1件追加" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("公演は50件までです。これ以上は追加できません。")).toBeTruthy();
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
    fireEvent.change(venueInput(concertRow(1)), { target: { value: "New Hall" } });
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

    const firstRow = await screen.findByRole("region", { name: "公演1" });
    fireEvent.change(within(firstRow).getByLabelText("公演名"), { target: { value: "First Live" } });
    fireEvent.change(within(firstRow).getByLabelText("公演日"), { target: { value: "2027-01-10" } });
    fireEvent.change(venueInput(firstRow), { target: { value: "First Hall" } });
    fireEvent.click(screen.getByRole("button", { name: "公演をもう1件追加" }));
    const secondRow = await screen.findByRole("region", { name: "公演2" });
    expect(document.activeElement).toBe(within(secondRow).getByLabelText("公演名"));
    fireEvent.change(within(secondRow).getByLabelText("公演名"), { target: { value: "Second Live" } });
    fireEvent.change(within(secondRow).getByLabelText("公演日"), { target: { value: "2027-01-11" } });

    fireEvent.click(screen.getByRole("button", { name: "公演を確定する" }));
    await screen.findByRole("alert");
    await waitFor(() => expect(within(concertRow(2)).getByRole("button", { name: "この公演を削除" }).matches(":disabled")).toBe(true));
    fireEvent.click(within(concertRow(2)).getByRole("button", { name: "この公演を削除" }));
    expect(screen.getByRole("region", { name: "公演2" })).toBeTruthy();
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

  it("unlocks the rows when a retried confirmation is rejected as invalid input", async () => {
    const createConcertDraft = vi.fn(async () => concertDraft());
    const updateConcertDraft = vi.fn(async () => concertDraft());
    const confirmConcertDraft = vi.fn()
      .mockRejectedValueOnce(new RegistrationError(0, "request_failed"))
      .mockRejectedValueOnce(new RegistrationError(422, "invalid_input", [{ path: "concerts.0.doorsOpenAt", code: "invalid" }]));
    renderConcertApp("/groups/band/concert-drafts/new", {
      venues: async () => [], artists: async () => [], createConcertDraft, updateConcertDraft, confirmConcertDraft,
    });

    fireEvent.change(await screen.findByLabelText("公演名"), { target: { value: "New Live" } });
    fireEvent.change(screen.getByLabelText("公演日"), { target: { value: "2027-01-10" } });
    fireEvent.change(venueInput(concertRow(1)), { target: { value: "New Hall" } });
    fireEvent.click(screen.getByRole("button", { name: "公演を確定する" }));
    await screen.findByRole("alert");
    await waitFor(() => expect(within(concertRow(1)).getByLabelText("開場").matches(":disabled")).toBe(true));

    fireEvent.click(screen.getByRole("button", { name: "公演を確定する" }));
    await waitFor(() => expect(confirmConcertDraft).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("公演1の開場は開演より前か同じ時刻にしてください。")).toBeTruthy();
    await waitFor(() => expect(within(concertRow(1)).getByLabelText("開場").matches(":disabled")).toBe(false));
    fireEvent.change(within(concertRow(1)).getByLabelText("開場"), { target: { value: "17:00" } });
    expect(inputValue(within(concertRow(1)).getByLabelText("開場"))).toBe("17:00");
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
    expect(screen.queryByRole("link", { name: "下書きごと削除" })).toBeNull();

    fireEvent.click(await screen.findByRole("button", { name: "下書きごと削除" }));
    expect(deleteConcertDraft).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "削除する" }));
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

    fireEvent.click(await screen.findByRole("button", { name: "公演をもう1件追加" }));
    const secondRow = await screen.findByRole("region", { name: "公演2" });
    fireEvent.change(within(secondRow).getByLabelText("公演名"), { target: { value: "Keep Me" } });
    fireEvent.click(screen.getByRole("button", { name: "公演を確定する" }));

    expect((await screen.findByRole("alert")).textContent).toContain("公演2の会場");
    expect(within(await screen.findByRole("region", { name: "公演2" })).getByText("公演2の会場を入れてください。")).toBeTruthy();
    expect(inputValue(within(screen.getByRole("region", { name: "公演2" })).getByLabelText("公演名"))).toBe("Keep Me");
  });

  it("shows the time order reason on the opening field when confirmation rejects reversed times", async () => {
    const confirmConcertDraft = vi.fn(async () => {
      throw new RegistrationError(422, "invalid_input", [{ path: "concerts.0.doorsOpenAt", code: "invalid" }]);
    });
    renderConcertApp("/groups/band/concert-drafts/new", {
      venues: async () => [], artists: async () => [],
      createConcertDraft: async () => concertDraft(), confirmConcertDraft,
    });

    fireEvent.click(await screen.findByRole("button", { name: "公演を確定する" }));

    expect(await screen.findByText("公演1の開場は開演より前か同じ時刻にしてください。")).toBeTruthy();
    expect(within(concertRow(1)).getByLabelText("開場").getAttribute("aria-invalid")).toBe("true");
    expect(within(concertRow(1)).getByLabelText("開演").getAttribute("aria-invalid")).toBe("true");

    fireEvent.change(within(concertRow(1)).getByLabelText("開場"), { target: { value: "17:00" } });
    await waitFor(() => expect(screen.queryByText("公演1の開場は開演より前か同じ時刻にしてください。")).toBeNull());
    expect(within(concertRow(1)).getByLabelText("開場").getAttribute("aria-invalid")).toBeNull();
    expect(within(concertRow(1)).getByLabelText("開演").getAttribute("aria-invalid")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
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
    expect(screen.getByText("公演1の公演名を入れてください。")).toBeTruthy();
    expect(screen.getByText("公演1の会場を入れてください。")).toBeTruthy();
  });

  it("warns before leaving a dirty concert draft and can stay", async () => {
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
    expect(router.state.location.pathname).toBe("/groups/band/concert-drafts/new");
  });

  it("asks the browser before reloading a dirty concert draft and stops after saving", async () => {
    const draft = concertDraft({ id: "draft-1" });
    const updateConcertDraft = vi.fn(async () => draft);
    renderConcertApp("/groups/band/concert-drafts/draft-1", {
      venues: async () => [], artists: async () => [], concertDrafts: async () => [draft], updateConcertDraft,
    });

    await screen.findByLabelText("公演名");
    const cleanUnload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(cleanUnload);
    expect(cleanUnload.defaultPrevented).toBe(false);

    fireEvent.change(screen.getByLabelText("公演名"), { target: { value: "Unsaved Live" } });
    const dirtyUnload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(dirtyUnload);
    expect(dirtyUnload.defaultPrevented).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "下書きを保存" }));
    await waitFor(() => expect(updateConcertDraft).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole("button", { name: "下書きを保存" }).getAttribute("aria-busy")).not.toBe("true"));
    const savedUnload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(savedUnload);
    expect(savedUnload.defaultPrevented).toBe(false);
  });

  it("opens the single-concert form when the old backend has no tours endpoint", async () => {
    renderConcertApp("/groups/band/concert-drafts/new", {
      venues: async () => [], artists: async () => [],
      tours: async () => { throw new RegistrationError(404, "not_found"); },
    });

    expect(await screen.findByLabelText("公演名")).toBeTruthy();
    expect(screen.queryByLabelText("ツアー", { selector: "select" })).toBeNull();
    expect(screen.queryByRole("button", { name: "公演をもう1件追加" })).toBeNull();
  });
});
