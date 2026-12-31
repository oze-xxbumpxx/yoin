// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountProvider } from "../../src/app/account-provider";
import { InviteForm } from "../../src/app/members-and-invites";
import { createRegistrationApi, RegistrationError } from "../../src/app/registration";
import { registrationMessage } from "../../src/app/registration-screen";
import { appRoutes } from "../../src/app/routes";
import { createSessionStore } from "../../src/app/session";
import { SessionProvider } from "../../src/app/session-provider";

const fallback = "通信を確かめて、時間をおいてもう一度お試しください。";

const copy = {
  forbidden: "この操作はできません。",
  group_closing: "このグループは解散の手続き中なので、書き込めません。",
  id_conflict: "保存できたか分かりません。画面を開き直して確かめてください。",
  invalid_transition: "今の状態からは変えられません。画面を開き直してください。",
  maintenance: "ただいまメンテナンス中です。",
  internal: "処理できませんでした。時間をおいて、もう一度お試しください。",
} as const;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderApp(path: string, overrides: Partial<ReturnType<typeof createRegistrationApi>>) {
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] });
  const store = createSessionStore();
  const api = {
    ...createRegistrationApi(window.location.origin),
    readAccount: async () => ({ kind: "anonymous" as const }),
    ...overrides,
  };
  render(
    <AccountProvider store={store} api={api}>
      <SessionProvider store={store}><RouterProvider router={router} /></SessionProvider>
    </AccountProvider>,
  );
}

describe("registrationMessage", () => {
  it("returns a distinct sentence for each fixed error copy", () => {
    for (const [code, message] of Object.entries(copy)) {
      expect(registrationMessage(new RegistrationError(0, code))).toBe(message);
      expect(message).not.toBe(fallback);
    }
    expect(new Set(Object.values(copy)).size).toBe(6);
  });

  it("keeps the shared sentence for a code that is not in the table", () => {
    expect(registrationMessage(new RegistrationError(500, "request_failed"))).toBe(fallback);
    expect(registrationMessage(new Error("internal-detail"))).toBe(fallback);
  });
});

describe("screens that show registrationMessage", () => {
  it("shows the maintenance sentence on login", async () => {
    vi.stubGlobal("PublicKeyCredential", class {});
    renderApp("/login", {
      signIn: async () => { throw new RegistrationError(503, "maintenance"); },
    });
    const button = screen.getByRole("button", { name: "パスキーでログイン" });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    expect((await screen.findByRole("alert")).textContent).toBe(copy.maintenance);
    expect(screen.getByText("届いた招待リンクから開いてください。はじめての方は参加時にパスキーを作成します。")).toBeTruthy();
  });

  it("shows the forbidden sentence when an invite cannot be read", async () => {
    renderApp(`/join?token=${"ab".repeat(32)}`, {
      readInvite: async () => { throw new RegistrationError(403, "forbidden"); },
    });
    expect((await screen.findByRole("alert")).textContent).toBe(copy.forbidden);
  });

  it("shows the id_conflict sentence when an invite link cannot be issued", async () => {
    render(<InviteForm issue={async () => { throw new RegistrationError(409, "id_conflict"); }} />);
    fireEvent.click(screen.getByRole("button", { name: "招待リンクを発行" }));
    expect((await screen.findByRole("alert")).textContent).toBe(copy.id_conflict);
  });

  it("shows the internal sentence when a recovery link cannot be read", async () => {
    renderApp(`/recover/${"cd".repeat(32)}`, {
      readRecovery: async () => { throw new RegistrationError(500, "internal"); },
    });
    expect((await screen.findByRole("alert")).textContent).toBe(copy.internal);
  });

  it("shows the maintenance sentence on setup when the error is not a wrong passphrase", async () => {
    renderApp("/setup", {
      verifySetup: async () => { throw new RegistrationError(503, "maintenance"); },
    });
    const verify = screen.getByRole("button", { name: "確かめる" });
    await waitFor(() => expect((verify as HTMLButtonElement).disabled).toBe(false));
    fireEvent.change(screen.getByLabelText("はじめの合言葉"), { target: { value: "fixture" } });
    fireEvent.click(verify);
    expect((await screen.findByRole("alert")).textContent).toBe(copy.maintenance);
  });
});
