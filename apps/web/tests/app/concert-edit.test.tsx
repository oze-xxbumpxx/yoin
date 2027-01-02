// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountProvider } from "../../src/app/account-provider";
import { appQueryKeys } from "../../src/app/app-cache";
import { ConcertEdit } from "../../src/app/concert-edit";
import { createRegistrationApi, RegistrationError } from "../../src/app/registration";
import type { Artist, ConcertPatch, Venue } from "../../src/app/registration";
import { createSessionStore } from "../../src/app/session";
import { SessionProvider } from "../../src/app/session-provider";
import { concertAccount, concertDetail } from "./concert-test-utils";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function venue(overrides: Partial<Venue> = {}): Venue {
  return { id: "venue", name: "Hall", nearestStation: "Shibuya", memo: null, inUse: true, ...overrides };
}

function artist(overrides: Partial<Artist> = {}): Artist {
  return { id: "artist", name: "First Act", color: "#1565C0", inUse: true, ...overrides };
}

function venueInput() {
  return screen.getByRole("combobox", { name: "会場" });
}

function artistInput() {
  return screen.getByRole("combobox", { name: "アーティスト名" });
}

function enterNewArtist(name: string) {
  fireEvent.change(artistInput(), { target: { value: name } });
  fireEvent.blur(artistInput());
}

function renderConcertEdit(overrides: Partial<ReturnType<typeof createRegistrationApi>> = {}) {
  const router = createMemoryRouter([
    { path: "/groups/:groupId/concerts/:concertId/edit", element: <ConcertEdit /> },
    { path: "/groups/:groupId/concerts", element: <div>公演一覧</div> },
    { path: "/groups/:groupId/concerts/:concertId", element: <div>公演</div> },
    { path: "/groups/:groupId", element: <div>グループホーム</div> },
  ], { initialEntries: ["/groups/band/concerts/concert/edit"] });
  const store = createSessionStore();
  const api = {
    ...createRegistrationApi(window.location.origin),
    readAccount: async () => concertAccount,
    ticketApplications: async () => [],
    concert: async () => concertDetail(),
    venues: async () => [venue()],
    artists: async () => [artist()],
    ...overrides,
  };
  render(<AccountProvider store={store} api={api}><SessionProvider store={store}><RouterProvider router={router} /></SessionProvider></AccountProvider>);
  return { router, api, store };
}

