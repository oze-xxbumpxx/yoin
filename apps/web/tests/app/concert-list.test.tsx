// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { appQueryKeys } from "../../src/app/app-cache";
import { RegistrationError } from "../../src/app/registration";
import { concertDetail, concertDraft, concertListItem, renderConcertApp } from "./concert-test-utils";



function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("W03 concert list", () => {
  it("shows upcoming concerts in the selected segment, past concerts after switching, drafts, and artwork thumbnails", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-01T12:00:00+09:00"));
    const view = renderConcertApp("/groups/band/concerts", {
      concerts: async (_group, when) => when === "upcoming" ? [concertListItem({ title: "Next Live" })] : [concertListItem({ id: "past", title: "Past Live", date: "2026-12-20" })],
      concertDrafts: async () => [concertDraft()],
      concert: async () => concertDetail({ title: "Next Live" }),
      venues: async () => [], artists: async () => [],
    });
    expect((await screen.findByRole("heading", { name: "公演" }))).toBeTruthy();
    expect(screen.getByRole("radio", { name: "これから" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("link", { name: /Next Live/u })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Past Live/u })).toBeNull();
    expect(screen.getByRole("link", { name: /Draft Live/u })).toBeTruthy();
    expect(screen.getByRole("link", { name: "公演を追加" })).toBeTruthy();
    const nextLink = screen.getByRole("link", { name: /Next Live/u });
    expect(nextLink.querySelector("[data-artwork=orbit][data-shape=thumbnail]")).not.toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: "過去" }));
    expect(screen.queryByRole("link", { name: /Next Live/u })).toBeNull();
    const pastLink = screen.getByRole("link", { name: /Past Live/u });
    expect(pastLink).toBeTruthy();
    expect(pastLink.querySelector("[data-slot=concert-art-fade]")).not.toBeNull();
    expect(view.router.state.location.search).toBe("?tab=past");

    fireEvent.click(screen.getByRole("radio", { name: "これから" }));
    expect(view.router.state.location.search).toBe("");
    fireEvent.click(screen.getByRole("link", { name: /Next Live/u }));
    await screen.findByLabelText("公演の概要");
    expect(view.router.state.location.pathname).toBe(`/groups/band/concerts/${concertListItem().id}`);
  });

  it("opens the past segment directly from the tab query", async () => {
    renderConcertApp("/groups/band/concerts?tab=past", {
      concerts: async (_group, when) => when === "upcoming" ? [concertListItem({ title: "Next Live" })] : [concertListItem({ id: "past", title: "Past Live", date: "2026-12-20" })],
      concertDrafts: async () => [],
    });

    expect((await screen.findByRole("link", { name: /Past Live/u }))).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Next Live/u })).toBeNull();
    expect(screen.getByRole("radio", { name: "過去" }).getAttribute("aria-checked")).toBe("true");
  });

  it("shows the aligned empty text and untitled draft names", async () => {
    const draft = concertDraft();
    renderConcertApp("/groups/band/concerts", {
      concerts: async () => [],
      concertDrafts: async () => [
        { ...draft, id: "draft-empty", concerts: draft.concerts.map((concert) => ({ ...concert, title: null, date: null })) },
        { ...draft, id: "draft-dated", concerts: draft.concerts.map((concert) => ({ ...concert, title: null })) },
      ],
    });

    expect(await screen.findByText("これからの公演は、まだありません。")).toBeTruthy();
    expect(screen.getByText("公演名未定")).toBeTruthy();
    expect(screen.getByText("公演名未定（01/10）")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "過去" }));
    expect(screen.getByText("過去の公演は、まだありません。")).toBeTruthy();
  });

  it("groups concerts by year and shows only whether a concert changed", async () => {
    const view = renderConcertApp("/groups/band/concerts", {
      concerts: async (_group, when) => when === "upcoming"
        ? [
          concertListItem({ title: "Changed Live", changed: ["venue"] }),
          concertListItem({ id: "next-year", title: "Next Year Live", date: "2028-02-01", changed: null }),
        ]
        : [],
      concertDrafts: async () => [],
      concert: async () => concertDetail({ title: "Changed Live" }),
      venues: async () => [], artists: async () => [],
    });
    expect((await screen.findByRole("heading", { name: "2027年" }))).toBeTruthy();
    expect(screen.getByRole("heading", { name: "2028年" })).toBeTruthy();
    const changedLink = screen.getByRole("link", { name: /Changed Live/u });
    expect(within(changedLink).getByText("変更あり")).toBeTruthy();
    expect(within(changedLink).queryByText("日付")).toBeNull();
    expect(within(changedLink).queryByText("時刻")).toBeNull();
    expect(within(changedLink).queryByText("会場")).toBeNull();
    fireEvent.click(changedLink);
    await screen.findByLabelText("公演の概要");
    expect(view.router.state.location.pathname).toBe(`/groups/band/concerts/${concertListItem().id}`);
  });

  it("shows the cached list immediately on return and replaces it after the background reload", async () => {
    let upcomingReads = 0;
    const refreshed = deferred<ReturnType<typeof concertListItem>[]>();
    const concerts = vi.fn(async (_group: string, when: "upcoming" | "past") => {
      if (when === "past") return [];
      upcomingReads += 1;
      return upcomingReads === 1 ? [concertListItem({ title: "Cached Live" })] : refreshed.promise;
    });
    const view = renderConcertApp("/groups/band/concerts", {
      concerts,
      concertDrafts: async () => [],
      concert: async () => concertDetail({ title: "Cached Live" }),
    });

    fireEvent.click(await screen.findByRole("link", { name: /Cached Live/u }));
    await screen.findByLabelText("公演の概要");
    await act(async () => { await view.router.navigate("/groups/band/concerts"); });

    expect(screen.getByRole("link", { name: /Cached Live/u })).toBeTruthy();
    expect(screen.queryByText("読み込んでいます。")).toBeNull();
    expect(upcomingReads).toBe(2);
    refreshed.resolve([concertListItem({ title: "Reloaded Live" })]);
    expect(await screen.findByRole("link", { name: /Reloaded Live/u })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Cached Live/u })).toBeNull();
  });

  it("keeps the cached list visible when reloading fails and reloads again from the error", async () => {
    let upcomingReads = 0;
    const concerts = vi.fn(async (_group: string, when: "upcoming" | "past") => {
      if (when === "past") return [];
      upcomingReads += 1;
      if (upcomingReads === 1) return [concertListItem({ title: "Cached Live" })];
      if (upcomingReads === 2) throw new Error("network down");
      return [concertListItem({ title: "Recovered Live" })];
    });
    const view = renderConcertApp("/groups/band/concerts", {
      concerts,
      concertDrafts: async () => [],
      concert: async () => concertDetail({ title: "Cached Live" }),
    });

    fireEvent.click(await screen.findByRole("link", { name: /Cached Live/u }));
    await screen.findByLabelText("公演の概要");
    await act(async () => { await view.router.navigate("/groups/band/concerts"); });

    expect(await screen.findByText("通信を確かめて、時間をおいてもう一度お試しください。")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Cached Live/u })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "もう一度読み込む" }));
    expect(await screen.findByRole("link", { name: /Recovered Live/u })).toBeTruthy();
    expect(screen.queryByText("通信を確かめて、時間をおいてもう一度お試しください。")).toBeNull();
  });

  it("does not bring back a cached list when a failure follows not_found", async () => {
    let failure: "not_found" | "network" | null = null;
    const concerts = vi.fn(async (_group: string, when: "upcoming" | "past") => {
      if (failure === "not_found") throw new RegistrationError(404, "not_found");
      if (failure === "network") throw new Error("network down");
      return when === "upcoming" ? [concertListItem({ title: "Cached Live" })] : [];
    });
    const view = renderConcertApp("/groups/band/concerts", {
      concerts,
      concertDrafts: async () => [],
      concert: async () => concertDetail({ title: "Cached Live" }),
    });

    fireEvent.click(await screen.findByRole("link", { name: /Cached Live/u }));
    await screen.findByLabelText("公演の概要");
    failure = "not_found";
    await act(async () => { await view.router.navigate("/groups/band/concerts"); });

    expect(await screen.findByText("グループが見つかりません。")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Cached Live/u })).toBeNull();

    failure = "network";
    await act(async () => { await view.router.navigate("/groups/band/concerts/concert"); });
    await act(async () => { await view.router.navigate("/groups/band/concerts"); });
    const session = view.store.getSnapshot();
    const listKey = session === null ? null : appQueryKeys.concertList(session, "band");
    if (listKey !== null) await waitFor(() => expect(session?.queryClient.getQueryState(listKey)?.status).toBe("error"));
    expect(screen.queryByRole("link", { name: /Cached Live/u })).toBeNull();
  });

  it("does not show another group's cached concerts while that group's list is loading", async () => {
    const otherList = deferred<ReturnType<typeof concertListItem>[]>();
    const view = renderConcertApp("/groups/band/concerts", {
      concerts: async (group, when) => {
        if (when === "past") return [];
        if (group === "band") return [concertListItem({ title: "Band Live" })];
        return otherList.promise;
      },
      concertDrafts: async () => [],
    });

    expect(await screen.findByRole("link", { name: /Band Live/u })).toBeTruthy();
    await act(async () => { await view.router.navigate("/groups/other/concerts"); });
    expect(screen.queryByRole("link", { name: /Band Live/u })).toBeNull();

    otherList.resolve([concertListItem({ title: "Other Live" })]);
    expect(await screen.findByRole("link", { name: /Other Live/u })).toBeTruthy();
  });
});
