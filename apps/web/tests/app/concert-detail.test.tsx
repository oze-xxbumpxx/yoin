// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { memberColor } from "../../src/app/member-color";
import { appQueryKeys } from "../../src/app/app-cache";
import { RegistrationError } from "../../src/app/registration";
import type { AttendanceRecord, ConcertAttendance, ConcertAttendanceList, Setlist, SetlistItem, TicketApplication } from "../../src/app/registration";
import { concertDetail, concertListItem, renderConcertApp } from "./concert-test-utils";


const userA = "018f0c1a-0000-7000-8000-0000000000a1";
const userB = "018f0c1a-0000-7000-8000-0000000000b2";
const userC = "018f0c1a-0000-7000-8000-0000000000c3";

function registeredAccount(userId: string, displayName: string) {
  return {
    kind: "registered" as const,
    user: { userId, displayName, personalGroupId: "personal", canIssueRecoveryLinks: false },
  };
}

function attendanceMember(overrides: Partial<ConcertAttendance> = {}): ConcertAttendance {
  return { userId: userA, displayName: "Aya", attendanceId: null, record: null, ...overrides };
}

function attendanceRecord(overrides: Partial<AttendanceRecord> = {}): AttendanceRecord {
  return { seat: null, comment: null, hiddenCompanionCount: 0, companions: [], ...overrides };
}

function attendanceList(
  attendances: ConcertAttendance[] = [attendanceMember(), attendanceMember({ userId: userB, displayName: "Ben" })],
  invitedBy: ConcertAttendanceList["invitedBy"] = [],
): ConcertAttendanceList {
  return { attendances, invitedBy };
}

function attendanceOverrides(list: ConcertAttendanceList = attendanceList()) {
  return { concertAttendances: async () => list };
}

function attendanceCreated(id: string, userId = userB) {
  return { id, userId, groupId: "band", concertId: "concert", createdAt: "2027-01-08T12:00:00+09:00" };
}

