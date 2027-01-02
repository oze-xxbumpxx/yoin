import { concertArtworkForColor } from "../src/components/ui/concert-art";
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryRouter, MemoryRouter, Route, RouterProvider, Routes } from "react-router";
import { AccountProvider } from "../src/app/account-provider";
import { appQueryKeys } from "../src/app/app-cache";
import { ConcertTicket } from "../src/app/concert-ticket";
import { contrastRatio, defaultConcertColor, formatShelfDate, isJapanDateBeforeToday, isJapanDateTodayOrBefore, pastConcertFade, shade, ticketTextColor } from "../src/app/concert-utils";
import { GroupHome } from "../src/app/home";
import { memberColor, memberRingGradient } from "../src/app/member-color";
import type { Concert, ConcertDetail, ConcertListItem, MyAttendanceListItem, PushSubscription, TicketApplication } from "../src/app/registration";
import { createRegistrationApi, RegistrationError } from "../src/app/registration";
import { appRoutes } from "../src/app/routes";
import { createSessionStore } from "../src/app/session";
import { SessionProvider } from "../src/app/session-provider";
import { NewTicketApplicationScreen, TicketApplicationScreen } from "../src/app/ticket";
import { concertDaysRemaining, formatJapanDateTime, japanInputToIso, japanInputValue, nextTicketActions, selectSeatApplication } from "../src/app/ticket-utils";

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
  blockers: { ticketApplications: 0, setlistItems: 0, attendances: 0, merchItems: 0, merchLists: 0 },
  changed: null,
  changedAt: null,
};
const concertListItem: ConcertListItem = { ...concert, changed: null };

function isoInDays(days: number) {
  return new Date(Date.now() + days * 24 * 60 * 60_000).toISOString();
}

function isoInDaysAtMinute(days: number) {
  const timestamp = Date.now() + days * 24 * 60 * 60_000;
  return new Date(Math.floor(timestamp / 60_000) * 60_000).toISOString();
}

function japanDateInDays(days: number) {
  return new Date(Date.now() + days * 24 * 60 * 60_000 + 9 * 60 * 60_000).toISOString().slice(0, 10);
}

function japanDateAddDays(date: string, days: number) {
  return new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)) + days)).toISOString().slice(0, 10);
}

function japanMidnightTimestamp(date: string) {
  return Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) - 9 * 60 * 60_000;
}

function concertDetailOn(date: string) {
  return { ...concertDetail, date };
}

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
    resultAnnouncedAt: isoInDays(4),
    paymentDeadline: isoInDays(9),
    pickupStartsAt: isoInDays(15),
    seatOrEntryNumber: null,
    concertTitle: concert.title,
    concertDate: concert.date,
    applicantDisplayName: "Ben",
    createdAt: "2027-01-01T10:00:00.000+09:00",
    updatedAt: "2027-01-01T10:00:00.000+09:00",
    ...overrides,
  };
}

function attendance(overrides: Partial<MyAttendanceListItem> = {}): MyAttendanceListItem {
  return {
    attendanceId: "attendance-1",
    title: "HAZE ワンマン",
    date: "2026-11-19",
    venueName: "Zepp Haneda",
    artistColor: "#1565C0",
    concertId: "01936a5c-7c00-7000-8000-000000000102",
    groupId: "g",
    groupName: "いつもの5人",
    hasRecord: false,
    snapshot: false,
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
    myAttendances: vi.fn(async () => []),
    pushSubscriptions: vi.fn(async () => []),
    groups: vi.fn(async () => []),
    ...values,
  } as unknown as Api;
}

