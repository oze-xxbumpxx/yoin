// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import type { RouteObject } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountProvider } from "../../src/app/account-provider";
import { ConcertDetail } from "../../src/app/concert-detail";
import { GroupHome } from "../../src/app/home";
import { GroupSwitch } from "../../src/app/group-switch";
import { readLastGroup } from "../../src/app/group-storage";
import { createRegistrationApi, RegistrationError } from "../../src/app/registration";
import type { MyGroup } from "../../src/app/registration";
import { Setup } from "../../src/app/setup";
import { createSessionStore } from "../../src/app/session";
import { SessionProvider } from "../../src/app/session-provider";
import { concertAccount, concertDetail, concertListItem } from "./concert-test-utils";

const origin = window.location.origin;

type RegistrationApi = ReturnType<typeof createRegistrationApi>;

function groupEntry(id: string, overrides: Partial<MyGroup> = {}): MyGroup {
  return {
    id,
    name: `Group ${id}`,
    kind: "shared",
    status: "active",
    isOwner: false,
    joinedAt: "2026-01-01T00:00:00+09:00",
    memberCount: 2,
    ...overrides,
  };
}

const switchGroups = [
  groupEntry("g1", { name: "いつもの4人", memberCount: 4 }),
  groupEntry("g2", { name: "大学の友だち", memberCount: 3 }),
  groupEntry("personal", { name: "自分だけ", kind: "personal", memberCount: 1 }),
];

function groupSwitchRoutes(): RouteObject[] {
  return [
    { path: "/groups/:groupId/switch", element: <GroupSwitch /> },
    { path: "/groups/:groupId", element: <GroupHome /> },
    { path: "/groups/:groupId/concerts/:concertId", element: <ConcertDetail /> },
  ];
}

function renderWithProviders(routes: RouteObject[], path: string, apiOverrides: Partial<RegistrationApi> = {}) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const store = createSessionStore();
  let finishInitialAccount: () => void = () => undefined;
  const initialAccountReady = new Promise<void>((resolve) => { finishInitialAccount = resolve; });
  const api = {
    ...createRegistrationApi(origin),
    groups: async () => switchGroups,
    group: async (id: string) => ({
      id,
      name: switchGroups.find((group) => group.id === id)?.name ?? id,
      kind: id === "personal" ? "personal" as const : "shared" as const,
      status: "active",
      isOwner: false,
    }),
    members: async () => [],
    concerts: async () => [],
    ticketApplications: async () => [],
    myAttendances: async () => [],
    pushSubscriptions: async () => [],
    createGroup: async () => ({ id: "created" }),
    ...apiOverrides,
    readAccount: async () => {
      setTimeout(finishInitialAccount, 0);
      if (apiOverrides.readAccount !== undefined) return apiOverrides.readAccount();
      return concertAccount;
    },
  };
  render(<AccountProvider store={store} api={api}><SessionProvider store={store}><RouterProvider router={router} /></SessionProvider></AccountProvider>);
  return { router, store, api, initialAccountReady };
}

function renderGroupSwitch(apiOverrides: Partial<RegistrationApi> = {}, path = "/groups/g1/switch") {
  return renderWithProviders(groupSwitchRoutes(), path, apiOverrides);
}

async function openCreateSheet() {
  fireEvent.click(await screen.findByRole("button", { name: "グループを作る" }));
  return await screen.findByRole("dialog", { name: "グループを作る" });
}

function validName(length: number) {
  return "🎸".repeat(length);
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolvePromise) => { resolve = resolvePromise; });
  return { promise, resolve };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe("GW-09 group switch list", () => {
  it("separates shared and personal groups, with member counts and the selected mark", async () => {
    renderGroupSwitch({
      groups: async () => [
        ...switchGroups,
        groupEntry("closing", { name: "閉じているグループ", status: "disbanding" }),
      ],
    });

    expect((await screen.findByRole("heading", { name: "グループの切り替え" }))).toBeTruthy();
    const shared = screen.getByRole("region", { name: "仲間と使うグループ" });
    const selected = within(shared).getByRole("button", { name: /いつもの4人/u });
    expect(selected.textContent).toContain("4人");
    expect(selected.textContent).toContain("選択中");
    expect(within(shared).getByRole("button", { name: /大学の友だち/u }).textContent).toContain("3人");
    expect(within(shared).queryByRole("button", { name: /閉じているグループ/u })).toBeNull();

    const personal = screen.getByRole("region", { name: "自分用" });
    const own = within(personal).getByRole("button", { name: /自分だけ/u });
    expect(own.textContent).toContain("ひとりで記録");
    expect(own.textContent).not.toContain("選択中");
  });
});

