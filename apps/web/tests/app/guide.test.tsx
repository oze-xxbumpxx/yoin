// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountProvider } from "../../src/app/account-provider";
import { UserGuide } from "../../src/app/guide";
import { guideBannerPeriodMs, guideBannerStorageKey, shouldShowGuideBanner } from "../../src/app/guide-banner";
import { GroupHome } from "../../src/app/home";
import { AccountSettings } from "../../src/app/login";
import type { MyGroup } from "../../src/app/registration";
import { createRegistrationApi, RegistrationError } from "../../src/app/registration";
import { createSessionStore } from "../../src/app/session";
import { SessionProvider } from "../../src/app/session-provider";

type Api = ReturnType<typeof createRegistrationApi>;

function apiFor(values: Partial<Api>): Api {
  return {
    readAccount: vi.fn(async () => ({
      kind: "registered",
      user: { userId: "user-b", displayName: "Ben", personalGroupId: "personal", canIssueRecoveryLinks: false },
    })),
    signIn: vi.fn(async () => null),
    signOut: vi.fn(async () => undefined),
    group: vi.fn(async () => ({ id: "g", name: "いつもの5人", kind: "shared" as const, status: "active", isOwner: false })),
    members: vi.fn(async () => []),
    concerts: vi.fn(async () => []),
    ticketApplications: vi.fn(async () => []),
    myAttendances: vi.fn(async () => []),
    pushSubscriptions: vi.fn(async () => []),
    groups: vi.fn(async () => []),
    ...values,
  } as unknown as Api;
}

function renderWithAccount(path: string, route: string, element: React.ReactElement, api: Api) {
  const store = createSessionStore();
  const parentPath = route.replace(/\/[^/]*$/u, "");
  return render(
    <AccountProvider store={store} api={api}>
      <SessionProvider store={store}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            {parentPath === route
              ? <Route path={route} element={element} />
              : <Route path={parentPath}><Route path={route.slice(parentPath.length + 1)} element={element} /></Route>}
          </Routes>
        </MemoryRouter>
      </SessionProvider>
    </AccountProvider>,
  );
}

function joinedGroup(ageMs: number, now = Date.now()): MyGroup {
  return {
    id: "g",
    name: "いつもの5人",
    kind: "shared",
    status: "active",
    isOwner: false,
    joinedAt: new Date(now - ageMs).toISOString(),
  };
}

