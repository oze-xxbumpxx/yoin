// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountProvider } from "../../src/app/account-provider";
import { createRegistrationApi, RegistrationError } from "../../src/app/registration";
import { safeNotificationReturnPath, safeReturnPath } from "../../src/app/return-path";
import { appRoutes } from "../../src/app/routes";
import { createSessionStore } from "../../src/app/session";
import { SessionProvider } from "../../src/app/session-provider";
import { concertAccount, concertDetail } from "./concert-test-utils";

afterEach(cleanup);
const origin = window.location.origin;

type RegistrationApi = ReturnType<typeof createRegistrationApi>;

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

function renderApp(path: string, withAccount = false, apiOverrides: Partial<RegistrationApi> = {}) {
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] });
  const store = createSessionStore();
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
    group: async () => ({ id: "shared", name: "Shared", kind: "shared" as const, status: "active" as const, isOwner: false }),
    members: async () => [],
    concerts: async () => [],
    ticketApplications: async () => [],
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

  it("connects the concert screen to the edit and setlist screens and back", async () => {
    const concert = concertDetail();
    const detailPath = `/groups/band/concerts/${concert.id}`;
    const { router, initialAccountReady } = renderApp(detailPath, true, catalogApiOverrides({
      concert: async () => concert,
    }));
    await initialAccountReady;

    expect((await screen.findByRole("heading", { name: "Spring Live" }))).toBeTruthy();
    expect(screen.getByRole("link", { name: "申込を足す" }).getAttribute("href"))
      .toBe(`/groups/band/ticket-applications/new?concertId=${encodeURIComponent(concert.id)}`);
    fireEvent.click(screen.getByRole("link", { name: "編集" }));
    expect((await screen.findByRole("heading", { name: "Spring Liveの編集" }))).toBeTruthy();
    expect(router.state.location.pathname).toBe(`${detailPath}/edit`);

    fireEvent.click(screen.getByRole("link", { name: "戻る" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(detailPath));
    expect((await screen.findByRole("heading", { name: "Spring Live" }))).toBeTruthy();

    fireEvent.click(screen.getByRole("link", { name: "セトリ" }));
    expect((await screen.findByRole("heading", { name: "Spring Liveのセトリ" }))).toBeTruthy();
    expect(router.state.location.pathname).toBe(`${detailPath}/setlist`);

    fireEvent.click(screen.getByRole("link", { name: "戻る" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(detailPath));
    expect((await screen.findByRole("heading", { name: "Spring Live" }))).toBeTruthy();
  });

  it("returns to the concert list after deleting a concert from the edit route", async () => {
    const concert = concertDetail();
    const deleteConcert = vi.fn(async () => null);
    const { router, initialAccountReady } = renderApp(`/groups/band/concerts/${concert.id}/edit`, true, catalogApiOverrides({
      concert: async () => concert,
      deleteConcert,
    }));
    await initialAccountReady;

    expect((await screen.findByRole("heading", { name: "Spring Liveの編集" }))).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "この公演を消す" }));
    fireEvent.click(screen.getByRole("button", { name: "消す" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band/concerts"));
    expect((await screen.findByRole("heading", { name: "公演一覧" }))).toBeTruthy();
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
    expect((await screen.findByRole("heading", { name: "公演一覧" }))).toBeTruthy();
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
    ["edit", "Spring Liveの編集"],
    ["setlist", "Spring Liveのセトリ"],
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
