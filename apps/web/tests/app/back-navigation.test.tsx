// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TicketApplication } from "../../src/app/registration";
import { concertDetail, concertDraft, concertListItem, renderConcertApp } from "./concert-test-utils";

const concert = concertDetail();
const listedConcert = concertListItem({ id: concert.id });

function application(overrides: Partial<TicketApplication> = {}): TicketApplication {
  return {
    id: "application-1",
    concertId: concert.id,
    applicantUserId: "user",
    saleName: "FC先行",
    quantity: 2,
    pickupMethod: "convenience",
    status: "applied",
    displayStatus: "applied",
    pickupAvailable: false,
    resultAnnouncedAt: null,
    paymentDeadline: null,
    pickupStartsAt: null,
    seatOrEntryNumber: null,
    concertTitle: concert.title,
    concertDate: concert.date,
    applicantDisplayName: "User",
    createdAt: "2027-01-01T10:00:00.000+09:00",
    updatedAt: "2027-01-01T10:00:00.000+09:00",
    ...overrides,
  };
}

const existingApplication = application();

function navigationApi(overrides = {}) {
  return {
    concerts: async () => [listedConcert],
    concertDrafts: async () => [],
    concert: async () => concert,
    ticketApplications: async () => [existingApplication],
    concertAttendances: async () => ({ attendances: [], invitedBy: [] }),
    ticketApplication: async () => existingApplication,
    pushSubscriptions: async () => [],
    venues: async () => [],
    artists: async () => [],
    tours: async () => [],
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function resetVoidHistoryState() {
  window.history.replaceState({}, "");
}

beforeEach(() => {
  resetVoidHistoryState();
});

function attendanceRecord() {
  return { seat: "A-1", comment: null, hiddenCompanionCount: 0, companions: [] };
}

function attendanceNavigationApi(record: ReturnType<typeof attendanceRecord> | null, overrides = {}) {
  return navigationApi({
    concertAttendances: async () => ({
      attendances: [{ userId: "user", displayName: "User", attendanceId: "attendance-1", record }],
      invitedBy: [],
    }),
    myAttendance: async () => ({
      attendanceId: "attendance-1",
      title: concert.title,
      date: concert.date,
      venueName: concert.venue.name,
      artistColor: null,
      concertId: concert.id,
      groupId: "band",
      groupName: "Band",
      hasRecord: record !== null,
      snapshot: false,
      artistNames: ["First Act"],
      setlist: null,
      record,
    }),
    members: async () => [{ userId: "user", displayName: "User", joinedAt: "2027-01-01T00:00:00+09:00", isOwner: true }],
    companionNames: async () => [],
    ...overrides,
  });
}

describe("公演と申込の戻る", () => {
  it("一覧から開いた公演と申込を、開いた逆順で戻る", async () => {
    const { router } = renderConcertApp("/groups/band/concerts", navigationApi());

    fireEvent.click(await screen.findByRole("link", { name: /Spring Live/u }));
    expect(await screen.findByRole("heading", { name: "Spring Live" })).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: /FC先行/u }));
    expect(await screen.findByRole("heading", { name: "チケット申込" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "戻る" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/groups/band/concerts/${concert.id}`));
    expect(await screen.findByRole("heading", { name: "Spring Live" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "戻る" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band/concerts"));
    expect(await screen.findByRole("heading", { name: "公演" })).toBeTruthy();
  });

  it.each([
    [`/groups/band/concerts/${concert.id}`, "/groups/band/concerts", "Spring Live"],
    ["/groups/band/ticket-applications/application-1", `/groups/band/concerts/${concert.id}`, "チケット申込"],
  ] as const)("直接開いた%sでは、戻るでアプリ内の%sへ移る", async (path, expectedPath, heading) => {
    const { router } = renderConcertApp(path, navigationApi());

    expect(await screen.findByRole("heading", { name: heading })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "戻る" }));

    await waitFor(() => expect(router.state.location.pathname).toBe(expectedPath));
  });

  it("直接開いた申込から2回戻ると、公演を挟んで公演一覧へ移る", async () => {
    window.history.replaceState({ yoinHistoryIndex: 0 }, "");
    const { router } = renderConcertApp("/groups/band/ticket-applications/application-1", navigationApi());

    expect(await screen.findByRole("heading", { name: "チケット申込" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "戻る" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/groups/band/concerts/${concert.id}`));
    expect(await screen.findByRole("heading", { name: "Spring Live" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "戻る" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band/concerts"));
  });

  it("公演から開いた申込を削除すると、戻るは削除した申込や重なった公演へ進まない", async () => {
    const deleteTicketApplication = vi.fn(async () => null);
    const { router } = renderConcertApp("/groups/band/concerts", navigationApi({
      deleteTicketApplication,
    }));

    fireEvent.click(await screen.findByRole("link", { name: /Spring Live/u }));
    fireEvent.click(await screen.findByRole("link", { name: /FC先行/u }));
    expect(await screen.findByRole("heading", { name: "チケット申込" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "申込を削除" }));
    fireEvent.click(await screen.findByRole("button", { name: "削除する" }));
    await waitFor(() => expect(deleteTicketApplication).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/groups/band/concerts/${concert.id}`));

    await act(async () => { await router.navigate(-1); });

    expect(router.state.location.pathname).toBe("/groups/band/concerts");
  });

  it("申込を追加して保存すると、履歴に入力画面を残さない", async () => {
    const created = application({ id: "created-application" });
    const createTicketApplication = vi.fn(async () => created);
    const { router } = renderConcertApp(`/groups/band/concerts/${concert.id}`, navigationApi({
      createTicketApplication,
      ticketApplication: async () => created,
    }));

    fireEvent.click(await screen.findByRole("link", { name: "申込を追加" }));
    expect(await screen.findByRole("heading", { name: "申込を追加" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band/ticket-applications/created-application"));

    await act(async () => { await router.navigate(-1); });

    expect(router.state.location.pathname).toBe(`/groups/band/concerts/${concert.id}`);
  });

  it("申込を編集して保存すると、履歴に入力画面を残さない", async () => {
    const updateTicketApplication = vi.fn(async () => existingApplication);
    const { router } = renderConcertApp(`/groups/band/concerts/${concert.id}`, navigationApi({
      updateTicketApplication,
    }));

    fireEvent.click(await screen.findByRole("link", { name: /FC先行/u }));
    expect(await screen.findByRole("heading", { name: "チケット申込" })).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: "編集" }));
    expect(await screen.findByRole("heading", { name: "申込を編集" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("受付名"), { target: { value: "FC先行 変更" } });
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(router.state.location.search).toBe(""));
    expect(updateTicketApplication).toHaveBeenCalledTimes(1);
    expect(router.state.location.pathname).toBe("/groups/band/ticket-applications/application-1");

    await act(async () => { await router.navigate(-1); });

    expect(router.state.location.pathname).toBe(`/groups/band/concerts/${concert.id}`);
  });

  it("参戦記録を保存すると、公演の戻るは入力画面へ戻らない", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-11T12:00:00+09:00"));
    const saveAttendanceRecord = vi.fn(async () => attendanceRecord());
    const { router } = renderConcertApp("/groups/band/concerts", attendanceNavigationApi(null, { saveAttendanceRecord }));

    fireEvent.click(await screen.findByRole("link", { name: /Spring Live/u }));
    fireEvent.click(await screen.findByRole("link", { name: "記録を書く" }));
    expect(await screen.findByRole("heading", { name: "参戦記録" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(saveAttendanceRecord).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/groups/band/concerts/${concert.id}`));

    expect(await screen.findByRole("heading", { name: "Spring Live" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "戻る" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band/concerts"));
  });

  it("参戦記録を削除すると、公演の戻るは入力画面へ戻らない", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-11T12:00:00+09:00"));
    const deleteAttendanceRecord = vi.fn(async () => null);
    const { router } = renderConcertApp("/groups/band/concerts", attendanceNavigationApi(attendanceRecord(), { deleteAttendanceRecord }));

    fireEvent.click(await screen.findByRole("link", { name: /Spring Live/u }));
    fireEvent.click(await screen.findByRole("link", { name: "記録を見る・編集" }));
    expect(await screen.findByRole("heading", { name: "参戦記録" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "記録を削除" }));
    fireEvent.click(await screen.findByRole("button", { name: "削除する" }));
    await waitFor(() => expect(deleteAttendanceRecord).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/groups/band/concerts/${concert.id}`));

    expect(await screen.findByRole("heading", { name: "Spring Live" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "戻る" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band/concerts"));
  });

  it("公演を確定すると、履歴に入力画面を残さない", async () => {
    const draft = concertDraft({ id: "created-draft" });
    const createConcertDraft = vi.fn(async () => draft);
    const confirmConcertDraft = vi.fn(async () => ({ concertIds: [concert.id] }));
    const { router } = renderConcertApp("/groups/band/concerts", navigationApi({
      createConcertDraft,
      confirmConcertDraft,
    }));

    fireEvent.click(await screen.findByRole("link", { name: "公演を追加" }));
    expect(await screen.findByRole("heading", { name: "公演を追加" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("公演名"), { target: { value: "New Live" } });
    fireEvent.change(screen.getByLabelText("公演日"), { target: { value: "2027-01-10" } });
    fireEvent.change(screen.getByLabelText("会場"), { target: { value: "new" } });
    fireEvent.change(screen.getByLabelText("会場名"), { target: { value: "New Hall" } });
    fireEvent.click(screen.getByRole("button", { name: "公演を確定する" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/groups/band/concerts/${concert.id}`));
    expect(confirmConcertDraft).toHaveBeenCalledTimes(1);

    await act(async () => { await router.navigate(-1); });

    expect(router.state.location.pathname).toBe("/groups/band/concerts");
  });
});
