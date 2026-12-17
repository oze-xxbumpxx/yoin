// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryRouter, MemoryRouter, Route, RouterProvider, Routes } from "react-router";
import { AccountProvider } from "../src/app/account-provider";
import { ConcertTicket } from "../src/app/concert-ticket";
import { shade, ticketTextColor } from "../src/app/concert-utils";
import { GroupHome } from "../src/app/home";
import type { Concert, ConcertDetail, ConcertListItem, PushSubscription, TicketApplication } from "../src/app/registration";
import { createRegistrationApi, RegistrationError } from "../src/app/registration";
import { appRoutes } from "../src/app/routes";
import { createSessionStore } from "../src/app/session";
import { SessionProvider } from "../src/app/session-provider";
import { NewTicketApplicationScreen, TicketApplicationScreen } from "../src/app/ticket";
import { concertDaysRemaining, nextTicketActions, selectSeatApplication } from "../src/app/ticket-utils";

type Api = ReturnType<typeof createRegistrationApi>;

const concert: Concert = {
  id: "01936a5c-7c00-7000-8000-000000000101",
  title: "NIGHTFALL TOUR 2027 東京公演",
  date: "2027-01-18",
  doorsOpenAt: "17:30",
  startsAt: "18:30",
  officialUrl: null,
  venue: { id: "venue", name: "Zepp Haneda", nearestStation: "天空橋", memo: null },
  artists: [{ id: "artist", name: "Nightfall", color: "#C2185B", position: 1 }],
  tour: null,
};

const concertDetail: ConcertDetail = {
  ...concert,
  setlistCount: 0,
  blockers: { ticketApplications: 0, setlistItems: 0, attendances: 0 },
  changed: null,
  changedAt: null,
};
const concertListItem: ConcertListItem = { ...concert, changed: null };

function application(overrides: Partial<TicketApplication> = {}): TicketApplication {
  return {
    id: "01936a5c-7c00-7000-8000-000000000201",
    concertId: concert.id,
    applicantUserId: "user-b",
    saleName: "FC先行",
    quantity: 2,
    pickupMethod: "convenience",
    status: "won",
    displayStatus: "won",
    pickupAvailable: false,
    resultAnnouncedAt: "2027-01-05T12:00:00.000+09:00",
    paymentDeadline: "2027-01-10T21:00:00.000+09:00",
    pickupStartsAt: "2027-01-16T10:00:00.000+09:00",
    seatOrEntryNumber: null,
    concertTitle: concert.title,
    concertDate: concert.date,
    applicantDisplayName: "Ben",
    createdAt: "2027-01-01T10:00:00.000+09:00",
    updatedAt: "2027-01-01T10:00:00.000+09:00",
    ...overrides,
  };
}

function apiFor(userId: string, values: Partial<Api>): Api {
  return {
    readAccount: vi.fn(async () => ({
      kind: "registered",
      user: { userId, displayName: userId === "user-b" ? "Ben" : "Aya", personalGroupId: "personal", canIssueRecoveryLinks: false },
    })),
    signIn: vi.fn(async () => null),
    signOut: vi.fn(async () => undefined),
    ticketApplications: vi.fn(async () => []),
    pushSubscriptions: vi.fn(async () => []),
    ...values,
  } as unknown as Api;
}

function renderWithAccount(path: string, route: string, element: React.ReactElement, api: Api) {
  const store = createSessionStore();
  return render(
    <AccountProvider store={store} api={api}>
      <MemoryRouter initialEntries={[path]}>
        <Routes><Route path={route} element={element} /></Routes>
      </MemoryRouter>
    </AccountProvider>,
  );
}

async function moveTicketFormToReview() {
  fireEvent.click(await screen.findByRole("button", { name: "次へ" }));
  fireEvent.click(await screen.findByRole("button", { name: "次へ" }));
}

