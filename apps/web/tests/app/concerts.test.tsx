// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountProvider } from "../../src/app/account-provider";
import { countdownParts, countdownTarget } from "../../src/app/concert-utils";
import { createRegistrationApi, RegistrationError } from "../../src/app/registration";
import type { Concert, ConcertDraft } from "../../src/app/registration";
import { appRoutes } from "../../src/app/routes";
import { createSessionStore } from "../../src/app/session";
import { SessionProvider } from "../../src/app/session-provider";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const account = {
  kind: "registered" as const,
  user: { userId: "user", displayName: "User", personalGroupId: "personal", canIssueRecoveryLinks: false },
};

function renderApp(path: string, overrides: Partial<ReturnType<typeof createRegistrationApi>>) {
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] });
  const store = createSessionStore();
  const api = { ...createRegistrationApi(window.location.origin), readAccount: async () => account, ticketApplications: async () => [], ...overrides };
  render(<AccountProvider store={store} api={api}><SessionProvider store={store}><RouterProvider router={router} /></SessionProvider></AccountProvider>);
  return { router, store };
}

function concert(overrides: Partial<Concert> = {}): Concert {
  return {
    id: "00000000-0000-7000-8000-000000000101",
    title: "Spring Live",
    date: "2027-01-10",
    doorsOpenAt: "17:30",
    startsAt: "18:00",
    officialUrl: "https://example.test/live",
    venue: { id: "venue", name: "Hall", nearestStation: "Shibuya", memo: null },
    artists: [{ id: "artist", name: "First Act", color: "#1565C0", position: 1 }],
    tour: null,
    ...overrides,
  };
}

function draft(overrides: Partial<ConcertDraft> = {}): ConcertDraft {
  return {
    id: "00000000-0000-7000-8000-000000000102",
    createdAt: "2027-01-01T00:00:00+09:00",
    title: "Draft Live",
    date: "2027-01-10",
    doorsOpenAt: null,
    startsAt: null,
    officialUrl: null,
    venue: null,
    artists: [],
    ...overrides,
  };
}

