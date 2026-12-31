// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountProvider } from "../../src/app/account-provider";
import { createRegistrationApi, RegistrationError } from "../../src/app/registration";
import type { MyAttendance, MyAttendanceListItem } from "../../src/app/registration";
import { safeNotificationReturnPath, safeReturnPath } from "../../src/app/return-path";
import { appRoutes } from "../../src/app/routes";
import { createSessionStore } from "../../src/app/session";
import { SessionProvider } from "../../src/app/session-provider";
import { myGroupNavigationState } from "../../src/app/my-navigation";
import { concertAccount, concertDetail, concertListItem } from "./concert-test-utils";

afterEach(cleanup);
const origin = window.location.origin;

type RegistrationApi = ReturnType<typeof createRegistrationApi>;


function groupEntry(id: string, kind: "shared" | "personal" = "shared", status = "active") {
  return { id, name: id, kind, status, isOwner: false };
}

function attendanceListItem(overrides: Partial<MyAttendanceListItem> = {}): MyAttendanceListItem {
  return {
    attendanceId: "attendance",
    title: "Past Live",
    date: "2026-12-20",
    venueName: "Hall",
    artistColor: null,
    concertId: "concert",
    groupId: "shared",
    groupName: "Shared",
    hasRecord: false,
    snapshot: false,
    ...overrides,
  };
}

function myAttendanceFixture(): MyAttendance {
  return {
    ...attendanceListItem({ groupId: "band", groupName: "Band" }),
    artistNames: ["First Act"],
    snapshot: false,
    setlist: null,
    record: null,
  };
}

function catalogApiOverrides(overrides: Partial<RegistrationApi> = {}): Partial<RegistrationApi> {
  return {
    readAccount: async () => concertAccount,
    concert: async () => concertDetail(),
    venues: async () => [{ id: "venue", name: "Hall", nearestStation: "Shibuya", memo: null, inUse: true }],
    artists: async () => [{ id: "artist", name: "First Act", color: "#1565C0", inUse: true }],
    concertDrafts: async () => [],
    setlist: async () => ({ version: 0, items: [], updatedBy: null, updatedAt: null }),
    ...overrides,
  };
}

const merchRouteDraftId = "00000000-0000-7000-8000-000000000301";

function pendingPromise<T>(): Promise<T> {
  return new Promise<T>(() => undefined);
}

function merchRouteApiOverrides(concert: ReturnType<typeof concertDetail>, overrides: Partial<RegistrationApi> = {}): Partial<RegistrationApi> {
  return catalogApiOverrides({
    concert: async () => concert,
    concertAttendances: async () => ({ attendances: [], invitedBy: [] }),
    merchSummary: async () => ({ itemCount: 0, myPurchaseCount: 0 }),
    merchList: async () => ({ tourItems: [], concertItems: [], imagesPaused: false, myDraftCount: 0 }),
    merchDrafts: async () => [{
      id: merchRouteDraftId,
      name: "Tシャツ",
      price: 5000,
      owner: { kind: "concert" as const, id: concert.id },
      imageUrl: null,
      createdAt: "2027-01-01T10:00:00+09:00",
    }],
    members: async () => [],
    myMerchPurchases: async () => ({ items: [], total: 0, totalExcludingSoldOut: 0, unpricedCount: 0 }),
    myMerchRequests: async () => ({ items: [], total: 0, unpricedCount: 0 }),
    ...overrides,
  });
}

function renderApp(path: string | { pathname: string; search?: string; state?: unknown }, withAccount = false, apiOverrides: Partial<RegistrationApi> = {}, sessionUser?: string) {
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] });
  const store = createSessionStore();
  if (sessionUser !== undefined) store.startSession(sessionUser);
  const tree = <SessionProvider store={store}><RouterProvider router={router} /></SessionProvider>;
  if (!withAccount) {
    render(tree);
    return { router, store };
  }
  let finishInitialAccount: () => void = () => undefined;
  const initialAccountReady = new Promise<void>((resolve) => { finishInitialAccount = resolve; });
  const api = {
    ...createRegistrationApi(window.location.origin),
    groups: async () => [],
    myAttendances: async () => [],
    attendanceYears: async () => [],
    artistSummary: async () => [],
    myAttendance: async () => { throw new RegistrationError(404, "not_found"); },
    companionNames: async () => [],
    group: async () => ({ id: "shared", name: "Shared", kind: "shared" as const, status: "active" as const, isOwner: false }),
    members: async () => [],
    concerts: async () => [],
    ticketApplications: async () => [],
    merchSummary: async () => ({ itemCount: 0, myPurchaseCount: 0 }),
    pushSubscriptions: async () => [],
    ticketApplication: async () => { throw new RegistrationError(404, "not_found"); },
    ...apiOverrides,
    readAccount: async () => {
      setTimeout(finishInitialAccount, 0);
      if (apiOverrides.readAccount !== undefined) return apiOverrides.readAccount();
      return { kind: "anonymous" as const };
    },
  };
  render(<AccountProvider store={store} api={api}>{tree}</AccountProvider>);
  return { router, store, initialAccountReady };
}