beforeEach(() => {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: true,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("W04 ticket application screen privacy and seat selection", () => {
  it("shows edit controls and reminder state only to the applicant", async () => {
    const own = application({
      reminders: [
        { kind: "payment:eve", sendAt: "2027-01-09T20:00:00.000+09:00", status: "scheduled", sentToAnyDevice: false },
        { kind: "payment:3h", sendAt: "2027-01-10T18:00:00.000+09:00", status: "scheduled", sentToAnyDevice: false },
      ],
    });
    const api = apiFor("user-b", {
      ticketApplication: vi.fn(async () => own),
      concert: vi.fn(async () => concertDetail),
      ticketApplications: vi.fn(async () => [own]),
    });
    renderWithAccount(`/groups/g/ticket-applications/${own.id}`, "/groups/:groupId/ticket-applications/:applicationId", <TicketApplicationScreen />, api);
    expect(await screen.findByRole("link", { name: "直す" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "入金済みにする" })).toBeTruthy();
    expect(screen.getByText("前日 20:00 と 3時間前に予約してあります。")).toBeTruthy();
    expect(screen.getByRole("link", { name: "通知先を登録すると届きます" }).getAttribute("href")).toBe("/groups/g/push");
    expect(screen.getByLabelText("申込の段階").textContent?.match(/✓/gu)).toHaveLength(2);
  });

  it("names the invalid input fields returned by the API", async () => {
    const api = apiFor("user-b", {
      concert: vi.fn(async () => concertDetail),
      createTicketApplication: vi.fn(async () => {
        throw new RegistrationError(422, "invalid_input", [{ path: "paymentDeadline", code: "invalid" }]);
      }),
    });
    renderWithAccount(`/groups/g/ticket-applications/new?concertId=${concert.id}`, "/groups/:groupId/ticket-applications/new", <NewTicketApplicationScreen />, api);
    await moveTicketFormToReview();
    fireEvent.click(await screen.findByRole("button", { name: "保存" }));
    expect(await screen.findByText("入金期限を確かめてください。")).toBeTruthy();
  });

  it("moves through three steps while keeping the ticket preview in sync", async () => {
    const api = apiFor("user-b", {
      concert: vi.fn(async () => concertDetail),
      createTicketApplication: vi.fn(async () => application()),
    });
    renderWithAccount(`/groups/g/ticket-applications/new?concertId=${concert.id}`, "/groups/:groupId/ticket-applications/new", <NewTicketApplicationScreen />, api);
    fireEvent.change(await screen.findByLabelText("受付名"), { target: { value: "FC先行" } });
    expect(within(screen.getByRole("region", { name: "申込の券" })).getByText("FC先行")).toBeTruthy();
    expect(screen.queryByLabelText("入金期限")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    fireEvent.change(await screen.findByLabelText("入金期限"), { target: { value: "2027-01-10T21:00" } });
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    expect(await screen.findByText(/1\/10（日） 21:00/u)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("座席・整理番号"), { target: { value: "Aブロック 12番" } });
    expect(within(screen.getByRole("region", { name: "申込の券" })).getByText("Aブロック 12番")).toBeTruthy();
  });

  it("sends the editing version, reloads the application and shows guidance on stale_version", async () => {
    const own = application();
    const read = vi.fn(async () => own);
    const update = vi.fn(async () => {
      throw new RegistrationError(409, "stale_version");
    });
    const api = apiFor("user-b", {
      ticketApplication: read,
      concert: vi.fn(async () => concertDetail),
      updateTicketApplication: update,
    });
    renderWithAccount(`/groups/g/ticket-applications/${own.id}?edit=1`, "/groups/:groupId/ticket-applications/:applicationId", <TicketApplicationScreen />, api);
    await moveTicketFormToReview();
    fireEvent.click(await screen.findByRole("button", { name: "保存" }));
    expect(await screen.findByText("ほかの画面で申込が変わっています。最新の内容を読み直します。もう一度やり直してください。")).toBeTruthy();
    expect(update).toHaveBeenCalledWith("g", own.id, expect.objectContaining({ updatedAt: own.updatedAt }));
    await waitFor(() => expect(read.mock.calls.length).toBeGreaterThan(1));
  });

  it("shows a missing-application message when the application was deleted", async () => {
    const api = apiFor("user-b", {
      ticketApplication: vi.fn(async () => { throw new RegistrationError(404, "not_found"); }),
    });
    renderWithAccount("/groups/g/ticket-applications/missing", "/groups/:groupId/ticket-applications/:applicationId", <TicketApplicationScreen />, api);
    expect(await screen.findByText("申込が見つかりません。")).toBeTruthy();
  });

  it("shows pickup availability and distinguishes a sent reminder with no accepted device", async () => {
    const ready = application({
      status: "paid", displayStatus: "paid", pickupAvailable: true,
      reminders: [{ kind: "pickup", sendAt: "2027-01-16T10:00:00.000+09:00", status: "sent", sentToAnyDevice: false }],
    });
    const api = apiFor("user-b", {
      ticketApplication: vi.fn(async () => ready),
      concert: vi.fn(async () => concertDetail),
    });
    renderWithAccount(`/groups/g/ticket-applications/${ready.id}`, "/groups/:groupId/ticket-applications/:applicationId", <TicketApplicationScreen />, api);
    expect(await screen.findByText("受取できます。")).toBeTruthy();
    expect(screen.getByText("送信なし。")).toBeTruthy();
  });

  it("says reminders arrive only when a normal device has no failure mark", async () => {
    const own = application({
      reminders: [
        { kind: "payment:eve", sendAt: "2027-01-09T20:00:00.000+09:00", status: "scheduled", sentToAnyDevice: false },
        { kind: "payment:3h", sendAt: "2027-01-10T18:00:00.000+09:00", status: "scheduled", sentToAnyDevice: false },
      ],
    });
    const normalDevice: PushSubscription = {
      id: "01936a5c-7c00-7000-8000-000000000301", label: "iPhone Safari",
      createdAt: "2027-01-01T09:00:00.000+09:00", lastFailedAt: null,
      endpoint: "https://fcm.googleapis.com/fcm/send/ticket-test",
    };
    const api = apiFor("user-b", {
      ticketApplication: vi.fn(async () => own),
      concert: vi.fn(async () => concertDetail),
      pushSubscriptions: vi.fn(async () => [normalDevice]),
    });
    const first = renderWithAccount(`/groups/g/ticket-applications/${own.id}`, "/groups/:groupId/ticket-applications/:applicationId", <TicketApplicationScreen />, api);
    const healthyLink = await screen.findByRole("link", { name: "通知が届きます" });
    expect(healthyLink.getAttribute("href")).toBe("/groups/g/push");
    first.unmount();

    const failedApi = apiFor("user-b", {
      ticketApplication: vi.fn(async () => own),
      concert: vi.fn(async () => concertDetail),
      pushSubscriptions: vi.fn(async () => [normalDevice, { ...normalDevice, id: "01936a5c-7c00-7000-8000-000000000302", lastFailedAt: "2027-01-02T10:00:00.000+09:00" }]),
    });
    renderWithAccount(`/groups/g/ticket-applications/${own.id}`, "/groups/:groupId/ticket-applications/:applicationId", <TicketApplicationScreen />, failedApi);
    expect(await screen.findByRole("link", { name: "通知先を登録すると届きます" })).toBeTruthy();
  });

  it("H10 lets another member read the application without edit controls or reminder results", async () => {
    const foreign = application();
    const api = apiFor("user-a", {
      ticketApplication: vi.fn(async () => foreign),
      concert: vi.fn(async () => concertDetail),
    });
    renderWithAccount(`/groups/g/ticket-applications/${foreign.id}`, "/groups/:groupId/ticket-applications/:applicationId", <TicketApplicationScreen />, api);
    expect(await screen.findByText("FC先行")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "直す" })).toBeNull();
    expect(screen.queryByRole("button", { name: "入金済みにする" })).toBeNull();
    expect(screen.queryByText("通知先を登録すると届きます")).toBeNull();
  });

  it("selects a non-empty own seat by picked_up, newer creation, then smaller id", () => {
    const olderPickedUp = application({
      id: "01936a5c-7c00-7000-8000-000000000209", status: "picked_up", seatOrEntryNumber: "picked old",
      createdAt: "2027-01-01T09:00:00.000+09:00",
    });
    const newerPickedUpLargeId = application({
      id: "01936a5c-7c00-7000-8000-000000000299", status: "picked_up", seatOrEntryNumber: "picked large",
      createdAt: "2027-01-02T09:00:00.000+09:00",
    });
    const newerPickedUpSmallId = application({
      id: "01936a5c-7c00-7000-8000-000000000210", status: "picked_up", seatOrEntryNumber: "picked small",
      createdAt: "2027-01-02T09:00:00.000+09:00",
    });
    const newerPaid = application({
      id: "01936a5c-7c00-7000-8000-000000000202", status: "paid", seatOrEntryNumber: "paid new",
      createdAt: "2027-01-03T09:00:00.000+09:00",
    });
    const empty = application({ id: "01936a5c-7c00-7000-8000-000000000203", status: "picked_up", seatOrEntryNumber: "" });
    const other = application({ id: "01936a5c-7c00-7000-8000-000000000204", applicantUserId: "user-a", status: "picked_up", seatOrEntryNumber: "other" });
    expect(selectSeatApplication([newerPaid, newerPickedUpLargeId, olderPickedUp, newerPickedUpSmallId, empty, other], "user-b")?.seatOrEntryNumber)
      .toBe("picked small");
    expect(selectSeatApplication([newerPaid, empty, other], "user-b")?.seatOrEntryNumber).toBe("paid new");
    expect(selectSeatApplication([empty, other], "user-b")).toBeNull();
  });
});

describe("W05 home next concerts, next actions and empty states", () => {
  it("starts in the active shared group rather than a personal or inactive group", async () => {
    const store = createSessionStore();
    const api = apiFor("user-b", {
      groups: vi.fn(async () => [
        { id: "personal", name: "自分", kind: "personal" as const, status: "active", isOwner: true },
        { id: "old", name: "終わったグループ", kind: "shared" as const, status: "disbanding", isOwner: false },
        { id: "shared", name: "いつもの5人", kind: "shared" as const, status: "active", isOwner: false },
      ]),
      group: vi.fn(async () => ({ id: "shared", name: "いつもの5人", kind: "shared" as const, status: "active", isOwner: false })),
      members: vi.fn(async () => []),
      concerts: vi.fn(async () => []),
      ticketApplications: vi.fn(async () => []),
    });
    const router = createMemoryRouter(appRoutes, { initialEntries: ["/"] });
    render(<AccountProvider store={store} api={api}><SessionProvider store={store}><RouterProvider router={router} /></SessionProvider></AccountProvider>);
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/shared"));
    expect(await screen.findByRole("heading", { name: "いつもの5人" })).toBeTruthy();
  });

  it("shows the nearest concert as a ticket, future own deadlines in order, and the nearest deadline ribbon", async () => {
    const first = application({ paymentDeadline: "2027-01-10T21:00:00.000+09:00" });
    const second = application({
      id: "01936a5c-7c00-7000-8000-000000000202", status: "applied", resultAnnouncedAt: "2027-01-15T12:00:00.000+09:00",
      paymentDeadline: null,
    });
    const past = application({
      id: "01936a5c-7c00-7000-8000-000000000203", paymentDeadline: "2026-01-01T21:00:00.000+09:00",
    });
    const lost = application({ id: "01936a5c-7c00-7000-8000-000000000204", status: "lost" });
    const seated = application({
      id: "01936a5c-7c00-7000-8000-000000000205", status: "paid", paymentDeadline: null, pickupStartsAt: null,
      seatOrEntryNumber: "1階A12列34・35番",
    });
    vi.setSystemTime(new Date("2027-01-01T00:00:00+09:00"));
    const api = apiFor("user-b", {
      group: vi.fn(async () => ({ id: "g", name: "いつもの5人", kind: "shared" as const, status: "active" as const, isOwner: false })),
      members: vi.fn(async () => [
        { userId: "user-a", displayName: "Aya", joinedAt: "2027-01-01T00:00:00.000+09:00", isOwner: true },
        { userId: "user-b", displayName: "Ben", joinedAt: "2027-01-01T00:00:00.000+09:00", isOwner: false },
      ]),
      concerts: vi.fn(async (_group: string, when: "upcoming" | "past") => when === "upcoming" ? [concertListItem] : [
        { ...concertListItem, id: "01936a5c-7c00-7000-8000-000000000102", title: "HAZE ワンマン", date: "2026-11-19",
          artists: [{ id: "artist-blue", name: "HAZE", color: "#1565C0", position: 1 }] },
      ]),
      ticketApplications: vi.fn(async () => [second, past, lost, seated, first]),
    });
    renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, api);
    expect(await screen.findByRole("heading", { name: "いつもの5人" })).toBeTruthy();
    expect(screen.getByLabelText("公演の券").textContent).toContain("NIGHTFALL");
    expect(screen.getByLabelText("公演の券").textContent).toContain("MEMBERS");
    expect(screen.getByLabelText("公演の券").textContent).toContain("1階A12列34・35番");
    expect(screen.getByLabelText("公演の券").textContent).not.toContain("変更あり");
    expect(screen.getByLabelText("公演まであと17日")).toBeTruthy();
    const actionLinks = screen.getAllByRole("link", { name: /結果発表|入金期限/u });
    expect(actionLinks.length).toBeGreaterThanOrEqual(3);
    expect(screen.getAllByText("入金期限").length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText("1/1 21:00")).toBeNull();
    const pastTicket = screen.getByText("HAZE ワンマン").closest("[data-past-concert-ticket]");
    expect(pastTicket).not.toBeNull();
    expect((pastTicket as HTMLElement).style.getPropertyValue("--past-ticket-color")).toBe("#0e4583");
    expect((pastTicket as HTMLElement).style.getPropertyValue("--past-ticket-ink")).toBe("#FFFFFF");
    vi.useRealTimers();
  });

  it("shows only a change badge on the next concert ticket and keeps the link to open it", async () => {
    const changedConcert = { ...concertListItem, changed: ["venue" as const] };
    const api = apiFor("user-b", {
      group: vi.fn(async () => ({ id: "g", name: "いつもの5人", kind: "shared" as const, status: "active" as const, isOwner: false })),
      members: vi.fn(async () => []),
      concerts: vi.fn(async (_group: string, when: "upcoming" | "past") => when === "upcoming" ? [changedConcert] : []),
      concert: vi.fn(async () => ({ ...concertDetail, ...changedConcert })),
      ticketApplications: vi.fn(async () => []),
    });
    const store = createSessionStore();
    const router = createMemoryRouter(appRoutes, { initialEntries: ["/groups/g"] });
    render(<AccountProvider store={store} api={api}><SessionProvider store={store}><RouterProvider router={router} /></SessionProvider></AccountProvider>);
    const ticket = await screen.findByLabelText("公演の券");
    expect(within(ticket).getByText("変更あり")).toBeTruthy();
    expect(within(ticket).queryByText("日付")).toBeNull();
    expect(within(ticket).queryByText("時刻")).toBeNull();
    expect(within(ticket).queryByText("会場")).toBeNull();
    fireEvent.click(screen.getByRole("link", { name: "公演の券" }));
    expect(await screen.findByRole("heading", { name: "NIGHTFALL TOUR 2027 東京公演", level: 1 })).toBeTruthy();
    expect(router.state.location.pathname).toBe(`/groups/g/concerts/${concert.id}`);
  });

  it("shows the designed empty concert and empty action messages", async () => {
    const api = apiFor("user-b", {
      group: vi.fn(async () => ({ id: "g", name: "空のグループ", kind: "shared" as const, status: "active" as const, isOwner: false })),
      members: vi.fn(async () => [{ userId: "user-b", displayName: "Ben", joinedAt: "2027-01-01T00:00:00.000+09:00", isOwner: false }]),
      concerts: vi.fn(async () => []),
      ticketApplications: vi.fn(async () => []),
    });
    renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, api);
    expect(await screen.findByText("これからの公演はありません。")).toBeTruthy();
    expect(screen.getByRole("link", { name: "公演を追加する" })).toBeTruthy();
    expect(screen.getByText("次にすることはありません。")).toBeTruthy();
    expect(screen.queryByLabelText("次の期限")).toBeNull();
  });

  it("links the member count ring to the members and invites screen", async () => {
    const api = apiFor("user-b", {
      group: vi.fn(async () => ({ id: "g", name: "いつもの5人", kind: "shared" as const, status: "active" as const, isOwner: true })),
      members: vi.fn(async () => [
        { userId: "user-a", displayName: "Aya", joinedAt: "2027-01-01T00:00:00.000+09:00", isOwner: true },
        { userId: "user-b", displayName: "Ben", joinedAt: "2027-01-01T00:00:00.000+09:00", isOwner: false },
      ]),
      concerts: vi.fn(async () => []),
      ticketApplications: vi.fn(async () => []),
    });
    renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, api);
    const link = await screen.findByRole("link", { name: "メンバーと招待（2人）" });
    expect(link.getAttribute("href")).toBe("/groups/g/members");
  });

  it("nextTicketActions keeps only future deadlines appropriate to the stored status", () => {
    const now = Date.parse("2027-01-01T00:00:00+09:00");
    const actions = nextTicketActions([
      application({ id: "a", status: "lost", paymentDeadline: "2027-01-02T00:00:00.000+09:00" }),
      application({ id: "b", status: "picked_up", pickupStartsAt: "2027-01-02T00:00:00.000+09:00" }),
      application({ id: "c", status: "won", paymentDeadline: "2026-12-31T00:00:00.000+09:00" }),
      application({ id: "d", status: "paid", pickupStartsAt: "2027-01-03T00:00:00.000+09:00" }),
      application({ id: "e", status: "applied", resultAnnouncedAt: "2027-01-02T00:00:00.000+09:00" }),
    ], now);
    expect(actions.map((action) => action.application.id)).toEqual(["e", "d"]);
    expect(concertDaysRemaining("2027-01-18", Date.parse("2027-01-01T23:30:00+09:00"))).toBe(17);
    expect(concertDaysRemaining("2027-01-18", Date.parse("2027-01-18T00:00:00+09:00"))).toBe(0);
  });
});


