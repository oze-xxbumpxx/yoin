// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, MemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountProvider } from "../../src/app/account-provider";
import { attendanceRecordDraftKey, writeAttendanceRecordDraft } from "../../src/app/attendance-record-draft";
import { FirstRun, isIphoneSafariTab } from "../../src/app/join";
import { InviteForm } from "../../src/app/members-and-invites";
import { createRegistrationApi, RegistrationError } from "../../src/app/registration";
import type { MyGroup } from "../../src/app/registration";
import { appRoutes } from "../../src/app/routes";
import { createSessionStore } from "../../src/app/session";
import { SessionProvider } from "../../src/app/session-provider";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

function renderApp(path: string, overrides: Partial<ReturnType<typeof createRegistrationApi>>) {
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] });
  const store = createSessionStore();
  const api = { ...createRegistrationApi(window.location.origin), readAccount: async () => ({ kind: "anonymous" as const }), ticketApplications: async () => [], pushSubscriptions: async () => [], heldReminders: async () => [], ...overrides };
  render(<AccountProvider store={store} api={api}><SessionProvider store={store}><RouterProvider router={router} /></SessionProvider></AccountProvider>);
  return router;
}

describe("W02 registration screens", () => {
  it("clears another tab's session, issued invite, drafts and pending requests on logout", async () => {
    const messages: unknown[] = [];
    const channels = new Set<TestChannel>();
    class TestChannel {
      onmessage?: (event: MessageEvent<unknown>) => void;
      constructor() { channels.add(this); }
      close() { channels.delete(this); }
      postMessage(data: unknown) {
        messages.push(data);
        for (const channel of channels) {
          if (channel !== this) channel.onmessage?.(new MessageEvent("message", { data }));
        }
      }
    }
    vi.stubGlobal("BroadcastChannel", TestChannel);
    const setupRequest = Promise.withResolvers<AbortSignal>();
    let signedIn = true;
    let refuseLogout = true;
    let signOutCalls = 0;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      switch (new URL(request.url).pathname) {
        case "/api/me":
          return signedIn ? Response.json({ userId: "owner", displayName: "Owner", personalGroupId: "personal", canIssueRecoveryLinks: true })
            : Response.json({ code: "unauthenticated" }, { status: 401 });
        case "/api/groups/band":
          return Response.json({ id: "band", name: "Band", isOwner: true, status: "active", kind: "shared" });
        case "/api/groups/band/members":
          return Response.json([]);
        case "/api/groups/band/held-reminders":
          return Response.json([]);
        case "/api/groups/band/invite-links":
          return Response.json({ url: "https://yoin.example/join?token=fixture" });
        case "/api/setup/verify":
          setupRequest.resolve(request.signal);
          return new Promise((_resolve, reject) => {
            request.signal.addEventListener("abort", () => reject(request.signal.reason), { once: true });
          });
        case "/api/auth/sign-out":
          ++signOutCalls;
          if (refuseLogout) return Response.json({ code: "maintenance" }, { status: 503 });
          signedIn = false;
          return Response.json({ success: true });
        default:
          throw new Error("Unexpected fixture request");
      }
    });

    function open(path: string) {
      const router = createMemoryRouter(appRoutes, { initialEntries: [path] });
      const store = createSessionStore();
      const view = render(<AccountProvider store={store}><SessionProvider store={store}><RouterProvider router={router} /></SessionProvider></AccountProvider>);
      return { router, store, view: within(view.container) };
    }
    const account = open("/groups/band/account");
    const members = open("/groups/band/members");
    const setup = open("/setup");
    fireEvent.click(await members.view.findByRole("button", { name: "招待リンクを発行" }));
    await members.view.findByRole("textbox", { name: "招待リンク" });
    fireEvent.change(members.view.getByRole("combobox", { name: "有効期限" }), { target: { value: "2" } });
    const oldSession = members.store.getSnapshot()!;
    const oldKey = oldSession.queryKey("band", "private");
    oldSession.queryClient.setQueryData(oldKey, "fixture");

    const verify = setup.view.getByRole<HTMLButtonElement>("button", { name: "確かめる" });
    await waitFor(() => expect(verify.disabled).toBe(false));
    fireEvent.change(setup.view.getByLabelText("はじめの合言葉"), { target: { value: "fixture" } });
    fireEvent.click(verify);
    const pending = await setupRequest.promise;

    writeAttendanceRecordDraft("owner", "attendance-1", { seat: "A-1", comment: "", companions: [], companionName: "" });
    writeAttendanceRecordDraft("another-user", "attendance-1", { seat: "B-1", comment: "", companions: [], companionName: "" });

    const logout = await account.view.findByRole("button", { name: "ログアウト" });
    fireEvent.click(logout);
    await account.view.findByRole("alert");
    expect(messages).toEqual([]);
    expect(members.view.queryByRole("textbox", { name: "招待リンク" })).not.toBeNull();
    expect(pending.aborted).toBe(false);
    expect(window.localStorage.getItem(attendanceRecordDraftKey("owner", "attendance-1"))).not.toBeNull();

    refuseLogout = false;
    fireEvent.click(logout);
    await waitFor(() => expect([account, members, setup].map(tab => tab.router.state.location.pathname)).toEqual(["/login", "/login", "/login"]));
    await members.view.findByRole("heading", { name: "ログイン" });
    expect(messages).toEqual(["signed-out"]);
    expect(signOutCalls).toBe(2);
    expect(members.view.queryByRole("textbox", { name: "招待リンク" })).toBeNull();
    expect(members.view.queryByRole("combobox")).toBeNull();
    expect(setup.view.queryByLabelText("はじめの合言葉")).toBeNull();
    expect([account, members, setup].every(tab => tab.store.getSnapshot() === null)).toBe(true);
    expect(oldSession.queryClient.getQueryData(oldKey)).toBeUndefined();
    expect(oldSession.signal.aborted).toBe(true);
    expect(pending.aborted).toBe(true);
    expect(window.localStorage.getItem(attendanceRecordDraftKey("owner", "attendance-1"))).toBeNull();
    expect(window.localStorage.getItem(attendanceRecordDraftKey("another-user", "attendance-1"))).not.toBeNull();
  });

  it("always links account settings to notification destinations", async () => {
    renderApp("/groups/band/account", {
      readAccount: async () => ({ kind: "registered", user: { userId: "owner", displayName: "Owner", personalGroupId: "personal", canIssueRecoveryLinks: true } }),
    });
    const link = await screen.findByRole("link", { name: "通知先を確かめる" });
    expect(link.getAttribute("href")).toBe("/groups/band/push");
    expect(screen.getByRole("link", { name: "利用規約" }).getAttribute("href")).toBe("/terms");
    expect(screen.getByRole("link", { name: "プライバシーポリシー" }).getAttribute("href")).toBe("/privacy");
  });

  it("shows the notification destination count and failure badge in account settings", async () => {
    renderApp("/groups/band/account", {
      readAccount: async () => ({ kind: "registered", user: { userId: "owner", displayName: "Owner", personalGroupId: "personal", canIssueRecoveryLinks: true } }),
      pushSubscriptions: async () => [
        { id: "one", label: "iPhone Safari", createdAt: "2027-01-01T09:00:00.000+09:00", lastFailedAt: "2027-01-02T10:00:00.000+09:00", endpoint: "https://push.example/one" },
        { id: "two", label: "Mac Chrome", createdAt: "2027-01-01T09:00:00.000+09:00", lastFailedAt: null, endpoint: "https://push.example/two" },
      ],
    });
    const link = await screen.findByRole("link", { name: "通知先を確かめる" });
    await waitFor(() => expect(link.textContent).toContain("2台を登録中"));
    expect(link.textContent).toContain("1台に送れず");
  });

  it("shows a load failure in account notification settings and retries in place", async () => {
    const pushSubscriptions = vi.fn()
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockResolvedValue([]);
    renderApp("/groups/band/account", {
      readAccount: async () => ({ kind: "registered", user: { userId: "owner", displayName: "Owner", personalGroupId: "personal", canIssueRecoveryLinks: true } }),
      pushSubscriptions,
    });
    const link = await screen.findByRole("link", { name: "通知先を確かめる" });
    await waitFor(() => expect(link.textContent).toContain("通知先を読み込めませんでした"));
    fireEvent.click(screen.getByRole("button", { name: "もう一度読み込む" }));
    await waitFor(() => expect(link.textContent).toContain("通知先はまだありません"));
    expect(pushSubscriptions).toHaveBeenCalledTimes(2);
  });

  it("logs out locally without BroadcastChannel", async () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    const signOut = vi.fn(async () => {});
    const router = renderApp("/groups/band/account", {
      signOut, readAccount: async () => ({ kind: "registered", user: { userId: "owner", displayName: "Owner", personalGroupId: "personal", canIssueRecoveryLinks: true } }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "ログアウト" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it("offers registration on invite login, but not on ordinary or provisional login", async () => {
    renderApp("/login?returnTo=%2Fjoin%3Ftoken%3Dsample", {});
    await screen.findByRole("button", { name: "パスキーを登録" });
    expect(screen.getByRole("button", { name: "パスキーを持っている人はログイン" })).toBeTruthy();
    cleanup();

    renderApp("/login", {});
    expect(screen.getByRole("button", { name: "パスキーでログイン" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "パスキーを登録" })).toBeNull();
    cleanup();

    renderApp("/login", { readAccount: async () => ({ kind: "provisional" }) });
    await screen.findByText("招待リンクから参加してください。");
    expect(screen.queryByRole("button", { name: "パスキーでログイン" })).toBeNull();
    expect(screen.queryByRole("button", { name: "パスキーを登録" })).toBeNull();
  });

  it("distinguishes a wrong passphrase, a lock, and a verified setup", async () => {
    const verifySetup = vi.fn<ReturnType<typeof createRegistrationApi>["verifySetup"]>()
      .mockRejectedValueOnce(new RegistrationError(403, "forbidden"))
      .mockRejectedValueOnce(new RegistrationError(429, "too_many_attempts"))
      .mockResolvedValueOnce({ ownerExists: false });
    renderApp("/setup", { verifySetup });
    const phrase = screen.getByLabelText("はじめの合言葉");
    const verify = screen.getByRole("button", { name: "確かめる" });
    expect((phrase as HTMLInputElement).form?.method).toBe("post");
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "はじめの登録" }));
    await waitFor(() => expect((verify as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByLabelText("表示名")).toBeNull();
    for (const message of ["合言葉が違います。", "1時間たってから、もう一度お試しください。"]) {
      fireEvent.change(phrase, { target: { value: "fixture" } });
      fireEvent.click(verify);
      expect((await screen.findByRole("alert")).textContent).toBe(message);
      expect((phrase as HTMLInputElement).value).toBe("");
    }
    fireEvent.change(phrase, { target: { value: "fixture" } });
    fireEvent.click(verify);
    await screen.findByLabelText("グループ名");
    expect(screen.getByLabelText("表示名")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "最初のオーナーになる" }));
    expect(verifySetup).toHaveBeenCalledTimes(3);
  });

  it("moves focus to owner recovery after verifying an already completed setup", async () => {
    renderApp("/setup", { verifySetup: async () => ({ ownerExists: true }) });
    const verify = screen.getByRole("button", { name: "確かめる" }) as HTMLButtonElement;
    await waitFor(() => expect(verify.disabled).toBe(false));
    fireEvent.change(screen.getByLabelText("はじめの合言葉"), { target: { value: "fixture" } });
    fireEvent.click(verify);
    const heading = await screen.findByRole("heading", { name: "オーナーを戻す" });
    expect(screen.getByRole("button", { name: /新しいパスキーで戻る/u })).toBeTruthy();
    expect(document.activeElement).toBe(heading);
  });

  it.each(["register", "complete"] as const)("returns to the passphrase when the setup ticket is rejected during %s", async (phase) => {
    const forbidden = new RegistrationError(403, "forbidden");
    const registerPasskey = vi.fn(async () => {});
    const completeSetup = vi.fn(async () => ({ userId: "owner", groupId: "band" }));
    const signOut = vi.fn(async () => {});
    if (phase === "register") registerPasskey.mockRejectedValueOnce(forbidden);
    else completeSetup.mockRejectedValueOnce(forbidden);
    vi.stubGlobal("PublicKeyCredential", class {});
    const router = renderApp("/setup", {
      registerPasskey, completeSetup, signOut, verifySetup: async () => ({ ownerExists: false }),
    });
    const verify = async () => {
      const button = screen.getByRole("button", { name: "確かめる" }) as HTMLButtonElement;
      await waitFor(() => expect(button.disabled).toBe(false));
      fireEvent.change(screen.getByLabelText("はじめの合言葉"), { target: { value: "fixture" } });
      fireEvent.click(button);
      await screen.findByLabelText("グループ名");
    };
    const submitDetails = () => {
      fireEvent.change(screen.getByLabelText("グループ名"), { target: { value: "Band" } });
      fireEvent.change(screen.getByLabelText("表示名"), { target: { value: "Owner" } });
      fireEvent.click(screen.getByRole("button", { name: "パスキーを登録して始める" }));
    };
    await verify();
    submitDetails();
    expect((await screen.findByRole("alert")).textContent).toBe("もう一度、はじめの合言葉を確かめてください。");
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "はじめの登録" }));
    await verify();
    submitDetails();
    await waitFor(() => expect(router.state.location.pathname).not.toBe("/setup"));
    expect(registerPasskey).toHaveBeenCalledTimes(2);
    expect(completeSetup).toHaveBeenCalledTimes(phase === "register" ? 1 : 2);
    expect(signOut).toHaveBeenCalledTimes(phase === "register" ? 0 : 1);
  });

  it("opens legal documents over the invite screen and keeps the display name", async () => {
    const token = "b".repeat(64);
    const router = renderApp(`/join?token=${token}`, {
      readAccount: async () => ({ kind: "provisional" }),
      readInvite: async () => ({ groupName: "Band", usable: true, registered: false, member: false }),
      legalOperator: async () => ({ name: "テスト運営者" }),
    });
    const displayName = await screen.findByLabelText("表示名");
    expect(screen.getByRole("heading", { name: "招待が届いています" })).toBeTruthy();
    expect(screen.getByText("参加するグループを確かめてください。")).toBeTruthy();
    expect(screen.getByText("参加するグループ")).toBeTruthy();
    const groupName = screen.getByText("Band");
    expect(groupName).toBeTruthy();
    expect(groupName.className).not.toContain("truncate");
    fireEvent.change(displayName, { target: { value: "ゆう" } });
    expect(screen.getByRole("button", { name: "利用規約" }).parentElement?.textContent).toBe("参加すると、利用規約とプライバシーポリシーに同意したことになります。");

    fireEvent.click(screen.getByRole("button", { name: "利用規約" }));
    expect((await screen.findByRole("heading", { name: "利用規約" }))).toBeTruthy();
    expect(router.state.location.pathname).toBe("/join");
    expect(router.state.location.search).toBe(`?token=${token}`);
    expect((router.state.location.state as { legalDocument?: unknown } | null)?.legalDocument).toBe("terms");

    fireEvent.click(screen.getByRole("button", { name: "プライバシーポリシー" }));
    expect((await screen.findByRole("heading", { name: "プライバシーポリシー" }))).toBeTruthy();
    expect(router.state.location.pathname).toBe("/join");
    expect(router.state.location.search).toBe(`?token=${token}`);
    expect((router.state.location.state as { legalDocument?: unknown } | null)?.legalDocument).toBe("privacy");

    fireEvent.click(screen.getByRole("button", { name: "戻る" }));
    expect((await screen.findByRole("heading", { name: "招待が届いています" }))).toBeTruthy();
    expect((screen.getByLabelText("表示名") as HTMLInputElement).value).toBe("ゆう");
    expect(router.state.location.pathname).toBe("/join");
    expect(router.state.location.search).toBe(`?token=${token}`);
    expect((router.state.location.state as { legalDocument?: unknown } | null)?.legalDocument).toBeUndefined();

    fireEvent.click(screen.getByRole("button", { name: "利用規約" }));
    expect((await screen.findByRole("heading", { name: "利用規約" }))).toBeTruthy();
    await act(async () => { await router.navigate(-1); });
    expect((await screen.findByRole("heading", { name: "招待が届いています" }))).toBeTruthy();
    expect((screen.getByLabelText("表示名") as HTMLInputElement).value).toBe("ゆう");
    expect(router.state.location.pathname).toBe("/join");
    expect(router.state.location.search).toBe(`?token=${token}`);
  });

  it("does not offer restart until a provisional participant is rejected", async () => {
    const token = "a".repeat(64);
    const readAccount = vi.fn<ReturnType<typeof createRegistrationApi>["readAccount"]>()
      .mockResolvedValueOnce({ kind: "provisional" })
      .mockResolvedValue({ kind: "anonymous" });
    const restartInvite = vi.fn(async () => ({ registered: false as const }));
    const router = renderApp(`/join?token=${token}`, {
      readAccount, restartInvite,
      readInvite: async () => ({ groupName: "Band", usable: true, registered: false, member: false }),
      acceptInvite: async () => { throw new RegistrationError(403, "forbidden"); },
    });
    const displayName = await screen.findByLabelText("表示名");
    expect(screen.queryByRole("button", { name: "登録をやり直す" })).toBeNull();
    fireEvent.change(displayName, { target: { value: "Member" } });
    fireEvent.click(screen.getByRole("button", { name: "参加する" }));
    fireEvent.click(await screen.findByRole("button", { name: "登録をやり直す" }));
    expect(restartInvite).toHaveBeenCalledExactlyOnceWith(token);
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(new URLSearchParams(router.state.location.search).get("returnTo")).toBe(`/join?token=${token}`);
  });

  it("explains an unusable invite without showing join or restart", async () => {
    renderApp(`/join?token=${"b".repeat(64)}`, {
      readInvite: async () => { throw new RegistrationError(409, "invite_unusable"); },
    });
    expect((await screen.findByRole("alert")).textContent).toContain("この招待は使えません");
    expect(screen.queryByRole("button", { name: "参加する" })).toBeNull();
    expect(screen.queryByRole("button", { name: "登録をやり直す" })).toBeNull();
  });

  it("does not carry a late rejection over to a different invite", async () => {
    const a = "a".repeat(64);
    const b = "b".repeat(64);
    const late = Promise.withResolvers<{ groupId: string }>();
    const acceptInvite = vi.fn(() => late.promise);
    const router = renderApp(`/join?token=${a}`, {
      readAccount: async () => ({ kind: "provisional" }),
      readInvite: async (token) => ({ groupName: token === a ? "Band A" : "Band B", usable: true, registered: false, member: false }),
      acceptInvite,
    });
    fireEvent.change(await screen.findByLabelText("表示名"), { target: { value: "Member" } });
    fireEvent.click(screen.getByRole("button", { name: "参加する" }));
    expect(acceptInvite).toHaveBeenCalledExactlyOnceWith(a, "Member");
    await act(async () => { await router.navigate(`/join?token=${b}`); });
    await screen.findByText("Band B");
    await act(async () => { late.reject(new RegistrationError(403, "forbidden")); });
    expect(screen.queryByRole("button", { name: "登録をやり直す" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps an account-closing error distinct when opening an invite", async () => {
    const readInvite = vi.fn();
    renderApp(`/join?token=${"a".repeat(64)}`, {
      readAccount: async () => { throw new RegistrationError(403, "account_closing"); },
      readInvite,
    });
    expect((await screen.findByRole("alert")).textContent).toBe("退会の手続き中です。");
    expect(readInvite).not.toHaveBeenCalled();
  });

  it("explains an unsupported passkey device and can retry after a cancellation", async () => {
    const signIn = vi.fn<ReturnType<typeof createRegistrationApi>["signIn"]>()
      .mockRejectedValueOnce(new RegistrationError(400, "AUTH_CANCELLED"))
      .mockResolvedValueOnce(undefined);
    vi.stubGlobal("PublicKeyCredential", undefined);
    renderApp("/login", { signIn });
    const login = screen.getByRole("button", { name: "パスキーでログイン" });
    await waitFor(() => expect((login as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(login);
    expect((await screen.findByRole("alert")).textContent).toContain("パスキーを使えません");
    expect(signIn).not.toHaveBeenCalled();
    vi.stubGlobal("PublicKeyCredential", class {});
    fireEvent.click(login);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("取り消しました"));
    fireEvent.click(login);
    await waitFor(() => expect(signIn).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("defaults to seven days and one person, and reuses the same request after a service error", async () => {
    const issue = vi.fn<(data: { id: string; expiresInDays: number; maxUses: number }) => Promise<{ url: string }>>()
      .mockRejectedValueOnce(new RegistrationError(503, "request_failed"))
      .mockResolvedValue({ url: "https://yoin.example/join?token=fixture" });
    render(<InviteForm issue={issue} />);
    const days = screen.getByRole("combobox", { name: "有効期限" });
    const people = screen.getByRole("combobox", { name: "使える人数" });
    expect(days.closest("form")?.getAttribute("method")).toBe("post");
    expect([days, people].map((field) => within(field).getByRole("option", { selected: true }).getAttribute("value"))).toEqual(["7", "1"]);
    expect(within(days).getAllByRole("option").map((option) => option.getAttribute("value"))).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
    expect(within(people).getAllByRole("option").map((option) => option.getAttribute("value"))).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]);
    fireEvent.change(days, { target: { value: "2" } });
    fireEvent.change(people, { target: { value: "3" } });
    const issueButton = screen.getByRole("button", { name: "招待リンクを発行" });
    fireEvent.click(issueButton);
    expect((await screen.findByRole("alert")).textContent).toBe("通信を確かめて、時間をおいてもう一度お試しください。");
    fireEvent.click(issueButton);
    expect((await screen.findByLabelText<HTMLInputElement>("招待リンク")).readOnly).toBe(true);
    expect(issue.mock.calls[1][0]).toEqual(issue.mock.calls[0][0]);
    expect(issue.mock.calls[0][0]).toMatchObject({ expiresInDays: 2, maxUses: 3 });
  });

  it("sends seven days rather than a deadline when the browser clock is fast", async () => {
    const issue = vi.fn<Parameters<typeof InviteForm>[0]["issue"]>()
      .mockResolvedValue({ url: "https://yoin.example/join?token=fixture" });
    render(<InviteForm issue={issue} />);
    const clientNow = Date.now() + 2 * 60_000;
    const clock = vi.spyOn(Date, "now").mockReturnValue(clientNow);
    try {
      fireEvent.click(screen.getByRole("button", { name: "招待リンクを発行" }));
    } finally {
      clock.mockRestore();
    }
    expect((await screen.findByLabelText<HTMLInputElement>("招待リンク")).value)
      .toBe("https://yoin.example/join?token=fixture");
    const timestamp = clientNow.toString(16).padStart(12, "0");
    expect(issue).toHaveBeenCalledExactlyOnceWith({
      id: expect.stringMatching(new RegExp(`^${timestamp.slice(0, 8)}-${timestamp.slice(8)}-7`, "u")),
      expiresInDays: 7, maxUses: 1,
    });
  });

  it("shows progress only on the active login action and restores both buttons after failure", async () => {
    const login = Promise.withResolvers<void>();
    vi.stubGlobal("PublicKeyCredential", class {});
    renderApp("/login?returnTo=%2Fjoin%3Ftoken%3Dsample", { signIn: () => login.promise });
    const register = await screen.findByRole<HTMLButtonElement>("button", { name: "パスキーを登録" });
    const signIn = screen.getByRole<HTMLButtonElement>("button", { name: "パスキーを持っている人はログイン" });
    fireEvent.click(signIn);
    expect(screen.getByRole("button", { name: "パスキーを確かめています", busy: true })).toBe(signIn);
    expect(signIn.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(signIn.disabled).toBe(true);
    expect(register.disabled).toBe(true);
    expect(register.getAttribute("aria-busy")).toBe("false");
    await act(async () => { login.reject(new RegistrationError(400, "AUTH_CANCELLED")); });
    expect(screen.getByRole("alert").textContent).toContain("取り消しました");
    expect(screen.getByRole("button", { name: "パスキーを持っている人はログイン", busy: false })).toBe(signIn);
    expect([signIn.disabled, register.disabled]).toEqual([false, false]);
  });

  it("shows issue progress until the invite URL arrives", async () => {
    const result = Promise.withResolvers<{ url: string }>();
    render(<InviteForm issue={() => result.promise} />);
    const issue = screen.getByRole<HTMLButtonElement>("button", { name: "招待リンクを発行" });
    fireEvent.click(issue);
    expect(screen.getByRole("button", { name: "発行しています", busy: true })).toBe(issue);
    expect(issue.disabled).toBe(true);
    expect(screen.queryByLabelText("招待リンク")).toBeNull();
    await act(async () => { result.resolve({ url: "https://yoin.example/join?token=fixture" }); });
    expect(screen.getByRole("button", { name: "招待リンクを発行", busy: false })).toBe(issue);
    expect(issue.disabled).toBe(false);
    expect(screen.getByLabelText<HTMLInputElement>("招待リンク").readOnly).toBe(true);
  });

  it("shows the recovery display name and finishes from a reread after the registration response is lost", async () => {
    const token = "a".repeat(64);
    const registerPasskey = vi.fn(async () => { throw new RegistrationError(500, "request_failed"); });
    const completeRecovery = vi.fn(async () => ({ recovered: true }));
    const groups = vi.fn(async () => [{ id: "band", name: "Band", kind: "shared" as const, status: "active", isOwner: false }]);
    const initialAccountRead = Promise.withResolvers<void>();
    let initialAccountReadPending = true;
    vi.stubGlobal("PublicKeyCredential", class {});
    const router = renderApp(`/recover/${token}`, {
      readAccount: async () => {
        if (initialAccountReadPending) {
          initialAccountReadPending = false;
          await initialAccountRead.promise;
        }
        return { kind: "registered", user: { userId: "member", displayName: "Member", personalGroupId: "personal", canIssueRecoveryLinks: false } };
      },
      readRecovery: async () => ({ displayName: "Member" }),
      registerPasskey, completeRecovery, groups,
    });
    await screen.findByText("Member");
    expect(screen.getByText(/古いパスキーと他の端末のログインは使えなくなります/u)).toBeTruthy();
    const button = screen.getByRole<HTMLButtonElement>("button", { name: /パスキーを登録して戻る/u });
    expect(button.disabled).toBe(true);
    initialAccountRead.resolve();
    await waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band"));
    expect(completeRecovery).toHaveBeenCalledExactlyOnceWith(token);
    expect(groups).toHaveBeenCalledTimes(1);
  });

  it("does not reread the recovery link when the account refresh rerenders the screen", async () => {
    const token = "d".repeat(64);
    const groupsResult = Promise.withResolvers<MyGroup[]>();
    const groups = vi.fn(() => groupsResult.promise);
    let recoveryReads = 0;
    let registrationStarted = false;
    vi.stubGlobal("PublicKeyCredential", class {});
    const router = renderApp(`/recover/${token}`, {
      readAccount: async () => registrationStarted
        ? { kind: "registered" as const, user: { userId: "member", displayName: "Member", personalGroupId: "personal", canIssueRecoveryLinks: false } }
        : { kind: "anonymous" as const },
      readRecovery: async () => {
        recoveryReads += 1;
        if (registrationStarted) throw new RegistrationError(409, "recovery_unusable");
        return { displayName: "Member" };
      },
      registerPasskey: async () => { registrationStarted = true; },
      completeRecovery: async () => ({ recovered: false }),
      groups,
    });
    const button = await screen.findByRole<HTMLButtonElement>("button", { name: /パスキーを登録して戻る/u });
    await waitFor(() => expect(button.disabled).toBe(false));
    await act(async () => {});
    const readsBeforeRecovery = recoveryReads;
    fireEvent.click(button);
    await waitFor(() => expect(groups).toHaveBeenCalled());
    await act(async () => {});
    expect(recoveryReads).toBe(readsBeforeRecovery);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "パスキーを登録しています", busy: true })).toBeTruthy();
    await act(async () => {
      groupsResult.resolve([{ id: "band", name: "Band", kind: "shared", status: "active", isOwner: false }]);
    });
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band"));
  });

  it("reads the recovery link again when the token changes", async () => {
    const firstToken = "e".repeat(64);
    const secondToken = "f".repeat(64);
    const readRecovery = vi.fn(async (token: string) => ({ displayName: token === firstToken ? "First" : "Second" }));
    const router = renderApp(`/recover/${firstToken}`, { readRecovery });
    await screen.findByText("First");
    await act(async () => { await router.navigate(`/recover/${secondToken}`); });
    await screen.findByText("Second");
    expect(readRecovery.mock.calls.map(([token]) => token)).toEqual([firstToken, secondToken]);
  });

  it("reads a valid recovery link again after leaving it before registration", async () => {
    const token = "1".repeat(64);
    const readRecovery = vi.fn(async () => ({ displayName: "Member" }));
    const router = renderApp(`/recover/${token}`, { readRecovery });
    await screen.findByText("Member");
    await act(async () => { await router.navigate("/login"); });
    await act(async () => { await router.navigate(`/recover/${token}`); });
    await screen.findByText("Member");
    expect(readRecovery).toHaveBeenCalledTimes(2);
  });

  it("clears a cancellation message after leaving and reopening the recovery link", async () => {
    const token = "2".repeat(64);
    vi.stubGlobal("PublicKeyCredential", class {});
    const router = renderApp(`/recover/${token}`, {
      readRecovery: async () => ({ displayName: "Member" }),
      registerPasskey: async () => { throw new RegistrationError(0, "AUTH_CANCELLED"); },
      completeRecovery: async () => ({ recovered: false }),
    });
    const button = await screen.findByRole<HTMLButtonElement>("button", { name: /パスキーを登録して戻る/u });
    await waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);
    await screen.findByRole("alert");
    await act(async () => { await router.navigate("/login"); });
    await act(async () => { await router.navigate(`/recover/${token}`); });
    await screen.findByText("Member");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("moves to login without reregistering when groups cannot load after recovery", async () => {
    const token = "3".repeat(64);
    let registrationStarted = false;
    const groups = vi.fn(async () => { throw new RegistrationError(500, "internal"); });
    const registerPasskey = vi.fn(async () => { registrationStarted = true; });
    vi.stubGlobal("PublicKeyCredential", class {});
    const router = renderApp(`/recover/${token}`, {
      readAccount: async () => registrationStarted
        ? { kind: "registered" as const, user: { userId: "member", displayName: "Member", personalGroupId: "personal", canIssueRecoveryLinks: false } }
        : { kind: "anonymous" as const },
      readRecovery: async () => ({ displayName: "Member" }),
      registerPasskey,
      completeRecovery: async () => ({ recovered: false }),
      groups,
    });
    const button = await screen.findByRole<HTMLButtonElement>("button", { name: /パスキーを登録して戻る/u });
    await waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    await screen.findByRole("heading", { name: "ログイン" });
    expect(registerPasskey).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: /パスキーを登録して戻る/u })).toBeNull();
  });

  it("lets a person retry member recovery after cancelling passkey registration", async () => {
    const token = "c".repeat(64);
    const registerPasskey = vi.fn(async () => { throw new RegistrationError(0, "AUTH_CANCELLED"); });
    const completeRecovery = vi.fn(async () => ({ recovered: false }));
    vi.stubGlobal("PublicKeyCredential", class {});
    renderApp(`/recover/${token}`, {
      readRecovery: async () => ({ displayName: "Member" }), registerPasskey, completeRecovery,
    });
    await screen.findByText("Member");
    const button = screen.getByRole<HTMLButtonElement>("button", { name: /パスキーを登録して戻る/u });
    await waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("取り消しました"));
    expect(completeRecovery).toHaveBeenCalledExactlyOnceWith(token);
    expect(button.disabled).toBe(false);
  });

  it("shows the shared recovery problem for an unusable or malformed recovery link", async () => {
    renderApp(`/recover/${"b".repeat(64)}`, {
      readRecovery: async () => { throw new RegistrationError(409, "recovery_unusable"); },
    });
    expect((await screen.findByRole("alert")).textContent).toBe("このリンクではアカウントを戻せません。新しいリンクを受け取ってください。");
    cleanup();
    renderApp("/recover/not-a-token", {});
    expect((await screen.findByRole("alert")).textContent).toBe("このリンクではアカウントを戻せません。新しいリンクを受け取ってください。");
  });

  it("lets only the first owner issue a member recovery link and reuses the request ID after failure", async () => {
    const requests: { input?: unknown; count: number } = { count: 0 };
    const members = [
      { userId: "owner", displayName: "Owner", joinedAt: "2026-01-01T00:00:00+09:00", isOwner: true },
      { userId: "member", displayName: "Member", joinedAt: "2026-01-02T00:00:00+09:00", isOwner: false },
    ];
    let groupOwner = true;
    let firstOwner = true;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      switch (new URL(request.url).pathname) {
        case "/api/me":
          return Response.json({
            userId: groupOwner ? "owner" : "member", displayName: groupOwner ? "Owner" : "Member",
            personalGroupId: "personal", canIssueRecoveryLinks: firstOwner,
          });
        case "/api/groups/band":
          return Response.json({ id: "band", name: "Band", isOwner: groupOwner, status: "active", kind: "shared" });
        case "/api/groups/band/members":
          return Response.json(members);
        case "/api/groups/band/held-reminders":
          return Response.json([]);
        case "/api/groups/band/members/member/recovery-links":
          requests.count += 1;
          requests.input = await request.json();
          if (requests.count === 1) return Response.json({ code: "request_failed" }, { status: 503 });
          return Response.json({ url: "https://yoin.example/recover/recovery-token" }, { status: 201 });
        default:
          throw new Error(`Unexpected fixture request ${new URL(request.url).pathname}`);
      }
    });
    const readMemberAccount = async () => ({
      kind: "registered" as const,
      user: {
        userId: groupOwner ? "owner" : "member", displayName: groupOwner ? "Owner" : "Member",
        personalGroupId: "personal", canIssueRecoveryLinks: firstOwner,
      },
    });
    renderApp("/groups/band/members", { readAccount: readMemberAccount });
    fireEvent.click(await screen.findByRole("button", { name: "Memberの管理" }));
    const sheet = await screen.findByRole("dialog", { name: "Memberの管理" });
    const issue = await within(sheet).findByRole("button", { name: /再ログイン用のリンクを発行/u });
    fireEvent.click(issue);
    expect((await within(sheet).findByRole("alert")).textContent).toBe("通信を確かめて、時間をおいてもう一度お試しください。");
    fireEvent.click(issue);
    const link = await within(sheet).findByLabelText<HTMLInputElement>("再ログイン用のリンク");
    expect(link.value).toBe("https://yoin.example/recover/recovery-token");
    expect(link.readOnly).toBe(true);
    expect(requests.count).toBe(2);
    cleanup();

    firstOwner = false;
    renderApp("/groups/band/members", { readAccount: readMemberAccount });
    fireEvent.click(await screen.findByRole("button", { name: "Memberの管理" }));
    const sheetWithoutRecovery = await screen.findByRole("dialog", { name: "Memberの管理" });
    expect(within(sheetWithoutRecovery).queryByRole("button", { name: /再ログイン用のリンクを発行/u })).toBeNull();
    cleanup();

    groupOwner = false;
    renderApp("/groups/band/members", { readAccount: readMemberAccount });
    await screen.findByText("Member");
    expect(screen.queryByRole("button", { name: "Memberの管理" })).toBeNull();
  });

  it("shows the held-reminder entry only to an owner with held reminders and sends one missing device decision", async () => {
    const ownerAccount = async () => ({
      kind: "registered" as const,
      user: { userId: "owner", displayName: "Owner", personalGroupId: "personal", canIssueRecoveryLinks: true },
    });
    const held = {
      id: "reminder-1", applicantDisplayName: "Member", kind: "payment:3h",
      sendAt: "2027-01-01T09:00:00+09:00", concertTitle: "Spring Live",
    };
    let owner = true;
    const requested: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(new Request(input, init).url).pathname;
      requested.push(path);
      switch (path) {
        case "/api/groups/band":
          return Response.json({ id: "band", name: "Band", isOwner: owner, status: "active", kind: "shared" });
        case "/api/groups/band/members":
          return Response.json([]);
        case "/api/groups/band/held-reminders":
          return Response.json([held]);
        default:
          throw new Error(`Unexpected fixture request ${path}`);
      }
    });
    const apiHeldReminders = vi.fn(async () => [held]);
    const decideHeldReminder = vi.fn(async () => ({ id: held.id, status: "scheduled", recoverUntil: "2027-01-01T10:00:00+09:00" }));
    renderApp("/groups/band/members", {
      readAccount: ownerAccount,
      heldReminders: apiHeldReminders,
      decideHeldReminder,
    });
    const entry = await screen.findByRole("link", { name: "止めたリマインドを決める" });
    expect(entry.getAttribute("href")).toBe("/groups/band/held-reminders");
    expect(entry.textContent).toContain("止めたリマインド");
    fireEvent.click(entry);
    await screen.findByRole("heading", { name: "止めたリマインド" });
    expect(screen.getByText(/データの復元で、リマインドを止めました。/u)).toBeTruthy();
    expect(screen.getByText("入金期限（3時間前）")).toBeTruthy();
    expect(screen.getByText("Member・Spring Live")).toBeTruthy();
    expect(screen.getByRole("link", { name: "戻る" }).className).toContain("size-11");
    fireEvent.click(screen.getByRole("button", { name: "送る" }));
    await waitFor(() => expect(decideHeldReminder).toHaveBeenCalledExactlyOnceWith("band", held.id, "send"));
    await waitFor(() => expect(screen.queryByText("Spring Live")).toBeNull());
    cleanup();

    owner = false;
    requested.length = 0;
    renderApp("/groups/band/members", { readAccount: ownerAccount, heldReminders: apiHeldReminders });
    await screen.findByRole("heading", { name: "メンバーと招待" });
    expect(screen.queryByRole("link", { name: "止めたリマインドを決める" })).toBeNull();
    expect(requested).not.toContain("/api/groups/band/held-reminders");
  });

  it("asks before deciding not to send a held reminder", async () => {
    const spring = {
      id: "reminder-1", applicantDisplayName: "Member", kind: "payment:3h",
      sendAt: "2027-01-01T09:00:00+09:00", concertTitle: "Spring Live",
    };
    const winter = {
      id: "reminder-2", applicantDisplayName: "Aya", kind: "pickup",
      sendAt: "2027-01-02T10:00:00+09:00", concertTitle: "Winter Live",
    };
    const decideHeldReminder = vi.fn(async () => ({ id: spring.id, status: "canceled", recoverUntil: "2027-01-01T10:00:00+09:00" }));
    renderApp("/groups/band/held-reminders", {
      readAccount: async () => ({
        kind: "registered" as const,
        user: { userId: "owner", displayName: "Owner", personalGroupId: "personal", canIssueRecoveryLinks: true },
      }),
      heldReminders: vi.fn(async () => [spring, winter]),
      decideHeldReminder,
    });

    const rowText = await screen.findByText("Member・Spring Live");
    const row = rowText.closest("li");
    if (row === null) throw new Error("held reminder row is missing");
    const rowView = within(row);
    fireEvent.click(rowView.getByRole("button", { name: "送らない" }));
    expect(decideHeldReminder).not.toHaveBeenCalled();
    const message = "「Spring Live」のMemberさんの入金期限（3時間前）のリマインドは送られず、あとから戻せません。";
    expect(rowView.getByText(message)).toBeTruthy();

    fireEvent.click(rowView.getByRole("button", { name: "やめる" }));
    expect(decideHeldReminder).not.toHaveBeenCalled();
    expect(rowView.queryByText(message)).toBeNull();
    expect(rowView.getByText("Member・Spring Live")).toBeTruthy();

    fireEvent.click(rowView.getByRole("button", { name: "送らない" }));
    fireEvent.click(rowView.getByRole("button", { name: "確定" }));
    await waitFor(() => expect(decideHeldReminder).toHaveBeenCalledExactlyOnceWith("band", spring.id, "cancel"));
    await waitFor(() => expect(screen.queryByText("Member・Spring Live")).toBeNull());
    expect(screen.getByText("Aya・Winter Live")).toBeTruthy();
  });

  it("keeps the members screen usable when reading held reminders fails", async () => {
    const ownerAccount = async () => ({
      kind: "registered" as const,
      user: { userId: "owner", displayName: "Owner", personalGroupId: "personal", canIssueRecoveryLinks: true },
    });
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(new Request(input, init).url).pathname;
      switch (path) {
        case "/api/groups/band":
          return Response.json({ id: "band", name: "Band", isOwner: true, status: "active", kind: "shared" });
        case "/api/groups/band/members":
          return Response.json([]);
        case "/api/groups/band/held-reminders":
          return Response.json({ code: "internal" }, { status: 500 });
        default:
          throw new Error(`Unexpected fixture request ${path}`);
      }
    });

    renderApp("/groups/band/members", { readAccount: ownerAccount });
    await screen.findByRole("heading", { name: "メンバーと招待" });
    expect(screen.getByRole("heading", { name: "招待リンク" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("link", { name: "止めたリマインドを決める" })).toBeNull();
  });

  it.each([
    {
      label: "iPhone",
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
      expected: "通知が拒否されています。iPhoneの「設定」→「通知」→「yoin」で通知を許可してください。",
    },
    {
      label: "Android",
      userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
      expected: "通知が拒否されています。端末の設定で、yoinかChromeの通知を許可してください。",
    },
    {
      label: "other",
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      expected: "通知が拒否されています。ブラウザか端末の設定で、通知を許可してください。",
    },
  ])("shows denied-permission guidance for $label on the first-run screen", ({ userAgent, expected }) => {
    Object.defineProperty(window.navigator, "userAgent", { configurable: true, value: userAgent });
    Object.defineProperty(window.navigator, "standalone", { configurable: true, value: true });
    Object.defineProperty(window.navigator, "serviceWorker", { configurable: true, value: {} });
    Object.defineProperty(window, "PushManager", { configurable: true, value: function PushManager() {} });
    Object.defineProperty(window, "Notification", { configurable: true, value: { permission: "denied" } });
    try {
      render(<MemoryRouter initialEntries={["/groups/band/first-run"]}><FirstRun /></MemoryRouter>);
      expect(screen.getByText(expected)).toBeTruthy();
    } finally {
      cleanup();
      Reflect.deleteProperty(window.navigator, "userAgent");
      Reflect.deleteProperty(window.navigator, "standalone");
      Reflect.deleteProperty(window.navigator, "serviceWorker");
      Reflect.deleteProperty(window, "PushManager");
      Reflect.deleteProperty(window, "Notification");
    }
  });

  it("shows the two-step first-run guide in an iPhone Safari tab", async () => {
    const userAgent = Object.getOwnPropertyDescriptor(window.navigator, "userAgent");
    const matchMedia = Object.getOwnPropertyDescriptor(window, "matchMedia");
    Object.defineProperty(window.navigator, "userAgent", { configurable: true, value: "iPhone Mobile Safari/604.1" });
    Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({ matches: false }) });
    try {
      renderApp("/groups/band/first-run", {
        readAccount: async () => ({ kind: "registered", user: { userId: "member", displayName: "Member", personalGroupId: "personal", canIssueRecoveryLinks: false } }),
      });
      await screen.findByRole("heading", { name: "ホーム画面に追加する" });
      expect(screen.getByText("Safariの共有から「ホーム画面に追加」を選びます。")).toBeTruthy();
      expect(screen.getByText("ホーム画面からyoinを開き、再ログインして通知を許可します。")).toBeTruthy();
      expect(screen.queryByRole("link", { name: "通知先を開く" })).toBeNull();
    } finally {
      if (userAgent !== undefined) Object.defineProperty(window.navigator, "userAgent", userAgent);
      if (matchMedia === undefined) Reflect.deleteProperty(window, "matchMedia");
      else Object.defineProperty(window, "matchMedia", matchMedia);
    }
  });

  it("only shows the first-run Safari instructions for a tab and lets a signed-in member skip", async () => {
    expect(isIphoneSafariTab("iPhone Mobile Safari/604.1", false)).toBe(true);
    expect(isIphoneSafariTab("iPhone Mobile Safari/604.1", true)).toBe(false);
    expect(isIphoneSafariTab("iPhone CriOS/154 Mobile Safari/604.1", false)).toBe(false);
    const router = renderApp("/groups/band/first-run", {
      readAccount: async () => ({ kind: "registered", user: { userId: "member", displayName: "Member", personalGroupId: "personal", canIssueRecoveryLinks: false } }),
      group: async () => ({ id: "band", name: "Band", kind: "shared", status: "active", isOwner: false }),
      members: async () => [],
      concerts: async () => [],
    });
    await screen.findByRole("heading", { name: "ホーム画面に追加する" });
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "ホーム画面に追加する" }));
    expect(screen.queryByText(/通知が拒否されています/u)).toBeNull();
    fireEvent.click(screen.getByRole("link", { name: "あとで" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band"));
    const heading = await screen.findByRole("heading", { name: "Band" });
    expect(document.activeElement).toBe(heading);
  });
});