function ticketApplication(overrides: Partial<TicketApplication> = {}): TicketApplication {
  return {
    id: "application-1",
    concertId: "concert",
    applicantUserId: "user",
    saleName: "FC先行",
    quantity: 2,
    pickupMethod: "convenience",
    status: "won",
    displayStatus: "won",
    pickupAvailable: false,
    resultAnnouncedAt: null,
    paymentDeadline: null,
    pickupStartsAt: null,
    seatOrEntryNumber: null,
    concertTitle: "Spring Live",
    concertDate: "2027-01-10",
    applicantDisplayName: "User",
    createdAt: "2027-01-01T10:00:00.000+09:00",
    updatedAt: "2027-01-01T10:00:00.000+09:00",
    ...overrides,
  };
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function rgb(hex: string) {
  const value = Number.parseInt(hex.slice(1), 16);
  return `rgb(${value >> 16}, ${(value >> 8) & 255}, ${value & 255})`;
}

function setlistItem(position: number, title: string): SetlistItem {
  return { id: `item-${position}`, position, title, artistId: null, note: null };
}

function setlist(items: SetlistItem[] = []): Setlist {
  return { version: 1, items, updatedBy: null, updatedAt: null };
}

function sectionForHeading(name: string) {
  const section = screen.getByRole("heading", { name }).closest("section");
  expect(section).not.toBeNull();
  return section as HTMLElement;
}

function expectBefore(earlier: Element, later: Element) {
  expect(earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
}

function memberRow(name: string) {
  const row = screen.getAllByText(name).map((element) => element.closest("li")).find((element) => element !== null);
  expect(row).not.toBeNull();
  return row as HTMLElement;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("W03 concert detail", () => {
  it("does not show the edit action before the concert content loads", async () => {
    const request = deferred<ReturnType<typeof concertDetail>>();
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => request.promise,
      ...attendanceOverrides(attendanceList([])),
    });

    expect(screen.queryByRole("link", { name: "編集" })).toBeNull();
    request.resolve(concertDetail());
    expect(await screen.findByRole("heading", { name: "Spring Live" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "編集" })).toBeTruthy();
  });

  it("does not bring back a cached concert when a failure follows not_found", async () => {
    let concertReads = 0;
    let failure: "not_found" | "network" = "not_found";
    const view = renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => {
        concertReads += 1;
        if (concertReads > 1) {
          if (failure === "not_found") throw new RegistrationError(404, "not_found");
          throw new Error("network down");
        }
        return concertDetail();
      },
      concerts: async () => [],
      concertDrafts: async () => [],
      ...attendanceOverrides(attendanceList([])),
    });

    expect(await screen.findByRole("heading", { name: "Spring Live" })).toBeTruthy();
    await act(async () => { await view.router.navigate("/groups/band/concerts"); });
    await act(async () => { await view.router.navigate("/groups/band/concerts/concert"); });

    expect(await screen.findByText("公演が見つかりません。すでに削除されている可能性があります。公演一覧へ戻ります。")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Spring Live" })).toBeNull();
    expect(concertReads).toBeGreaterThan(1);

    failure = "network";
    await act(async () => { await view.router.navigate("/groups/band/concerts"); });
    await act(async () => { await view.router.navigate("/groups/band/concerts/concert"); });
    const session = view.store.getSnapshot();
    const detailKey = session === null ? null : appQueryKeys.concertDetail(session, "band", "concert");
    await waitFor(() => expect(concertReads).toBeGreaterThan(2));
    if (detailKey !== null) await waitFor(() => expect(session?.queryClient.getQueryState(detailKey)?.status).toBe("error"));

    expect(screen.getByText("公演が見つかりません。すでに削除されている可能性があります。公演一覧へ戻ります。")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Spring Live" })).toBeNull();
  });

  it("uses the first artist artwork, hides empty fields, and shows a days-remaining badge without a countdown", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-08T12:00:00+09:00"));
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail({ doorsOpenAt: null, officialUrl: null, venue: { id: "venue", name: "Hall", nearestStation: null, memo: null } }),
      ...attendanceOverrides(),
    });
    expect((await screen.findByRole("heading", { name: "Spring Live" }))).toBeTruthy();
    const overview = screen.getByLabelText("公演の概要");
    expect(overview.querySelector("[data-artwork=orbit][data-shape=banner]")).not.toBeNull();
    expect(within(overview).getByText("NEXT LIVE")).toBeTruthy();
    expect(within(overview).getByText("あと2日")).toBeTruthy();
    expect(document.querySelectorAll("[data-countdown-tick]")).toHaveLength(0);
    expect(within(overview).queryByText("開場")).toBeNull();
    expect(within(overview).getByText("開演")).toBeTruthy();
    expect(within(overview).getByLabelText("アーティスト").textContent).toContain("First Act");
    expect(screen.queryByRole("link", { name: "公式サイト" })).toBeNull();
    expect(screen.queryByText("Shibuya")).toBeNull();
    expect(screen.queryByLabelText("公演の券")).toBeNull();
    expect(within(screen.getByRole("navigation", { name: "グループのナビゲーション" })).getByRole("link", { name: /自分/u }).getAttribute("href"))
      .toBe("/groups/band/account");
  });

  it("shows the merch entry below the concert overview with both counts and opens the merch list (MW-07)", async () => {
    const merchSummary = vi.fn(async () => ({ itemCount: 3, myPurchaseCount: 2 }));
    const { router } = renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      merchSummary,
      merchList: async () => ({ tourItems: [], concertItems: [], imagesPaused: false, myDraftCount: 0 }),
      merchDrafts: async () => [],
      members: async () => [],
      ...attendanceOverrides(attendanceList([])),
    });

    const entry = await screen.findByRole("link", { name: "グッズ、品目3件、買う物2件" });
    expect(merchSummary).toHaveBeenCalledWith("band", "concert");
    expect(entry.getAttribute("href")).toBe("/groups/band/concerts/concert/merch");
    expect(entry.textContent).toContain("グッズ3件");
    expect(entry.textContent).toContain("買う物2件");
    const overview = screen.getByLabelText("公演の概要");
    expect(overview.compareDocumentPosition(entry) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);

    fireEvent.click(entry);
    expect(await screen.findByRole("heading", { name: "公演限定グッズ" })).toBeTruthy();
    expect(router.state.location.pathname).toBe("/groups/band/concerts/concert/merch");
  });

  it("shows the merch entry without counts when both counts are zero", async () => {
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      merchSummary: async () => ({ itemCount: 0, myPurchaseCount: 0 }),
      ...attendanceOverrides(attendanceList([])),
    });

    const entry = await screen.findByRole("link", { name: "グッズ" });
    expect(entry.textContent).not.toContain("0件");
  });

  it("shows the merch entry without counts while the summary is loading", async () => {
    const summaryRequest = deferred<{ itemCount: number; myPurchaseCount: number }>();
    const { store } = renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      merchSummary: async () => summaryRequest.promise,
      ...attendanceOverrides(attendanceList([])),
    });

    await waitFor(() => {
      expect(store.getSnapshot()?.queryClient.getQueryState(appQueryKeys.merchSummary(store.getSnapshot() ?? null, "band", "concert"))?.status).toBe("pending");
    });
    const entry = await screen.findByRole("link", { name: /^グッズ$/u });
    expect(entry.textContent).toBe("グッズ");
    expect(entry.textContent).not.toContain("0件");
  });

  it("keeps the merch entry without counts when the summary fails", async () => {
    vi.useFakeTimers();
    try {
      renderConcertApp("/groups/band/concerts/concert", {
        concert: async () => concertDetail(),
        merchSummary: async () => { throw new RegistrationError(500, "internal"); },
        ...attendanceOverrides(attendanceList([])),
      });

      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
      const entry = screen.getByRole("link", { name: /^グッズ$/u });
      expect(entry.textContent).toBe("グッズ");
      expect(entry.textContent).not.toContain("0件");
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses the default artwork without artists and still shows the badge seven days before", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-03T00:00:00+09:00"));
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail({ artists: [], startsAt: null, doorsOpenAt: null }),
      ...attendanceOverrides(),
    });
    await screen.findByRole("heading", { name: "Spring Live" });
    const overview = screen.getByLabelText("公演の概要");
    expect(overview.querySelector("[data-artwork=bloom][data-shape=banner]")).not.toBeNull();
    expect(within(overview).getByText("あと7日")).toBeTruthy();
    expect(within(overview).queryByText("本日")).toBeNull();
    expect(within(overview).queryByText("開演")).toBeNull();
    expect(within(overview).queryByText("開場")).toBeNull();
    expect(within(overview).queryByLabelText("アーティスト")).toBeNull();
  });

  it("shows TODAY and the same-day badge on the concert date", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-10T00:00:00+09:00"));
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      ...attendanceOverrides(),
    });
    await screen.findByRole("heading", { name: "Spring Live" });
    const overview = screen.getByLabelText("公演の概要");
    expect(within(overview).getByText("TODAY")).toBeTruthy();
    expect(within(overview).getByText("本日")).toBeTruthy();
    expect(within(overview).queryByText(/あと\d+日/u)).toBeNull();
  });

  it.each([
    ["2027-01-09T23:59:59.999+09:00", "NEXT LIVE", "あと1日"],
    ["2027-01-10T00:00:00+09:00", "TODAY", "本日"],
    ["2027-01-10T23:59:59.999+09:00", "TODAY", "本日"],
  ] as const)("shows the correct badge around the Japan-local midnight boundary at %s", async (now, eyebrow, badge) => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse(now));
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      ...attendanceOverrides(),
    });
    await screen.findByRole("heading", { name: "Spring Live" });
    const overview = screen.getByLabelText("公演の概要");
    expect(within(overview).getByText(eyebrow)).toBeTruthy();
    expect(within(overview).getByText(badge)).toBeTruthy();
  });

  it("shows neither a remaining nor same-day badge after the concert date and fades the art", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-11T00:00:00+09:00"));
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      ...attendanceOverrides(),
    });
    await screen.findByRole("heading", { name: "Spring Live" });
    const overview = screen.getByLabelText("公演の概要");
    expect(within(overview).queryByText("TODAY")).toBeNull();
    expect(within(overview).queryByText("NEXT LIVE")).toBeNull();
    expect(within(overview).queryByText("本日")).toBeNull();
    expect(within(overview).queryByText(/あと\d+日/u)).toBeNull();
    expect(overview.querySelector("[data-slot=concert-art-fade]")).not.toBeNull();
  });

  it("shows the paid applicant seat and omits the field without one", async () => {
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      ticketApplications: async () => [ticketApplication({ status: "paid", displayStatus: "paid", seatOrEntryNumber: "1階A12列34・35番" })],
      ...attendanceOverrides(),
    });
    await screen.findByRole("heading", { name: "Spring Live" });
    expect(within(screen.getByLabelText("公演の概要")).getByText("座席・整理番号")).toBeTruthy();
    expect(within(screen.getByLabelText("公演の概要")).getByText("1階A12列34・35番")).toBeTruthy();

    cleanup();
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      ticketApplications: async () => [ticketApplication({ status: "applied", displayStatus: "applied" })],
      ...attendanceOverrides(),
    });
    await screen.findByRole("heading", { name: "Spring Live" });
    expect(within(screen.getByLabelText("公演の概要")).queryByText("座席・整理番号")).toBeNull();
  });

  it("shows applications with the applicant, count, and shared status badge", async () => {
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      ticketApplications: async () => [
        ticketApplication(),
        ticketApplication({ id: "application-2", saleName: "一般発売", displayStatus: "expired", applicantDisplayName: "Ben", applicantUserId: userB, quantity: 1 }),
      ],
      ...attendanceOverrides(),
    });
    await screen.findByRole("heading", { name: "Spring Live" });
    const first = screen.getByRole("link", { name: /FC先行/u });
    expect(within(first).getByText("User・2枚")).toBeTruthy();
    const wonBadge = within(first).getByText("当選");
    expect(wonBadge.getAttribute("data-slot")).toBe("status-badge");
    expect(wonBadge.className).toContain("bg-status-success-soft");
    const second = screen.getByRole("link", { name: /一般発売/u });
    expect(within(second).getByText("Ben・1枚")).toBeTruthy();
    const expiredBadge = within(second).getByText("期限切れ");
    expect(expiredBadge.getAttribute("data-slot")).toBe("status-badge");
    expect(expiredBadge.className).toContain("bg-status-danger-soft");
  });

  it.each([
    [1, "あなたに1枚"],
    [2, "あなたに2枚"],
  ])("shows the distribution badge for %s ticket(s) (TW-15/TW-16)", async (count, label) => {
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      ticketApplications: async () => [ticketApplication({ myDistributionCount: count })],
      ...attendanceOverrides(),
    });
    await screen.findByRole("heading", { name: "Spring Live" });
    const row = screen.getByRole("link", { name: /FC先行/u });
    expect(within(row).getByText(label)).toBeTruthy();
  });

  it.each([0, null])("omits the distribution badge when the count is %s (TW-17)", async (count) => {
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      ticketApplications: async () => [count === null ? ticketApplication() : ticketApplication({ myDistributionCount: count })],
      ...attendanceOverrides(),
    });
    await screen.findByRole("heading", { name: "Spring Live" });
    const row = screen.getByRole("link", { name: /FC先行/u });
    expect(within(row).queryByText(/あなたに\d+枚/u)).toBeNull();
    expect(within(row).getByText("User・2枚")).toBeTruthy();
    expect(within(row).getByText("当選")).toBeTruthy();
  });

  it("shows tour information, the setlist entry, the header edit entry, and the saved song count", async () => {
    renderConcertApp(`/groups/band/concerts/${concertListItem().id}`, {
      concert: async () => concertDetail({
        setlistCount: 3,
        tour: { id: "tour", name: "NIGHTFALL", merchSalesInfo: "14:00から", officialUrl: "https://example.test/tour" },
      }),
      ...attendanceOverrides(),
    });
    await screen.findByRole("heading", { name: "Spring Live" });
    expect(screen.getByText("NIGHTFALL")).toBeTruthy();
    expect(screen.getByText("グッズ販売: 14:00から")).toBeTruthy();
    const tourOfficial = screen.getByRole("link", { name: "ツアーの公式サイト" });
    expect(tourOfficial.getAttribute("href")).toBe("https://example.test/tour");
    expect(tourOfficial.querySelector("svg")).not.toBeNull();
    expect(tourOfficial.className).not.toContain("bg-secondary");
    const concertOfficial = screen.getByRole("link", { name: "公式サイト" });
    expect(concertOfficial.querySelector("svg")).not.toBeNull();
    expect(concertOfficial.className).not.toContain("bg-secondary");
    const setlist = screen.getByRole("link", { name: /セトリ/u });
    expect(setlist.getAttribute("href")).toBe(`/groups/band/concerts/${concertListItem().id}/setlist`);
    expect(within(setlist).getByText("3曲")).toBeTruthy();
    expect(screen.getByRole("link", { name: "編集" }).getAttribute("href")).toBe(`/groups/band/concerts/${concertListItem().id}/edit`);
  });

  it("hides the tour block when the tour or its information is empty and omits a zero song count", async () => {
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail({
        setlistCount: 0,
        tour: { id: "tour", name: "NIGHTFALL", merchSalesInfo: null, officialUrl: null },
      }),
      ...attendanceOverrides(),
    });
    await screen.findByRole("heading", { name: "Spring Live" });
    expect(screen.queryByText("NIGHTFALL")).toBeNull();
    expect(screen.queryByText(/グッズ販売/u)).toBeNull();
    expect(screen.queryByRole("link", { name: "ツアーの公式サイト" })).toBeNull();
    const setlist = screen.getByRole("link", { name: "セトリ" });
    expect(within(setlist).queryByText("0曲")).toBeNull();
  });

  it("shows changed fields above the concert overview and clears the notice once with the received changedAt", async () => {
    const changedAt = "2027-01-09T12:00:00+09:00";
    const clearChangeNotice = vi.fn(async () => null);
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail({ changed: ["date", "venue"], changedAt }),
      clearChangeNotice,
      ...attendanceOverrides(),
    });
    const notice = await screen.findByLabelText("変更あり");
    expect(within(notice).getByText("変更あり")).toBeTruthy();
    expect(within(notice).getByText("日付・会場が変わりました")).toBeTruthy();
    expect(notice.compareDocumentPosition(screen.getByLabelText("公演の概要")) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(screen.queryByText(/前の値/u)).toBeNull();
    await waitFor(() => expect(clearChangeNotice).toHaveBeenCalledTimes(1));
    expect(clearChangeNotice).toHaveBeenCalledWith("band", "concert", changedAt);
  });

  it("keeps the concert screen open when clearing the notice fails", async () => {
    const clearChangeNotice = vi.fn(async () => { throw new RegistrationError(500, "internal"); });
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail({ changed: ["time"], changedAt: "2027-01-09T12:00:00+09:00" }),
      clearChangeNotice,
      ...attendanceOverrides(),
    });
    expect((await screen.findByLabelText("変更あり"))).toBeTruthy();
    await waitFor(() => expect(clearChangeNotice).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("heading", { name: "Spring Live" })).toBeTruthy();
    expect(screen.getByLabelText("公演の概要")).toBeTruthy();
  });

  it("reports a deleted concert and returns to the concert list", async () => {
    const view = renderConcertApp("/groups/band/concerts/missing", {
      concert: async () => { throw new RegistrationError(404, "not_found"); },
      concerts: async () => [concertListItem()],
      concertDrafts: async () => [],
      ...attendanceOverrides(),
    });
    expect((await screen.findByRole("alert")).textContent).toContain("公演が見つかりません");
    expect(screen.getByRole("link", { name: "公演一覧へ戻る" })).toBeTruthy();
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/groups/band/concerts"), { timeout: 2000 });
    expect((await screen.findByRole("heading", { name: "公演" }))).toBeTruthy();
  });
});