describe("行った公演の半券", () => {
  function renderAlbum(path = "/groups/g") {
    const past = [
      { ...concertListItem, id: "a1", date: "2026-08-22", title: "夏のライブ" },
      { ...concertListItem, id: "a2", date: "2026-04-07", title: "春のライブ" },
      { ...concertListItem, id: "a3", date: "2025-12-01", title: "冬のライブ" },
    ];
    const api = apiFor("user-b", {
      group: async () => ({ id: "g", name: "テスト", kind: "shared", status: "active", isOwner: false }),
      members: async () => [],
      concerts: async (_, when) => when === "past" ? past : [],
      concert: async (_, id) => ({ ...concertDetail, ...past.find((item) => item.id === id) }),
      ticketApplications: async () => [
        application({ concertId: "a1", status: "paid", seatOrEntryNumber: "1階12列" }),
        application({ concertId: "a2", status: "picked_up", seatOrEntryNumber: "別の人", applicantUserId: "user-a" }),
        application({ concertId: "a2", status: "won", seatOrEntryNumber: "未入金" }),
      ],
    });
    const store = createSessionStore();
    const router = createMemoryRouter(appRoutes, { initialEntries: [path] });
    render(<AccountProvider store={store} api={api}><SessionProvider store={store}><RouterProvider router={router} /></SessionProvider></AccountProvider>);
    return router;
  }

  it("公演詳細からブラウザで戻っても検索結果と開き元の履歴を保つ", async () => {
    const router = renderAlbum();
    fireEvent.click(await screen.findByRole("link", { name: /すべての半券/u }));
    fireEvent.change(await screen.findByRole("searchbox"), { target: { value: "ライブ" } });
    fireEvent.click(screen.getByRole("button", { name: "2026年" }));
    fireEvent.click(screen.getByRole("link", { name: /夏のライブ/u }));
    await screen.findByText("1 / 2");
    fireEvent.click(screen.getByRole("button", { name: "古い公演" }));
    await screen.findByText("2 / 2");
    fireEvent.click(screen.getByRole("link", { name: "公演詳細を見る" }));
    await screen.findByRole("heading", { name: "春のライブ", level: 1 });
    await act(() => router.navigate(-1));
    expect(await screen.findByText("2 / 2")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "戻る" }));
    expect(await screen.findByDisplayValue("ライブ")).toBeTruthy();
    expect(screen.getByRole("button", { name: "2026年" }).getAttribute("aria-pressed")).toBe("true");
    await act(() => router.navigate(-1));
    expect(await screen.findByRole("heading", { name: "次の公演" })).toBeTruthy();
  });

  it("直接開いた半券から戻ると絞り込んだ一覧を開く", async () => {
    renderAlbum("/groups/g?album=1&stub=a1&q=Zepp&year=2026");
    fireEvent.click(await screen.findByRole("link", { name: "戻る" }));
    expect(await screen.findByDisplayValue("Zepp")).toBeTruthy();
    expect(screen.getByText("半券 2枚")).toBeTruthy();
  });

  it("検索した年の半券だけをめくり、戻ると検索条件が残る", async () => {
    renderAlbum();
    fireEvent.click(await screen.findByRole("link", { name: /すべての半券/u }));
    const search = await screen.findByRole("searchbox");
    fireEvent.change(search, { target: { value: "該当なし" } });
    expect(screen.getByText("条件に合う公演がありません。")).toBeTruthy();
    fireEvent.change(search, { target: { value: "０８／２２" } });
    expect(screen.getByText("半券 1枚")).toBeTruthy();
    fireEvent.change(search, { target: { value: "ｚｅｐｐ" } });
    fireEvent.click(screen.getByRole("button", { name: "2026年" }));
    expect(screen.getByText("半券 2枚")).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: /夏のライブ/u }));
    expect(await screen.findByText("1階12列")).toBeTruthy();
    expect(screen.getByRole("link", { name: "公演詳細を見る" }).getAttribute("href")).toBe("/groups/g/concerts/a1");
    const stub = screen.getByRole("region", { name: "半券" });
    fireEvent.touchStart(stub, { touches: [{ clientX: 270, clientY: 100 }] });
    fireEvent.touchEnd(stub, { changedTouches: [{ clientX: 50, clientY: 105 }] });
    expect(await screen.findByText("2 / 2")).toBeTruthy();
    expect(screen.queryByText("座席")).toBeNull();
    expect(screen.getByRole("button", { name: "古い公演" }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "戻る" }));
    expect(await screen.findByDisplayValue("ｚｅｐｐ")).toBeTruthy();
    expect(screen.getByText("半券 2枚")).toBeTruthy();
  });

  it("ホームから半券を開いた場合は直接ホームへ戻る", async () => {
    renderAlbum();
    fireEvent.click(await screen.findByRole("link", { name: /春のライブ/u }));
    expect(await screen.findByText("2 / 3")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "新しい公演" }));
    expect(await screen.findByText("1 / 3")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "戻る" }));
    expect(await screen.findByRole("heading", { name: "次の公演" })).toBeTruthy();
  });
});

