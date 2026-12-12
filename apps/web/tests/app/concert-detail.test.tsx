// @vitest-environment jsdom
import { cleanup, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { countdownParts, countdownTarget } from "../../src/app/concert-utils";
import { concertDetail, renderConcertApp } from "./concert-test-utils";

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
