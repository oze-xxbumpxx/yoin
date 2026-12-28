// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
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
    const { router } = renderConcertApp("/groups/band/ticket-applications/application-1", navigationApi({
      updateTicketApplication,
    }));

    fireEvent.click(await screen.findByRole("link", { name: "編集" }));
    expect(await screen.findByRole("heading", { name: "申込を編集" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(router.state.location.search).toBe(""));
    expect(updateTicketApplication).toHaveBeenCalledTimes(1);

    await act(async () => { await router.navigate(-1); });

    expect(router.state.location.pathname).toBe("/groups/band/ticket-applications/application-1");
    expect(router.state.location.search).toBe("");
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