describe("concert detail layout", () => {
  it("places applications, entries, and attendance in the pre-concert order without reading the setlist", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-08T12:00:00+09:00"));
    const readSetlist = vi.fn(async () => setlist());
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      ticketApplications: async () => [ticketApplication()],
      setlist: readSetlist,
      ...attendanceOverrides(attendanceList([])),
    });

    expect(await screen.findByText("行く予定の人はまだいません")).toBeTruthy();
    const overview = screen.getByLabelText("公演の概要");
    const tickets = sectionForHeading("チケット申込");
    const entries = screen.getByLabelText("公演の操作");
    const attendance = screen.getByLabelText("参戦");
    expectBefore(overview, tickets);
    expectBefore(tickets, entries);
    expectBefore(entries, attendance);
    const merch = within(entries).getByRole("link", { name: "グッズ" });
    const setlistEntry = within(entries).getByRole("link", { name: "セトリ" });
    expectBefore(merch, setlistEntry);
    expect(readSetlist).not.toHaveBeenCalled();
  });

  it("keeps the concert day in the pre-concert order and keeps the same-day record link", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-10T12:00:00+09:00"));
    const readSetlist = vi.fn(async () => setlist());
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      readAccount: async () => registeredAccount(userB, "Ben"),
      setlist: readSetlist,
      ...attendanceOverrides(attendanceList([
        attendanceMember(),
        attendanceMember({ userId: userB, displayName: "Ben", attendanceId: "attendance-ben" }),
      ])),
    });

    expect(await screen.findByRole("link", { name: "記録を書く" })).toBeTruthy();
    expectBefore(sectionForHeading("チケット申込"), screen.getByLabelText("参戦"));
    expect(screen.queryByRole("region", { name: "セトリ" })).toBeNull();
    expect(readSetlist).not.toHaveBeenCalled();
  });

  it("keeps the concert day in the pre-concert order after the start time", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-10T20:00:00+09:00"));
    const readSetlist = vi.fn(async () => setlist());
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      readAccount: async () => registeredAccount(userB, "Ben"),
      setlist: readSetlist,
      ...attendanceOverrides(attendanceList([
        attendanceMember(),
        attendanceMember({ userId: userB, displayName: "Ben", attendanceId: "attendance-ben" }),
      ])),
    });

    expect(await screen.findByRole("link", { name: "記録を書く" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "行った" })).toBeTruthy();
    expectBefore(sectionForHeading("チケット申込"), screen.getByLabelText("参戦"));
    expect(screen.queryByRole("region", { name: "セトリ" })).toBeNull();
    expect(readSetlist).not.toHaveBeenCalled();
  });

  it("places the own record, setlist songs, applications, and merch in the post-concert order", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-12T12:00:00+09:00"));
    const readSetlist = vi.fn(async () => setlist([
      setlistItem(2, "海の曲"),
      setlistItem(1, "夜明け"),
    ]));
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      ticketApplications: async () => [ticketApplication()],
      readAccount: async () => registeredAccount(userB, "Ben"),
      setlist: readSetlist,
      ...attendanceOverrides(attendanceList([
        attendanceMember({ attendanceId: "attendance-aya", record: attendanceRecord({ comment: "また行きたい" }) }),
        attendanceMember({ userId: userB, displayName: "Ben", attendanceId: "attendance-ben" }),
      ])),
    });

    expect(await screen.findByText("夜明け")).toBeTruthy();
    expect(readSetlist).toHaveBeenCalledWith("band", "concert");
    const overview = screen.getByLabelText("公演の概要");
    const attendance = screen.getByLabelText("参戦");
    const setlistRegion = screen.getByRole("region", { name: "セトリ" });
    const tickets = sectionForHeading("チケット申込");
    expectBefore(overview, attendance);
    expectBefore(attendance, setlistRegion);
    expectBefore(setlistRegion, tickets);
    const merch = screen.getByRole("link", { name: "グッズ" });
    expectBefore(tickets, merch);
    expectBefore(merch, screen.getByRole("region", { name: "みんなの参戦記録" }));

    const ownRecord = screen.getByRole("region", { name: "参戦記録" });
    const recordLink = within(ownRecord).getByRole("link", { name: "記録を書く" });
    expect(recordLink.getAttribute("href")).toBe("/groups/band/attendances/attendance-ben/record");
    expect(within(ownRecord).getByText("2人が行った")).toBeTruthy();
    expect(within(ownRecord).getByText("Aya、Ben")).toBeTruthy();
    expect(within(ownRecord).getByRole("button", { name: "行った" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "みんなの参戦記録" })).toBeTruthy();

    const editLink = within(setlistRegion).getByRole("link", { name: "セトリを直す" });
    expect(editLink.getAttribute("href")).toBe("/groups/band/concerts/concert/setlist");
    expect(within(setlistRegion).getByText("01")).toBeTruthy();
    expect(within(setlistRegion).getByText("02")).toBeTruthy();
    expectBefore(within(setlistRegion).getByText("夜明け"), within(setlistRegion).getByText("海の曲"));
  });

  it("puts the edit record link in the post-concert record card", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-12T12:00:00+09:00"));
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      readAccount: async () => registeredAccount(userB, "Ben"),
      ...attendanceOverrides(attendanceList([
        attendanceMember(),
        attendanceMember({
          userId: userB,
          displayName: "Ben",
          attendanceId: "attendance-ben",
          record: attendanceRecord({ comment: "書いた" }),
        }),
      ])),
    });

    const ownRecord = await screen.findByRole("region", { name: "参戦記録" });
    const recordLink = within(ownRecord).getByRole("link", { name: "記録を見る・編集" });
    expect(recordLink.getAttribute("href")).toBe("/groups/band/attendances/attendance-ben/record");
  });

  it("keeps the attendance button in the post-concert position when the current user is not attending", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-12T12:00:00+09:00"));
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      readAccount: async () => registeredAccount(userC, "Coco"),
      ...attendanceOverrides(attendanceList([
        attendanceMember({ attendanceId: "attendance-aya" }),
        attendanceMember({ userId: userB, displayName: "Ben" }),
      ])),
    });

    const button = await screen.findByRole("button", { name: "行った" });
    const attendance = screen.getByLabelText("参戦");
    expect(attendance.contains(button)).toBe(true);
    expect(within(attendance).getByText("1人が行った")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "参戦記録" })).toBeNull();
    expectBefore(attendance, screen.getByRole("region", { name: "セトリ" }));
  });

  it("keeps the same attendance button element when attendance is added to a past concert", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-12T12:00:00+09:00"));
    const initial = attendanceList([]);
    const attending = attendanceList([
      attendanceMember({ userId: userB, displayName: "Ben", attendanceId: "attendance-ben" }),
    ]);
    const concertAttendances = vi.fn()
      .mockResolvedValueOnce(initial)
      .mockResolvedValue(attending);
    const createAttendance = vi.fn(async () => attendanceCreated("attendance-ben"));
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      readAccount: async () => registeredAccount(userB, "Ben"),
      concertAttendances,
      createAttendance,
    });

    const before = await screen.findByRole("button", { name: "行った" });
    before.focus();
    fireEvent.click(before);

    expect(await screen.findByText("1人が行った")).toBeTruthy();
    const after = screen.getByRole("button", { name: "行った" });
    expect(after).toBe(before);
    expect(document.activeElement).toBe(after);
  });

  it("keeps the setlist entry without songs when the post-concert setlist is empty", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-12T12:00:00+09:00"));
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      setlist: async () => setlist(),
      ...attendanceOverrides(attendanceList([])),
    });

    const region = await screen.findByRole("region", { name: "セトリ" });
    expect(await within(region).findByText("曲はまだありません。")).toBeTruthy();
    expect(within(region).queryByText("01")).toBeNull();
    expect(within(region).getByRole("link", { name: "セトリを直す" })).toBeTruthy();
  });

  it("keeps the setlist entry without songs while the post-concert setlist is loading", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-12T12:00:00+09:00"));
    const request = deferred<Setlist>();
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      setlist: async () => request.promise,
      ...attendanceOverrides(attendanceList([])),
    });

    const region = await screen.findByRole("region", { name: "セトリ" });
    expect(within(region).getByText("読み込んでいます。")).toBeTruthy();
    expect(within(region).queryByText("01")).toBeNull();
    expect(within(region).getByRole("link", { name: "セトリを直す" })).toBeTruthy();
  });

  it("keeps the setlist entry without songs when the post-concert setlist fails to load", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-12T12:00:00+09:00"));
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      setlist: async () => { throw new RegistrationError(500, "internal"); },
      ...attendanceOverrides(attendanceList([])),
    });

    const region = await screen.findByRole("region", { name: "セトリ" });
    expect(await within(region).findByText("処理できませんでした。時間をおいて、もう一度お試しください。")).toBeTruthy();
    expect(within(region).queryByText("01")).toBeNull();
    expect(within(region).getByRole("link", { name: "セトリを直す" })).toBeTruthy();
  });
});