function renderWithAccount(path: string, route: string, element: React.ReactElement, api: Api) {
  const store = createSessionStore();
  const view = render(
    <AccountProvider store={store} api={api}>
      <SessionProvider store={store}>
        <MemoryRouter initialEntries={[path]}>
          <Routes><Route path={route} element={element} /></Routes>
        </MemoryRouter>
      </SessionProvider>
    </AccountProvider>,
  );
  return Object.assign(view, { store });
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
  vi.restoreAllMocks();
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
    expect(await screen.findByRole("link", { name: "編集" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "チケット申込" }).getAttribute("tabindex")).toBe("-1");
    expect(screen.getByRole("button", { name: "入金済みにする" })).toBeTruthy();
    expect(screen.getByText("前日20:00と3時間前に通知します。")).toBeTruthy();
    expect(screen.getByRole("link", { name: "通知先を登録すると届きます" }).getAttribute("href")).toBe("/groups/g/push");
    expect(screen.getByLabelText("申込の段階").textContent?.match(/✓/gu)).toHaveLength(1);
  });

  it("shows a scheduled reminder as muted text with a bell and keeps its link tappable", async () => {
    const own = application({
      status: "applied",
      displayStatus: "applied",
      resultAnnouncedAt: isoInDays(2),
      reminders: [{ kind: "result", sendAt: isoInDays(2), status: "scheduled", sentToAnyDevice: false }],
    });
    const api = apiFor("user-b", {
      ticketApplication: vi.fn(async () => own),
      concert: vi.fn(async () => concertDetail),
      pushSubscriptions: vi.fn(async () => []),
    });
    renderWithAccount(`/groups/g/ticket-applications/${own.id}`, "/groups/:groupId/ticket-applications/:applicationId", <TicketApplicationScreen />, api);
    const scheduledText = await screen.findByText("通知します。");
    const reminder = scheduledText.closest("p");
    if (reminder === null) throw new Error("scheduled reminder paragraph is missing");
    expect(reminder.className).toContain("text-muted-foreground");
    expect(reminder.className).not.toContain("text-accent-ink");
    expect(reminder.querySelector("svg")).not.toBeNull();
    const targetLink = within(reminder).getByRole("link", { name: "通知先を登録すると届きます" });
    expect(targetLink.className).toContain("min-h-11");
    expect(targetLink.className).toContain("text-accent-ink");
  });

  it("shows the six states with badges and the designed progress visibility", async () => {
    const cases = [
      { status: "applied", displayStatus: "applied", label: "申込済み", progress: true, current: 0 },
      { status: "won", displayStatus: "won", label: "当選", progress: true, current: 1 },
      { status: "paid", displayStatus: "paid", label: "入金済み", progress: true, current: 2 },
      { status: "picked_up", displayStatus: "picked_up", label: "受取済み", progress: true, current: 4 },
      { status: "lost", displayStatus: "lost", label: "落選", progress: false, current: -1 },
      { status: "won", displayStatus: "expired", label: "期限切れ", progress: false, current: -1, paymentDeadline: isoInDays(1) },
    ] as const;

    for (const entry of cases) {
      const value = application({
        status: entry.status,
        displayStatus: entry.displayStatus,
        paymentDeadline: "paymentDeadline" in entry ? entry.paymentDeadline : isoInDays(9),
      });
      const api = apiFor("user-b", {
        ticketApplication: vi.fn(async () => value),
        concert: vi.fn(async () => concertDetail),
      });
      const view = renderWithAccount(`/groups/g/ticket-applications/${value.id}`, "/groups/:groupId/ticket-applications/:applicationId", <TicketApplicationScreen />, api);
      const summary = await screen.findByRole("region", { name: "申込の内容" });
      expect(within(summary).getByText(entry.label)).toBeTruthy();
      expect(document.querySelector(".concert-ticket")).toBeNull();
      expect(document.querySelector("[data-status-stamp]")).toBeNull();
      expect(document.querySelector(".ticket-barcode")).toBeNull();

      const progress = screen.queryByLabelText("申込の段階");
      if (!entry.progress) {
        expect(progress).toBeNull();
        expect(screen.queryByRole("region", { name: "次にすること" })).toBeNull();
      } else {
        expect(progress).not.toBeNull();
        const items = Array.from(progress?.querySelectorAll("li") ?? []);
        expect(items).toHaveLength(4);
        items.forEach((item, index) => {
          const marks = Array.from(item.querySelectorAll("span[aria-hidden=true]"));
          const circle = marks.at(-1);
          if (index < entry.current) expect(circle?.className).toContain("bg-accent");
          else if (index === entry.current) expect(circle?.className).toContain("border-accent");
          else expect(circle?.className).toContain("bg-secondary");
        });
        expect(progress?.textContent?.match(/✓/gu) ?? []).toHaveLength(entry.current);
      }
      view.unmount();
    }
  });

  it("puts the payment deadline and its only primary action in one accent panel", async () => {
    const own = application();
    const api = apiFor("user-b", {
      ticketApplication: vi.fn(async () => own),
      concert: vi.fn(async () => concertDetail),
    });
    renderWithAccount(`/groups/g/ticket-applications/${own.id}`, "/groups/:groupId/ticket-applications/:applicationId", <TicketApplicationScreen />, api);
    const panel = await screen.findByRole("region", { name: "次にすること" });
    expect(within(panel).getByText("入金期限")).toBeTruthy();
    const [dateWithWeekday, timeText] = formatJapanDateTime(own.paymentDeadline ?? "").split(" ");
    const weekdayMatch = /（.）$/u.exec(dateWithWeekday);
    const weekdayText = weekdayMatch?.[0] ?? "";
    const dateText = weekdayText === "" ? dateWithWeekday : dateWithWeekday.slice(0, -weekdayText.length);
    expect(within(panel).getByText(dateText)).toBeTruthy();
    expect(within(panel).getByText(weekdayText)).toBeTruthy();
    expect(within(panel).getByText(timeText)).toBeTruthy();
    expect(within(panel).getByRole("button", { name: "入金済みにする" })).toBeTruthy();
    expect(within(panel).getByText("支払いを済ませたら、ここで記録してください。")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "入金済みにする" })).toHaveLength(1);
  });

  it("uses recording wording for expired and result guidance", async () => {
    const expired = application({ status: "won", displayStatus: "expired", paymentDeadline: isoInDays(-1) });
    const expiredApi = apiFor("user-b", {
      ticketApplication: vi.fn(async () => expired),
      concert: vi.fn(async () => concertDetail),
    });
    const expiredView = renderWithAccount(`/groups/g/ticket-applications/${expired.id}`, "/groups/:groupId/ticket-applications/:applicationId", <TicketApplicationScreen />, expiredApi);
    const expiredAlert = await screen.findByRole("alert");
    expect(expiredAlert.textContent).toContain("入金が済んでいたら「入金済みにする」を押してください。");
    expiredView.unmount();

    const foreignExpiredApi = apiFor("user-a", {
      ticketApplication: vi.fn(async () => expired),
      concert: vi.fn(async () => concertDetail),
    });
    const foreignExpiredView = renderWithAccount(`/groups/g/ticket-applications/${expired.id}`, "/groups/:groupId/ticket-applications/:applicationId", <TicketApplicationScreen />, foreignExpiredApi);
    const foreignExpiredAlert = await screen.findByRole("alert");
    expect(foreignExpiredAlert.textContent).toContain("Benさんが入金を記録します。");
    foreignExpiredView.unmount();

    const result = application({ status: "applied", displayStatus: "applied", resultAnnouncedAt: isoInDays(2) });
    const resultApi = apiFor("user-b", {
      ticketApplication: vi.fn(async () => result),
      concert: vi.fn(async () => concertDetail),
    });
    const resultView = renderWithAccount(`/groups/g/ticket-applications/${result.id}`, "/groups/:groupId/ticket-applications/:applicationId", <TicketApplicationScreen />, resultApi);
    const resultPanel = await screen.findByRole("region", { name: "次にすること" });
    expect(within(resultPanel).getByText("結果を確かめたら、ここで記録してください。")).toBeTruthy();
    resultView.unmount();

    const foreignResultApi = apiFor("user-a", {
      ticketApplication: vi.fn(async () => result),
      concert: vi.fn(async () => concertDetail),
    });
    renderWithAccount(`/groups/g/ticket-applications/${result.id}`, "/groups/:groupId/ticket-applications/:applicationId", <TicketApplicationScreen />, foreignResultApi);
    expect(await screen.findByText("Benさんが記録します。")).toBeTruthy();
  });

  it("does not show the next action panel after the result announcement time passes", async () => {
    const result = application({
      status: "applied",
      displayStatus: "applied",
      resultAnnouncedAt: new Date(Date.now() - 60_000).toISOString(),
    });
    const api = apiFor("user-b", {
      ticketApplication: vi.fn(async () => result),
      concert: vi.fn(async () => concertDetail),
    });
    renderWithAccount(`/groups/g/ticket-applications/${result.id}`, "/groups/:groupId/ticket-applications/:applicationId", <TicketApplicationScreen />, api);
    expect(await screen.findByRole("heading", { name: "チケット申込" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "次にすること" })).toBeNull();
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

  it("drops cached home and concert detail after adding an application", async () => {
    const create = vi.fn(async () => application());
    const api = apiFor("user-b", {
      concert: vi.fn(async () => concertDetail),
      createTicketApplication: create,
    });
    const view = renderWithAccount(`/groups/g/ticket-applications/new?concertId=${concert.id}`, "/groups/:groupId/ticket-applications/new", <NewTicketApplicationScreen />, api);
    await screen.findByRole("button", { name: "次へ" });
    await waitFor(() => expect(view.store.getSnapshot()).not.toBeNull());
    const session = view.store.getSnapshot()!;
    const queryClient = session.queryClient;
    const keys = [
      appQueryKeys.home(session, "g"),
      appQueryKeys.concertDetail(session, "g", concert.id),
    ];
    for (const key of keys) queryClient.setQueryData(key, "stale");

    await moveTicketFormToReview();
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    for (const key of keys) await waitFor(() => expect(queryClient.getQueryData(key)).toBeUndefined());
  });

  it("drops cached home and concert detail after changing the application state", async () => {
    const own = application();
    const changeTicketApplicationStatus = vi.fn(async () => application({ status: "paid", displayStatus: "paid" }));
    const api = apiFor("user-b", {
      ticketApplication: vi.fn(async () => own),
      concert: vi.fn(async () => concertDetail),
      changeTicketApplicationStatus,
    });
    const view = renderWithAccount(`/groups/g/ticket-applications/${own.id}`, "/groups/:groupId/ticket-applications/:applicationId", <TicketApplicationScreen />, api);
    const button = await screen.findByRole("button", { name: "入金済みにする" });
    await waitFor(() => expect(view.store.getSnapshot()).not.toBeNull());
    const session = view.store.getSnapshot()!;
    const queryClient = session.queryClient;
    const keys = [
      appQueryKeys.home(session, "g"),
      appQueryKeys.concertDetail(session, "g", concert.id),
    ];
    for (const key of keys) queryClient.setQueryData(key, "stale");

    fireEvent.click(button);
    await waitFor(() => expect(changeTicketApplicationStatus).toHaveBeenCalledTimes(1));
    for (const key of keys) await waitFor(() => expect(queryClient.getQueryData(key)).toBeUndefined());
  });

  it("shows the reread message when the application state cannot change", async () => {
    const own = application();
    const changeTicketApplicationStatus = vi.fn(async () => {
      throw new RegistrationError(409, "invalid_transition");
    });
    const api = apiFor("user-b", {
      ticketApplication: vi.fn(async () => own),
      concert: vi.fn(async () => concertDetail),
      changeTicketApplicationStatus,
    });
    renderWithAccount(`/groups/g/ticket-applications/${own.id}`, "/groups/:groupId/ticket-applications/:applicationId", <TicketApplicationScreen />, api);
    fireEvent.click(await screen.findByRole("button", { name: "入金済みにする" }));
    expect(await screen.findByText("今の状態からは変えられません。画面を読み直しました。")).toBeTruthy();
  });

  it("asks before marking an application as lost", async () => {
    const own = application({
      status: "applied",
      displayStatus: "applied",
      reminders: [{ kind: "result", sendAt: "2027-01-09T20:00:00.000+09:00", status: "scheduled", sentToAnyDevice: false }],
    });
    const changeTicketApplicationStatus = vi.fn(async () => application({ status: "lost", displayStatus: "lost" }));
    const api = apiFor("user-b", {
      ticketApplication: vi.fn(async () => own),
      concert: vi.fn(async () => concertDetail),
      changeTicketApplicationStatus,
    });
    renderWithAccount(`/groups/g/ticket-applications/${own.id}`, "/groups/:groupId/ticket-applications/:applicationId", <TicketApplicationScreen />, api);

    fireEvent.click(await screen.findByRole("button", { name: "落選にする" }));
    expect(changeTicketApplicationStatus).not.toHaveBeenCalled();
    expect(screen.getByText("落選にするとあとから戻せず、まだ届いていない通知は止まります。")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "やめる" }));
    expect(changeTicketApplicationStatus).not.toHaveBeenCalled();
    expect(screen.queryByText("落選にするとあとから戻せず、まだ届いていない通知は止まります。")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "落選にする" }));
    fireEvent.click(screen.getByRole("button", { name: "確定" }));
    await waitFor(() => expect(changeTicketApplicationStatus).toHaveBeenCalledTimes(1));
    expect(changeTicketApplicationStatus).toHaveBeenCalledWith("g", own.id, "lost");
  });

  it("does not mention stopped notifications when no unsent reminder is scheduled", async () => {
    const own = application({
      status: "applied",
      displayStatus: "applied",
      reminders: [{ kind: "result", sendAt: "2027-01-09T20:00:00.000+09:00", status: "sent", sentToAnyDevice: true }],
    });
    const api = apiFor("user-b", {
      ticketApplication: vi.fn(async () => own),
      concert: vi.fn(async () => concertDetail),
    });
    renderWithAccount(`/groups/g/ticket-applications/${own.id}`, "/groups/:groupId/ticket-applications/:applicationId", <TicketApplicationScreen />, api);

    fireEvent.click(await screen.findByRole("button", { name: "落選にする" }));
    expect(screen.getByText("落選にするとあとから戻せません。")).toBeTruthy();
    expect(screen.queryByText(/通知は止まります。/u)).toBeNull();
  });

  it("shows API date rejection reasons with their field names", async () => {
    const api = apiFor("user-b", {
      concert: vi.fn(async () => concertDetail),
      createTicketApplication: vi.fn(async () => {
        throw new RegistrationError(422, "invalid_input", [
          { path: "paymentDeadline", code: "past" },
          { path: "pickupStartsAt", code: "after_concert" },
          { path: "pickupStartsAt", code: "before_result" },
        ]);
      }),
    });
    renderWithAccount(`/groups/g/ticket-applications/new?concertId=${concert.id}`, "/groups/:groupId/ticket-applications/new", <NewTicketApplicationScreen />, api);
    await moveTicketFormToReview();
    fireEvent.click(await screen.findByRole("button", { name: "保存" }));
    expect(await screen.findByText(/入金期限は、今の時刻より後の日時を入れてください。/u)).toBeTruthy();
    expect(screen.getByText(/受取開始日時は、公演日までの日時を入れてください。/u)).toBeTruthy();
    expect(screen.getByText(/受取開始日時は、結果発表日時と同じか後の日時を入れてください。/u)).toBeTruthy();
  });

  it("shows date errors before saving and keeps the form on the date step", async () => {
    const create = vi.fn(async () => application());
    const api = apiFor("user-b", {
      concert: vi.fn(async () => concertDetailOn(japanDateInDays(20))),
      createTicketApplication: create,
    });
    renderWithAccount(`/groups/g/ticket-applications/new?concertId=${concert.id}`, "/groups/:groupId/ticket-applications/new", <NewTicketApplicationScreen />, api);
    fireEvent.click(await screen.findByRole("button", { name: "次へ" }));

    fireEvent.change(await screen.findByLabelText("入金期限"), { target: { value: japanInputValue(isoInDays(-1)) } });
    expect(await screen.findByText("入金期限は、今の時刻より後の日時を入れてください。")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    expect(screen.getByRole("heading", { name: "日付" })).toBeTruthy();

    fireEvent.change(screen.getByLabelText("入金期限"), { target: { value: japanInputValue(isoInDays(2)) } });
    fireEvent.change(screen.getByLabelText("結果発表日時"), { target: { value: japanInputValue(isoInDays(3)) } });
    expect(await screen.findByText("入金期限は、結果発表日時と同じか後の日時を入れてください。")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("受取開始日時"), { target: { value: japanInputValue(isoInDays(21)) } });
    expect(await screen.findByText("受取開始日時は、公演日までの日時を入れてください。")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("入金期限"), { target: { value: japanInputValue(isoInDays(4)) } });
    fireEvent.change(screen.getByLabelText("受取開始日時"), { target: { value: japanInputValue(isoInDays(10)) } });
    await waitFor(() => expect(screen.queryByText(/公演日までの日時を入れてください。/u)).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    expect(await screen.findByRole("heading", { name: "確認" })).toBeTruthy();
    expect(create).not.toHaveBeenCalled();
  });

  it("keeps an unchanged expired deadline editable when only the seat changes", async () => {
    const expired = application({
      resultAnnouncedAt: null,
      paymentDeadline: new Date(Date.parse(isoInDaysAtMinute(-1)) + 30_123).toISOString(),
      pickupStartsAt: null,
    });
    const update = vi.fn<Api["updateTicketApplication"]>(async () => expired);
    const api = apiFor("user-b", {
      ticketApplication: vi.fn(async () => expired),
      concert: vi.fn(async () => concertDetailOn(japanDateInDays(20))),
      updateTicketApplication: update,
    });
    renderWithAccount(`/groups/g/ticket-applications/${expired.id}?edit=1`, "/groups/:groupId/ticket-applications/:applicationId", <TicketApplicationScreen />, api);
    expect(within(await screen.findByRole("region", { name: "申込の内容" })).getByText("期限切れ")).toBeTruthy();
    fireEvent.change(await screen.findByLabelText("座席・整理番号"), { target: { value: "Aブロック 12番" } });
    await moveTicketFormToReview();
    expect(screen.queryByText(/今の時刻より後の日時を入れてください。/u)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(update).toHaveBeenCalled());
    const patch = update.mock.calls[0]?.[2];
    if (patch === undefined) throw new Error("ticket application patch is missing");
    expect(patch.paymentDeadline).toBe(expired.paymentDeadline);
    expect(patch.seatOrEntryNumber).toBe("Aブロック 12番");
  });

  it("moves through three steps while keeping the ticket preview in sync", async () => {
    const api = apiFor("user-b", {
      concert: vi.fn(async () => concertDetailOn(japanDateInDays(20))),
      createTicketApplication: vi.fn(async () => application()),
    });
    renderWithAccount(`/groups/g/ticket-applications/new?concertId=${concert.id}`, "/groups/:groupId/ticket-applications/new", <NewTicketApplicationScreen />, api);
    fireEvent.change(await screen.findByLabelText("受付名"), { target: { value: "FC先行" } });
    fireEvent.change(screen.getByLabelText("座席・整理番号"), { target: { value: "Aブロック 12番" } });
    expect(within(screen.getByRole("region", { name: "申込の内容" })).getByText("FC先行")).toBeTruthy();
    expect(screen.queryByLabelText("入金期限")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "日付" }));
    const deadlineInput = japanInputValue(isoInDays(9));
    fireEvent.change(await screen.findByLabelText("入金期限"), { target: { value: deadlineInput } });
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "確認" }));
    expect(await screen.findByText(formatJapanDateTime(japanInputToIso(deadlineInput) ?? ""))).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "確認" })).queryByLabelText("座席・整理番号")).toBeNull();
  });

  it("shows full review values before saving", async () => {
    const longSaleName = "長い受付名".repeat(13).slice(0, 100);
    const longSeat = "長い座席番号".repeat(29).slice(0, 200);
    const api = apiFor("user-b", {
      concert: vi.fn(async () => concertDetailOn(japanDateInDays(20))),
      createTicketApplication: vi.fn(async () => application()),
    });
    renderWithAccount(`/groups/g/ticket-applications/new?concertId=${concert.id}`, "/groups/:groupId/ticket-applications/new", <NewTicketApplicationScreen />, api);

    fireEvent.change(await screen.findByLabelText("受付名"), { target: { value: longSaleName } });
    fireEvent.change(screen.getByLabelText("枚数"), { target: { value: "01" } });
    fireEvent.change(screen.getByLabelText("座席・整理番号"), { target: { value: longSeat } });
    fireEvent.click(screen.getByRole("radio", { name: "スマチケ" }));
    fireEvent.click(screen.getByRole("radio", { name: "当選" }));
    expect(screen.getByRole("radio", { name: "スマチケ" }).className).toContain("bg-border");
    expect(screen.getByRole("radio", { name: "スマチケ" }).className).not.toContain("bg-accent");
    expect(screen.getByRole("radio", { name: "当選" }).className).toContain("bg-border");
    expect(screen.getByRole("radio", { name: "当選" }).className).not.toContain("bg-accent");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    fireEvent.change(await screen.findByLabelText("入金期限"), { target: { value: japanInputValue(isoInDays(1 / 24)) } });
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    expect(within(screen.getByRole("region", { name: "申込の内容" })).getByText("当選")).toBeTruthy();

    const review = screen.getByRole("region", { name: "確認" });
    expect(review.textContent).toContain(longSaleName);
    expect(within(review).getByText("枚数").parentElement?.textContent).toBe("枚数1");
    expect(review.textContent).toContain("スマチケ");
    expect(review.textContent).toContain("当選");
    expect(within(review).getByText("座席・整理番号").parentElement?.textContent).toBe(`座席・整理番号${longSeat}`);
    expect(within(review).queryByLabelText("座席・整理番号")).toBeNull();
    expect(screen.queryByLabelText("座席・整理番号")).toBeNull();
    const reviewList = review.querySelector("dl");
    expect(reviewList).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(api.createTicketApplication).toHaveBeenCalledTimes(1));
    expect(api.createTicketApplication).toHaveBeenCalledWith("g", expect.objectContaining({ seatOrEntryNumber: longSeat }));
  });

  it("shows the expired state when the review renders after the payment deadline passes", async () => {
    const api = apiFor("user-b", {
      concert: vi.fn(async () => concertDetailOn(japanDateInDays(20))),
    });
    const path = `/groups/g/ticket-applications/new?concertId=${concert.id}`;
    const view = renderWithAccount(path, "/groups/:groupId/ticket-applications/new", <NewTicketApplicationScreen />, api);

    fireEvent.click(await screen.findByRole("radio", { name: "当選" }));
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    fireEvent.change(await screen.findByLabelText("入金期限"), { target: { value: japanInputValue(isoInDays(1 / 24)) } });
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    expect(within(screen.getByRole("region", { name: "確認" })).getByText("状態").parentElement?.textContent).toBe("状態当選");

    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 2 * 60 * 60_000);
    view.rerender(
      <AccountProvider store={view.store} api={api}>
        <SessionProvider store={view.store}>
          <MemoryRouter initialEntries={[path]}>
            <Routes><Route path="/groups/:groupId/ticket-applications/new" element={<NewTicketApplicationScreen />} /></Routes>
          </MemoryRouter>
        </SessionProvider>
      </AccountProvider>,
    );
    expect(within(screen.getByRole("region", { name: "確認" })).getByText("状態").parentElement?.textContent).toBe("状態期限切れ");
  });

  it("warns before leaving a dirty application form", async () => {
    const api = apiFor("user-b", {
      concert: vi.fn(async () => concertDetail),
    });
    const store = createSessionStore();
    const router = createMemoryRouter(appRoutes, { initialEntries: [`/groups/g/ticket-applications/new?concertId=${concert.id}`] });
    render(<AccountProvider store={store} api={api}><SessionProvider store={store}><RouterProvider router={router} /></SessionProvider></AccountProvider>);

    fireEvent.change(await screen.findByLabelText("受付名"), { target: { value: "FC先行" } });
    fireEvent.click(screen.getByRole("link", { name: "ホーム" }));
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
    expect(screen.getByText("保存していない変更は消えます")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "この画面に残る" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(router.state.location.pathname).toBe("/groups/g/ticket-applications/new");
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
    const failedView = renderWithAccount(`/groups/g/ticket-applications/${ready.id}`, "/groups/:groupId/ticket-applications/:applicationId", <TicketApplicationScreen />, api);
    expect(await screen.findByText("受取できます。")).toBeTruthy();
    expect(screen.getByText("送信なし。")).toBeTruthy();
    failedView.unmount();

    const delivered = application({
      status: "paid", displayStatus: "paid", pickupAvailable: true,
      reminders: [{ kind: "pickup", sendAt: "2027-01-16T10:00:00.000+09:00", status: "sent", sentToAnyDevice: true }],
    });
    const deliveredApi = apiFor("user-b", {
      ticketApplication: vi.fn(async () => delivered),
      concert: vi.fn(async () => concertDetail),
    });
    renderWithAccount(`/groups/g/ticket-applications/${ready.id}`, "/groups/:groupId/ticket-applications/:applicationId", <TicketApplicationScreen />, deliveredApi);
    expect(await screen.findByText("通知が届きました。")).toBeTruthy();
  });

  it("says a payment reminder was not sent when no device received it", async () => {
    const own = application({
      reminders: [
        { kind: "payment:eve", sendAt: "2027-01-09T20:00:00.000+09:00", status: "sent", sentToAnyDevice: false },
        { kind: "payment:3h", sendAt: "2027-01-10T18:00:00.000+09:00", status: "scheduled", sentToAnyDevice: false },
      ],
    });
    const api = apiFor("user-b", {
      ticketApplication: vi.fn(async () => own),
      concert: vi.fn(async () => concertDetail),
    });
    renderWithAccount(`/groups/g/ticket-applications/${own.id}`, "/groups/:groupId/ticket-applications/:applicationId", <TicketApplicationScreen />, api);
    expect(await screen.findByText("前日20:00は送信なし、3時間前は通知します。")).toBeTruthy();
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

  it("offers the device registration next to a scheduled result reminder when there is no device", async () => {
    const own = application({
      status: "applied",
      reminders: [{ kind: "result", sendAt: "2027-01-09T20:00:00.000+09:00", status: "scheduled", sentToAnyDevice: false }],
    });
    const api = apiFor("user-b", {
      ticketApplication: vi.fn(async () => own),
      concert: vi.fn(async () => concertDetail),
      pushSubscriptions: vi.fn(async () => []),
    });
    renderWithAccount(`/groups/g/ticket-applications/${own.id}`, "/groups/:groupId/ticket-applications/:applicationId", <TicketApplicationScreen />, api);
    const link = await screen.findByRole("link", { name: "通知先を登録すると届きます" });
    expect(link.getAttribute("href")).toBe("/groups/g/push");
  });

  it("H10 lets another member read the application without edit controls or reminder results", async () => {
    const foreign = application();
    const api = apiFor("user-a", {
      ticketApplication: vi.fn(async () => foreign),
      concert: vi.fn(async () => concertDetail),
    });
    renderWithAccount(`/groups/g/ticket-applications/${foreign.id}`, "/groups/:groupId/ticket-applications/:applicationId", <TicketApplicationScreen />, api);
    expect(await screen.findByText("FC先行")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "編集" })).toBeNull();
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

  it("shows the nearest concert as full-width art, future own deadlines in order, and accent only on the nearest row", async () => {
    const first = application({ paymentDeadline: "2027-01-10T21:00:00.000+09:00" });
    const second = application({
      id: "01936a5c-7c00-7000-8000-000000000202", status: "applied", resultAnnouncedAt: "2027-01-15T12:00:00.000+09:00",
      paymentDeadline: null, concertTitle: "OSAKA LIVE", saleName: "一般", displayStatus: "applied",
    });
    const past = application({
      id: "01936a5c-7c00-7000-8000-000000000203", paymentDeadline: "2026-01-01T21:00:00.000+09:00", concertDate: "2026-12-31",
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
      myAttendances: vi.fn(async () => [attendance()]),
    });
    renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, api);
    expect(await screen.findByRole("heading", { name: "いつもの5人" })).toBeTruthy();

    const nextConcert = await screen.findByRole("link", { name: `次の公演 ${concert.title}` });
    expect(nextConcert.querySelector('[data-slot="concert-art"][data-shape="banner"]')).not.toBeNull();
    expect(within(nextConcert).getByText("NEXT LIVE")).toBeTruthy();
    expect(within(nextConcert).getByText(concert.title)).toBeTruthy();
    expect(within(nextConcert).getByText("あと17日")).toBeTruthy();
    expect(within(nextConcert).getByText("月")).toBeTruthy();
    expect(within(nextConcert).getByText("Zepp Haneda")).toBeTruthy();
    expect(within(nextConcert).getByText("開場 17:30・開演 18:30")).toBeTruthy();
    const addApplication = screen.getByRole("link", { name: "＋この公演の申込を追加" });
    expect(addApplication.getAttribute("href")).toBe(`/groups/g/ticket-applications/new?concertId=${encodeURIComponent(concert.id)}`);
    expect((nextConcert.compareDocumentPosition(addApplication) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true);
    expect(screen.queryByRole("link", { name: "＋ 申込を追加" })).toBeNull();

    const actionRegion = screen.getByRole("region", { name: "次にすること" });
    const actionLinks = within(actionRegion).getAllByRole("link");
    expect(actionLinks).toHaveLength(2);
    expect(within(actionLinks[0]).getByText("入金期限")).toBeTruthy();
    expect(within(actionLinks[0]).getByText("NIGHTFALL TOUR 2027 東京公演")).toBeTruthy();
    expect(within(actionLinks[0]).getByText("FC先行・当選")).toBeTruthy();
    expect(within(actionLinks[0]).getByText("あと9日")).toBeTruthy();
    expect(actionLinks[0].querySelector("time")?.className).toContain("text-accent-ink");
    expect(within(actionLinks[1]).getByText("結果発表")).toBeTruthy();
    expect(within(actionLinks[1]).getByText("OSAKA LIVE")).toBeTruthy();
    expect(within(actionLinks[1]).getByText("一般・申込済み")).toBeTruthy();
    expect(within(actionLinks[1]).queryByText(/あと\d+日/u)).toBeNull();
    expect(actionLinks[1].querySelector("time")?.className).not.toContain("text-accent-ink");
    expect(screen.queryByText("1/1 21:00")).toBeNull();

    const pastCard = screen.getByText("HAZE ワンマン").closest("[data-past-concert-card]");
    expect(pastCard?.querySelector('[data-slot="concert-art"]')?.getAttribute("data-artwork")).toBe(concertArtworkForColor("#1565C0", "card"));
    vi.useRealTimers();
  });

  it("keeps overdue own rows on home until the concert day ends and hides them the next day", async () => {
    const visible = application({
      id: "overdue-visible",
      status: "applied",
      displayStatus: "applied",
      saleName: "公演日まで残る受付",
      resultAnnouncedAt: new Date(Date.now() - 60_000).toISOString(),
      concertDate: japanDateInDays(0),
    });
    const hidden = application({
      id: "overdue-hidden",
      status: "applied",
      displayStatus: "applied",
      saleName: "公演日の翌日に消える受付",
      resultAnnouncedAt: new Date(Date.now() - 60_000).toISOString(),
      concertDate: japanDateInDays(-1),
    });
    const future = application({
      id: "future-after-overdue",
      status: "applied",
      displayStatus: "applied",
      saleName: "これからの受付",
      resultAnnouncedAt: new Date(Date.now() + 2 * 60 * 60_000).toISOString(),
      concertDate: japanDateInDays(1),
    });
    const pickup = application({
      id: "pickup-open",
      status: "paid",
      displayStatus: "paid",
      saleName: "受取できる受付",
      pickupStartsAt: new Date(Date.now() - 60_000).toISOString(),
      concertDate: japanDateInDays(0),
    });
    const ticketApplications = vi.fn(async () => [visible, hidden, future, pickup]);
    const api = apiFor("user-b", {
      group: vi.fn(async () => ({ id: "g", name: "いつもの5人", kind: "shared" as const, status: "active" as const, isOwner: false })),
      members: vi.fn(async () => []),
      concerts: vi.fn(async () => [concertListItem]),
      ticketApplications,
    });
    renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, api);

    const actionRegion = await screen.findByRole("region", { name: "次にすること" });
    const actionLinks = within(actionRegion).getAllByRole("link");
    expect(actionLinks).toHaveLength(3);
    expect(within(actionLinks[0]).getByText("公演日まで残る受付・申込済み")).toBeTruthy();
    expect(within(actionLinks[0]).getByText("過ぎました")).toBeTruthy();
    expect(actionLinks[0].querySelector("time")?.className).not.toContain("text-accent-ink");
    expect(within(actionLinks[1]).getByText("受取できる受付・入金済み")).toBeTruthy();
    expect(within(actionLinks[1]).getByText("受け取れます")).toBeTruthy();
    expect(within(actionLinks[2]).getByText("これからの受付・申込済み")).toBeTruthy();
    expect(actionLinks[2].querySelector("time")?.className).toContain("text-accent-ink");
    expect(within(actionRegion).queryByText(/公演日の翌日に消える受付/u)).toBeNull();
    expect(ticketApplications).toHaveBeenCalledExactlyOnceWith("g");
  });

  it("shows only the nearest two future companion applications and keeps own applications out of the companion section", async () => {
    const now = Date.now();
    const own = application({
      id: "own-application",
      applicantUserId: "user-b",
      applicantDisplayName: "Ben",
      saleName: "自分の受付",
      concertTitle: "自分の公演",
      status: "applied",
      displayStatus: "applied",
      resultAnnouncedAt: new Date(now + 60 * 60_000).toISOString(),
    });
    const nearest = application({
      id: "companion-nearest",
      applicantUserId: "user-a",
      applicantDisplayName: "Aya",
      saleName: "いちばん近い受付",
      concertTitle: "いちばん近い公演",
      status: "applied",
      displayStatus: "applied",
      resultAnnouncedAt: new Date(now + 2 * 60 * 60_000).toISOString(),
    });
    const second = application({
      id: "companion-second",
      applicantUserId: "user-c",
      applicantDisplayName: "Chi",
      saleName: "2件目の受付",
      concertTitle: "2件目の公演",
      status: "applied",
      displayStatus: "applied",
      resultAnnouncedAt: new Date(now + 3 * 60 * 60_000).toISOString(),
    });
    const farthest = application({
      id: "companion-farthest",
      applicantUserId: "user-d",
      applicantDisplayName: "Dai",
      saleName: "3件目の受付",
      concertTitle: "3件目の公演",
      status: "applied",
      displayStatus: "applied",
      resultAnnouncedAt: new Date(now + 4 * 60 * 60_000).toISOString(),
    });
    const overdueCompanion = application({
      id: "companion-overdue",
      applicantUserId: "user-e",
      applicantDisplayName: "Eri",
      saleName: "期限を過ぎた仲間の受付",
      concertTitle: "期限を過ぎた仲間の公演",
      status: "applied",
      displayStatus: "applied",
      resultAnnouncedAt: new Date(now - 60_000).toISOString(),
    });
    const api = apiFor("user-b", {
      group: vi.fn(async () => ({ id: "g", name: "いつもの5人", kind: "shared" as const, status: "active" as const, isOwner: false })),
      members: vi.fn(async () => []),
      concerts: vi.fn(async () => [concertListItem]),
      ticketApplications: vi.fn(async () => [own, farthest, second, overdueCompanion, nearest]),
    });
    renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, api);

    const companionRegion = await screen.findByRole("region", { name: "仲間の申込" });
    const companionLinks = within(companionRegion).getAllByRole("link");
    expect(companionLinks).toHaveLength(2);
    expect(within(companionLinks[0]).getByText("いちばん近い受付・申込済み・Aya")).toBeTruthy();
    expect(within(companionLinks[1]).getByText("2件目の受付・申込済み・Chi")).toBeTruthy();
    expect(within(companionRegion).queryByText(/3件目の受付/u)).toBeNull();
    expect(within(companionRegion).queryByText(/自分の受付/u)).toBeNull();
    expect(within(companionRegion).queryByText(/期限を過ぎた仲間の受付/u)).toBeNull();
    expect(within(companionRegion).queryByText(/あと\d+日/u)).toBeNull();
    expect(companionLinks[0].querySelector("time")?.className).not.toContain("text-accent-ink");

    const actionRegion = screen.getByRole("region", { name: "次にすること" });
    expect(within(actionRegion).getByText(/自分の受付/u)).toBeTruthy();
    expect(within(actionRegion).queryByText(/いちばん近い受付/u)).toBeNull();
  });

  it("hides the companion section when no companion application has a future deadline", async () => {
    const own = application({
      id: "own-only",
      applicantUserId: "user-b",
      status: "applied",
      displayStatus: "applied",
      resultAnnouncedAt: new Date(Date.now() + 60 * 60_000).toISOString(),
    });
    const api = apiFor("user-b", {
      group: vi.fn(async () => ({ id: "g", name: "いつもの5人", kind: "shared" as const, status: "active" as const, isOwner: false })),
      members: vi.fn(async () => []),
      concerts: vi.fn(async () => [concertListItem]),
      ticketApplications: vi.fn(async () => [own]),
    });
    renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, api);

    expect(await screen.findByRole("region", { name: "次にすること" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "仲間の申込" })).toBeNull();
  });

  it("shows the cached home immediately on return and replaces it after the background reload", async () => {
    let groupReads = 0;
    let holdGroupReads = false;
    let finishSecondRead: (group: { id: string; name: string; kind: "shared"; status: "active"; isOwner: boolean }) => void = () => undefined;
    const secondRead = new Promise<{ id: string; name: string; kind: "shared"; status: "active"; isOwner: boolean }>((resolve) => { finishSecondRead = resolve; });
    const group = vi.fn(async () => {
      groupReads += 1;
      if (!holdGroupReads) return { id: "g", name: "いつもの5人", kind: "shared" as const, status: "active" as const, isOwner: false };
      return secondRead;
    });
    const api = apiFor("user-b", {
      group,
      members: vi.fn(async () => []),
      concerts: vi.fn(async () => []),
      concertDrafts: vi.fn(async () => []),
      ticketApplications: vi.fn(async () => []),
    });
    const store = createSessionStore();
    const router = createMemoryRouter(appRoutes, { initialEntries: ["/groups/g"] });
    render(<AccountProvider store={store} api={api}><SessionProvider store={store}><RouterProvider router={router} /></SessionProvider></AccountProvider>);

    expect(await screen.findByText("公演はまだありません。")).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: "公演" }));
    expect(await screen.findByRole("heading", { name: "公演", level: 1 })).toBeTruthy();
    const readsBeforeReturn = groupReads;
    holdGroupReads = true;
    fireEvent.click(screen.getByRole("link", { name: "ホーム" }));

    expect(screen.getByText("公演はまだありません。")).toBeTruthy();
    expect(screen.queryByText("読み込んでいます。")).toBeNull();
    await waitFor(() => expect(groupReads).toBeGreaterThan(readsBeforeReturn));
    finishSecondRead({ id: "g", name: "読み直した5人", kind: "shared", status: "active", isOwner: false });
    expect(await screen.findByRole("heading", { name: "読み直した5人" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "いつもの5人" })).toBeNull();
  });

  it("does not bring back the cached home when a failure follows not_found", async () => {
    let failure: "not_found" | "network" | null = null;
    const group = vi.fn(async () => {
      if (failure === "not_found") throw new RegistrationError(404, "not_found");
      if (failure === "network") throw new Error("network down");
      return { id: "g", name: "いつもの5人", kind: "shared" as const, status: "active" as const, isOwner: false };
    });
    const api = apiFor("user-b", {
      group,
      members: vi.fn(async () => []),
      concerts: vi.fn(async () => []),
      concertDrafts: vi.fn(async () => []),
      ticketApplications: vi.fn(async () => []),
    });
    const store = createSessionStore();
    const router = createMemoryRouter(appRoutes, { initialEntries: ["/groups/g"] });
    render(<AccountProvider store={store} api={api}><SessionProvider store={store}><RouterProvider router={router} /></SessionProvider></AccountProvider>);

    expect(await screen.findByText("公演はまだありません。")).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: "公演" }));
    expect(await screen.findByRole("heading", { name: "公演", level: 1 })).toBeTruthy();
    failure = "not_found";
    fireEvent.click(screen.getByRole("link", { name: "ホーム" }));

    expect(await screen.findByText("グループが見つかりません。")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "いつもの5人" })).toBeNull();

    failure = "network";
    fireEvent.click(screen.getByRole("link", { name: "公演" }));
    expect(await screen.findByRole("heading", { name: "公演", level: 1 })).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: "ホーム" }));
    await waitFor(() => expect(store.getSnapshot()).not.toBeNull());
    const session = store.getSnapshot()!;
    const homeKey = appQueryKeys.home(session, "g");
    await waitFor(() => expect(session.queryClient.getQueryState(homeKey)?.status).toBe("error"));
    expect(screen.queryByRole("heading", { name: "いつもの5人" })).toBeNull();
  });

  it("shows only a change badge on the next concert art and keeps the link to open it", async () => {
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
    const nextConcert = await screen.findByRole("link", { name: `次の公演 ${concert.title}` });
    expect(within(nextConcert).getByText("変更あり")).toBeTruthy();
    expect(within(nextConcert).getByText("Zepp Haneda")).toBeTruthy();
    expect(within(nextConcert).getByText("開場 17:30・開演 18:30")).toBeTruthy();
    fireEvent.click(nextConcert);
    expect(await screen.findByRole("heading", { name: "NIGHTFALL TOUR 2027 東京公演", level: 1 })).toBeTruthy();
    expect(router.state.location.pathname).toBe(`/groups/g/concerts/${concert.id}`);
  });

  it("marks a concert on the same Japan date as TODAY and 本日", async () => {
    vi.setSystemTime(new Date("2027-01-18T09:00:00+09:00"));
    const api = apiFor("user-b", {
      group: vi.fn(async () => ({ id: "g", name: "いつもの5人", kind: "shared" as const, status: "active" as const, isOwner: false })),
      members: vi.fn(async () => []),
      concerts: vi.fn(async (_group: string, when: "upcoming" | "past") => when === "upcoming" ? [concertListItem] : []),
      ticketApplications: vi.fn(async () => []),
    });
    renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, api);
    const nextConcert = await screen.findByRole("link", { name: `次の公演 ${concert.title}` });
    expect(within(nextConcert).getByText("TODAY")).toBeTruthy();
    expect(within(nextConcert).getByText("本日")).toBeTruthy();
    expect(within(nextConcert).queryByText(/あと\d+日/u)).toBeNull();
    vi.useRealTimers();
  });

  it("shows one attendance prompt for the latest unattended past concert between next actions and the shelf", async () => {
    const older = { ...concertListItem, id: "past-older", title: "古い公演", date: "2026-10-01" };
    const latest = { ...concertListItem, id: "past-latest", title: "秋の公演", date: "2026-11-03" };
    const api = apiFor("user-b", {
      group: vi.fn(async () => ({ id: "g", name: "いつもの5人", kind: "shared" as const, status: "active" as const, isOwner: false })),
      members: vi.fn(async () => []),
      concerts: vi.fn(async (_group: string, when: "upcoming" | "past") => when === "past" ? [older, latest] : []),
      ticketApplications: vi.fn(async () => []),
      myAttendances: vi.fn(async () => [attendance({ concertId: older.id, title: "古い参戦" })]),
    });
    renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, api);

    const prompt = await screen.findByRole("region", { name: "秋の公演に行きましたか" });
    expect(within(prompt).getByText("11月3日")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "古い公演に行きましたか" })).toBeNull();
    const actionRegion = screen.getByRole("region", { name: "次にすること" });
    const shelf = screen.getByRole("region", { name: "行った公演" });
    expect((actionRegion.compareDocumentPosition(prompt) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true);
    expect((prompt.compareDocumentPosition(shelf) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true);
  });

  it("orders the notification row, attendance prompt, guide banner, and shelf as designed", async () => {
    const latest = { ...concertListItem, id: "past-latest", title: "秋の公演", date: "2026-11-03" };
    const guideGroup = {
      id: "g", name: "いつもの5人", kind: "shared" as const, status: "active", isOwner: false,
      joinedAt: new Date().toISOString(),
    };
    const api = apiFor("user-b", {
      group: vi.fn(async () => ({ id: "g", name: "いつもの5人", kind: "shared" as const, status: "active" as const, isOwner: false })),
      members: vi.fn(async () => []),
      groups: vi.fn(async () => [guideGroup]),
      concerts: vi.fn(async (_group: string, when: "upcoming" | "past") => when === "upcoming" ? [concertListItem] : [latest]),
      ticketApplications: vi.fn(async () => []),
      myAttendances: vi.fn(async () => []),
    });
    renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, api);

    const prompt = await screen.findByRole("region", { name: "秋の公演に行きましたか" });
    const nextConcertRegion = screen.getByRole("region", { name: "次の公演" });
    const actionRegion = screen.getByRole("region", { name: "次にすること" });
    const notification = screen.getByRole("link", { name: /通知先が未登録です/u });
    const guide = screen.getByRole("region", { name: "はじめての方へ" });
    const shelf = screen.getByRole("region", { name: "行った公演" });
    const pairs = [
      [nextConcertRegion, actionRegion],
      [actionRegion, notification],
      [notification, prompt],
      [prompt, guide],
      [guide, shelf],
    ] as const;
    for (const [before, after] of pairs) {
      expect((before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true);
    }
  });

  it("shows the upcoming empty state when only past concerts exist", async () => {
    const latest = { ...concertListItem, id: "past-latest", title: "秋の公演", date: "2026-11-03" };
    const api = apiFor("user-b", {
      group: vi.fn(async () => ({ id: "g", name: "いつもの5人", kind: "shared" as const, status: "active" as const, isOwner: false })),
      members: vi.fn(async () => []),
      concerts: vi.fn(async (_group: string, when: "upcoming" | "past") => when === "past" ? [latest] : []),
      ticketApplications: vi.fn(async () => []),
      myAttendances: vi.fn(async () => []),
    });
    renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, api);

    expect(await screen.findByText("これからの公演は、まだありません")).toBeTruthy();
    expect(screen.queryByText("公演はまだありません。")).toBeNull();
  });

  it("hides the attendance prompt when the latest past concert is attended or either reading fails", async () => {
    const latest = { ...concertListItem, id: "past-latest", title: "秋の公演", date: "2026-11-03" };
    const attended = apiFor("user-b", {
      group: vi.fn(async () => ({ id: "g", name: "いつもの5人", kind: "shared" as const, status: "active" as const, isOwner: false })),
      members: vi.fn(async () => []),
      concerts: vi.fn(async (_group: string, when: "upcoming" | "past") => when === "past" ? [latest] : []),
      ticketApplications: vi.fn(async () => []),
      myAttendances: vi.fn(async () => [attendance({ concertId: latest.id, title: "参戦済み" })]),
    });
    const first = renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, attended);
    expect(await screen.findByRole("heading", { name: "いつもの5人" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "秋の公演に行きましたか" })).toBeNull();
    first.unmount();

    const attendancesFailed = apiFor("user-b", {
      group: vi.fn(async () => ({ id: "g", name: "いつもの5人", kind: "shared" as const, status: "active" as const, isOwner: false })),
      members: vi.fn(async () => []),
      concerts: vi.fn(async (_group: string, when: "upcoming" | "past") => when === "past" ? [latest] : []),
      ticketApplications: vi.fn(async () => []),
      myAttendances: vi.fn(async () => { throw new RegistrationError(500, "internal"); }),
    });
    const second = renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, attendancesFailed);
    expect((await screen.findByRole("alert")).textContent).toContain("行った公演を読み込めませんでした");
    expect(screen.queryByRole("region", { name: "秋の公演に行きましたか" })).toBeNull();
    second.unmount();

    const pastConcertsFailed = apiFor("user-b", {
      group: vi.fn(async () => ({ id: "g", name: "いつもの5人", kind: "shared" as const, status: "active" as const, isOwner: false })),
      members: vi.fn(async () => []),
      concerts: vi.fn(async (_group: string, when: "upcoming" | "past") => {
        if (when === "past") throw new RegistrationError(500, "internal");
        return [];
      }),
      ticketApplications: vi.fn(async () => []),
      myAttendances: vi.fn(async () => []),
    });
    renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, pastConcertsFailed);
    expect(await screen.findByRole("heading", { name: "いつもの5人" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "秋の公演に行きましたか" })).toBeNull();
  });

  it("creates an attendance once on repeated presses and opens its record screen", async () => {
    const latest = { ...concertListItem, id: "past-latest", title: "秋の公演", date: "2026-11-03" };
    const created = {
      id: "created-attendance", userId: "user-b", groupId: "g", concertId: latest.id, createdAt: "2026-11-03T22:00:00.000+09:00",
    };
    const createRequest = Promise.withResolvers<typeof created>();
    const createAttendance = vi.fn(async (_groupId: string, _concertId: string, _input: { id: string }) => createRequest.promise);
    const api = apiFor("user-b", {
      group: vi.fn(async () => ({ id: "g", name: "いつもの5人", kind: "shared" as const, status: "active" as const, isOwner: false })),
      members: vi.fn(async () => []),
      concerts: vi.fn(async (_group: string, when: "upcoming" | "past") => when === "past" ? [latest] : []),
      concert: vi.fn(async () => ({ ...concertDetail, id: latest.id, title: latest.title, date: latest.date })),
      ticketApplications: vi.fn(async () => []),
      myAttendances: vi.fn(async () => []),
      myAttendance: vi.fn(async () => ({
        ...attendance({ attendanceId: created.id, concertId: latest.id, groupId: "g", title: latest.title, date: latest.date }),
        artistNames: ["Nightfall"], setlist: null, record: null, snapshot: false as const,
      })),
      companionNames: vi.fn(async () => []),
      createAttendance,
    });
    const store = createSessionStore();
    const router = createMemoryRouter(appRoutes, { initialEntries: ["/groups/g"] });
    render(<AccountProvider store={store} api={api}><SessionProvider store={store}><RouterProvider router={router} /></SessionProvider></AccountProvider>);

    const button = await screen.findByRole("button", { name: "行った" });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(createAttendance).toHaveBeenCalledTimes(1);
    expect(createAttendance).toHaveBeenCalledWith("g", latest.id, { id: expect.any(String) });
    expect((screen.getByRole("button", { name: "参戦を作っています" }) as HTMLButtonElement).disabled).toBe(true);

    await act(async () => { createRequest.resolve(created); });
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/g/attendances/created-attendance/record"));
  });

  it("shows a creation failure without navigating and reuses the request id on retry", async () => {
    const latest = { ...concertListItem, id: "past-latest", title: "秋の公演", date: "2026-11-03" };
    const created = {
      id: "created-attendance", userId: "user-b", groupId: "g", concertId: latest.id, createdAt: "2026-11-03T22:00:00.000+09:00",
    };
    let failing = true;
    const createAttendance = vi.fn(async (_groupId: string, _concertId: string, _input: { id: string }) => {
      if (failing) throw new RegistrationError(500, "internal");
      return created;
    });
    const api = apiFor("user-b", {
      group: vi.fn(async () => ({ id: "g", name: "いつもの5人", kind: "shared" as const, status: "active" as const, isOwner: false })),
      members: vi.fn(async () => []),
      concerts: vi.fn(async (_group: string, when: "upcoming" | "past") => when === "past" ? [latest] : []),
      concert: vi.fn(async () => ({ ...concertDetail, id: latest.id, title: latest.title, date: latest.date })),
      ticketApplications: vi.fn(async () => []),
      myAttendances: vi.fn(async () => []),
      myAttendance: vi.fn(async () => ({
        ...attendance({ attendanceId: created.id, concertId: latest.id, groupId: "g", title: latest.title, date: latest.date }),
        artistNames: ["Nightfall"], setlist: null, record: null, snapshot: false as const,
      })),
      companionNames: vi.fn(async () => []),
      createAttendance,
    });
    const store = createSessionStore();
    const router = createMemoryRouter(appRoutes, { initialEntries: ["/groups/g"] });
    render(<AccountProvider store={store} api={api}><SessionProvider store={store}><RouterProvider router={router} /></SessionProvider></AccountProvider>);

    fireEvent.click(await screen.findByRole("button", { name: "行った" }));
    expect((await screen.findByRole("alert")).textContent).toContain("処理できませんでした。時間をおいて、もう一度お試しください。");
    expect(router.state.location.pathname).toBe("/groups/g");
    expect(createAttendance).toHaveBeenCalledTimes(1);
    const firstInput = createAttendance.mock.calls[0]?.[2];
    if (firstInput === undefined) throw new Error("attendance creation input is missing");

    failing = false;
    fireEvent.click(screen.getByRole("button", { name: "行った" }));
    await waitFor(() => expect(createAttendance).toHaveBeenCalledTimes(2));
    expect(createAttendance.mock.calls[1]?.[2]).toEqual(firstInput);
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/g/attendances/created-attendance/record"));
  });

  it("shows the designed empty home without empty sections", async () => {
    const api = apiFor("user-b", {
      group: vi.fn(async () => ({ id: "g", name: "空のグループ", kind: "shared" as const, status: "active" as const, isOwner: false })),
      members: vi.fn(async () => [{ userId: "user-b", displayName: "Ben", joinedAt: "2027-01-01T00:00:00.000+09:00", isOwner: false }]),
      concerts: vi.fn(async () => []),
      ticketApplications: vi.fn(async () => []),
    });
    renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, api);
    expect(await screen.findByText("公演はまだありません。")).toBeTruthy();
    expect(screen.getByText("最初の公演を追加します。")).toBeTruthy();
    expect(screen.getByRole("link", { name: "公演を追加" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "仲間を招待する" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "次にすること" })).toBeNull();
    expect(screen.queryByRole("region", { name: "行った公演" })).toBeNull();
    expect(screen.queryByRole("link", { name: /設定する/u })).toBeNull();
    expect(screen.queryByText("これからの公演は、まだありません")).toBeNull();
    const navigation = screen.getByRole("navigation", { name: "グループのナビゲーション" });
    const tabContainer = navigation.parentElement;
    if (tabContainer === null) throw new Error("bottom tab container is missing");
    expect(within(tabContainer).getAllByRole("link")).toHaveLength(3);
    const homeTab = within(navigation).getByRole("link", { name: /ホーム/u });
    expect(homeTab.getAttribute("aria-current")).toBe("page");
    expect(homeTab.className).toContain("text-accent-ink");
    expect(within(navigation).getByRole("link", { name: /公演/u }).className).toContain("text-muted-foreground");
    expect(within(navigation).getByRole("link", { name: /自分/u }).className).toContain("text-muted-foreground");
  });

  it("links the member count ring to the members and invites screen with member colors", async () => {
    const firstId = "018f0c1a-0000-7000-8000-000000000001";
    const secondId = "018f0c1a-0000-7000-8000-000000000002";
    const members = [
      { userId: firstId, displayName: "Aya", joinedAt: "2027-01-01T00:00:00.000+09:00", isOwner: true },
      { userId: secondId, displayName: "Ben", joinedAt: "2027-01-01T00:00:00.000+09:00", isOwner: false },
    ];
    const api = apiFor("user-b", {
      group: vi.fn(async () => ({ id: "g", name: "いつもの5人", kind: "shared" as const, status: "active" as const, isOwner: true })),
      members: vi.fn(async () => members),
      concerts: vi.fn(async () => []),
      ticketApplications: vi.fn(async () => []),
    });
    renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, api);
    const link = await screen.findByRole("link", { name: "メンバーと招待（2人）" });
    expect(link.getAttribute("href")).toBe("/groups/g/members");
    const probe = document.createElement("div");
    probe.style.background = memberRingGradient([firstId, secondId]);
    expect(link.querySelector<HTMLElement>("span[style*='conic-gradient']")?.style.background).toBe(probe.style.background);
  });

  it("uses member colors in the members and invites initial avatars", async () => {
    const firstId = "018f0c1a-0000-7000-8000-000000000001";
    const secondId = "018f0c1a-0000-7000-8000-000000000002";
    const members = [
      { userId: firstId, displayName: "Aya", joinedAt: "2027-01-01T00:00:00.000+09:00", isOwner: true },
      { userId: secondId, displayName: "Ben", joinedAt: "2027-01-01T00:00:00.000+09:00", isOwner: false },
    ];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(input instanceof Request ? input.url : String(input)).pathname;
      if (path === "/api/groups/g") return Response.json({ id: "g", name: "いつもの5人", kind: "shared", status: "active", isOwner: false });
      if (path === "/api/groups/g/members") return Response.json(members);
      return Response.json({ code: "not_found" }, { status: 404 });
    }));
    const store = createSessionStore();
    const api = apiFor("user-b", {});
    const router = createMemoryRouter(appRoutes, { initialEntries: ["/groups/g/members"] });
    const view = render(<AccountProvider store={store} api={api}><SessionProvider store={store}><RouterProvider router={router} /></SessionProvider></AccountProvider>);
    expect(await screen.findByRole("heading", { name: "メンバーと招待" })).toBeTruthy();
    const avatars = Array.from(view.container.querySelectorAll<HTMLElement>("[data-slot=initial-avatar]"));
    expect(avatars.map((avatar) => avatar.textContent)).toEqual(["A", "B"]);
    expect(avatars.map((avatar) => avatar.style.getPropertyValue("--avatar-color"))).toEqual([memberColor(firstId), memberColor(secondId)]);
    expect(screen.queryByText("管理")).toBeNull();
    expect(screen.queryByText("参加人数の上限")).toBeNull();
  });

  it("nextTicketActions keeps overdue rows until the concert day ends only for the home caller", () => {
    const now = Date.now();
    const overdue = application({
      id: "overdue-result",
      status: "applied",
      displayStatus: "applied",
      resultAnnouncedAt: new Date(now - 60_000).toISOString(),
      concertDate: japanDateInDays(0),
    });
    expect(nextTicketActions([overdue], now)).toEqual([]);
    expect(nextTicketActions([overdue], now, { keepOverdueUntilConcertEnd: true }).map((action) => action.application.id)).toEqual(["overdue-result"]);

    const todayJapan = japanDateInDays(0);
    const concertEnd = japanMidnightTimestamp(todayJapan);
    const ended = application({
      ...overdue,
      id: "overdue-ended",
      resultAnnouncedAt: new Date(concertEnd - 60_000).toISOString(),
      concertDate: japanDateAddDays(todayJapan, -1),
    });
    expect(nextTicketActions([ended], concertEnd, { keepOverdueUntilConcertEnd: true })).toEqual([]);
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
  const pastConcert = {
    ...concertListItem,
    id: "01936a5c-7c00-7000-8000-000000000102",
    title: "HAZE ワンマン",
    date: "2026-11-19",
    artists: [
      { id: "artist-blue", name: "HAZE", color: "#1565C0", position: 1 },
      { id: "artist-orange", name: "ORANGE", color: "#E65100", position: 2 },
    ],
  };

  function renderHomeWithAttendances(attendances: MyAttendanceListItem[]) {
    const myAttendances = vi.fn(async () => attendances);
    const api = apiFor("user-b", {
      group: vi.fn(async () => ({ id: "g", name: "いつもの5人", kind: "shared" as const, status: "active" as const, isOwner: false })),
      members: vi.fn(async () => []),
      concerts: vi.fn(async (_group: string, when: "upcoming" | "past") => when === "past" ? [
        pastConcert,
        { ...concertListItem, id: "not-attended", title: "行っていない公演", date: "2026-10-01" },
      ] : []),
      ticketApplications: vi.fn(async () => []),
      myAttendances,
    });
    renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, api);
    return { myAttendances };
  }

  it("AW-12 shows only the member's attendances in this group, newest first", async () => {
    const older = attendance({ attendanceId: "attendance-old", title: "古い参戦", date: "2026-10-02", concertId: pastConcert.id });
    const newer = attendance({ attendanceId: "attendance-new", title: "新しい参戦", date: "2026-12-03", concertId: pastConcert.id });
    const { myAttendances } = renderHomeWithAttendances([older, newer]);
    expect(await screen.findByText("新しい参戦")).toBeTruthy();
    const shelf = screen.getByRole("region", { name: "行った公演" });
    expect(myAttendances).toHaveBeenCalledExactlyOnceWith({ when: "past", groupId: "g" });
    expect(within(shelf).getByText("古い参戦")).toBeTruthy();
    expect(within(shelf).queryByText("行っていない公演")).toBeNull();
    const newest = within(shelf).getByText("新しい参戦");
    const oldest = within(shelf).getByText("古い参戦");
    expect((newest.compareDocumentPosition(oldest) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true);
  });

  it("AW-13 picks the shelf artwork from the API artist color even when the concert is missing from the past list, and falls back for null", async () => {
    vi.setSystemTime(new Date("2027-01-01T00:00:00+09:00"));
    renderHomeWithAttendances([
      attendance({ attendanceId: "attendance-colored", title: "色つきの公演", concertId: "concert-not-in-past-list", artistColor: "#E65100" }),
      attendance({ attendanceId: "attendance-missing", title: "色不明の公演", concertId: "missing-concert", artistColor: null }),
    ]);
    const artwork = async (title: string) => (await screen.findByText(title)).closest('[data-slot="concert-art"]')?.getAttribute("data-artwork");
    expect(await artwork("色つきの公演")).toBe(concertArtworkForColor("#E65100", "card"));
    expect(await artwork("色不明の公演")).toBe(concertArtworkForColor(defaultConcertColor, "card"));
    const fadeLayer = screen.getByText("色つきの公演").closest('[data-slot="concert-art"]')?.querySelector('[data-slot="concert-art-fade"]');
    expect((fadeLayer as HTMLElement | null)?.style.opacity).toBe(String(pastConcertFade("2026-11-19")));
    vi.useRealTimers();
  });

  it("AW-14 marks attendances without a record and links them to the record form", async () => {
    renderHomeWithAttendances([
      attendance({ attendanceId: "attendance-no-record", title: "記録なしの公演", concertId: pastConcert.id, hasRecord: false }),
      attendance({ attendanceId: "attendance-recorded", title: "記録ありの公演", date: "2026-10-02", concertId: pastConcert.id, hasRecord: true }),
    ]);
    expect(await screen.findByText("記録なしの公演")).toBeTruthy();
    const shelf = screen.getByRole("region", { name: "行った公演" });
    const noRecord = within(shelf).getByText("記録なしの公演");
    expect(within(shelf).getByText("記録を書く")).toBeTruthy();
    expect(noRecord.closest("a")?.getAttribute("href")).toBe("/groups/g/attendances/attendance-no-record/record");
    const recorded = within(shelf).getByText("記録ありの公演");
    expect(recorded.closest("a")?.getAttribute("href")).toBe(`/groups/g/concerts/${pastConcert.id}`);
    expect(within(shelf).getByRole("link", { name: /すべて見る/u }).getAttribute("href")).toBe("/me/attendances?tab=past");
  });

  it("AW-14 shows a short guide instead of the shelf when there are no attendances", async () => {
    renderHomeWithAttendances([]);
    expect(await screen.findByText("行った公演は、まだありません。行くと、ここに並びます。")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /すべて見る/u })).toBeNull();
    expect(screen.queryByText("行っていない公演")).toBeNull();
  });

  it("renders the home content while attendances are still loading", async () => {
    const finishAttendances: ((items: MyAttendanceListItem[]) => void)[] = [];
    const api = apiFor("user-b", {
      group: vi.fn(async () => ({ id: "g", name: "いつもの5人", kind: "shared" as const, status: "active" as const, isOwner: false })),
      members: vi.fn(async () => []),
      concerts: vi.fn(async (_group: string, when: "upcoming" | "past") => when === "past" ? [pastConcert] : []),
      ticketApplications: vi.fn(async () => []),
      myAttendances: vi.fn(async () => new Promise<MyAttendanceListItem[]>((resolve) => { finishAttendances.push(resolve); })),
    });
    renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, api);
    expect(await screen.findByRole("heading", { name: "いつもの5人" })).toBeTruthy();
    const shelf = await screen.findByRole("region", { name: "行った公演" });
    expect(within(shelf).getByText("読み込んでいます。")).toBeTruthy();
    const finish = finishAttendances[0] ?? null;
    if (finish === null) throw new Error("attendance request was not made");
    finish([attendance({ title: "遅れて読めた公演", concertId: pastConcert.id })]);
    expect(await within(shelf).findByText("遅れて読めた公演")).toBeTruthy();
  });

  it("shows a retryable attendance error when a refresh returns not_found", async () => {
    let missing = false;
    const myAttendances = vi.fn(async () => {
      if (missing) throw new RegistrationError(404, "not_found");
      return [attendance({ title: "取り置きの公演", concertId: pastConcert.id })];
    });
    const api = apiFor("user-b", {
      group: vi.fn(async () => ({ id: "g", name: "いつもの5人", kind: "shared" as const, status: "active" as const, isOwner: false })),
      members: vi.fn(async () => []),
      concerts: vi.fn(async (_group: string, when: "upcoming" | "past") => when === "upcoming" ? [concertListItem] : []),
      ticketApplications: vi.fn(async () => []),
      myAttendances,
    });
    const view = renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, api);
    expect(await screen.findByText("取り置きの公演")).toBeTruthy();
    await waitFor(() => expect(view.store.getSnapshot()).not.toBeNull());
    const session = view.store.getSnapshot()!;
    const key = appQueryKeys.homePastAttendances(session, "g");
    missing = true;
    await act(async () => { await session.queryClient.invalidateQueries({ queryKey: key }); });

    expect((await screen.findByRole("alert")).textContent).toContain("行った公演を読み込めませんでした。時間をおいて、もう一度お試しください。");
    const shelf = screen.getByRole("region", { name: "行った公演" });
    expect(within(shelf).queryByText("読み込んでいます。")).toBeNull();
    expect(within(shelf).queryByText("取り置きの公演")).toBeNull();
    expect(within(shelf).getByRole("button", { name: "もう一度読み込む" })).toBeTruthy();
  });

  it("shows an attendance error instead of a false empty shelf", async () => {
    const api = apiFor("user-b", {
      group: vi.fn(async () => ({ id: "g", name: "いつもの5人", kind: "shared" as const, status: "active" as const, isOwner: false })),
      members: vi.fn(async () => []),
      concerts: vi.fn(async (_group: string, when: "upcoming" | "past") => when === "upcoming" ? [concertListItem] : []),
      ticketApplications: vi.fn(async () => []),
      myAttendances: vi.fn(async () => { throw new RegistrationError(500, "internal"); }),
    });
    renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, api);
    expect((await screen.findByRole("alert")).textContent).toContain("行った公演を読み込めませんでした。時間をおいて、もう一度お試しください。");
    expect(screen.getByRole("heading", { name: "いつもの5人" })).toBeTruthy();
    expect(screen.queryByText("行った公演は、まだありません。行くと、ここに並びます。")).toBeNull();
  });

});


