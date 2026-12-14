// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { countdownParts, countdownTarget } from "../../src/app/concert-utils";
import { RegistrationError } from "../../src/app/registration";
import { concertDetail, concertListItem, renderConcertApp } from "./concert-test-utils";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("W03 concert detail", () => {
  it("uses the first artist color, hides empty fields, and shows seven countdown ticks under seven days", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-08T12:00:00+09:00"));
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail({ doorsOpenAt: null, officialUrl: null, venue: { id: "venue", name: "Hall", nearestStation: null, memo: null } }),
    });
    expect((await screen.findByRole("heading", { name: "Spring Live" }))).toBeTruthy();
    expect(screen.getByLabelText("開演まで")).toBeTruthy();
    expect(document.querySelectorAll("[data-countdown-tick]")).toHaveLength(7);
    const ticket = screen.getByLabelText("公演の券");
    expect(ticket.getAttribute("style")).toContain("--ticket-color: #1565C0");
    expect(within(ticket).queryByText("OPEN")).toBeNull();
    expect(within(ticket).getByText("START")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "公式サイト" })).toBeNull();
    expect(screen.queryByText("Shibuya")).toBeNull();
    expect(within(screen.getByRole("navigation", { name: "グループのナビゲーション" })).getByRole("link", { name: /自分/u }).getAttribute("href"))
      .toBe("/groups/band/account");
  });

  it("uses the default color without artists and does not show a countdown exactly seven days before", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-03T00:00:00+09:00"));
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail({ artists: [], startsAt: null, doorsOpenAt: null }),
    });
    await screen.findByRole("heading", { name: "Spring Live" });
    expect(screen.queryByLabelText("開演まで")).toBeNull();
    expect(screen.queryByLabelText("開場まで")).toBeNull();
    expect(screen.queryByLabelText("公演日まで")).toBeNull();
    expect(screen.getByLabelText("公演の券").getAttribute("style")).toContain("--ticket-color: #C2185B");
    expect(screen.queryByText("START")).toBeNull();
    expect(screen.queryByText("OPEN")).toBeNull();
  });

  it("shows tour information, setlist and edit entries, and the saved song count", async () => {
    renderConcertApp(`/groups/band/concerts/${concertListItem().id}`, {
      concert: async () => concertDetail({
        setlistCount: 3,
        tour: { id: "tour", name: "NIGHTFALL", merchSalesInfo: "14:00から", officialUrl: "https://example.test/tour" },
      }),
    });
    await screen.findByRole("heading", { name: "Spring Live" });
    expect(screen.getByText("NIGHTFALL")).toBeTruthy();
    expect(screen.getByText("グッズ販売: 14:00から")).toBeTruthy();
    expect(screen.getByRole("link", { name: "ツアーの公式サイト" }).getAttribute("href")).toBe("https://example.test/tour");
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
    });
    await screen.findByRole("heading", { name: "Spring Live" });
    expect(screen.queryByText("NIGHTFALL")).toBeNull();
    expect(screen.queryByText(/グッズ販売/u)).toBeNull();
    expect(screen.queryByRole("link", { name: "ツアーの公式サイト" })).toBeNull();
    const setlist = screen.getByRole("link", { name: "セトリ" });
    expect(within(setlist).queryByText("0曲")).toBeNull();
  });

  it("shows changed fields above the ticket and clears the notice once with the received changedAt", async () => {
    const changedAt = "2027-01-09T12:00:00+09:00";
    const clearChangeNotice = vi.fn(async () => null);
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail({ changed: ["date", "venue"], changedAt }),
      clearChangeNotice,
    });
    const notice = await screen.findByLabelText("変更あり");
    expect(within(notice).getByText("変更あり")).toBeTruthy();
    expect(within(notice).getByText("日付・会場が変わりました")).toBeTruthy();
    expect(notice.compareDocumentPosition(screen.getByLabelText("公演の券")) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(screen.queryByText(/前の値/u)).toBeNull();
    await waitFor(() => expect(clearChangeNotice).toHaveBeenCalledTimes(1));
    expect(clearChangeNotice).toHaveBeenCalledWith("band", "concert", changedAt);
  });

  it("keeps the concert screen open when clearing the notice fails", async () => {
    const clearChangeNotice = vi.fn(async () => { throw new RegistrationError(500, "internal"); });
    renderConcertApp("/groups/band/concerts/concert", {
      concert: async () => concertDetail({ changed: ["time"], changedAt: "2027-01-09T12:00:00+09:00" }),
      clearChangeNotice,
    });
    expect((await screen.findByLabelText("変更あり"))).toBeTruthy();
    await waitFor(() => expect(clearChangeNotice).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("heading", { name: "Spring Live" })).toBeTruthy();
    expect(screen.getByLabelText("公演の券")).toBeTruthy();
  });

  it("reports a deleted concert and returns to the concert list", async () => {
    const view = renderConcertApp("/groups/band/concerts/missing", {
      concert: async () => { throw new RegistrationError(404, "not_found"); },
      concerts: async () => [concertListItem()],
      concertDrafts: async () => [],
    });
    expect((await screen.findByRole("alert")).textContent).toContain("公演が見つかりません");
    expect(screen.getByRole("link", { name: "公演一覧へ戻る" })).toBeTruthy();
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/groups/band/concerts"), { timeout: 2000 });
    expect((await screen.findByRole("heading", { name: "公演一覧" }))).toBeTruthy();
  });

  it("chooses the countdown target in start, open, then concert-date order and stops at exactly seven days", () => {
    const base = { date: "2027-01-10", doorsOpenAt: "17:30", startsAt: "18:00" };
    expect(countdownTarget(base)).toBe(Date.parse("2027-01-10T18:00:00+09:00"));
    expect(countdownTarget({ ...base, startsAt: null })).toBe(Date.parse("2027-01-10T17:30:00+09:00"));
    expect(countdownTarget({ ...base, startsAt: null, doorsOpenAt: null })).toBe(Date.parse("2027-01-10T00:00:00+09:00"));
    const target = Date.parse("2027-01-10T18:00:00+09:00");
    expect(countdownParts(target, target - 7 * 24 * 60 * 60_000)).toBeNull();
    expect(countdownParts(target, target - (7 * 24 * 60 * 60_000 - 1))).toMatchObject({ days: 6, ticks: 6 });
  });
});
