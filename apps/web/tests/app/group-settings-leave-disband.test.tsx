// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountProvider } from "../../src/app/account-provider";
import { appQueryKeys } from "../../src/app/app-cache";
import { GroupSettings } from "../../src/app/group-settings";
import { readLastGroup, writeLastGroup } from "../../src/app/group-storage";
import { createRegistrationApi, RegistrationError } from "../../src/app/registration";
import type { ErasureActiveTicket, ErasureLostCounts, ErasurePreview, Group, Member, MyGroup, RemovalPreview } from "../../src/app/registration";
import { createSessionStore } from "../../src/app/session";
import { SessionProvider } from "../../src/app/session-provider";
import { concertAccount } from "./concert-test-utils";

type RegistrationApi = ReturnType<typeof createRegistrationApi>;

function group(overrides: Partial<Group> = {}): Group {
  return {
    id: "band",
    name: "いつもの4人",
    kind: "shared",
    status: "active",
    isOwner: true,
    ...overrides,
  };
}

function member(overrides: Partial<Member> = {}): Member {
  return {
    userId: "user",
    displayName: "しろ",
    joinedAt: "2027-01-01T00:00:00+09:00",
    isOwner: true,
    ...overrides,
  };
}

function emptyLostCounts(): ErasureLostCounts {
  return {
    attendances: 0,
    companions: 0,
    ticketApplications: 0,
    ticketDistributions: 0,
    merchRequests: 0,
    merchDrafts: 0,
    merchBuyerAssignments: 0,
    catalogDrafts: 0,
    changeNotices: 0,
    concerts: 0,
    merchItems: 0,
    members: 0,
    reminders: 0,
    pushSubscriptions: 0,
  };
}

function preview(overrides: { lost?: Partial<ErasureLostCounts>; keptAttendances?: number; activeTickets?: ErasureActiveTicket[] } = {}): ErasurePreview {
  return {
    lost: { ...emptyLostCounts(), ...overrides.lost },
    kept: { attendances: overrides.keptAttendances ?? 0 },
    activeTickets: overrides.activeTickets ?? [],
  };
}

function removalPreview(overrides: { lost?: Partial<ErasureLostCounts>; keptAttendances?: number; activeTickets?: ErasureActiveTicket[]; nextOwnerCandidates?: RemovalPreview["nextOwnerCandidates"] } = {}): RemovalPreview {
  return {
    ...preview(overrides),
    nextOwnerCandidates: overrides.nextOwnerCandidates ?? null,
  };
}

function personalGroup(): MyGroup {
  return {
    id: "personal",
    name: "自分だけ",
    kind: "personal",
    status: "active",
    isOwner: false,
    joinedAt: "2027-01-01T00:00:00+09:00",
    memberCount: 1,
  };
}

function sharedMyGroup(): MyGroup {
  return {
    id: "band",
    name: "いつもの4人",
    kind: "shared",
    status: "active",
    isOwner: true,
    joinedAt: "2027-01-01T00:00:00+09:00",
    memberCount: 3,
  };
}

function renderGroupSettings(overrides: Partial<RegistrationApi> = {}) {
  const router = createMemoryRouter([
    { path: "/groups/:groupId/settings", element: <GroupSettings /> },
    { path: "/groups/:groupId", element: <div>group home</div> },
    { path: "/groups/:groupId/switch", element: <div>group switch</div> },
  ], { initialEntries: ["/groups/band/settings"] });
  const store = createSessionStore();
  store.startSession(concertAccount.user.userId);
  const api: RegistrationApi = {
    ...createRegistrationApi(window.location.origin),
    readAccount: async () => concertAccount,
    group: async () => group(),
    members: async () => [member(), member({ userId: "user-b", displayName: "Ben", isOwner: false })],
    groups: async () => [personalGroup()],
    removalPreview: async () => removalPreview(),
    removeMember: async () => ({ accepted: true }),
    disbandPreview: async () => preview(),
    disbandGroup: async () => ({ accepted: true }),
    ...overrides,
  };
  render(
    <AccountProvider store={store} api={api}>
      <SessionProvider store={store}>
        <RouterProvider router={router} />
      </SessionProvider>
    </AccountProvider>,
  );
  return { router, store, api };
}