describe("W06 home notification row", () => {
  function homeApi(pushSubscriptions: PushSubscription[]) {
    return apiFor("user-b", {
      group: vi.fn(async () => ({ id: "g", name: "いつもの5人", kind: "shared" as const, status: "active" as const, isOwner: false })),
      members: vi.fn(async () => []),
      concerts: vi.fn(async (_group: string, when: "upcoming" | "past") => when === "upcoming" ? [concertListItem] : []),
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
    const link = await screen.findByRole("link", { name: /設定する/u });
    expect(link.getAttribute("href")).toBe("/groups/g/push");
    expect(within(link).getByText("通知先が未登録です")).toBeTruthy();
    const actionRegion = screen.getByRole("region", { name: "次にすること" });
    expect(actionRegion.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    empty.unmount();

    renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, homeApi([{ ...device, lastFailedAt: "2027-01-02T10:00:00.000+09:00" }]));
    expect(await screen.findByRole("link", { name: /設定する/u })).toBeTruthy();
  });

  it("hides the row after one normal device and keeps it when permission is denied", async () => {
    Object.defineProperty(window, "Notification", { configurable: true, value: { permission: "granted" } });
    const first = renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, homeApi([device]));
    expect(await screen.findByRole("heading", { name: "いつもの5人" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /設定する/u })).toBeNull();
    first.unmount();

    Object.defineProperty(window, "Notification", { configurable: true, value: { permission: "denied" } });
    renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, homeApi([device]));
    expect(await screen.findByRole("link", { name: /設定する/u })).toBeTruthy();
    Reflect.deleteProperty(window, "Notification");
  });
  it("still renders the group home when notification destinations cannot be read", async () => {
    const api = apiFor("user-b", {
      group: vi.fn(async () => ({ id: "g", name: "いつもの5人", kind: "shared" as const, status: "active" as const, isOwner: false })),
      members: vi.fn(async () => []),
      concerts: vi.fn(async (_group: string, when: "upcoming" | "past") => when === "upcoming" ? [concertListItem] : []),
      ticketApplications: vi.fn(async () => []),
      pushSubscriptions: vi.fn(async () => { throw new RegistrationError(503, "maintenance"); }),
    });
    renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, api);
    expect(await screen.findByRole("heading", { name: "いつもの5人" })).toBeTruthy();
    expect(await screen.findByRole("link", { name: /設定する/u })).toBeTruthy();
  });
});