describe("AW concert attendance", () => {
  it("AW-02 creates an attendance once from the future concert, shows the member color, and shows it to another member", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-08T12:00:00+09:00"));
    const initial = attendanceList();
    const attending = attendanceList([
      attendanceMember(),
      attendanceMember({ userId: userB, displayName: "Ben", attendanceId: "attendance-ben" }),
    ]);
    const concertAttendances = vi.fn()
      .mockResolvedValueOnce(initial)
      .mockResolvedValue(attending);
    const createAttendance = vi.fn(async (_group: string, _concert: string, data: { id: string }) => attendanceCreated(data.id));
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      readAccount: async () => registeredAccount(userB, "Ben"),
      concertAttendances,
      createAttendance,
    });

    expect(await screen.findByText("行く予定の人はまだいません")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "行く" }));

    expect(await screen.findByText("1人が行く")).toBeTruthy();
    expect(createAttendance).toHaveBeenCalledTimes(1);
    expect(createAttendance).toHaveBeenCalledWith("band", "concert", { id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u) });
    await waitFor(() => expect(concertAttendances).toHaveBeenCalledTimes(2));
    const firstDot = screen.getByLabelText("参戦").querySelector("span.border-2");
    expect(firstDot?.getAttribute("style")).toContain(`background-color: ${rgb(memberColor(userB))}`);

    cleanup();
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      readAccount: async () => registeredAccount(userC, "Coco"),
      concertAttendances: async () => attending,
    });
    expect(await screen.findByText("1人が行く")).toBeTruthy();
    const otherMemberDot = screen.getByLabelText("参戦").querySelector("span.border-2");
    expect(otherMemberDot?.getAttribute("style")).toContain(`background-color: ${rgb(memberColor(userB))}`);
  });

  it("shows at most five member color dots while counting every attending member", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-08T12:00:00+09:00"));
    const members = Array.from({ length: 6 }, (_, index) => attendanceMember({
      userId: `018f0c1a-0000-7000-8000-0000000001${index}${index}`,
      displayName: `Member ${index + 1}`,
      attendanceId: `attendance-${index + 1}`,
    }));
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      readAccount: async () => registeredAccount(userC, "Coco"),
      ...attendanceOverrides(attendanceList(members)),
    });

    expect(await screen.findByText("6人が行く")).toBeTruthy();
    expect(screen.getByLabelText("参戦").querySelectorAll("span.border-2")).toHaveLength(5);
  });

  it("AW-03 cancels an attendance without a record immediately and reloads the list", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-08T12:00:00+09:00"));
    const initial = attendanceList([
      attendanceMember(),
      attendanceMember({ userId: userB, displayName: "Ben", attendanceId: "attendance-ben" }),
    ]);
    const after = attendanceList();
    const concertAttendances = vi.fn()
      .mockResolvedValueOnce(initial)
      .mockResolvedValue(after);
    const cancelAttendance = vi.fn(async () => null);
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      readAccount: async () => registeredAccount(userB, "Ben"),
      concertAttendances,
      cancelAttendance,
    });

    expect(await screen.findByText("1人が行く")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "行く" }));

    await waitFor(() => expect(cancelAttendance).toHaveBeenCalledTimes(1));
    expect(cancelAttendance).toHaveBeenCalledWith("band", "attendance-ben");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(await screen.findByText("行く予定の人はまだいません")).toBeTruthy();
    expect(concertAttendances).toHaveBeenCalledTimes(2);
  });

  it("AW-03 confirms before canceling an attendance with a record and only deletes after approval", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-12T12:00:00+09:00"));
    const initial = attendanceList([
      attendanceMember(),
      attendanceMember({
        userId: userB,
        displayName: "Ben",
        attendanceId: "attendance-ben",
        record: attendanceRecord({ seat: "A-1" }),
      }),
    ]);
    const after = attendanceList();
    const concertAttendances = vi.fn()
      .mockResolvedValueOnce(initial)
      .mockResolvedValue(after);
    const cancelAttendance = vi.fn(async () => null);
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      readAccount: async () => registeredAccount(userB, "Ben"),
      concertAttendances,
      cancelAttendance,
    });

    expect(await screen.findByText("1人が行った")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "行った" }));
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
    expect(screen.getByText("書いた記録も消えます")).toBeTruthy();
    expect(cancelAttendance).not.toHaveBeenCalled();

    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "戻る" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(cancelAttendance).not.toHaveBeenCalled();
    expect(screen.getByText("1人が行った")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "行った" }));
    fireEvent.click(await screen.findByRole("button", { name: "参戦をやめる" }));
    await waitFor(() => expect(cancelAttendance).toHaveBeenCalledTimes(1));
    expect(cancelAttendance).toHaveBeenCalledWith("band", "attendance-ben");
    expect(await screen.findByText("行った人はまだいません")).toBeTruthy();
  });

  it("AW-04 shows past members' seats, companions, hidden companion counts and comments, with names only without records", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-12T12:00:00+09:00"));
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      readAccount: async () => registeredAccount(userC, "Coco"),
      ...attendanceOverrides(attendanceList([
        attendanceMember({
          attendanceId: "attendance-aya",
          record: attendanceRecord({
            seat: "Cブロック 8列 19番",
            comment: "また行きたい",
            hiddenCompanionCount: 2,
            companions: [{ userId: userB, displayName: "Ben" }, { name: "母" }],
          }),
        }),
        attendanceMember({ userId: userB, displayName: "Ben", attendanceId: "attendance-ben" }),
      ])),
    });

    expect(await screen.findByRole("heading", { name: "Spring Live" })).toBeTruthy();
    const aya = memberRow("Aya");
    expect(within(aya).getByText("Cブロック 8列 19番")).toBeTruthy();
    expect(within(aya).getByText("Ben、母、ほか2人")).toBeTruthy();
    expect(within(aya).getByText("また行きたい")).toBeTruthy();
    const ben = memberRow("Ben");
    expect(within(ben).getByText("Ben")).toBeTruthy();
    expect(within(ben).queryByText(/座席/u)).toBeNull();
    expect(within(ben).queryByText(/同行者/u)).toBeNull();
  });

  it("drops cached attendance screens after registering attendance", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-08T12:00:00+09:00"));
    const concertAttendances = vi.fn()
      .mockResolvedValueOnce(attendanceList())
      .mockResolvedValue(attendanceList([
        attendanceMember(),
        attendanceMember({ userId: userB, displayName: "Ben", attendanceId: "attendance-ben" }),
      ]));
    const createAttendance = vi.fn(async (_group: string, _concert: string, data: { id: string }) => attendanceCreated(data.id));
    const { store } = renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      readAccount: async () => registeredAccount(userB, "Ben"),
      concertAttendances,
      createAttendance,
    });

    expect(await screen.findByText("行く予定の人はまだいません")).toBeTruthy();
    await waitFor(() => expect(store.getSnapshot()).not.toBeNull());
    const session = store.getSnapshot()!;
    const queryClient = session.queryClient;
    const keys = [
      appQueryKeys.homePastAttendances(session, "band"),
      appQueryKeys.attendanceList(session, null),
      appQueryKeys.myAttendance(session, "attendance-ben"),
      appQueryKeys.artistSummary(session),
    ];
    for (const key of keys) queryClient.setQueryData(key, "stale");
    fireEvent.click(screen.getByRole("button", { name: "行く" }));
    await waitFor(() => expect(createAttendance).toHaveBeenCalledTimes(1));
    for (const key of keys) await waitFor(() => expect(queryClient.getQueryData(key)).toBeUndefined());
  });

  it("drops cached attendance screens after canceling attendance", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-08T12:00:00+09:00"));
    const concertAttendances = vi.fn()
      .mockResolvedValueOnce(attendanceList([
        attendanceMember(),
        attendanceMember({ userId: userB, displayName: "Ben", attendanceId: "attendance-ben" }),
      ]))
      .mockResolvedValue(attendanceList());
    const cancelAttendance = vi.fn(async () => null);
    const { store } = renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      readAccount: async () => registeredAccount(userB, "Ben"),
      concertAttendances,
      cancelAttendance,
    });

    expect(await screen.findByText("1人が行く")).toBeTruthy();
    await waitFor(() => expect(store.getSnapshot()).not.toBeNull());
    const session = store.getSnapshot()!;
    const queryClient = session.queryClient;
    const keys = [
      appQueryKeys.homePastAttendances(session, "band"),
      appQueryKeys.attendanceList(session, null),
      appQueryKeys.myAttendance(session, "attendance-ben"),
      appQueryKeys.artistSummary(session),
    ];
    for (const key of keys) queryClient.setQueryData(key, "stale");
    fireEvent.click(screen.getByRole("button", { name: "行く" }));
    await waitFor(() => expect(cancelAttendance).toHaveBeenCalledTimes(1));
    for (const key of keys) await waitFor(() => expect(queryClient.getQueryData(key)).toBeUndefined());
  });

  it("AW-05 shows companion invitations with joined names, creates the attendance, and clears the notice", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-12T12:00:00+09:00"));
    const initial = attendanceList(
      [attendanceMember({ attendanceId: "attendance-aya" }), attendanceMember({ userId: userB, displayName: "Ben" })],
      [
        { userId: userA, displayName: "Aya" },
        { userId: userC, displayName: "Coco" },
      ],
    );
    const after = attendanceList([
      attendanceMember({ attendanceId: "attendance-aya" }),
      attendanceMember({ userId: userB, displayName: "Ben", attendanceId: "attendance-ben" }),
    ]);
    const concertAttendances = vi.fn()
      .mockResolvedValueOnce(initial)
      .mockResolvedValue(after);
    const createAttendance = vi.fn(async (_group: string, _concert: string, data: { id: string }) => attendanceCreated(data.id));
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      readAccount: async () => registeredAccount(userB, "Ben"),
      concertAttendances,
      createAttendance,
    });

    const message = "Aya、Cocoさんが同行者に入れました";
    expect(await screen.findByText(message)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "行ったにする" }));

    await waitFor(() => expect(createAttendance).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("2人が行った")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText(message)).toBeNull());
    expect(concertAttendances).toHaveBeenCalledTimes(2);
  });

  it.each([
    { now: "2027-01-09T23:59:59+09:00", label: "行く", hasRecordLink: false },
    { now: "2027-01-10T00:00:00+09:00", label: "行く", hasRecordLink: true },
    { now: "2027-01-10T17:59:59+09:00", label: "行く", hasRecordLink: true },
    { now: "2027-01-10T18:00:00+09:00", label: "行った", hasRecordLink: true },
    { now: "2027-01-10T23:59:59+09:00", startsAt: null, label: "行く", hasRecordLink: true },
  ])("AW-06 uses $label on $now and shows the record link from the concert day", async ({ now, startsAt, label, hasRecordLink }) => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse(now));
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(startsAt === null ? { startsAt } : {}),
      readAccount: async () => registeredAccount(userB, "Ben"),
      ...attendanceOverrides(attendanceList([
        attendanceMember(),
        attendanceMember({ userId: userB, displayName: "Ben", attendanceId: "attendance-ben" }),
      ])),
    });

    expect(await screen.findByText(`1人が${label}`)).toBeTruthy();
    expect(screen.getByRole("button", { name: label })).toBeTruthy();
    const recordLink = screen.queryByRole("link", { name: "記録を書く" });
    if (hasRecordLink) {
      expect(recordLink).not.toBeNull();
      expect(recordLink?.getAttribute("href")).toBe("/groups/band/attendances/attendance-ben/record");
    } else {
      expect(recordLink).toBeNull();
    }
  });

  it("keeps member records off the concert day and shows them only after the concert day", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-10T23:59:59+09:00"));
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      readAccount: async () => registeredAccount(userC, "Coco"),
      ...attendanceOverrides(attendanceList([
        attendanceMember({ attendanceId: "attendance-aya", record: attendanceRecord({ seat: "A-1" }) }),
        attendanceMember({ userId: userB, displayName: "Ben" }),
      ])),
    });

    expect(await screen.findByRole("heading", { name: "Spring Live" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "参戦記録" })).toBeNull();
  });

  it("reuses the same UUIDv7 when creating again after a failed attempt", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-08T12:00:00+09:00"));
    const first = deferred<ReturnType<typeof attendanceCreated>>();
    const second = deferred<ReturnType<typeof attendanceCreated>>();
    const createAttendance = vi.fn()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise);
    const concertAttendances = vi.fn()
      .mockResolvedValueOnce(attendanceList())
      .mockResolvedValue(attendanceList([
        attendanceMember(),
        attendanceMember({ userId: userB, displayName: "Ben", attendanceId: "attendance-ben" }),
      ]));
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      readAccount: async () => registeredAccount(userB, "Ben"),
      concertAttendances,
      createAttendance,
    });

    const button = await screen.findByRole("button", { name: "行く" });
    fireEvent.click(button);
    first.reject(new RegistrationError(500, "internal"));
    expect(await screen.findByText("行く予定の人はまだいません")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "行く" }));
    await waitFor(() => expect(createAttendance).toHaveBeenCalledTimes(2));
    const firstId = (createAttendance.mock.calls[0]?.[2] as { id: string }).id;
    const secondId = (createAttendance.mock.calls[1]?.[2] as { id: string }).id;
    expect(secondId).toBe(firstId);
    second.resolve(attendanceCreated(secondId));
    expect(await screen.findByText("1人が行く")).toBeTruthy();
  });

  it("AW-07 rolls back the optimistic create and shows the problem code message when creating fails", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-08T12:00:00+09:00"));
    const request = deferred<ReturnType<typeof attendanceCreated>>();
    const createAttendance = vi.fn(() => request.promise);
    const concertAttendances = vi.fn(async () => attendanceList());
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      readAccount: async () => registeredAccount(userB, "Ben"),
      concertAttendances,
      createAttendance,
    });

    expect(await screen.findByText("行く予定の人はまだいません")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "行く" }));
    expect(await screen.findByText("1人が行く")).toBeTruthy();
    request.reject(new RegistrationError(409, "already_exists"));

    expect(await screen.findByText("行く予定の人はまだいません")).toBeTruthy();
    expect((await screen.findByRole("alert")).textContent).toContain("同じ登録がすでにあります。");
    expect(concertAttendances).toHaveBeenCalledTimes(1);
  });

  it("AW-07 rolls back the optimistic cancel and does not expose an exception message", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-08T12:00:00+09:00"));
    const request = deferred<null>();
    const cancelAttendance = vi.fn(() => request.promise);
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      readAccount: async () => registeredAccount(userB, "Ben"),
      cancelAttendance,
      ...attendanceOverrides(attendanceList([
        attendanceMember(),
        attendanceMember({ userId: userB, displayName: "Ben", attendanceId: "attendance-ben" }),
      ])),
    });

    expect(await screen.findByText("1人が行く")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "行く" }));
    expect(await screen.findByText("行く予定の人はまだいません")).toBeTruthy();
    request.reject(new Error("secret database detail"));

    expect(await screen.findByText("1人が行く")).toBeTruthy();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("通信を確かめて、時間をおいてもう一度お試しください。");
    expect(alert.textContent).not.toContain("secret database detail");
  });

  it("does not open the unsaved record while the create request and reload are still running", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-12T12:00:00+09:00"));
    const request = deferred<ReturnType<typeof attendanceCreated>>();
    const createAttendance = vi.fn((_group: string, _concert: string, _data: { id: string }) => request.promise);
    const concertAttendances = vi.fn()
      .mockResolvedValueOnce(attendanceList())
      .mockResolvedValue(attendanceList([
        attendanceMember(),
        attendanceMember({ userId: userB, displayName: "Ben", attendanceId: "attendance-ben" }),
      ]));
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      readAccount: async () => registeredAccount(userB, "Ben"),
      concertAttendances,
      createAttendance,
    });

    fireEvent.click(await screen.findByRole("button", { name: "行った" }));
    expect(await screen.findByText("1人が行った")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "記録を書く" })).toBeNull();
    const data = createAttendance.mock.calls[0]?.[2] as { id: string };
    request.resolve(attendanceCreated(data.id));
    await waitFor(() => expect(concertAttendances).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("link", { name: "記録を書く" })).toBeTruthy();
  });

  it("ignores a stale attendance reload after moving to another concert", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-08T12:00:00+09:00"));
    const firstReload = deferred<ConcertAttendanceList>();
    let firstConcertCalls = 0;
    const otherList = attendanceList([
      attendanceMember({ attendanceId: "attendance-aya" }),
      attendanceMember({ userId: userB, displayName: "Ben" }),
      attendanceMember({ userId: userC, displayName: "Coco", attendanceId: "attendance-coco" }),
    ]);
    const concertAttendances = vi.fn((_group: string, concert: string) => {
      if (concert !== "concert") return Promise.resolve(otherList);
      firstConcertCalls += 1;
      return firstConcertCalls === 1 ? Promise.resolve(attendanceList()) : firstReload.promise;
    });
    const createAttendance = vi.fn(async (_group: string, _concert: string, data: { id: string }) => attendanceCreated(data.id));
    const view = renderConcertApp("/groups/band/concerts/concert", {
      concert: async (_group: string, concert: string) => concertDetail({
        id: concert,
        title: concert === "other" ? "Other Live" : "Spring Live",
      }),
      readAccount: async () => registeredAccount(userB, "Ben"),
      concertAttendances,
      createAttendance,
    });

    expect(await screen.findByText("行く予定の人はまだいません")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "行く" }));
    await waitFor(() => expect(createAttendance).toHaveBeenCalledTimes(1));
    await view.router.navigate("/groups/band/concerts/other");
    expect(await screen.findByRole("heading", { name: "Other Live" })).toBeTruthy();
    expect(await screen.findByText("2人が行く")).toBeTruthy();

    firstReload.resolve(attendanceList([
      attendanceMember(),
      attendanceMember({ userId: userB, displayName: "Ben", attendanceId: "attendance-ben" }),
    ]));
    expect(await screen.findByRole("button", { name: "行く" })).toBeTruthy();
    expect(screen.getByText("2人が行く")).toBeTruthy();
    expect(screen.queryByText("1人が行く")).toBeNull();
  });

  it("does not create two attendances when the button is pressed twice before the first request finishes", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-08T12:00:00+09:00"));
    const request = deferred<ReturnType<typeof attendanceCreated>>();
    const createAttendance = vi.fn((_group: string, _concert: string, _data: { id: string }) => request.promise);
    const concertAttendances = vi.fn()
      .mockResolvedValueOnce(attendanceList())
      .mockResolvedValue(attendanceList([
        attendanceMember(),
        attendanceMember({ userId: userB, displayName: "Ben", attendanceId: "attendance-ben" }),
      ]));
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail(),
      readAccount: async () => registeredAccount(userB, "Ben"),
      concertAttendances,
      createAttendance,
    });

    const button = await screen.findByRole("button", { name: "行く" });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(createAttendance).toHaveBeenCalledTimes(1);
    const data = createAttendance.mock.calls[0]?.[2] as { id: string };
    request.resolve(attendanceCreated(data.id));
    expect(await screen.findByText("1人が行く")).toBeTruthy();
    await waitFor(() => expect(concertAttendances).toHaveBeenCalledTimes(2));
    expect(createAttendance).toHaveBeenCalledTimes(1);
  });
});