function homeApi(groups: MyGroup[] | Error): Api {
  return apiFor({
    groups: vi.fn(async () => {
      if (groups instanceof Error) throw groups;
      return groups;
    }),
  });
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("S-27 user guide screen", () => {
  it("shows the five approved sections and links each action to its destination", async () => {
    renderWithAccount("/groups/g/guide", "/groups/:groupId/guide", <UserGuide />, apiFor({}));

    expect(await screen.findByRole("heading", { name: "使い方", level: 1 })).toBeTruthy();
    for (const heading of ["通知を受け取る", "公演を追加する", "チケットの申込を追加する", "グッズを分担する", "終わったら記録を書く"]) {
      expect(screen.getByRole("heading", { name: heading, level: 2 })).toBeTruthy();
    }
    expect(screen.getByText("結果発表と受取開始の時刻、入金期限の前日と3時間前に通知します。")).toBeTruthy();
    expect(screen.getByRole("link", { name: "通知先を開く" }).getAttribute("href")).toBe("/groups/g/push");
    expect(screen.getByRole("link", { name: "公演を追加する" }).getAttribute("href")).toBe("/groups/g/concert-drafts/new");
    expect(screen.getByRole("link", { name: "ホームを開く" }).getAttribute("href")).toBe("/groups/g");
    for (const link of screen.getAllByRole("link", { name: "公演一覧を開く" })) {
      expect(link.getAttribute("href")).toBe("/groups/g/concerts");
    }
    const navigation = screen.getByRole("navigation", { name: "グループのナビゲーション" });
    expect(within(navigation).getByRole("link", { name: /自分/u }).getAttribute("aria-current")).toBe("page");
  });

  it("has a guide entry in account settings", async () => {
    renderWithAccount("/groups/g/account", "/groups/:groupId/account", <AccountSettings />, apiFor({}));

    const link = await screen.findByRole("link", { name: /使い方/u });
    expect(link.getAttribute("href")).toBe("/groups/g/guide");
    const faqLink = screen.getByRole("link", { name: /よくある質問/u });
    expect(faqLink.getAttribute("href")).toBe("/groups/g/faq");
    const yoin = screen.getByRole("heading", { name: "yoin" }).closest("section");
    const notification = screen.getByRole("heading", { name: "通知" }).closest("section");
    expect(yoin).not.toBeNull();
    expect(notification).not.toBeNull();
    if (yoin === null || notification === null) throw new Error("account sections are missing");
    expect((notification.compareDocumentPosition(yoin) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true);
    expect((link.compareDocumentPosition(faqLink) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true);
  });
});

describe("guide banner eligibility", () => {
  const now = Date.parse("2027-01-08T12:00:00+09:00");

  it("shows only before exactly seven days since the earliest joined date", () => {
    expect(shouldShowGuideBanner([joinedGroup(guideBannerPeriodMs - 1, now)], now)).toBe(true);
    expect(shouldShowGuideBanner([joinedGroup(-1000, now)], now)).toBe(true);
    expect(shouldShowGuideBanner([joinedGroup(guideBannerPeriodMs, now)], now)).toBe(false);
    expect(shouldShowGuideBanner([joinedGroup(guideBannerPeriodMs + 1, now)], now)).toBe(false);
    expect(shouldShowGuideBanner([
      joinedGroup(30 * 24 * 60 * 60_000, now),
      { ...joinedGroup(2 * 24 * 60 * 60_000, now), id: "newer" },
    ], now)).toBe(false);
    expect(shouldShowGuideBanner([], now)).toBe(false);
  });

  it("shows the home banner for a recently joined member", async () => {
    const api = homeApi([joinedGroup(2 * 24 * 60 * 60_000)]);
    renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, api);

    const banner = await screen.findByRole("region", { name: "はじめての方へ" });
    expect(within(banner).getByText("使い方をまとめました。")).toBeTruthy();
    expect(within(banner).getByRole("link", { name: /読む/u }).getAttribute("href")).toBe("/groups/g/guide");
    expect(banner.className).toContain("bg-card");
    expect(banner.className).toContain("border-border");
    expect(banner.className).not.toContain("bg-accent-soft");
  });

  it("keeps the first home content hidden until the guide banner can appear with it", async () => {
    const groupsRequest = Promise.withResolvers<MyGroup[]>();
    const api = apiFor({
      groups: vi.fn(async () => groupsRequest.promise),
    });
    renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, api);

    await waitFor(() => expect(api.group).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(document.querySelector("[data-concert-home]")).not.toBeNull();
    expect(screen.queryByRole("region", { name: "はじめての方へ" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "次の公演" })).toBeNull();

    groupsRequest.resolve([joinedGroup(2 * 24 * 60 * 60_000)]);
    expect(await screen.findByRole("region", { name: "はじめての方へ" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "いつもの5人" })).toBeTruthy();
    expect(screen.getByText("公演はまだありません。")).toBeTruthy();
  });

  it("does not show the home banner when the groups cannot be read, and keeps the home", async () => {
    const api = homeApi(new RegistrationError(503, "maintenance"));
    renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, api);

    expect(await screen.findByRole("heading", { name: "いつもの5人" })).toBeTruthy();
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole("region", { name: "はじめての方へ" })).toBeNull();
  });

  it("hides after closing and does not read the group list again on the dismissed device", async () => {
    const api = homeApi([joinedGroup(2 * 24 * 60 * 60_000)]);
    const first = renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, api);
    fireEvent.click(await screen.findByRole("button", { name: "使い方の案内を閉じる" }));
    expect(screen.queryByRole("region", { name: "はじめての方へ" })).toBeNull();
    expect(window.localStorage.getItem(guideBannerStorageKey("user-b"))).toBe("1");
    first.unmount();

    const groups = vi.fn(async () => [joinedGroup(2 * 24 * 60 * 60_000)]);
    renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, apiFor({ groups }));
    expect(await screen.findByRole("heading", { name: "いつもの5人" })).toBeTruthy();
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole("region", { name: "はじめての方へ" })).toBeNull();
    expect(groups).not.toHaveBeenCalled();
  });

  it("stores dismissal when opening the guide from the banner", async () => {
    const api = homeApi([joinedGroup(2 * 24 * 60 * 60_000)]);
    renderWithAccount("/groups/g", "/groups/:groupId", <GroupHome />, api);

    fireEvent.click(await screen.findByRole("link", { name: /読む/u }));
    expect(window.localStorage.getItem(guideBannerStorageKey("user-b"))).toBe("1");
  });
});
