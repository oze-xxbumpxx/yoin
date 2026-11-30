// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountProvider } from "../../src/app/account-provider";
import { isIphoneSafariTab } from "../../src/app/join";
import { InviteForm } from "../../src/app/members-and-invites";
import { createRegistrationApi, RegistrationError } from "../../src/app/registration";
import { appRoutes } from "../../src/app/routes";
import { createSessionStore } from "../../src/app/session";
import { SessionProvider } from "../../src/app/session-provider";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderApp(path: string, overrides: Partial<ReturnType<typeof createRegistrationApi>>) {
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] });
  const store = createSessionStore();
  const api = { ...createRegistrationApi(window.location.origin), readAccount: async () => ({ kind: "anonymous" as const }), ...overrides };
  render(<AccountProvider store={store} api={api}><SessionProvider store={store}><RouterProvider router={router} /></SessionProvider></AccountProvider>);
  return router;
}

describe("W02 registration screens", () => {
  it("offers registration on invite login, but not on ordinary or provisional login", async () => {
    renderApp("/login?returnTo=%2Fjoin%3Ftoken%3Dsample", {});
    await screen.findByRole("button", { name: "パスキーを登録" });
    expect(screen.getByRole("button", { name: "パスキーでログイン" })).toBeTruthy();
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

  it("moves focus to the closed notice after verifying an already completed setup", async () => {
    renderApp("/setup", { verifySetup: async () => ({ ownerExists: true }) });
    const verify = screen.getByRole("button", { name: "確かめる" }) as HTMLButtonElement;
    await waitFor(() => expect(verify.disabled).toBe(false));
    fireEvent.change(screen.getByLabelText("はじめの合言葉"), { target: { value: "fixture" } });
    fireEvent.click(verify);
    const notice = await screen.findByText("オーナーはすでに登録されています。");
    expect(document.activeElement).toBe(notice);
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
    await screen.findByText("「Band B」に招待されました。");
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
    const issue = vi.fn<(data: { id: string; expiresAt: string; maxUses: number }) => Promise<{ url: string }>>()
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
    expect((await screen.findByRole("alert")).textContent).toBe("時間をおいてやり直してください。");
    fireEvent.click(issueButton);
    expect((await screen.findByLabelText<HTMLInputElement>("招待リンク")).readOnly).toBe(true);
    expect(issue.mock.calls[1][0]).toEqual(issue.mock.calls[0][0]);
    expect(issue.mock.calls[0][0]).toMatchObject({ maxUses: 3 });
  });

  it("shows progress only on the active login action and restores both buttons after failure", async () => {
    const login = Promise.withResolvers<void>();
    vi.stubGlobal("PublicKeyCredential", class {});
    renderApp("/login?returnTo=%2Fjoin%3Ftoken%3Dsample", { signIn: () => login.promise });
    const register = await screen.findByRole<HTMLButtonElement>("button", { name: "パスキーを登録" });
    const signIn = screen.getByRole<HTMLButtonElement>("button", { name: "パスキーでログイン" });
    fireEvent.click(signIn);
    expect(screen.getByRole("button", { name: "パスキーを確かめています", busy: true })).toBe(signIn);
    expect(signIn.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(signIn.disabled).toBe(true);
    expect(register.disabled).toBe(true);
    expect(register.getAttribute("aria-busy")).toBe("false");
    await act(async () => { login.reject(new RegistrationError(400, "AUTH_CANCELLED")); });
    expect(screen.getByRole("alert").textContent).toContain("取り消しました");
    expect(screen.getByRole("button", { name: "パスキーでログイン", busy: false })).toBe(signIn);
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

  it("only shows the first-run Safari instructions for a tab and lets a signed-in member skip", async () => {
    expect(isIphoneSafariTab("iPhone Mobile Safari/604.1", false)).toBe(true);
    expect(isIphoneSafariTab("iPhone Mobile Safari/604.1", true)).toBe(false);
    expect(isIphoneSafariTab("iPhone CriOS/154 Mobile Safari/604.1", false)).toBe(false);
    const router = renderApp("/groups/band/first-run", {
      readAccount: async () => ({ kind: "registered", user: { userId: "member", displayName: "Member", personalGroupId: "personal" } }),
    });
    await screen.findByRole("heading", { name: "ホーム画面に追加する" });
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "ホーム画面に追加する" }));
    fireEvent.click(screen.getByRole("link", { name: "あとで" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band"));
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "グループ" }));
  });
});