describe("GW-10 and GW-11 group selection", () => {
  it("remembers a selected shared group and opens its home", async () => {
    const { router, initialAccountReady } = renderGroupSwitch();
    await initialAccountReady;
    fireEvent.click(await screen.findByRole("button", { name: /大学の友だち/u }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/g2"));
    expect(readLastGroup("user")).toBe("g2");
    expect((await screen.findByRole("heading", { name: "大学の友だち" }))).toBeTruthy();
  });

  it("opens the personal group home with the shared home entries", async () => {
    const concert = concertListItem();
    const { router, initialAccountReady } = renderGroupSwitch({
      concerts: async (_groupId: string, when: "upcoming" | "past") => when === "upcoming" ? [concert] : [],
      concert: async (_groupId, concertId) => concertDetail({ id: concertId }),
      concertAttendances: async () => ({ attendances: [], invitedBy: [] }),
      merchSummary: async () => ({ itemCount: 0, myPurchaseCount: 0 }),
    });
    await initialAccountReady;
    fireEvent.click(await screen.findByRole("button", { name: /自分だけ/u }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/personal"));
    expect(readLastGroup("user")).toBe("personal");
    expect((await screen.findByRole("heading", { name: "自分だけ" }))).toBeTruthy();
    expect(screen.getByRole("link", { name: "＋この公演の申込を追加" }).getAttribute("href")).toBe(`/groups/personal/ticket-applications/new?concertId=${encodeURIComponent(concert.id)}`);
    expect(screen.getByRole("heading", { name: "行った公演" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "公演" }).getAttribute("href")).toBe("/groups/personal/concerts");

    fireEvent.click(screen.getByRole("link", { name: `次の公演 ${concert.title}` }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/groups/personal/concerts/${concert.id}`));
    expect((await screen.findByRole("heading", { name: concert.title }))).toBeTruthy();
    expect(screen.getByRole("link", { name: /^セトリ/u }).getAttribute("href")).toBe(`/groups/personal/concerts/${concert.id}/setlist`);
    expect(screen.getByRole("link", { name: /^グッズ/u }).getAttribute("href")).toBe(`/groups/personal/concerts/${concert.id}/merch`);
    expect(screen.getByRole("button", { name: "行く" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "申込を追加" })).toBeTruthy();
  });
});

describe("GW-12 group creation", () => {
  it("posts once, remembers the created group, and opens its home", async () => {
    const createGroup = vi.fn<RegistrationApi["createGroup"]>(async () => ({ id: "created" }));
    const { router, initialAccountReady } = renderGroupSwitch({ createGroup });
    await initialAccountReady;
    const dialog = await openCreateSheet();
    fireEvent.change(within(dialog).getByLabelText("グループの名前"), { target: { value: "大学の友だち" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "作る" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/created"));
    expect(createGroup).toHaveBeenCalledTimes(1);
    const input = createGroup.mock.calls[0][0];
    expect(input.name).toBe("大学の友だち");
    expect(input.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
    expect(readLastGroup("user")).toBe("created");
  });

  it("uses POST /api/groups with the planned JSON body in the API client", async () => {
    const id = "00000000-0000-7000-8000-000000000001";
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ id }, { status: 201 }));
    const api = createRegistrationApi(origin, fetcher);

    await expect(api.createGroup({ id, name: "大学の友だち" })).resolves.toEqual({ id });

    expect(fetcher).toHaveBeenCalledTimes(1);
    const request = fetcher.mock.calls[0][0] as Request;
    expect(request.url).toBe(`${origin}/api/groups`);
    expect(request.method).toBe("POST");
    expect(await request.json()).toEqual({ id, name: "大学の友だち" });
  });
});

describe("GW-13 group creation wording and validation", () => {
  it("shows the agreed note, rejects blank and 51 characters locally, and accepts 50 characters", async () => {
    const createGroup = vi.fn<RegistrationApi["createGroup"]>(async () => ({ id: "created" }));
    const { router, initialAccountReady } = renderGroupSwitch({ createGroup });
    await initialAccountReady;
    const dialog = await openCreateSheet();
    expect(within(dialog).getByText("作ったあと、招待リンクでメンバーを招待できます。")).toBeTruthy();

    const input = within(dialog).getByLabelText("グループの名前") as HTMLInputElement;
    for (const value of ["   ", validName(51)]) {
      fireEvent.change(input, { target: { value } });
      fireEvent.click(within(dialog).getByRole("button", { name: "作る" }));
      expect((await within(dialog).findByRole("alert")).textContent).toBe("入力内容を確かめてください。");
      expect(createGroup).not.toHaveBeenCalled();
      expect(input.value).toBe(value);
    }

    const accepted = validName(50);
    fireEvent.change(input, { target: { value: accepted } });
    fireEvent.click(within(dialog).getByRole("button", { name: "作る" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/created"));
    expect(createGroup).toHaveBeenCalledTimes(1);
    expect(createGroup.mock.calls[0][0].name).toBe(accepted);
  });
});

describe("GW-14 group creation failure", () => {
  it.each([
    ["422", new RegistrationError(422, "invalid_input"), "入力内容を確かめてください。"],
    ["network", new Error("secret connection detail"), "通信を確かめて、時間をおいてもう一度お試しください。"],
  ] as const)("keeps the input and shows a generic message after %s failure", async (_kind, failure, message) => {
    const createGroup = vi.fn<RegistrationApi["createGroup"]>().mockRejectedValue(failure);
    const { initialAccountReady } = renderGroupSwitch({ createGroup });
    await initialAccountReady;
    const dialog = await openCreateSheet();
    const input = within(dialog).getByLabelText("グループの名前") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "大学の友だち" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "作る" }));

    expect((await within(dialog).findByRole("alert")).textContent).toBe(message);
    expect(screen.queryByText(/secret connection detail/u)).toBeNull();
    expect(input.value).toBe("大学の友だち");
    await waitFor(() => expect((within(dialog).getByRole("button", { name: "作る" }) as HTMLButtonElement).disabled).toBe(false));
  });

  it("uses the same request ID when retrying an unchanged name after a failure", async () => {
    const createGroup = vi.fn<RegistrationApi["createGroup"]>()
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce({ id: "created" });
    const { router, initialAccountReady } = renderGroupSwitch({ createGroup });
    await initialAccountReady;
    const dialog = await openCreateSheet();
    fireEvent.change(within(dialog).getByLabelText("グループの名前"), { target: { value: "大学の友だち" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "作る" }));
    await within(dialog).findByRole("alert");
    fireEvent.click(within(dialog).getByRole("button", { name: "作る" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/created"));
    expect(createGroup).toHaveBeenCalledTimes(2);
    expect(createGroup.mock.calls[0][0].id).toBe(createGroup.mock.calls[1][0].id);
  });

  it("uses the same request ID when the sheet is closed and reopened after a failure", async () => {
    const createGroup = vi.fn<RegistrationApi["createGroup"]>()
      .mockRejectedValueOnce(new Error("network"))
      .mockRejectedValueOnce(new Error("network"));
    const { initialAccountReady } = renderGroupSwitch({ createGroup });
    await initialAccountReady;
    const firstDialog = await openCreateSheet();
    fireEvent.change(within(firstDialog).getByLabelText("グループの名前"), { target: { value: "大学の友だち" } });
    fireEvent.click(within(firstDialog).getByRole("button", { name: "作る" }));
    await within(firstDialog).findByRole("alert");
    fireEvent.click(firstDialog, { clientX: -1, clientY: -1 });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "グループを作る" })).toBeNull());

    const secondDialog = await openCreateSheet();
    fireEvent.change(within(secondDialog).getByLabelText("グループの名前"), { target: { value: "大学の友だち" } });
    fireEvent.click(within(secondDialog).getByRole("button", { name: "作る" }));
    await within(secondDialog).findByRole("alert");

    expect(createGroup).toHaveBeenCalledTimes(2);
    expect(createGroup.mock.calls[0][0].id).toBe(createGroup.mock.calls[1][0].id);
  });
});

describe("GW-15 duplicate group creation submit", () => {
  it("sends only one POST when the submit button is pressed twice while pending", async () => {
    const pending = deferred<{ id: string }>();
    const createGroup = vi.fn<RegistrationApi["createGroup"]>(() => pending.promise);
    const { router, initialAccountReady } = renderGroupSwitch({ createGroup });
    await initialAccountReady;
    const dialog = await openCreateSheet();
    fireEvent.change(within(dialog).getByLabelText("グループの名前"), { target: { value: "大学の友だち" } });
    const submit = within(dialog).getByRole("button", { name: /作る|作っています/u });
    fireEvent.click(submit);
    fireEvent.click(submit);

    expect(createGroup).toHaveBeenCalledTimes(1);
    await act(async () => { pending.resolve({ id: "created" }); });
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/created"));
    expect(createGroup).toHaveBeenCalledTimes(1);
  });
});

describe("initial setup group name boundary", () => {
  it("rejects 51 characters and accepts 50 characters in initial setup", async () => {
    vi.stubGlobal("PublicKeyCredential", class {});
    const registerPasskey = vi.fn<RegistrationApi["registerPasskey"]>(async () => {});
    const completeSetup = vi.fn<RegistrationApi["completeSetup"]>(async () => ({ userId: "owner", groupId: "setup-group" }));
    const routes: RouteObject[] = [
      { path: "/setup", element: <Setup /> },
      { path: "/groups/:groupId", element: <p>セットアップ後のホーム</p> },
    ];
    const { router, initialAccountReady } = renderWithProviders(routes, "/setup", {
      verifySetup: async () => ({ ownerExists: false }),
      registerPasskey,
      completeSetup,
    });
    await initialAccountReady;

    const verify = screen.getByRole("button", { name: "確かめる" }) as HTMLButtonElement;
    await waitFor(() => expect(verify.disabled).toBe(false));
    fireEvent.change(screen.getByLabelText("はじめの合言葉"), { target: { value: "fixture" } });
    fireEvent.click(verify);
    const groupName = await screen.findByLabelText("グループ名") as HTMLInputElement;
    const displayName = screen.getByLabelText("表示名");
    fireEvent.change(displayName, { target: { value: "Owner" } });

    fireEvent.change(groupName, { target: { value: validName(51) } });
    fireEvent.click(screen.getByRole("button", { name: "パスキーを登録して始める" }));
    expect((await screen.findByRole("alert")).textContent).toBe("入力内容を確かめてください。");
    expect(registerPasskey).not.toHaveBeenCalled();
    expect(completeSetup).not.toHaveBeenCalled();

    fireEvent.change(groupName, { target: { value: validName(50) } });
    fireEvent.click(screen.getByRole("button", { name: "パスキーを登録して始める" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/setup-group"));
    expect(registerPasskey).toHaveBeenCalledTimes(1);
    expect(completeSetup).toHaveBeenCalledTimes(1);
    expect(completeSetup.mock.calls[0][0].groupName).toBe(validName(50));
  });
});

describe("create sheet focus", () => {
  // iPhoneは押した操作の中で焦点を移さないとキーボードが開かないので、clickから戻った時点で確かめる。
  it("focuses the name field within the tap", async () => {
    renderGroupSwitch();
    const button = await screen.findByRole("button", { name: "グループを作る" });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
    button.click();
    const focused = document.activeElement;
    vi.unstubAllGlobals();

    expect(focused).toBe(screen.getByRole("textbox"));
  });
});