describe("W01 routes and return paths", () => {
  it("shows only the loading logo at the entry while checking the account, then the signed-out entry", async () => {
    const { initialAccountReady } = renderApp("/", true);

    expect(screen.getByRole("status")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "ログインへ" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "ログイン" })).toBeNull();

    await initialAccountReady;
    expect((await screen.findByRole("link", { name: "ログインへ" }))).toBeTruthy();
  });

  it("shows only the loading logo at a protected route while checking the account, then login", async () => {
    const { router, initialAccountReady } = renderApp("/groups/shared?view=next#upcoming", true);

    expect(screen.getByRole("status")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "ログイン" })).toBeNull();

    await initialAccountReady;
    await screen.findByRole("heading", { name: "ログイン" });
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
  });

  it("does not show the signed-out entry while a registered account is being confirmed", async () => {
    const { initialAccountReady } = renderApp("/", true, {
      readAccount: async () => concertAccount,
      groups: async () => [groupEntry("band")],
    });

    expect(screen.getByRole("status")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "ログインへ" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "ログイン" })).toBeNull();

    await initialAccountReady;
    expect((await screen.findByRole("heading", { name: "Shared" }))).toBeTruthy();
  });

  it("leaves the entry when the account check fails instead of keeping the loading logo", async () => {
    const { initialAccountReady } = renderApp("/", true, {
      readAccount: async () => { throw new Error("network unavailable"); },
    });

    expect(screen.getByRole("status")).toBeTruthy();
    await initialAccountReady;
    expect((await screen.findByRole("link", { name: "ログインへ" }))).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("keeps focus in the setup passphrase field when the account check finishes", async () => {
    const gate = Promise.withResolvers<null>();
    renderApp("/setup", true, {
      readAccount: async () => {
        await gate.promise;
        return { kind: "anonymous" };
      },
    });
    const input = await screen.findByLabelText("はじめの合言葉");
    input.focus();
    expect(document.activeElement).toBe(input);

    await act(async () => { gate.resolve(null); });
    await waitFor(() => expect((screen.getByRole("button", { name: "確かめる" }) as HTMLButtonElement).disabled).toBe(false));
    expect(document.activeElement).toBe(input);
  });

  it.each([
    ["/terms", "利用規約"],
    ["/privacy", "プライバシーポリシー"],
  ] as const)("calls the legal operator API once when the session starts on %s", async (path, heading) => {
    const legalOperator = vi.fn(async () => ({ name: "テスト運営者" }));
    const { initialAccountReady } = renderApp(path, true, {
      legalOperator,
      readAccount: async () => concertAccount,
    });

    await waitFor(() => expect(legalOperator).toHaveBeenCalledTimes(1));
    await initialAccountReady;
    expect((await screen.findByRole("heading", { name: heading }))).toBeTruthy();
    expect(legalOperator).toHaveBeenCalledTimes(1);
  });

  it("navigates between the entry and sign-in, with a separate invitation entry", async () => {
    const { router } = renderApp("/");
    fireEvent.click(screen.getByRole("link", { name: "ログインへ" }));
    await screen.findByRole("heading", { name: "ログイン" });
    expect(router.state.location.pathname).toBe("/login");
    fireEvent.click(screen.getByRole("link", { name: "トップへ戻る" }));
    await screen.findByRole("heading", { name: "ライブの予定を、仲間と。" });
    await act(async () => { await router.navigate("/join?token=sample"); });
    await screen.findByRole("heading", { name: "招待から参加" });
    expect(router.state.location.search).toBe("?token=sample");
    await act(async () => { await router.navigate("/missing"); });
    await screen.findByRole("heading", { name: "ページが見つかりません" });
  });

  it("opens the legal screens without a session and without group tabs", async () => {
    const { router, initialAccountReady } = renderApp("/terms", true, {
      legalOperator: async () => ({ name: null }),
    });
    await initialAccountReady;

    expect((await screen.findByRole("heading", { name: "利用規約" }))).toBeTruthy();
    expect(router.state.location.pathname).toBe("/terms");
    expect(screen.queryByRole("navigation", { name: "グループのナビゲーション" })).toBeNull();

    fireEvent.click(screen.getByRole("link", { name: "プライバシーポリシー" }));
    expect((await screen.findByRole("heading", { name: "プライバシーポリシー" }))).toBeTruthy();
    expect(router.state.location.pathname).toBe("/privacy");
    expect(screen.queryByRole("navigation", { name: "グループのナビゲーション" })).toBeNull();
  });

  it("opens the faq screen on its group route", async () => {
    const { router, initialAccountReady } = renderApp("/groups/band/faq", true, catalogApiOverrides(), concertAccount.user.userId);
    await initialAccountReady;

    expect((await screen.findByRole("heading", { name: "よくある質問" }))).toBeTruthy();
    expect(router.state.location.pathname).toBe("/groups/band/faq");
    const navigation = screen.getByRole("navigation", { name: "グループのナビゲーション" });
    expect(within(navigation).getByRole("link", { name: /自分/u }).getAttribute("aria-current")).toBe("page");
  });

  it("connects the concert screen to the edit and setlist screens and back", async () => {
    const concert = concertDetail();
    const detailPath = `/groups/band/concerts/${concert.id}`;
    const { router, initialAccountReady } = renderApp(detailPath, true, catalogApiOverrides({
      concert: async () => concert,
    }));
    await initialAccountReady;

    expect((await screen.findByRole("heading", { name: "Spring Live" }))).toBeTruthy();
    expect(screen.getByRole("link", { name: "申込を追加" }).getAttribute("href"))
      .toBe(`/groups/band/ticket-applications/new?concertId=${encodeURIComponent(concert.id)}`);
    fireEvent.click(screen.getByRole("link", { name: "編集" }));
    expect((await screen.findByRole("heading", { name: "公演の編集" }))).toBeTruthy();
    expect(router.state.location.pathname).toBe(`${detailPath}/edit`);

    fireEvent.click(screen.getByRole("link", { name: "戻る" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(detailPath));
    expect((await screen.findByRole("heading", { name: "Spring Live" }))).toBeTruthy();

    fireEvent.click(screen.getByRole("link", { name: "セトリ" }));
    expect((await screen.findByRole("heading", { name: "セトリ" }))).toBeTruthy();
    expect(router.state.location.pathname).toBe(`${detailPath}/setlist`);

    fireEvent.click(screen.getByRole("button", { name: "戻る" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(detailPath));
    expect((await screen.findByRole("heading", { name: "Spring Live" }))).toBeTruthy();
  });

  it.each([
    ["merch-drafts/new", "品目を追加", "detail"],
    [`merch-drafts/${merchRouteDraftId}`, "品目を追加", "detail"],
    ["merch", "グッズ", "detail"],
    ["merch/buy", "買う物", "detail"],
    ["merch/requested", "頼んだ物", "merch"],
  ] as const)("opens the direct merch route %s and returns with the back button (MW-27)", async (subpath, heading, backTarget) => {
    const concert = concertDetail({ tour: { id: "tour", name: "Tour", merchSalesInfo: null, officialUrl: null } });
    const detailPath = `/groups/band/concerts/${concert.id}`;
    const { router, initialAccountReady } = renderApp(`${detailPath}/${subpath}`, true, merchRouteApiOverrides(concert));
    await initialAccountReady;

    expect((await screen.findByRole("heading", { name: heading }))).toBeTruthy();
    if (subpath === `merch-drafts/${merchRouteDraftId}`) {
      expect((screen.getByLabelText("品名") as HTMLInputElement).value).toBe("Tシャツ");
    }
    fireEvent.click(screen.getByRole("link", { name: "戻る" }));

    const expectedPath = backTarget === "merch" ? `${detailPath}/merch` : detailPath;
    await waitFor(() => expect(router.state.location.pathname).toBe(expectedPath));
  });

  it.each([
    ["merch-drafts/new"],
    [`merch-drafts/${merchRouteDraftId}`],
  ] as const)("keeps the frame while the direct merch draft route %s is loading (MW-27)", async (subpath) => {
    const concert = concertDetail({ tour: { id: "tour", name: "Tour", merchSalesInfo: null, officialUrl: null } });
    const detailPath = `/groups/band/concerts/${concert.id}`;
    const { initialAccountReady } = renderApp(`${detailPath}/${subpath}`, true, merchRouteApiOverrides(concert, {
      concert: async () => pendingPromise<never>(),
    }));
    await initialAccountReady;

    expect((await screen.findByText(/読み込んでいます/u))).toBeTruthy();
    expect(screen.getByRole("link", { name: "戻る" })).toBeTruthy();
  });

  it.each([
    ["merch"],
    ["merch/buy"],
    ["merch/requested"],
  ] as const)("keeps the frame while the direct merch route %s is loading (MW-27)", async (subpath) => {
    const concert = concertDetail({ tour: { id: "tour", name: "Tour", merchSalesInfo: null, officialUrl: null } });
    const detailPath = `/groups/band/concerts/${concert.id}`;
    const { initialAccountReady } = renderApp(`${detailPath}/${subpath}`, true, merchRouteApiOverrides(concert, {
      merchList: async () => pendingPromise<never>(),
    }));
    await initialAccountReady;

    expect((await screen.findByText(/読み込んでいます/u))).toBeTruthy();
    expect(screen.getByRole("link", { name: "戻る" })).toBeTruthy();
  });

  it("explains a missing concert on the direct merch list route without breaking the frame (MW-27)", async () => {
    const concert = concertDetail({ tour: { id: "tour", name: "Tour", merchSalesInfo: null, officialUrl: null } });
    const detailPath = `/groups/band/concerts/${concert.id}`;
    const { initialAccountReady } = renderApp(`${detailPath}/merch`, true, merchRouteApiOverrides(concert, {
      merchList: async () => { throw new RegistrationError(404, "not_found"); },
    }));
    await initialAccountReady;

    expect((await screen.findByText("公演が見つかりません。すでに削除されている可能性があります。"))).toBeTruthy();
    expect(screen.getByRole("link", { name: "戻る" })).toBeTruthy();
  });

  it.each([
    ["merch/buy", "買う物"],
    ["merch/requested", "頼んだ物"],
  ] as const)("explains a missing concert on the direct merch route %s without breaking the frame (MW-27)", async (subpath, heading) => {
    vi.useFakeTimers();
    try {
      const concert = concertDetail({ tour: { id: "tour", name: "Tour", merchSalesInfo: null, officialUrl: null } });
      const detailPath = `/groups/band/concerts/${concert.id}`;
      const { initialAccountReady } = renderApp(`${detailPath}/${subpath}`, true, merchRouteApiOverrides(concert, {
        merchList: async () => { throw new RegistrationError(404, "not_found"); },
      }));
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      await initialAccountReady;

      await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
      expect(screen.getByText("公演が見つかりません。すでに削除されている可能性があります。")).toBeTruthy();
      expect(screen.getByRole("heading", { name: heading })).toBeTruthy();
      expect(screen.getByRole("link", { name: "戻る" })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("explains a missing concert on the direct merch draft route without breaking the frame (MW-27)", async () => {
    const concert = concertDetail({ tour: { id: "tour", name: "Tour", merchSalesInfo: null, officialUrl: null } });
    const detailPath = `/groups/band/concerts/${concert.id}`;
    const { initialAccountReady } = renderApp(`${detailPath}/merch-drafts/new`, true, merchRouteApiOverrides(concert, {
      concert: async () => { throw new RegistrationError(404, "not_found"); },
    }));
    await initialAccountReady;

    expect((await screen.findByText("公演が見つかりません。すでに削除されている可能性があります。"))).toBeTruthy();
    expect(screen.getByRole("link", { name: "戻る" })).toBeTruthy();
  });

  it("explains a missing draft on the direct merch draft route without breaking the frame (MW-27)", async () => {
    const concert = concertDetail({ tour: { id: "tour", name: "Tour", merchSalesInfo: null, officialUrl: null } });
    const detailPath = `/groups/band/concerts/${concert.id}`;
    const { initialAccountReady } = renderApp(`${detailPath}/merch-drafts/${merchRouteDraftId}`, true, merchRouteApiOverrides(concert, {
      merchDrafts: async () => [],
    }));
    await initialAccountReady;

    expect((await screen.findByText("下書きが見つかりません。すでに確定か削除されています。"))).toBeTruthy();
    expect(screen.getByRole("link", { name: "戻る" })).toBeTruthy();
  });

  it("returns to the concert list after deleting a concert from the edit route", async () => {
    const concert = concertDetail();
    const deleteConcert = vi.fn(async () => null);
    const { router, initialAccountReady } = renderApp(`/groups/band/concerts/${concert.id}/edit`, true, catalogApiOverrides({
      concert: async () => concert,
      deleteConcert,
    }));
    await initialAccountReady;

    expect((await screen.findByRole("heading", { name: "公演の編集" }))).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "公演を削除" }));
    fireEvent.click(screen.getByRole("button", { name: "削除する" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band/concerts"));
    expect((await screen.findByRole("heading", { name: "公演" }))).toBeTruthy();
    expect(deleteConcert).toHaveBeenCalledExactlyOnceWith("band", concert.id);
  });

  it("returns to the concert list when a missing concert setlist URL is opened directly", async () => {
    const { router, initialAccountReady } = renderApp("/groups/band/concerts/missing/setlist", true, catalogApiOverrides({
      concert: async () => { throw new RegistrationError(404, "not_found"); },
    }));
    await initialAccountReady;

    expect((await screen.findByRole("alert")).textContent).toContain("公演が見つかりません");
    expect(screen.getByRole("link", { name: "公演一覧へ戻る" })).toBeTruthy();
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band/concerts"), { timeout: 2000 });
    expect((await screen.findByRole("heading", { name: "公演" }))).toBeTruthy();
  });

  it("returns to the protected path with its query and fragment and regates it on logout", async () => {
    const destination = "/groups/shared?view=next#upcoming";
    const { router, store, initialAccountReady } = renderApp(destination, true);
    await initialAccountReady;
    await screen.findByRole("heading", { name: "ログイン" });
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(new URLSearchParams(router.state.location.search).get("returnTo")).toBe(destination);
    act(() => { store.startSession("member"); });
    await screen.findByRole("heading", { name: "Shared" });
    expect(router.state.location).toMatchObject({ pathname: "/groups/shared", search: "?view=next", hash: "#upcoming" });
    act(() => { store.stopSession(); });
    await screen.findByRole("heading", { name: "ログイン" });
    expect(screen.queryByRole("heading", { name: "Shared" })).toBeNull();
  });

  it("falls back to the entry page instead of following an external return URL", async () => {
    const { router, store } = renderApp("/login?returnTo=https%3A%2F%2Fexternal.example%2F");
    await screen.findByRole("heading", { name: "ログイン" });
    act(() => { store.startSession("member"); });
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    await screen.findByRole("heading", { name: "ライブの予定を、仲間と。" });
  });

  it.each([
    ["edit", "公演の編集"],
    ["setlist", "セトリ"],
  ] as const)("preserves the concert %s destination through the login boundary", async (subpath, heading) => {
    const concert = concertDetail();
    const destination = `/groups/band/concerts/${concert.id}/${subpath}?from=detail#form`;
    const { router, store, initialAccountReady } = renderApp(destination, true, {
      ...catalogApiOverrides({ concert: async () => concert }),
      readAccount: undefined,
    });
    await initialAccountReady;
    await screen.findByRole("heading", { name: "ログイン" });
    await waitFor(() => expect(new URLSearchParams(router.state.location.search).get("returnTo")).toBe(destination));
    act(() => { store.startSession("member"); });
    expect((await screen.findByRole("heading", { name: heading }))).toBeTruthy();
    const { pathname, search, hash } = router.state.location;
    expect(pathname + search + hash).toBe(destination);
  });

  it("preserves a nested notification destination through the login boundary", async () => {
    const destination = "/groups/shared/ticket-applications/application?from=notification#reminder";
    const { router, store, initialAccountReady } = renderApp(destination, true);
    await initialAccountReady;
    await screen.findByRole("heading", { name: "ログイン" });
    await waitFor(() => expect(new URLSearchParams(router.state.location.search).get("returnTo")).toBe(destination));
    act(() => { store.startSession("member"); });
    await screen.findByRole("heading", { name: "申込" });
    const { pathname, search, hash } = router.state.location;
    expect(pathname + search + hash).toBe(destination);
  });

  it("keeps a same-origin invitation as an ordinary login return path", async () => {
    const destination = "/join?token=sample";
    const { router, store } = renderApp(`/login?${new URLSearchParams({ returnTo: destination })}`);
    act(() => { store.startSession("member"); });
    await screen.findByRole("heading", { name: "招待から参加" });
    expect(router.state.location).toMatchObject({ pathname: "/join", search: "?token=sample" });
  });

  it.each([
    "/join?token=sample",
    "/groups/shared/ticket-applications/application?from=notification#reminder",
  ])("accepts app path %s", (path) => {
    expect(safeReturnPath(path, origin)).toBe(path);
  });

  it.each([
    null, "", "groups/shared", "https://external.example/", `${origin}/groups/shared`,
    "//external.example", "/\\external.example", "/%2Fexternal.example", "/groups/..//external.example",
  ])("rejects non-app or ambiguous path %s", (path) => {
    expect(safeReturnPath(path, origin)).toBeNull();
  });

  it("accepts a same-origin application path as a notification destination", () => {
    const path = "/groups/shared/ticket-applications/application?from=notification#reminder";
    expect(safeNotificationReturnPath(path, origin)).toBe(path);
  });

  it.each([
    null, "", "/groups/shared", "/join?token=sample",
    "/groups/shared/ticket-applications", "/groups/shared/ticket-applications/application/edit",
    "/groups/shared/ticket-applications/%2fexternal", "/groups/share%5cd/ticket-applications/application",
    "/groups/shared/ticket-applications/%252fexternal", "/groups/share%255cd/ticket-applications/application",
    "/groups/other/../shared/ticket-applications/application",
    "/groups/other/%2e%2e/shared/ticket-applications/application",
    "/groups/shared/ticket-applications/%252e%252e",
    "/groups/shared//ticket-applications/application",
    "/groups/shared\\external/ticket-applications/application",
    "https://external.example/groups/shared/ticket-applications/application",
    "//external.example/groups/shared/ticket-applications/application",
  ])("rejects invalid notification destination %s", (path) => {
    expect(safeNotificationReturnPath(path, origin)).toBeNull();
  });

  it("does not follow an unrelated in-app return URL from the login page", async () => {
    const { router, store } = renderApp("/login?returnTo=%2Fgroups%2Fshared%2Fsettings");
    act(() => { store.startSession("member"); });
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
  });
});

describe("AW-21 attendance routes", () => {
  it("opens the attendance record URL directly", async () => {
    const concert = concertDetail({ id: "concert", title: "Past Live", date: "2026-12-20" });
    renderApp("/groups/band/attendances/attendance/record", true, catalogApiOverrides({
      concert: async () => concert,
      myAttendance: async () => myAttendanceFixture(),
      members: async () => [],
    }));

    expect(await screen.findByLabelText("座席")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Past Live" })).toBeTruthy();
    const navigation = screen.getByRole("navigation", { name: "グループのナビゲーション" });
    expect(within(navigation).getByRole("link", { name: "公演" }).getAttribute("aria-current")).toBe("page");
  });

  it.each([
    ["/groups/band?stub=concert&q=rock&year=2026", "/groups/band/concerts/concert", ""],
    ["/groups/band?album&q=rock&year=2026", "/me/attendances", "?tab=past"],
    ["/groups/band?album&stub=concert", "/groups/band/concerts/concert", ""],
  ])("moves the old home URL %s without carrying list filters", async (oldPath, pathname, search) => {
    const { router, initialAccountReady } = renderApp(oldPath, true, catalogApiOverrides({
      concert: async () => concertDetail({ id: "concert" }),
    }));
    await initialAccountReady;

    await waitFor(() => expect(router.state.location.pathname).toBe(pathname));
    expect(router.state.location.search).toBe(search);
    if (pathname === "/me/attendances") expect(router.state.location.state).toEqual(myGroupNavigationState("band"));
  });

  it("guides back to the concert list when an old stub URL names a missing concert", async () => {
    const { router, initialAccountReady } = renderApp("/groups/band?stub=missing", true, catalogApiOverrides({
      concert: async () => { throw new RegistrationError(404, "not_found"); },
    }));
    await initialAccountReady;

    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band/concerts/missing"));
    expect((await screen.findByRole("alert")).textContent).toContain("公演が見つかりません");
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band/concerts"), { timeout: 2000 });
  });

  it("protects the attendance record route behind the session boundary and returns after login", async () => {
    const destination = "/groups/band/attendances/attendance/record?from=direct#form";
    const concert = concertDetail({ id: "concert", date: "2026-12-20" });
    const { router, store, initialAccountReady } = renderApp(destination, true, {
      ...catalogApiOverrides({
        concert: async () => concert,
        myAttendance: async () => myAttendanceFixture(),
        members: async () => [],
      }),
      readAccount: undefined,
    });
    await initialAccountReady;

    await screen.findByRole("heading", { name: "ログイン" });
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(new URLSearchParams(router.state.location.search).get("returnTo")).toBe(destination);
    act(() => { store.startSession("member"); });
    expect((await screen.findByRole("heading", { name: "参戦記録" }))).toBeTruthy();
    const { pathname, search, hash } = router.state.location;
    expect(pathname + search + hash).toBe(destination);
  });

  it.each([
    ["/me/attendances", "自分の参戦"],
    ["/me/artist-summary", "アーティストごと"],
  ] as const)("protects %s behind the session boundary and returns after login", async (path, heading) => {
    const { router, store, initialAccountReady } = renderApp(path, true, {
      ...catalogApiOverrides(),
      readAccount: undefined,
    });
    await initialAccountReady;

    await screen.findByRole("heading", { name: "ログイン" });
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(new URLSearchParams(router.state.location.search).get("returnTo")).toBe(path);
    act(() => { store.startSession("member"); });
    expect((await screen.findByRole("heading", { name: heading }))).toBeTruthy();
    expect(router.state.location.pathname).toBe(path);
  });

  it.each(["/me/attendances", "/me/artist-summary"])("uses the first active shared group for a direct link to %s", async (path) => {
    renderApp(path, true, catalogApiOverrides({
      groups: async () => [
        groupEntry("disbanding", "shared", "disbanding"),
        groupEntry("shared"),
        groupEntry("personal", "personal"),
      ],
    }));

    const navigation = await screen.findByRole("navigation", { name: "グループのナビゲーション" });
    expect(within(navigation).getByRole("link", { name: "ホーム" }).getAttribute("href")).toBe("/groups/shared");
    expect(within(navigation).getByRole("link", { name: "公演" }).getAttribute("href")).toBe("/groups/shared/concerts");
    const own = within(navigation).getByRole("link", { name: "自分" });
    expect(own.getAttribute("href")).toBe("/groups/shared/account");
    expect(own.getAttribute("aria-current")).toBe("page");
  });

  it("keeps the valid origin group across S-18, its filters, S-19, and back", async () => {
    const { router, initialAccountReady } = renderApp(
      { pathname: "/me/attendances", search: "?tab=past", state: myGroupNavigationState("origin") },
      true,
      catalogApiOverrides({
        groups: async () => [groupEntry("shared"), groupEntry("origin")],
        attendanceYears: async () => [{ year: 2026, upcomingCount: 0, pastCount: 1 }],
      }),
    );
    await initialAccountReady;

    let navigation = await screen.findByRole("navigation", { name: "グループのナビゲーション" });
    expect(within(navigation).getByRole("link", { name: "ホーム" }).getAttribute("href")).toBe("/groups/origin");

    fireEvent.click(screen.getByRole("button", { name: "これから" }));
    await waitFor(() => expect(router.state.location.search).toBe("?tab=upcoming"));
    expect(router.state.location.state).toEqual(myGroupNavigationState("origin"));

    fireEvent.click(screen.getByRole("link", { name: "アーティストごとに見る" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/me/artist-summary"));
    expect(router.state.location.state).toEqual(myGroupNavigationState("origin"));
    navigation = await screen.findByRole("navigation", { name: "グループのナビゲーション" });
    expect(within(navigation).getByRole("link", { name: "ホーム" }).getAttribute("href")).toBe("/groups/origin");

    fireEvent.click(screen.getByRole("button", { name: "自分の参戦へ戻る" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/me/attendances"));
    expect(router.state.location.state).toEqual(myGroupNavigationState("origin"));
    navigation = await screen.findByRole("navigation", { name: "グループのナビゲーション" });
    expect(within(navigation).getByRole("link", { name: "ホーム" }).getAttribute("href")).toBe("/groups/origin");
  });

  it("prefers an active personal origin group because it is still a valid belonging group", async () => {
    renderApp(
      { pathname: "/me/attendances", state: myGroupNavigationState("personal-origin") },
      true,
      catalogApiOverrides({
        groups: async () => [groupEntry("shared"), groupEntry("personal-origin", "personal")],
      }),
    );

    const navigation = await screen.findByRole("navigation", { name: "グループのナビゲーション" });
    expect(within(navigation).getByRole("link", { name: "ホーム" }).getAttribute("href")).toBe("/groups/personal-origin");
  });

  it("keeps S-18 contents cross-group while the tabs point to the origin group", async () => {
    const myAttendances = vi.fn(async (filter: { when?: "upcoming" | "past" } = {}) => filter.when === "past" ? [] : [
      attendanceListItem({ attendanceId: "a", title: "Group A Live", groupId: "group-a", groupName: "Group A" }),
      attendanceListItem({ attendanceId: "b", title: "Group B Live", groupId: "group-b", groupName: "Group B" }),
    ]);
    renderApp(
      { pathname: "/me/attendances", state: myGroupNavigationState("origin") },
      true,
      catalogApiOverrides({
        groups: async () => [groupEntry("origin")],
        myAttendances,
      }),
    );

    expect(await screen.findByRole("link", { name: /Group A Live/u })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Group B Live/u })).toBeTruthy();
    expect(screen.getByText("Group A")).toBeTruthy();
    expect(screen.getByText("Group B")).toBeTruthy();
    expect(myAttendances).toHaveBeenCalledWith({ when: "upcoming" });
    expect(myAttendances).not.toHaveBeenCalledWith({ when: "upcoming", groupId: "origin" });
  });

  it.each([
    ["the origin group is gone", [groupEntry("shared")]],
    ["the origin group is disbanding", [groupEntry("shared"), groupEntry("origin", "shared", "disbanding")]],
  ])("falls back to the first active shared group when %s", async (_case, groups) => {
    renderApp(
      { pathname: "/me/attendances", state: myGroupNavigationState("origin") },
      true,
      catalogApiOverrides({ groups: async () => groups }),
    );

    const navigation = await screen.findByRole("navigation", { name: "グループのナビゲーション" });
    expect(within(navigation).getByRole("link", { name: "ホーム" }).getAttribute("href")).toBe("/groups/shared");
  });

  it.each(["/me/attendances", "/me/artist-summary"])("hides the tabs but keeps back when no active shared group exists for %s", async (path) => {
    renderApp(path, true, catalogApiOverrides({
      groups: async () => [groupEntry("personal", "personal"), groupEntry("old", "shared", "disbanding")],
    }));

    expect(await screen.findByRole("button", { name: /戻る/u })).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("navigation", { name: "グループのナビゲーション" })).toBeNull());
  });

  it("uses the fallback group home as the direct S-18 back destination", async () => {
    const { router } = renderApp("/me/attendances", true, catalogApiOverrides({
      groups: async () => [groupEntry("shared")],
    }));

    fireEvent.click(await screen.findByRole("button", { name: "戻る" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/shared"));
  });

  it("carries the home group from the all-tickets shelf link into S-18", async () => {
    const past = attendanceListItem();
    const { router } = renderApp("/groups/shared", true, catalogApiOverrides({
      groups: async () => [groupEntry("shared")],
      concerts: async (_groupId: string, when: "upcoming" | "past") => when === "upcoming" ? [concertListItem()] : [],
      myAttendances: async (filter: { when?: "upcoming" | "past"; groupId?: string } = {}) =>
        filter.when === "past" ? [past] : [],
    }));

    fireEvent.click(await screen.findByRole("link", { name: /すべて見る/u }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/me/attendances"));
    expect(router.state.location.search).toBe("?tab=past");
    expect(router.state.location.state).toEqual(myGroupNavigationState("shared"));
    const navigation = await screen.findByRole("navigation", { name: "グループのナビゲーション" });
    expect(within(navigation).getByRole("link", { name: "ホーム" }).getAttribute("href")).toBe("/groups/shared");
  });

  it("shows a deadline due today as 今日, not あと0日", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-08T10:00:00+09:00"));
    renderApp("/groups/shared", true, catalogApiOverrides({
      groups: async () => [groupEntry("shared")],
      concerts: async (_groupId: string, when: "upcoming" | "past") => when === "upcoming" ? [concertListItem()] : [],
      ticketApplications: async () => [{
        id: "application-1", concertId: "concert", applicantUserId: "user", saleName: "FC先行", quantity: 1,
        pickupMethod: "smart" as const, status: "applied" as const, displayStatus: "applied" as const,
        pickupAvailable: false, resultAnnouncedAt: "2027-01-08T16:00:00.000+09:00", paymentDeadline: null,
        pickupStartsAt: null, seatOrEntryNumber: null, concertTitle: "Spring Live", concertDate: "2027-01-10",
        applicantDisplayName: "User", createdAt: "2027-01-01T10:00:00.000+09:00", updatedAt: "2027-01-01T10:00:00.000+09:00",
      }],
    }));

    expect(await screen.findByText("今日")).toBeTruthy();
    expect(screen.queryByText("あと0日")).toBeNull();
  });
});