describe("concert edit screen", () => {
  it("uses h2 for the artist section heading", async () => {
    renderConcertEdit();

    expect(await screen.findByRole("heading", { name: "出演順のアーティスト", level: 2 })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "出演順のアーティスト", level: 3 })).toBeNull();
  });

  it("sends only changed concert fields in the PATCH body", async () => {
    const updateConcert = vi.fn(async () => concertDetail({ title: "Edited Live" }));
    renderConcertEdit({ updateConcert });
    await screen.findByLabelText("公演名");
    fireEvent.change(screen.getByLabelText("公演名"), { target: { value: "Edited Live" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(updateConcert).toHaveBeenCalledTimes(1));
    expect(updateConcert).toHaveBeenCalledExactlyOnceWith("band", "00000000-0000-7000-8000-000000000101", { title: "Edited Live" });
  });

  it("keeps the second same-named venue when the concert is saved without touching the venue input", async () => {
    const updateConcert = vi.fn(async () =>
      concertDetail({ title: "Edited Live" }),
    );
    renderConcertEdit({
      venues: async () => [
        venue({
          id: "venue-first",
          name: "Hall",
          nearestStation: "First Station",
        }),
        venue({
          id: "venue-second",
          name: "Hall",
          nearestStation: "Second Station",
        }),
      ],
      concert: async () =>
        concertDetail({
          venue: {
            id: "venue-second",
            name: "Hall",
            nearestStation: "Second Station",
            memo: null,
          },
        }),
      updateConcert,
    });

    await screen.findByLabelText("公演名");
    fireEvent.focus(venueInput());
    expect(screen.getByRole("option", { name: /First Station/u })).toBeTruthy();
    expect(
      screen.getByRole("option", { name: /Second Station/u }),
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText("公演名"), {
      target: { value: "Edited Live" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(updateConcert).toHaveBeenCalledTimes(1));
    expect(updateConcert).toHaveBeenCalledExactlyOnceWith(
      "band",
      "00000000-0000-7000-8000-000000000101",
      { title: "Edited Live" },
    );
  });

  it("keeps the id of a same-named venue chosen from the candidates", async () => {
    const updateConcert = vi.fn(async () => concertDetail());
    renderConcertEdit({
      venues: async () => [
        venue({
          id: "venue-first",
          name: "Hall",
          nearestStation: "First Station",
        }),
        venue({
          id: "venue-second",
          name: "Hall",
          nearestStation: "Second Station",
        }),
      ],
      concert: async () =>
        concertDetail({
          venue: {
            id: "venue-first",
            name: "Hall",
            nearestStation: "First Station",
            memo: null,
          },
        }),
      updateConcert,
    });

    await screen.findByLabelText("公演名");
    fireEvent.focus(venueInput());
    fireEvent.click(screen.getByRole("option", { name: /Second Station/u }));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(updateConcert).toHaveBeenCalledTimes(1));
    expect(updateConcert).toHaveBeenCalledExactlyOnceWith(
      "band",
      "00000000-0000-7000-8000-000000000101",
      { venueId: "venue-second" },
    );
  });

  it("reuses the registered venue when the typed name differs only in width, case, or spaces", async () => {
    const createVenue = vi.fn(async () =>
      venue({ id: "new-venue", name: "New Hall" }),
    );
    const updateConcert = vi.fn(async () =>
      concertDetail({ title: "Edited Live" }),
    );
    renderConcertEdit({ createVenue, updateConcert });

    await screen.findByLabelText("公演名");
    fireEvent.change(venueInput(), { target: { value: "Ｈａｌｌ　" } });
    fireEvent.change(screen.getByLabelText("公演名"), {
      target: { value: "Edited Live" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(updateConcert).toHaveBeenCalledTimes(1));
    expect(createVenue).not.toHaveBeenCalled();
    expect(updateConcert).toHaveBeenCalledExactlyOnceWith(
      "band",
      "00000000-0000-7000-8000-000000000101",
      { title: "Edited Live" },
    );
  });

  it("does not save the concert while the venue input is empty", async () => {
    const createVenue = vi.fn(async () =>
      venue({ id: "new-venue", name: "New Hall" }),
    );
    const updateConcert = vi.fn(async () => concertDetail());
    renderConcertEdit({ createVenue, updateConcert });

    await screen.findByLabelText("公演名");
    fireEvent.change(venueInput(), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(await screen.findByText("会場を入れてください。")).toBeTruthy();
    expect(venueInput().getAttribute("aria-invalid")).toBe("true");
    expect(createVenue).not.toHaveBeenCalled();
    expect(updateConcert).not.toHaveBeenCalled();
  });

  it("drops cached concert screens after saving an edit, without touching another group", async () => {
    const updateConcert = vi.fn(async () => concertDetail({ id: "concert", title: "Edited Live" }));
    const { store } = renderConcertEdit({
      concert: async () => concertDetail({ id: "concert" }),
      updateConcert,
    });
    await screen.findByLabelText("公演名");
    await waitFor(() => expect(store.getSnapshot()).not.toBeNull());
    const session = store.getSnapshot()!;
    const queryClient = session.queryClient;
    const keys = [
      appQueryKeys.home(session, "band"),
      appQueryKeys.homePastAttendances(session, "band"),
      appQueryKeys.concertList(session, "band"),
      appQueryKeys.concertDetail(session, "band", "concert"),
      appQueryKeys.concertAttendances(session, "band", "concert"),
      appQueryKeys.attendanceList(session, null),
      appQueryKeys.myAttendance(session, "attendance"),
      appQueryKeys.artistSummary(session),
    ];
    for (const key of keys) queryClient.setQueryData(key, "stale");
    queryClient.setQueryData(appQueryKeys.home(session, "other"), "other-group");

    fireEvent.change(screen.getByLabelText("公演名"), { target: { value: "Edited Live" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(updateConcert).toHaveBeenCalledTimes(1));

    for (const key of keys) expect(queryClient.getQueryData(key)).toBeUndefined();
    expect(queryClient.getQueryData(appQueryKeys.home(session, "other"))).toBe("other-group");
  });

  it("drops cached concert screens after deleting the concert", async () => {
    const deleteConcert = vi.fn(async () => null);
    const { store } = renderConcertEdit({
      concert: async () => concertDetail({ id: "concert" }),
      deleteConcert,
    });
    await screen.findByLabelText("公演名");
    await waitFor(() => expect(store.getSnapshot()).not.toBeNull());
    const session = store.getSnapshot()!;
    const queryClient = session.queryClient;
    const keys = [
      appQueryKeys.home(session, "band"),
      appQueryKeys.concertList(session, "band"),
      appQueryKeys.concertDetail(session, "band", "concert"),
    ];
    for (const key of keys) queryClient.setQueryData(key, "stale");

    fireEvent.click(screen.getByRole("button", { name: "公演を削除" }));
    fireEvent.click(screen.getByRole("button", { name: "削除する" }));
    await waitFor(() => expect(deleteConcert).toHaveBeenCalledTimes(1));
    for (const key of keys) expect(queryClient.getQueryData(key)).toBeUndefined();
  });

  it("does not send untouched concert fields after the response has concurrent changes", async () => {
    const updateConcert = vi.fn()
      .mockResolvedValueOnce(concertDetail({ title: "Edited Live", date: "2027-01-11", artists: [] }))
      .mockResolvedValueOnce(concertDetail({ title: "Edited Live", date: "2027-01-11", artists: [], officialUrl: "https://example.test/changed" }));
    renderConcertEdit({ updateConcert });
    await screen.findByLabelText("公演名");
    fireEvent.change(screen.getByLabelText("公演名"), { target: { value: "Edited Live" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(updateConcert).toHaveBeenCalledTimes(1));

    fireEvent.change(screen.getByLabelText("公式サイトのURL"), { target: { value: "https://example.test/changed" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(updateConcert).toHaveBeenCalledTimes(2));
    const patch = (updateConcert.mock.calls[1] as unknown as [string, string, ConcertPatch])[2];
    expect(patch).toEqual({ officialUrl: "https://example.test/changed" });
  });

  it("creates a new venue and artist from the screen and selects their ids", async () => {
    const newVenue = venue({ id: "new-venue", name: "New Hall", inUse: false });
    const newArtist = artist({ id: "new-artist", name: "New Act", color: "#C2185B", inUse: false });
    const createVenue = vi.fn(async () => newVenue);
    const createArtist = vi.fn(async () => newArtist);
    const updateArtist = vi.fn(async () => ({ ...newArtist, color: "#1565C0" }));
    const updateConcert = vi.fn(async () => concertDetail());
    renderConcertEdit({ createVenue, createArtist, updateArtist, updateConcert });
    await screen.findByLabelText("公演名");

    fireEvent.change(venueInput(), { target: { value: "New Hall" } });
    fireEvent.click(screen.getByRole("button", { name: "＋ 最寄り駅とメモを足す" }));
    fireEvent.change(screen.getByLabelText("最寄り駅"), { target: { value: "New Station" } });
    fireEvent.change(screen.getByLabelText("会場メモ"), { target: { value: "Arena side" } });
    fireEvent.click(screen.getByRole("button", { name: "外す" }));
    enterNewArtist("New Act");
    fireEvent.click(screen.getByRole("radio", { name: "#1565C0" }));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(updateConcert).toHaveBeenCalledTimes(1));
    expect(createVenue).toHaveBeenCalledTimes(1);
    const [venueGroup, createdVenueInput] = createVenue.mock.calls[0] as unknown as [string, { id: string; name: string; nearestStation: string | null; memo: string | null }];
    expect(venueGroup).toBe("band");
    expect(createdVenueInput).toMatchObject({ name: "New Hall", nearestStation: "New Station", memo: "Arena side" });
    expect(createdVenueInput.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/u);
    expect(createArtist).toHaveBeenCalledTimes(1);
    const [artistGroup, createdArtistInput] = createArtist.mock.calls[0] as unknown as [string, { id: string; name: string }];
    expect(artistGroup).toBe("band");
    expect(createdArtistInput).toMatchObject({ name: "New Act" });
    expect(updateArtist).toHaveBeenCalledExactlyOnceWith("band", "new-artist", { color: "#1565C0" });
    expect(updateConcert).toHaveBeenCalledExactlyOnceWith("band", "00000000-0000-7000-8000-000000000101", {
      venueId: "new-venue", artists: [{ artistId: "new-artist" }],
    });
  });

  it("keeps a typed artist name when saving before the input loses focus", async () => {
    const newArtist = artist({
      id: "new-artist",
      name: "Typed Act",
      color: "#C2185B",
      inUse: false,
    });
    const createArtist = vi.fn(async () => newArtist);
    const updateConcert = vi.fn(async () =>
      concertDetail({ title: "Edited Live" }),
    );
    renderConcertEdit({ createArtist, updateConcert });

    await screen.findByLabelText("公演名");
    fireEvent.change(artistInput(), { target: { value: "Typed Act" } });
    fireEvent.change(screen.getByLabelText("公演名"), {
      target: { value: "Edited Live" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(updateConcert).toHaveBeenCalledTimes(1));
    expect(createArtist).toHaveBeenCalledTimes(1);
    const patch = (
      updateConcert.mock.calls[0] as unknown as [string, string, ConcertPatch]
    )[2];
    expect(patch.artists).toEqual([
      { artistId: "artist" },
      { artistId: "new-artist" },
    ]);
  });

  it("stops artist input at twenty artists", async () => {
    const twentyArtists = Array.from({ length: 20 }, (_, index) =>
      artist({ id: `artist-${index + 1}`, name: `Act ${index + 1}` }),
    );
    renderConcertEdit({
      artists: async () => twentyArtists,
      concert: async () =>
        concertDetail({
          artists: twentyArtists.map((entry, index) => ({
            id: entry.id,
            name: entry.name,
            color: entry.color,
            position: index + 1,
          })),
        }),
    });

    await screen.findByLabelText("公演名");
    expect((artistInput() as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText("アーティストは20人までです。")).toBeTruthy();
  });

  it("sends null for cleared optional concert fields", async () => {
    const updateConcert = vi.fn(async () => concertDetail({ doorsOpenAt: null, startsAt: null, officialUrl: null }));
    renderConcertEdit({ updateConcert });
    await screen.findByLabelText("公演名");
    fireEvent.change(screen.getByLabelText("開場"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("開演"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("公式サイトのURL"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(updateConcert).toHaveBeenCalledTimes(1));
    expect(updateConcert).toHaveBeenCalledExactlyOnceWith("band", "00000000-0000-7000-8000-000000000101", {
      doorsOpenAt: null, startsAt: null, officialUrl: null,
    });
  });

  it("shows the time order reason on the opening field when saving reversed times is rejected", async () => {
    const updateConcert = vi.fn(async () => {
      throw new RegistrationError(422, "invalid_input", [{ path: "doorsOpenAt", code: "invalid" }]);
    });
    renderConcertEdit({ updateConcert });
    await screen.findByLabelText("公演名");
    fireEvent.change(screen.getByLabelText("開演"), { target: { value: "17:45" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(await screen.findByText("開場は開演より前か同じ時刻にしてください。")).toBeTruthy();
    expect(screen.getByLabelText("開場").getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByLabelText("開演").getAttribute("aria-invalid")).toBe("true");
    await waitFor(() => expect(updateConcert).toHaveBeenCalledTimes(1));

    fireEvent.change(screen.getByLabelText("開場"), { target: { value: "16:30" } });
    await waitFor(() => expect(screen.queryByText("開場は開演より前か同じ時刻にしてください。")).toBeNull());
    expect(screen.getByLabelText("開場").getAttribute("aria-invalid")).toBeNull();
    expect(screen.getByLabelText("開演").getAttribute("aria-invalid")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("checks reversed times before creating a new venue or artist", async () => {
    const createVenue = vi.fn(async () => venue({ id: "new-venue", name: "New Hall", inUse: false }));
    const createArtist = vi.fn(async () => artist({ id: "new-artist", name: "New Act", inUse: false }));
    const updateConcert = vi.fn(async () => concertDetail({ doorsOpenAt: "16:30" }));
    renderConcertEdit({ createVenue, createArtist, updateConcert });
    await screen.findByLabelText("公演名");
    fireEvent.change(screen.getByLabelText("開場"), { target: { value: "19:00" } });
    fireEvent.change(venueInput(), { target: { value: "New Hall" } });
    fireEvent.click(screen.getByRole("button", { name: "外す" }));
    enterNewArtist("New Act");
    fireEvent.click(screen.getByRole("radio", { name: "#1565C0" }));

    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(await screen.findByText("開場は開演より前か同じ時刻にしてください。")).toBeTruthy();
    expect(createVenue).not.toHaveBeenCalled();
    expect(createArtist).not.toHaveBeenCalled();
    expect(updateConcert).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("開場"), { target: { value: "16:30" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(updateConcert).toHaveBeenCalledTimes(1));
    expect(createVenue).toHaveBeenCalledTimes(1);
    expect(createArtist).toHaveBeenCalledTimes(1);
  });

  it("reuses the same creation id when creating a new artist is retried", async () => {
    const newVenue = venue({ id: "new-venue", name: "New Hall", inUse: false });
    const newArtist = artist({ id: "new-artist", name: "New Act", color: "#C2185B", inUse: false });
    const createVenue = vi.fn(async () => newVenue);
    const createArtist = vi.fn()
      .mockRejectedValueOnce(new RegistrationError(0, "request_failed"))
      .mockResolvedValue(newArtist);
    const updateConcert = vi.fn(async () => concertDetail());
    renderConcertEdit({ createVenue, createArtist, updateConcert });
    await screen.findByLabelText("公演名");
    fireEvent.change(venueInput(), { target: { value: "New Hall" } });
    fireEvent.click(screen.getByRole("button", { name: "外す" }));
    enterNewArtist("New Act");

    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect((await screen.findByRole("alert")).textContent).toContain("通信を確かめて、時間をおいてもう一度お試しください");
    expect(createArtist).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(updateConcert).toHaveBeenCalledTimes(1));
    expect(createVenue).toHaveBeenCalledTimes(1);
    expect(createArtist).toHaveBeenCalledTimes(2);
    const firstId = (createArtist.mock.calls[0] as unknown as [string, { id: string; name: string }])[1].id;
    const secondId = (createArtist.mock.calls[1] as unknown as [string, { id: string; name: string }])[1].id;
    expect(secondId).toBe(firstId);
  });

  it("reuses the same creation id when only the new artist color changes before retry", async () => {
    const newArtist = artist({ id: "new-artist", name: "New Act", color: "#C2185B", inUse: false });
    const createArtist = vi.fn()
      .mockRejectedValueOnce(new RegistrationError(0, "request_failed"))
      .mockResolvedValue(newArtist);
    const updateArtist = vi.fn(async () => ({ ...newArtist, color: "#2E7D32" }));
    const updateConcert = vi.fn(async () => concertDetail());
    renderConcertEdit({ createArtist, updateArtist, updateConcert });
    await screen.findByLabelText("公演名");
    fireEvent.click(screen.getByRole("button", { name: "外す" }));
    enterNewArtist("New Act");

    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect((await screen.findByRole("alert")).textContent).toContain("通信を確かめて、時間をおいてもう一度お試しください");
    fireEvent.click(screen.getByRole("radio", { name: "#2E7D32" }));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(updateConcert).toHaveBeenCalledTimes(1));
    expect(createArtist).toHaveBeenCalledTimes(2);
    const firstId = (createArtist.mock.calls[0] as unknown as [string, { id: string; name: string }])[1].id;
    const secondId = (createArtist.mock.calls[1] as unknown as [string, { id: string; name: string }])[1].id;
    expect(secondId).toBe(firstId);
    expect(updateArtist).toHaveBeenCalledExactlyOnceWith("band", "new-artist", { color: "#2E7D32" });
  });

  it("reuses an already created artist when the same normalized name is entered again", async () => {
    const newArtist = artist({
      id: "new-artist",
      name: "New Act",
      color: "#C2185B",
      inUse: false,
    });
    const createArtist = vi
      .fn()
      .mockResolvedValueOnce(newArtist)
      .mockRejectedValueOnce(new RegistrationError(409, "already_exists"));
    const updateArtist = vi.fn(async () => newArtist);
    const updateConcert = vi.fn(async () => concertDetail());
    renderConcertEdit({ createArtist, updateArtist, updateConcert });
    await screen.findByLabelText("公演名");
    fireEvent.click(screen.getByRole("button", { name: "外す" }));
    enterNewArtist("New Act");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(updateConcert).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("button", { name: "外す" }));
    enterNewArtist("Ｎｅｗ　Ａｃｔ");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "変更はありません。",
    );
    expect(createArtist).toHaveBeenCalledTimes(1);
    expect(updateArtist).not.toHaveBeenCalled();
  });

  it("keeps the artist order chosen on the screen", async () => {
    const first = artist({ id: "first", name: "First Act" });
    const second = artist({ id: "second", name: "Second Act", color: "#2E7D32" });
    const updateConcert = vi.fn(async () => concertDetail());
    renderConcertEdit({
      artists: async () => [first, second],
      concert: async () => concertDetail({
        artists: [
          { id: "first", name: "First Act", color: "#1565C0", position: 1 },
          { id: "second", name: "Second Act", color: "#2E7D32", position: 2 },
        ],
      }),
      updateConcert,
    });
    await screen.findByLabelText("公演名");
    fireEvent.click(screen.getByRole("button", { name: "1番目を下へ" }));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(updateConcert).toHaveBeenCalledTimes(1));
    const patch = (updateConcert.mock.calls[0] as unknown as [string, string, ConcertPatch])[2];
    expect(patch).toEqual({ artists: [{ artistId: "second" }, { artistId: "first" }] });
  });

  it("uses the same group's venue and artist lists for the selectors", async () => {
    const venues = vi.fn(async () => [venue({ id: "venue-a", name: "Band Hall" })]);
    const artists = vi.fn(async () => [artist({ id: "artist-a", name: "Band Act" })]);
    renderConcertEdit({ venues, artists });
    await screen.findByLabelText("公演名");
    expect(venues).toHaveBeenCalledWith("band");
    expect(artists).toHaveBeenCalledWith("band");
    fireEvent.focus(venueInput());
    expect(screen.getByRole("option", { name: /Band Hall/u })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /Other Hall/u })).toBeNull();
    fireEvent.focus(artistInput());
    expect(screen.getByRole("option", { name: /Band Act/u })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /Other Act/u })).toBeNull();
  });

  it("sends only changed tour fields", async () => {
    const updateTour = vi.fn(async () => ({ id: "tour", name: "Spring Tour", merchSalesInfo: "17:00から", officialUrl: null }));
    renderConcertEdit({
      concert: async () => concertDetail({ tour: { id: "tour", name: "Spring Tour", merchSalesInfo: null, officialUrl: "https://tour.example" } }),
      updateTour,
    });
    await screen.findByLabelText("公演名");
    fireEvent.change(screen.getByLabelText("グッズ販売時間"), { target: { value: "17:00から" } });
    fireEvent.click(screen.getByRole("button", { name: "ツアーを保存" }));
    await waitFor(() => expect(updateTour).toHaveBeenCalledTimes(1));
    expect(updateTour).toHaveBeenCalledExactlyOnceWith("band", "tour", { merchSalesInfo: "17:00から" });
  });

  it("does not send untouched tour fields after the response has concurrent changes", async () => {
    const tour = { id: "tour", name: "Spring Tour", merchSalesInfo: null, officialUrl: null };
    const updateTour = vi.fn()
      .mockResolvedValueOnce({ ...tour, name: "Edited Tour", merchSalesInfo: "17:00から" })
      .mockResolvedValueOnce({ ...tour, name: "Edited Tour", merchSalesInfo: "17:00から", officialUrl: "https://tour.example" });
    renderConcertEdit({ concert: async () => concertDetail({ tour }), updateTour });
    await screen.findByLabelText("公演名");
    fireEvent.change(screen.getByLabelText("ツアー名"), { target: { value: "Edited Tour" } });
    fireEvent.click(screen.getByRole("button", { name: "ツアーを保存" }));
    await waitFor(() => expect(updateTour).toHaveBeenCalledTimes(1));

    fireEvent.change(screen.getByLabelText("ツアーの公式サイトのURL"), { target: { value: "https://tour.example" } });
    fireEvent.click(screen.getByRole("button", { name: "ツアーを保存" }));
    await waitFor(() => expect(updateTour).toHaveBeenCalledTimes(2));
    const patch = (updateTour.mock.calls[1] as unknown as [string, string, Record<string, unknown>])[2];
    expect(patch).toEqual({ officialUrl: "https://tour.example" });
  });

  it("shows the new name in the concert venue input when the selected venue is renamed", async () => {
    const updateVenue = vi.fn(async () => ({ ...venue(), name: "Renamed Hall" }));
    renderConcertEdit({ updateVenue });
    await screen.findByLabelText("公演名");
    fireEvent.click(screen.getByRole("button", { name: "Hallを編集" }));
    fireEvent.change(screen.getByLabelText("会場名"), { target: { value: "Renamed Hall" } });
    fireEvent.click(screen.getByRole("button", { name: "会場を保存" }));

    await waitFor(() => expect(updateVenue).toHaveBeenCalledExactlyOnceWith("band", "venue", { name: "Renamed Hall" }));
    expect((venueInput() as HTMLInputElement).value).toBe("Renamed Hall");
  });

  it("edits an unused venue and deletes it without deleting concerts", async () => {
    const used = venue({ id: "used-venue", name: "Used Hall", inUse: true });
    const unused = venue({ id: "unused-venue", name: "Unused Hall", inUse: false });
    const updateVenue = vi.fn(async () => ({ ...unused, nearestStation: "New Station" }));
    const deleteVenue = vi.fn(async () => null);
    renderConcertEdit({ venues: async () => [used, unused], updateVenue, deleteVenue });
    await screen.findByLabelText("公演名");
    expect(screen.queryByRole("button", { name: "Used Hallを削除" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Unused Hallを編集" }));
    const venueEditor = screen.getByRole("button", { name: "会場を保存" }).closest("form");
    expect(venueEditor).not.toBeNull();
    fireEvent.change(within(venueEditor as HTMLElement).getByLabelText("最寄り駅"), { target: { value: "New Station" } });
    fireEvent.click(screen.getByRole("button", { name: "会場を保存" }));
    await waitFor(() => expect(updateVenue).toHaveBeenCalledExactlyOnceWith("band", "unused-venue", { nearestStation: "New Station" }));

    fireEvent.click(screen.getByRole("button", { name: "Unused Hallを削除" }));
    expect(screen.getByText("この会場だけが消えます。公演は消えません。元に戻せません。")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "会場を削除" }));
    await waitFor(() => expect(deleteVenue).toHaveBeenCalledExactlyOnceWith("band", "unused-venue"));
  });

  it("does not send untouched venue fields after the response has concurrent changes", async () => {
    const unused = venue({ id: "unused-venue", name: "Unused Hall", nearestStation: "Old Station", memo: null, inUse: false });
    const updateVenue = vi.fn()
      .mockResolvedValueOnce({ ...unused, name: "Renamed Hall", nearestStation: "Other Station" })
      .mockResolvedValueOnce({ ...unused, name: "Renamed Hall", nearestStation: "Other Station", memo: "Arena side" });
    renderConcertEdit({ venues: async () => [unused], updateVenue });
    await screen.findByLabelText("公演名");
    fireEvent.click(screen.getByRole("button", { name: "Unused Hallを編集" }));
    fireEvent.change(screen.getByLabelText("会場名"), { target: { value: "Renamed Hall" } });
    fireEvent.click(screen.getByRole("button", { name: "会場を保存" }));
    await waitFor(() => expect(updateVenue).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("button", { name: "Renamed Hallを編集" }));
    fireEvent.change(screen.getByLabelText("会場メモ"), { target: { value: "Arena side" } });
    fireEvent.click(screen.getByRole("button", { name: "会場を保存" }));
    await waitFor(() => expect(updateVenue).toHaveBeenCalledTimes(2));
    const patch = (updateVenue.mock.calls[1] as unknown as [string, string, Record<string, unknown>])[2];
    expect(patch).toEqual({ memo: "Arena side" });
  });

  it("shows in_use when a venue that looked unused is already in use", async () => {
    const unused = venue({ id: "unused-venue", name: "Unused Hall", inUse: false });
    const deleteVenue = vi.fn(async () => { throw new RegistrationError(409, "in_use"); });
    renderConcertEdit({ venues: async () => [unused], deleteVenue });
    await screen.findByLabelText("公演名");
    fireEvent.click(screen.getByRole("button", { name: "Unused Hallを削除" }));
    fireEvent.click(screen.getByRole("button", { name: "会場を削除" }));
    expect((await screen.findByRole("alert")).textContent).toContain("ほかで使われているため、いまは削除できません");
  });

  it("deletes an unused artist without deleting concerts", async () => {
    const used = artist({ id: "used-artist", name: "Used Act", inUse: true });
    const unused = artist({ id: "unused-artist", name: "Unused Act", inUse: false });
    const deleteArtist = vi.fn(async () => null);
    renderConcertEdit({ artists: async () => [used, unused], deleteArtist });
    await screen.findByLabelText("公演名");
    expect(screen.queryByRole("button", { name: "Used Actを削除" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Unused Actを削除" }));
    expect(screen.getByText("このアーティストだけが消えます。公演は消えません。元に戻せません。")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "アーティストを削除" }));
    await waitFor(() => expect(deleteArtist).toHaveBeenCalledExactlyOnceWith("band", "unused-artist"));
  });

  it("removes a deleted artist from unsaved performer rows instead of recreating it", async () => {
    const unused = artist({ id: "unused-artist", name: "Unused Act", inUse: false });
    const deleteArtist = vi.fn(async () => null);
    const createArtist = vi.fn(async () => unused);
    const updateConcert = vi.fn(async () => concertDetail());
    renderConcertEdit({
      artists: async () => [unused],
      concert: async () => concertDetail({ artists: [] }),
      deleteArtist,
      createArtist,
      updateConcert,
    });
    await screen.findByLabelText("公演名");
    enterNewArtist("Unused Act");
    expect(screen.getByRole("region", { name: "1番目のアーティスト" }).textContent).toContain("Unused Act");
    fireEvent.click(screen.getByRole("button", { name: "Unused Actを削除" }));
    fireEvent.click(screen.getByRole("button", { name: "アーティストを削除" }));
    await waitFor(() => expect(deleteArtist).toHaveBeenCalledExactlyOnceWith("band", "unused-artist"));
    expect(screen.getByText("アーティストは、まだ登録されていません。")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect((await screen.findByRole("alert")).textContent).toContain("変更はありません。");
    expect(createArtist).not.toHaveBeenCalled();
    expect(updateConcert).not.toHaveBeenCalled();
  });

  it("edits an artist name and color chosen from the twelve colors", async () => {
    const updateArtist = vi.fn(async () => artist({ name: "Renamed Act", color: "#2E7D32" }));
    renderConcertEdit({ updateArtist });
    await screen.findByLabelText("公演名");
    fireEvent.click(screen.getByRole("button", { name: "First Actを編集" }));
    const colorGroup = screen.getByRole("group", { name: "アーティストの色" });
    expect(within(colorGroup).getAllByRole("radio")).toHaveLength(12);
    expect(within(colorGroup).getAllByRole("radio").map((input) => (input as HTMLInputElement).value)).toEqual([
      "#C2185B", "#1565C0", "#2E7D32", "#6A1B9A", "#E65100", "#00838F",
      "#AD1457", "#283593", "#558B2F", "#4527A0", "#BF360C", "#00695C",
    ]);
    const form = screen.getByRole("button", { name: "アーティストを保存" }).closest("form");
    expect(form).not.toBeNull();
    fireEvent.change(within(form as HTMLElement).getByLabelText("アーティスト名"), { target: { value: "Renamed Act" } });
    fireEvent.click(within(colorGroup).getByRole("radio", { name: "#2E7D32" }));
    fireEvent.click(screen.getByRole("button", { name: "アーティストを保存" }));
    await waitFor(() => expect(updateArtist).toHaveBeenCalledExactlyOnceWith("band", "artist", { name: "Renamed Act", color: "#2E7D32" }));
  });

  it("does not send untouched artist fields after the response has concurrent changes", async () => {
    const updateArtist = vi.fn(async () => artist({ name: "Renamed Act", color: "#2E7D32" }));
    renderConcertEdit({ updateArtist });
    await screen.findByLabelText("公演名");
    fireEvent.click(screen.getByRole("button", { name: "First Actを編集" }));
    const form = screen.getByRole("button", { name: "アーティストを保存" }).closest("form");
    fireEvent.change(within(form as HTMLElement).getByLabelText("アーティスト名"), { target: { value: "Renamed Act" } });
    fireEvent.click(screen.getByRole("button", { name: "アーティストを保存" }));
    await waitFor(() => expect(updateArtist).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("button", { name: "Renamed Actを編集" }));
    fireEvent.click(screen.getByRole("button", { name: "アーティストを保存" }));
    expect((await screen.findByRole("alert")).textContent).toContain("変更はありません。");
    expect(updateArtist).toHaveBeenCalledTimes(1);
  });

  it("shows already_exists when an artist name conflicts", async () => {
    const updateArtist = vi.fn(async () => { throw new RegistrationError(409, "already_exists"); });
    renderConcertEdit({ updateArtist });
    await screen.findByLabelText("公演名");
    fireEvent.click(screen.getByRole("button", { name: "First Actを編集" }));
    const form = screen.getByRole("button", { name: "アーティストを保存" }).closest("form");
    expect(form).not.toBeNull();
    fireEvent.change(within(form as HTMLElement).getByLabelText("アーティスト名"), { target: { value: "Duplicate Act" } });
    fireEvent.click(screen.getByRole("button", { name: "アーティストを保存" }));
    expect((await screen.findByRole("alert")).textContent).toContain("同じ登録がすでにあります");
  });

  it("AW-15 shows counts instead of a delete button when applications, setlist items or attendances remain", async () => {
    renderConcertEdit({ concert: async () => concertDetail({ blockers: { ticketApplications: 2, setlistItems: 3, attendances: 2, merchItems: 0, merchLists: 0 } }) });
    await screen.findByLabelText("公演名");
    expect(screen.getByText("この公演は削除できません。申込が2件、セトリの曲目が3件、参戦が2人あります。")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "公演を削除" })).toBeNull();
  });

  it("MW-08 shows the merch reason instead of a delete button when concert merch items remain", async () => {
    renderConcertEdit({ concert: async () => concertDetail({ blockers: { ticketApplications: 0, setlistItems: 0, attendances: 0, merchItems: 1, merchLists: 0 } }) });
    await screen.findByLabelText("公演名");
    expect(screen.getByText("この公演は削除できません。公演限定グッズが1件、品目や下書きのあるグッズリストが0件残っています。")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "公演を削除" })).toBeNull();
  });

  it("MW-08 keeps the existing reasons and shows the merch list count", async () => {
    renderConcertEdit({ concert: async () => concertDetail({ blockers: { ticketApplications: 2, setlistItems: 3, attendances: 2, merchItems: 0, merchLists: 1 } }) });
    await screen.findByLabelText("公演名");
    expect(screen.getByText("この公演は削除できません。申込が2件、セトリの曲目が3件、参戦が2人あります。")).toBeTruthy();
    expect(screen.getByText("この公演は削除できません。公演限定グッズが0件、品目や下書きのあるグッズリストが1件残っています。")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "公演を削除" })).toBeNull();
  });

  it("updates the counts when deleting a concert returns in_use", async () => {
    const deleteConcert = vi.fn(async () => {
      throw new RegistrationError(409, "in_use", [], { blockers: { ticketApplications: 1, setlistItems: 2, attendances: 3, merchItems: 1, merchLists: 1 } });
    });
    renderConcertEdit({ deleteConcert });
    await screen.findByLabelText("公演名");
    fireEvent.click(screen.getByRole("button", { name: "公演を削除" }));
    fireEvent.click(screen.getByRole("button", { name: "削除する" }));
    expect((await screen.findByText("この公演は削除できません。申込が1件、セトリの曲目が2件、参戦が3人あります。"))).toBeTruthy();
    expect(screen.getByText("この公演は削除できません。公演限定グッズが1件、品目や下書きのあるグッズリストが1件残っています。")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "公演を削除" })).toBeNull();
  });

  it("confirms what disappears before deleting a concert and returns to the concert list", async () => {
    const deleteConcert = vi.fn(async () => null);
    const { router } = renderConcertEdit({ deleteConcert });
    await screen.findByLabelText("公演名");
    fireEvent.click(screen.getByRole("button", { name: "公演を削除" }));
    expect(screen.getByText("消えるのは公演1件、アーティストの並び、「変更あり」の印だけです。ツアー、会場、アーティストは残ります。元に戻せません。")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "削除する" }));
    await waitFor(() => expect(deleteConcert).toHaveBeenCalledExactlyOnceWith("band", "00000000-0000-7000-8000-000000000101"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band/concerts"));
  });

  it("treats not_found while deleting a concert as already deleted", async () => {
    const deleteConcert = vi.fn(async () => { throw new RegistrationError(404, "not_found"); });
    const { router } = renderConcertEdit({ deleteConcert });
    await screen.findByLabelText("公演名");
    fireEvent.click(screen.getByRole("button", { name: "公演を削除" }));
    fireEvent.click(screen.getByRole("button", { name: "削除する" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band/concerts"));
  });

  it("shows a missing concert and returns to the concert list", async () => {
    const { router } = renderConcertEdit({ concert: async () => { throw new RegistrationError(404, "not_found"); } });
    expect((await screen.findByRole("alert")).textContent).toContain("公演が見つかりません");
    expect(screen.getByRole("link", { name: "公演一覧へ戻る" })).toBeTruthy();
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band/concerts"), { timeout: 2000 });
  });

  it("confirms before leaving a dirty concert edit and can stay or leave", async () => {
    const { router } = renderConcertEdit();
    await screen.findByLabelText("公演名");
    fireEvent.change(screen.getByLabelText("公演名"), { target: { value: "Unsaved Live" } });

    fireEvent.click(screen.getByRole("link", { name: "ホーム" }));
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
    expect(screen.getByText("この画面を離れると、保存していない変更は残りません。離れますか。")).toBeTruthy();
    expect(router.state.location.pathname).toBe("/groups/band/concerts/concert/edit");

    fireEvent.click(screen.getByRole("button", { name: "この画面に残る" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect((screen.getByLabelText("公演名") as HTMLInputElement).value).toBe("Unsaved Live");
    expect(router.state.location.pathname).toBe("/groups/band/concerts/concert/edit");

    fireEvent.click(screen.getByRole("link", { name: "ホーム" }));
    fireEvent.click(await screen.findByRole("button", { name: "離れる" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band"));
  });

  it("confirms before leaving with a typed artist name that is not added yet", async () => {
    const { router } = renderConcertEdit();
    await screen.findByLabelText("公演名");
    fireEvent.change(artistInput(), { target: { value: "Typed Act" } });

    fireEvent.click(screen.getByRole("link", { name: "ホーム" }));
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
    expect(router.state.location.pathname).toBe("/groups/band/concerts/concert/edit");
  });

  it("confirms before leaving while detailed venue input remains", async () => {
    const { router } = renderConcertEdit();
    await screen.findByLabelText("公演名");
    fireEvent.change(venueInput(), { target: { value: "New Hall" } });
    fireEvent.click(screen.getByRole("button", { name: "＋ 最寄り駅とメモを足す" }));
    fireEvent.change(screen.getByLabelText("最寄り駅"), { target: { value: "New Station" } });
    fireEvent.change(venueInput(), { target: { value: "Hall" } });

    fireEvent.click(screen.getByRole("link", { name: "ホーム" }));
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
    expect(router.state.location.pathname).toBe("/groups/band/concerts/concert/edit");
  });

  it("does not block navigation after saving when detailed venue input no longer applies", async () => {
    const updateConcert = vi.fn(async () => concertDetail({ title: "Edited Live" }));
    const { router } = renderConcertEdit({ updateConcert });
    await screen.findByLabelText("公演名");
    fireEvent.change(venueInput(), { target: { value: "New Hall" } });
    fireEvent.click(screen.getByRole("button", { name: "＋ 最寄り駅とメモを足す" }));
    fireEvent.change(screen.getByLabelText("最寄り駅"), { target: { value: "New Station" } });
    fireEvent.change(venueInput(), { target: { value: "Hall" } });
    fireEvent.change(screen.getByLabelText("公演名"), { target: { value: "Edited Live" } });

    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(updateConcert).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("link", { name: "ホーム" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band"));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("does not block navigation after a no-change save discards detailed venue input that no longer applies", async () => {
    const updateConcert = vi.fn(async () => concertDetail());
    const { router } = renderConcertEdit({ updateConcert });
    await screen.findByLabelText("公演名");
    fireEvent.change(venueInput(), { target: { value: "New Hall" } });
    fireEvent.click(screen.getByRole("button", { name: "＋ 最寄り駅とメモを足す" }));
    fireEvent.change(screen.getByLabelText("最寄り駅"), { target: { value: "New Station" } });
    fireEvent.change(venueInput(), { target: { value: "Hall" } });

    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect((await screen.findByRole("alert")).textContent).toContain("変更はありません。");
    expect(updateConcert).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("link", { name: "ホーム" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band"));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("disables detailed venue input while venue creation is pending", async () => {
    let finishCreate!: (value: Venue) => void;
    const createResponse = new Promise<Venue>((resolve) => { finishCreate = resolve; });
    const newVenue = venue({ id: "new-venue", name: "New Hall", inUse: false });
    const createVenue = vi.fn(() => createResponse);
    const updateConcert = vi.fn(async () => concertDetail({
      venue: { id: "new-venue", name: "New Hall", nearestStation: "New Station", memo: null },
    }));
    renderConcertEdit({ createVenue, updateConcert });
    await screen.findByLabelText("公演名");
    fireEvent.change(venueInput(), { target: { value: "New Hall" } });
    fireEvent.click(screen.getByRole("button", { name: "＋ 最寄り駅とメモを足す" }));
    fireEvent.change(screen.getByLabelText("最寄り駅"), { target: { value: "New Station" } });

    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(createVenue).toHaveBeenCalledTimes(1));
    expect((screen.getByLabelText("最寄り駅") as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText("会場メモ") as HTMLInputElement).disabled).toBe(true);
    finishCreate(newVenue);

    await waitFor(() => expect(updateConcert).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByLabelText("最寄り駅")).toBeNull());
  });

  it("keeps detailed venue input added while the concert save is pending", async () => {
    let finishSave!: (value: ReturnType<typeof concertDetail>) => void;
    const saveResponse = new Promise<ReturnType<typeof concertDetail>>((resolve) => { finishSave = resolve; });
    const updateConcert = vi.fn(() => saveResponse);
    renderConcertEdit({ updateConcert });
    await screen.findByLabelText("公演名");
    fireEvent.change(screen.getByLabelText("公演名"), { target: { value: "Edited Live" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(updateConcert).toHaveBeenCalledTimes(1));

    fireEvent.change(venueInput(), { target: { value: "New Hall" } });
    fireEvent.click(screen.getByRole("button", { name: "＋ 最寄り駅とメモを足す" }));
    fireEvent.change(screen.getByLabelText("最寄り駅"), { target: { value: "New Station" } });
    finishSave(concertDetail({ title: "Edited Live" }));

    await waitFor(() => expect((screen.getByLabelText("最寄り駅") as HTMLInputElement).value).toBe("New Station"));
    fireEvent.click(screen.getByRole("link", { name: "ホーム" }));
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
  });

  it("confirms before leaving with unsaved venue detail edits in the venue list", async () => {
    const { router } = renderConcertEdit();
    await screen.findByLabelText("公演名");
    fireEvent.click(screen.getByRole("button", { name: "Hallを編集" }));
    fireEvent.change(screen.getByLabelText("最寄り駅"), { target: { value: "Edited Station" } });

    fireEvent.click(screen.getByRole("link", { name: "ホーム" }));
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
    expect(router.state.location.pathname).toBe("/groups/band/concerts/concert/edit");
  });

  it("confirms before leaving with unsaved tour edits", async () => {
    const { router } = renderConcertEdit({
      concert: async () => concertDetail({ tour: { id: "tour", name: "Spring Tour", merchSalesInfo: null, officialUrl: null } }),
    });
    await screen.findByLabelText("公演名");
    fireEvent.change(screen.getByLabelText("グッズ販売時間"), { target: { value: "17:00から" } });

    fireEvent.click(screen.getByRole("link", { name: "ホーム" }));
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
    expect(router.state.location.pathname).toBe("/groups/band/concerts/concert/edit");
  });

  it("stops blocking after unsaved artist list edits are returned to the saved values", async () => {
    const { router } = renderConcertEdit();
    await screen.findByLabelText("公演名");
    fireEvent.click(screen.getByRole("button", { name: "First Actを編集" }));
    const form = screen.getByRole("button", { name: "アーティストを保存" }).closest("form");
    expect(form).not.toBeNull();
    const nameInput = within(form as HTMLElement).getByLabelText("アーティスト名");
    fireEvent.change(nameInput, { target: { value: "Unsaved Act" } });

    fireEvent.click(screen.getByRole("link", { name: "ホーム" }));
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "この画面に残る" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());

    fireEvent.change(nameInput, { target: { value: "First Act" } });
    fireEvent.click(screen.getByRole("link", { name: "ホーム" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band"));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("does not block navigation after edited input is returned to the saved values", async () => {
    const { router } = renderConcertEdit();
    await screen.findByLabelText("公演名");
    fireEvent.change(screen.getByLabelText("公演名"), { target: { value: "Unsaved Live" } });
    fireEvent.change(screen.getByLabelText("公演名"), { target: { value: "Spring Live" } });

    fireEvent.click(screen.getByRole("link", { name: "ホーム" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band"));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("does not block navigation after saving a newly added artist", async () => {
    const newArtist = artist({ id: "new-artist", name: "New Act", color: "#C2185B", inUse: false });
    const createArtist = vi.fn(async () => newArtist);
    const updateConcert = vi.fn(async () => concertDetail({
      artists: [
        { id: "artist", name: "First Act", color: "#1565C0", position: 1 },
        { id: "new-artist", name: "New Act", color: "#C2185B", position: 2 },
      ],
    }));
    const { router } = renderConcertEdit({ createArtist, updateConcert });
    await screen.findByLabelText("公演名");
    enterNewArtist("New Act");

    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(updateConcert).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("link", { name: "ホーム" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band"));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("asks the browser before reloading a dirty edit and does not block navigation after saving", async () => {
    const updateConcert = vi.fn(async () => concertDetail({ title: "Edited Live" }));
    const { router } = renderConcertEdit({ updateConcert });
    await screen.findByLabelText("公演名");
    fireEvent.change(screen.getByLabelText("公演名"), { target: { value: "Edited Live" } });
    const dirtyUnload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(dirtyUnload);
    expect(dirtyUnload.defaultPrevented).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(updateConcert).toHaveBeenCalledTimes(1));
    const savedUnload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(savedUnload);
    expect(savedUnload.defaultPrevented).toBe(false);

    fireEvent.click(screen.getByRole("link", { name: "ホーム" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band"));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("does not block the navigation after deleting a dirty concert edit", async () => {
    const deleteConcert = vi.fn(async () => null);
    const { router } = renderConcertEdit({ deleteConcert });
    await screen.findByLabelText("公演名");
    fireEvent.change(screen.getByLabelText("公演名"), { target: { value: "Unsaved Live" } });

    fireEvent.click(screen.getByRole("button", { name: "公演を削除" }));
    fireEvent.click(screen.getByRole("button", { name: "削除する" }));
    await waitFor(() => expect(deleteConcert).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band/concerts"));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});