async function openLeaveConfirm() {
  const row = await screen.findByRole("button", { name: /グループを抜ける/u });
  await waitFor(() => expect((row as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(row);
  await screen.findByRole("heading", { name: "グループを抜ける" });
}

async function openDisbandConfirm() {
  const row = await screen.findByRole("button", { name: "グループを解散する" });
  await waitFor(() => expect((row as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(row);
  await screen.findByRole("heading", { name: "グループを解散する" });
  return await screen.findByLabelText("グループ名") as HTMLInputElement;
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

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("GW-21 count rows", () => {
  it("shows only rows with one or more items", async () => {
    renderGroupSettings({
      removalPreview: async () => removalPreview({
        lost: { attendances: 0, ticketApplications: 2, merchRequests: 3, merchDrafts: 1, catalogDrafts: 2 },
        keptAttendances: 0,
      }),
    });

    await openLeaveConfirm();

    const ticketRow = (await screen.findByText("あなたのチケットの申込")).closest("li");
    expect(ticketRow?.textContent).toContain("2件");
    const merchRow = screen.getByText("頼んだグッズと下書き").closest("li");
    expect(merchRow?.textContent).toContain("4件");
    const catalogRow = screen.getByText("公演やセトリの下書き").closest("li");
    expect(catalogRow?.textContent).toContain("2件");
    expect(screen.queryByText("これからの参戦")).toBeNull();
    expect(screen.queryByText("行った公演の参戦（自分だけが見られます）")).toBeNull();
  });

  it("hides the disband kept note when there are no past attendances", async () => {
    renderGroupSettings({
      disbandPreview: async () => preview({ lost: { members: 1 }, keptAttendances: 0 }),
    });

    await openDisbandConfirm();

    expect(await screen.findByText("消えるもの")).toBeTruthy();
    expect(screen.queryByText("残るもの")).toBeNull();
    expect(screen.queryByText("それぞれ本人だけが見られます")).toBeNull();
  });
});

describe("GW-22 active tickets", () => {
  it("shows the concert, quantity, and recipients above the counts", async () => {
    renderGroupSettings({
      removalPreview: async () => removalPreview({
        lost: { ticketApplications: 1 },
        activeTickets: [
          { concertName: "Spring Live", date: "2027-01-10", quantity: 2, recipientDisplayName: "Aya、母" },
          { concertName: "Solo Live", date: "2027-02-03", quantity: 1, recipientDisplayName: "" },
        ],
      }),
    });

    await openLeaveConfirm();

    const warning = await screen.findByRole("region", { name: "これからの当選チケットがあります" });
    expect(warning.textContent).toContain("1/10 Spring Liveのチケット2枚の記録が消えます。Aya、母に渡す分を含みます。");
    expect(warning.querySelectorAll("li")[1]?.textContent).toBe("2/3 Solo Liveのチケット1枚の記録が消えます。");
    const lostHeading = screen.getByText("消えるもの");
    expect(warning.compareDocumentPosition(lostHeading) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  });
});

describe("GW-23 next owner", () => {
  it("selects the first candidate initially and sends the chosen candidate", async () => {
    const removeMember = vi.fn<RegistrationApi["removeMember"]>(async () => ({ accepted: true }));
    renderGroupSettings({
      removalPreview: async () => removalPreview({
        nextOwnerCandidates: [
          { userId: "user-b", displayName: "Ben" },
          { userId: "user-c", displayName: "Cloe" },
        ],
      }),
      removeMember,
    });

    await openLeaveConfirm();

    const first = await screen.findByRole("radio", { name: /Ben/u }) as HTMLInputElement;
    expect(first.checked).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: /Cloe/u }));
    fireEvent.click(screen.getByRole("button", { name: "Cloeに引き継いで抜ける" }));

    await waitFor(() => expect(removeMember).toHaveBeenCalledWith("band", "user", { nextOwnerUserId: "user-c" }));
  });
});

describe("GW-24 last member", () => {
  it("guides the owner to disband instead of leaving when there is no candidate", async () => {
    const disbandPreview = vi.fn<RegistrationApi["disbandPreview"]>(async () => preview());
    renderGroupSettings({
      removalPreview: async () => removalPreview({ nextOwnerCandidates: [] }),
      disbandPreview,
    });

    await openLeaveConfirm();

    expect(await screen.findByRole("heading", { name: "あなたが最後のメンバーです" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "グループを抜ける" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "解散の内容を確かめる" }));

    expect(await screen.findByRole("heading", { name: "グループを解散する" })).toBeTruthy();
    await waitFor(() => expect(disbandPreview).toHaveBeenCalledTimes(1));
  });
});

describe("GW-25 accepted leave", () => {
  it("sends once, clears the last group, and opens the next group", async () => {
    const accepted = deferred<{ accepted: boolean }>();
    const removeMember = vi.fn<RegistrationApi["removeMember"]>(() => accepted.promise);
    writeLastGroup("user", "band");
    const { router, store } = renderGroupSettings({
      group: async () => group({ isOwner: false }),
      removalPreview: async () => removalPreview({ nextOwnerCandidates: null }),
      removeMember,
    });

    await waitFor(() => expect(store.getSnapshot()).not.toBeNull());
    const session = store.getSnapshot()!;
    const cachedKeys = [
      appQueryKeys.home(session, "band"),
      appQueryKeys.concertList(session, "band"),
      appQueryKeys.attendanceList(session, null),
      appQueryKeys.artistSummary(session),
      appQueryKeys.guideGroups(session),
    ];
    for (const key of cachedKeys) session.queryClient.setQueryData(key, "stale");
    await openLeaveConfirm();
    const submit = await screen.findByRole("button", { name: "グループを抜ける" });
    fireEvent.click(submit);
    fireEvent.click(submit);

    expect(removeMember).toHaveBeenCalledTimes(1);
    expect(removeMember).toHaveBeenCalledWith("band", "user");
    accepted.resolve({ accepted: true });

    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/personal"));
    expect(readLastGroup("user")).toBe("personal");
    for (const key of cachedKeys) expect(session.queryClient.getQueryData(key)).toBeUndefined();
  });

  it("offers resend after the response is lost and treats the retry as accepted", async () => {
    const removeMember = vi.fn<RegistrationApi["removeMember"]>()
      .mockRejectedValueOnce(new Error("secret connection token"))
      .mockResolvedValueOnce({ accepted: true });
    writeLastGroup("user", "band");
    const { router } = renderGroupSettings({
      group: async () => group({ isOwner: false }),
      removalPreview: async () => removalPreview({ nextOwnerCandidates: null }),
      removeMember,
    });

    await openLeaveConfirm();
    fireEvent.click(await screen.findByRole("button", { name: "グループを抜ける" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("送信できたか分かりません。受け付け済みなら、もう一度送ると先へ進めます。");
    expect(alert.textContent).not.toContain("secret connection token");
    fireEvent.click(screen.getByRole("button", { name: "もう一度送る" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/personal"));
    expect(removeMember).toHaveBeenCalledTimes(2);
  });

  it("opens the next group when a resent leave finished while the response was lost", async () => {
    const removeMember = vi.fn<RegistrationApi["removeMember"]>()
      .mockRejectedValueOnce(new Error("response lost"))
      .mockRejectedValueOnce(new RegistrationError(404, "not_found"));
    writeLastGroup("user", "band");
    const { router } = renderGroupSettings({
      group: async () => group({ isOwner: false }),
      removalPreview: async () => removalPreview({ nextOwnerCandidates: null }),
      removeMember,
    });

    await openLeaveConfirm();
    fireEvent.click(await screen.findByRole("button", { name: "グループを抜ける" }));
    fireEvent.click(await screen.findByRole("button", { name: "もう一度送る" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/personal"));
    expect(readLastGroup("user")).toBe("personal");
    expect(removeMember).toHaveBeenCalledTimes(2);
  });
});

describe("GW-26 invalid next owner", () => {
  it("reloads the confirmation and shows the latest candidates after not_found", async () => {
    const firstPreview = removalPreview({
      nextOwnerCandidates: [
        { userId: "user-b", displayName: "Ben" },
        { userId: "user-c", displayName: "Cloe" },
        { userId: "user-d", displayName: "Dana" },
      ],
    });
    const latestPreview = removalPreview({
      nextOwnerCandidates: [
        { userId: "user-c", displayName: "Cloe" },
        { userId: "user-d", displayName: "Dana" },
      ],
    });
    const readPreview = vi.fn<RegistrationApi["removalPreview"]>()
      .mockResolvedValueOnce(firstPreview)
      .mockResolvedValueOnce(latestPreview);
    const removeMember = vi.fn<RegistrationApi["removeMember"]>(async () => {
      throw new RegistrationError(404, "not_found");
    });
    renderGroupSettings({
      removalPreview: readPreview,
      removeMember,
      groups: async () => [sharedMyGroup(), personalGroup()],
    });

    await openLeaveConfirm();
    fireEvent.click(await screen.findByRole("radio", { name: /Dana/u }));
    fireEvent.click(screen.getByRole("button", { name: "Danaに引き継いで抜ける" }));

    expect((await screen.findByRole("alert")).textContent).toBe("次のオーナーの候補が変わりました。最新の候補を確かめてください。");
    await waitFor(() => expect(readPreview).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("radio", { name: /Dana/u })).toBeTruthy();
    expect(screen.queryByRole("radio", { name: /Ben/u })).toBeNull();
    const latestFirst = screen.getByRole("radio", { name: /Cloe/u }) as HTMLInputElement;
    expect(latestFirst.checked).toBe(true);
    expect((screen.getByRole("radio", { name: /Dana/u }) as HTMLInputElement).checked).toBe(false);
  });
});

describe("GW-27 disband name input", () => {
  it("keeps the button disabled for a different name and accepts surrounding whitespace", async () => {
    const disbandGroup = vi.fn<RegistrationApi["disbandGroup"]>(async () => ({ accepted: true }));
    const { store } = renderGroupSettings({ disbandGroup });

    await waitFor(() => expect(store.getSnapshot()).not.toBeNull());
    const session = store.getSnapshot()!;
    const cachedKeys = [
      appQueryKeys.home(session, "band"),
      appQueryKeys.concertList(session, "band"),
      appQueryKeys.attendanceList(session, null),
      appQueryKeys.artistSummary(session),
      appQueryKeys.guideGroups(session),
    ];
    for (const key of cachedKeys) session.queryClient.setQueryData(key, "stale");
    const input = await openDisbandConfirm();
    const submit = screen.getByRole("button", { name: "解散する" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.change(input, { target: { value: "別の名前" } });
    expect(submit.disabled).toBe(true);
    fireEvent.change(input, { target: { value: "  いつもの4人  " } });
    expect(submit.disabled).toBe(false);

    fireEvent.click(submit);

    await waitFor(() => expect(disbandGroup).toHaveBeenCalledWith("band", { name: "いつもの4人" }));
    for (const key of cachedKeys) await waitFor(() => expect(session.queryClient.getQueryData(key)).toBeUndefined());
  });
});

describe("GW-28 disband stale_version", () => {
  it("reloads the group name, clears the input, prevents duplicate submits, and can be retried", async () => {
    let currentName = "いつもの4人";
    const readGroup = vi.fn<RegistrationApi["group"]>(async () => group({ name: currentName }));
    const readPreview = vi.fn<RegistrationApi["disbandPreview"]>()
      .mockResolvedValueOnce(preview())
      .mockResolvedValueOnce(preview({
        lost: { ticketApplications: 1 },
        activeTickets: [
          { concertName: "Spring Live", date: "2027-01-10", quantity: 2, recipientDisplayName: "Aya" },
        ],
      }));
    const firstSubmit = deferred<{ accepted: boolean }>();
    const disbandGroup = vi.fn<RegistrationApi["disbandGroup"]>()
      .mockImplementationOnce(() => firstSubmit.promise)
      .mockResolvedValueOnce({ accepted: true });
    writeLastGroup("user", "band");
    const { router } = renderGroupSettings({ group: readGroup, disbandGroup, disbandPreview: readPreview });

    const input = await openDisbandConfirm();
    fireEvent.change(input, { target: { value: "いつもの4人" } });
    const submit = screen.getByRole("button", { name: "解散する" });
    fireEvent.click(submit);
    fireEvent.click(submit);
    expect(disbandGroup).toHaveBeenCalledTimes(1);

    currentName = "新しい名前";
    firstSubmit.reject(new RegistrationError(409, "stale_version"));

    await waitFor(() => expect(readGroup).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(readPreview).toHaveBeenCalledTimes(2));
    expect((await screen.findByRole("region", { name: "これからの当選チケットがあります" })).textContent).toContain("1/10 Spring Liveのチケット2枚の記録が消えます。Ayaに渡す分を含みます。");
    await waitFor(() => expect((screen.getByLabelText("グループ名") as HTMLInputElement).value).toBe(""));
    expect(screen.getByText("確かめのため、グループ名「新しい名前」を入力してください。")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("グループ名"), { target: { value: "新しい名前" } });
    fireEvent.click(screen.getByRole("button", { name: "解散する" }));

    await waitFor(() => expect(disbandGroup).toHaveBeenCalledTimes(2));
    expect(disbandGroup).toHaveBeenLastCalledWith("band", { name: "新しい名前" });
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band/switch"));
    expect(readLastGroup("user")).toBeNull();
  });

  it("opens the switcher when a resent disband finished while the response was lost", async () => {
    const disbandGroup = vi.fn<RegistrationApi["disbandGroup"]>()
      .mockRejectedValueOnce(new Error("response lost"))
      .mockRejectedValueOnce(new RegistrationError(404, "not_found"));
    writeLastGroup("user", "band");
    const { router } = renderGroupSettings({ disbandGroup });

    const input = await openDisbandConfirm();
    fireEvent.change(input, { target: { value: "いつもの4人" } });
    fireEvent.click(screen.getByRole("button", { name: "解散する" }));
    fireEvent.click(await screen.findByRole("button", { name: "もう一度送る" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band/switch"));
    expect(readLastGroup("user")).toBeNull();
    expect(disbandGroup).toHaveBeenCalledTimes(2);
  });
});

describe("S-28 faq entries in group confirmations", () => {
  it("opens the faq over the leave confirmation without changing the route and keeps the selected next owner", async () => {
    const { router } = renderGroupSettings({
      removalPreview: async () => removalPreview({
        nextOwnerCandidates: [
          { userId: "user-b", displayName: "Ben" },
          { userId: "user-c", displayName: "Cloe" },
        ],
      }),
    });

    await openLeaveConfirm();
    fireEvent.click(await screen.findByRole("radio", { name: /Cloe/u }));
    fireEvent.click(screen.getByRole("button", { name: "よくある質問を見る" }));

    expect(await screen.findByRole("heading", { name: "よくある質問" })).toBeTruthy();
    expect(screen.getByText("どの操作も元には戻せません。実行する前の画面で、消えるものと残るものを件数つきで確かめられます。")).toBeTruthy();
    expect(router.state.location.pathname).toBe("/groups/band/settings");

    fireEvent.click(screen.getByRole("button", { name: "戻る" }));

    expect(await screen.findByRole("heading", { name: "グループを抜ける" })).toBeTruthy();
    expect((screen.getByRole("radio", { name: /Cloe/u }) as HTMLInputElement).checked).toBe(true);
  });

  it("keeps the typed group name after opening the faq from the disband confirmation", async () => {
    renderGroupSettings();

    const input = await openDisbandConfirm();
    fireEvent.change(input, { target: { value: "入力中の名前" } });
    fireEvent.click(screen.getByRole("button", { name: "よくある質問を見る" }));

    expect(await screen.findByRole("heading", { name: "よくある質問" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "戻る" }));

    expect(await screen.findByRole("heading", { name: "グループを解散する" })).toBeTruthy();
    expect((screen.getByLabelText("グループ名") as HTMLInputElement).value).toBe("入力中の名前");
  });

  it("disables the faq entries while a leave or disband request is pending", async () => {
    const pendingLeave = deferred<{ accepted: boolean }>();
    renderGroupSettings({
      group: async () => group({ isOwner: false }),
      removalPreview: async () => removalPreview({ nextOwnerCandidates: null }),
      removeMember: vi.fn<RegistrationApi["removeMember"]>(() => pendingLeave.promise),
    });

    await openLeaveConfirm();
    fireEvent.click(screen.getByRole("button", { name: "グループを抜ける" }));
    expect((screen.getByRole("button", { name: "よくある質問を見る" }) as HTMLButtonElement).disabled).toBe(true);
    pendingLeave.resolve({ accepted: true });
    await waitFor(() => expect(screen.queryByRole("button", { name: "よくある質問を見る" })).toBeNull());

    cleanup();

    const pendingDisband = deferred<{ accepted: boolean }>();
    renderGroupSettings({
      disbandGroup: vi.fn<RegistrationApi["disbandGroup"]>(() => pendingDisband.promise),
    });
    const input = await openDisbandConfirm();
    fireEvent.change(input, { target: { value: "いつもの4人" } });
    fireEvent.click(screen.getByRole("button", { name: "解散する" }));
    expect((screen.getByRole("button", { name: "よくある質問を見る" }) as HTMLButtonElement).disabled).toBe(true);
    pendingDisband.resolve({ accepted: true });
    await waitFor(() => expect(screen.queryByRole("button", { name: "よくある質問を見る" })).toBeNull());
  });
});