describe("W03 concert list and detail", () => {
  it("shows upcoming and past concerts and only the drafts returned for the member", async () => {
    const view = renderApp("/groups/band/concerts", {
      concerts: async (_group, when) => when === "upcoming" ? [concert({ title: "Next Live" })] : [concert({ id: "past", title: "Past Live" })],
      concertDrafts: async () => [draft()],
      concert: async () => concert({ title: "Next Live" }),
      venues: async () => [], artists: async () => [],
    });
    expect((await screen.findByRole("heading", { name: "公演一覧" }))).toBeTruthy();
    expect(screen.getByRole("link", { name: /Past Live/u })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Draft Live/u })).toBeTruthy();
    expect(screen.getByRole("link", { name: "公演を追加する" })).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: /Next Live/u }));
    await screen.findByLabelText("公演の券");
    expect(view.router.state.location.pathname).toBe(`/groups/band/concerts/${concert().id}`);
  });

  it("uses the first artist color, hides empty fields, and shows seven countdown ticks under seven days", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-08T12:00:00+09:00"));
    renderApp("/groups/band/concerts/concert", {
      concert: async () => concert({ doorsOpenAt: null, officialUrl: null, venue: { id: "venue", name: "Hall", nearestStation: null, memo: null } }),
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
    renderApp("/groups/band/concerts/concert", {
      concert: async () => concert({ artists: [], startsAt: null, doorsOpenAt: null }),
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

  it("creates a draft and confirms it with UUIDv7 ids", async () => {
    const createConcertDraft = vi.fn(async () => draft());
    const confirmConcertDraft = vi.fn(async () => ({ concertIds: ["00000000-0000-7000-8000-000000000103"] }));
    const router = renderApp("/groups/band/concert-drafts/new", {
      venues: async () => [], artists: async () => [], createConcertDraft, confirmConcertDraft,
    }).router;
    fireEvent.change(await screen.findByLabelText("公演名"), { target: { value: "New Live" } });
    fireEvent.change(screen.getByLabelText("公演日"), { target: { value: "2027-01-10" } });
    fireEvent.change(screen.getByLabelText("会場の選択"), { target: { value: "new" } });
    fireEvent.change(screen.getByLabelText("会場名"), { target: { value: "New Hall" } });
    fireEvent.click(screen.getByRole("button", { name: "追加" }));
    fireEvent.change(screen.getByLabelText("入力方法"), { target: { value: "new" } });
    fireEvent.change(screen.getByLabelText("アーティスト名"), { target: { value: "New Act" } });
    fireEvent.click(screen.getByRole("button", { name: "公演を確定する" }));
    await waitFor(() => expect(confirmConcertDraft).toHaveBeenCalledTimes(1));
    expect(createConcertDraft).toHaveBeenCalledTimes(1);
    const [, createInput] = createConcertDraft.mock.calls[0] as unknown as [string, ConcertDraft & { id: string }];
    expect(createInput).toMatchObject({
      title: "New Live", date: "2027-01-10",
      venue: { name: "New Hall", nearestStation: null, memo: null }, artists: [{ name: "New Act" }],
    });
    expect(createInput.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
    const concertIds = (confirmConcertDraft.mock.calls[0] as unknown as [string, string, { concertIds: string[] }])[2].concertIds;
    expect(concertIds).toHaveLength(1);
    expect(concertIds[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band/concerts/00000000-0000-7000-8000-000000000103"));
  });

  it("retries an uncertain confirmation without creating the draft again", async () => {
    const concertId = "00000000-0000-7000-8000-000000000104";
    const createConcertDraft = vi.fn(async () => draft());
    const updateConcertDraft = vi.fn(async () => {
      throw new RegistrationError(404, "not_found");
    });
    const confirmConcertDraft = vi.fn()
      .mockRejectedValueOnce(new RegistrationError(0, "request_failed"))
      .mockResolvedValueOnce({ concertIds: [concertId] });
    const router = renderApp("/groups/band/concert-drafts/new", {
      venues: async () => [], artists: async () => [], createConcertDraft, updateConcertDraft, confirmConcertDraft,
    }).router;
    fireEvent.change(await screen.findByLabelText("公演名"), { target: { value: "New Live" } });
    fireEvent.change(screen.getByLabelText("公演日"), { target: { value: "2027-01-10" } });
    fireEvent.change(screen.getByLabelText("会場の選択"), { target: { value: "new" } });
    fireEvent.change(screen.getByLabelText("会場名"), { target: { value: "New Hall" } });
    fireEvent.click(screen.getByRole("button", { name: "公演を確定する" }));
    await waitFor(() => expect(confirmConcertDraft).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "公演を確定する" }));
    await waitFor(() => expect(confirmConcertDraft).toHaveBeenCalledTimes(2));
    expect(createConcertDraft).toHaveBeenCalledTimes(1);
    expect(updateConcertDraft).toHaveBeenCalledTimes(1);
    const firstIds = (confirmConcertDraft.mock.calls[0] as unknown as [string, string, { concertIds: string[] }])[2].concertIds;
    const secondIds = (confirmConcertDraft.mock.calls[1] as unknown as [string, string, { concertIds: string[] }])[2].concertIds;
    expect(secondIds).toEqual(firstIds);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/groups/band/concerts/${concertId}`));
  });

  it("shows the missing fields returned when confirmation is invalid", async () => {
    const confirmConcertDraft = vi.fn(async () => {
      throw new RegistrationError(422, "invalid_input", [{ path: "title", code: "required" }, { path: "venue", code: "required" }]);
    });
    renderApp("/groups/band/concert-drafts/new", {
      venues: async () => [], artists: async () => [],
      createConcertDraft: async () => draft(), confirmConcertDraft,
    });
    fireEvent.click(await screen.findByRole("button", { name: "公演を確定する" }));
    expect((await screen.findByRole("alert")).textContent).toContain("公演名、会場");
  });
});