describe("W06 home notification ribbon", () => {
  function homeApi(pushSubscriptions: PushSubscription[]) {
    return apiFor("user-b", {
      group: vi.fn(async () => ({ id: "g", name: "いつもの5人", kind: "shared" as const, status: "active" as const, isOwner: false })),
      members: vi.fn(async () => []),
      concerts: vi.fn(async () => []),
      ticketApplications: vi.fn(async () => []),
      pushSubscriptions: vi.fn(async () => pushSubscriptions),
    });
  }
  const device = {
    id: "01936a5c-7c00-7000-8000-000000000301", label: "iPhone Safari",
    createdAt: "2027-01-01T09:00:00.000+09:00", lastFailedAt: null, endpoint: "https://fcm.googleapis.com/fcm/send/home-test",
  };

  it("links to notification destinations when there is no device or a failed device", async () => {
    const empty = renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, homeApi([]));
    const link = await screen.findByRole("link", { name: /通知を受け取れるようにする/u });
    expect(link.getAttribute("href")).toBe("/groups/g/push");
    empty.unmount();

    renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, homeApi([{ ...device, lastFailedAt: "2027-01-02T10:00:00.000+09:00" }]));
    expect(await screen.findByRole("link", { name: /通知を受け取れるようにする/u })).toBeTruthy();
  });

  it("hides the ribbon after one normal device and keeps it when permission is denied", async () => {
    Object.defineProperty(window, "Notification", { configurable: true, value: { permission: "granted" } });
    const first = renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, homeApi([device]));
    expect(await screen.findByRole("heading", { name: "いつもの5人" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /通知を受け取れるようにする/u })).toBeNull();
    first.unmount();

    Object.defineProperty(window, "Notification", { configurable: true, value: { permission: "denied" } });
    renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, homeApi([device]));
    expect(await screen.findByRole("link", { name: /通知を受け取れるようにする/u })).toBeTruthy();
    Reflect.deleteProperty(window, "Notification");
  });
  it("still renders the group home when notification destinations cannot be read", async () => {
    const api = apiFor("user-b", {
      group: vi.fn(async () => ({ id: "g", name: "いつもの5人", kind: "shared" as const, status: "active" as const, isOwner: false })),
      members: vi.fn(async () => []),
      concerts: vi.fn(async () => []),
      ticketApplications: vi.fn(async () => []),
      pushSubscriptions: vi.fn(async () => { throw new RegistrationError(503, "maintenance"); }),
    });
    renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, api);
    expect(await screen.findByRole("heading", { name: "いつもの5人" })).toBeTruthy();
    expect(await screen.findByRole("link", { name: /通知を受け取れるようにする/u })).toBeTruthy();
  });
});