describe("H11 ticket color contrast", () => {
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

  it("keeps ticket text at least 4.5:1 for all 12 artist colors", () => {
    const colors = ["#C2185B", "#1565C0", "#2E7D32", "#6A1B9A", "#E65100", "#00838F", "#AD1457", "#283593", "#558B2F", "#4527A0", "#BF360C", "#00695C"];
    for (const color of colors) {
      expect(shade(color, 0.25)).toMatch(/^#[0-9a-f]{6}$/u);
      expect(contrast("#FFFFFF", shade(color, -0.32))).toBeGreaterThanOrEqual(4.5);
      expect(contrast("#FFFFFF", shade(color, -0.18))).toBeGreaterThanOrEqual(4.5);
      expect(contrast("#F4F4F7", shade(color, -0.2))).toBeGreaterThanOrEqual(4.5);
      expect(contrast("#F4F4F7", shade(color, -0.18))).toBeGreaterThanOrEqual(4.5);
      expect(contrast("#F4F4F7", shade(color, -0.32))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keeps text on original artist colors at least 4.5:1", () => {
    const colors = ["#C2185B", "#1565C0", "#2E7D32", "#6A1B9A", "#E65100", "#00838F", "#AD1457", "#283593", "#558B2F", "#4527A0", "#BF360C", "#00695C"];
    for (const color of colors) expect(contrast(ticketTextColor(color, false), color)).toBeGreaterThanOrEqual(4.5);
  });

  it("AW-13 fades older shelf art over a year in Japan time, up to 0.7", () => {
    const now = Date.parse("2027-01-02T12:00:00+09:00");
    expect(pastConcertFade("2027-01-02", now)).toBe(0);
    expect(pastConcertFade("2027-01-03", now)).toBe(0);
    expect(pastConcertFade("2026-07-06", now)).toBeCloseTo(180 / 365);
    expect(pastConcertFade("2025-01-02", now)).toBe(0.7);
    expect(pastConcertFade("2027-01-01", Date.parse("2027-01-01T14:59:59.000Z"))).toBe(0);
    expect(pastConcertFade("2027-01-01", Date.parse("2027-01-01T15:00:00.000Z"))).toBeCloseTo(1 / 365);
    expect(isJapanDateTodayOrBefore("2027-01-02", now)).toBe(true);
    expect(isJapanDateTodayOrBefore("2027-01-03", now)).toBe(false);
    expect(isJapanDateTodayOrBefore("2027-01-02", Date.parse("2027-01-01T14:59:59.000Z"))).toBe(false);
    expect(isJapanDateTodayOrBefore("2027-01-02", Date.parse("2027-01-01T15:00:00.000Z"))).toBe(true);
    expect(isJapanDateBeforeToday("2027-01-01", now)).toBe(true);
    expect(isJapanDateBeforeToday("2027-01-02", now)).toBe(false);
    expect(isJapanDateBeforeToday("2027-01-02", Date.parse("2027-01-01T15:00:00.000Z"))).toBe(false);
  });

  it("shows the year on shelf dates only for other years in Japan time", () => {
    const beforeNewYear = Date.parse("2026-12-31T14:59:59.000Z");
    const afterNewYear = Date.parse("2026-12-31T15:00:00.000Z");
    expect(formatShelfDate("2026-12-24", beforeNewYear)).toBe("12.24");
    expect(formatShelfDate("2026-12-24", afterNewYear)).toBe("2026.12.24");
  });

  it("uses a Japanese members label for the screen-reader-only ticket count", () => {
    render(<ConcertTicket concert={concert} membersCount={3} />);

    expect(screen.getByText("メンバー")).toBeTruthy();
    expect(screen.getByText("3人")).toBeTruthy();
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