describe("H11 ticket color contrast follows the device color scheme", () => {
  function luminance(hex: string) {
    const value = Number.parseInt(hex.slice(1), 16);
    const channels = [value >> 16, (value >> 8) & 255, value & 255].map((channel) => {
      const linear = channel / 255;
      return linear <= 0.03928 ? linear / 12.92 : Math.pow((linear + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  }
  function contrast(left: string, right: string) {
    const a = luminance(left);
    const b = luminance(right);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  }

  it("keeps body and stub text at least 4.5:1 for all 12 artist colors in both schemes", () => {
    const colors = ["#C2185B", "#1565C0", "#2E7D32", "#6A1B9A", "#E65100", "#00838F", "#AD1457", "#283593", "#558B2F", "#4527A0", "#BF360C", "#00695C"];
    for (const color of colors) {
      expect(shade(color, 0.25)).toMatch(/^#[0-9a-f]{6}$/u);
      expect(contrast("#FFFFFF", shade(color, -0.32))).toBeGreaterThanOrEqual(4.5);
      expect(contrast("#FFFFFF", shade(color, -0.18))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(ticketTextColor(color, false), color)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("uses the dark-scheme stub color when the device is dark and the original color when light", async () => {
    const { container, unmount } = render(<ConcertTicket concert={concert} />);
    await waitFor(() => expect(container.querySelector("section")?.getAttribute("style")).toContain("--ticket-stub: #9f144b"));
    expect(container.querySelector("section")?.getAttribute("style")).toContain("--ticket-light: #d15284");
    unmount();
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })) as unknown as typeof window.matchMedia;
    const light = render(<ConcertTicket concert={concert} />);
    await waitFor(() => expect(light.container.querySelector("section")?.getAttribute("style")).toContain("--ticket-ink: #FFFFFF"));
  });
});
