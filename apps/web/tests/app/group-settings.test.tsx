// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountProvider } from "../../src/app/account-provider";
import { appQueryKeys } from "../../src/app/app-cache";
import { GroupSettings } from "../../src/app/group-settings";
import { createRegistrationApi, RegistrationError } from "../../src/app/registration";
import type { Group, Member } from "../../src/app/registration";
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
    userId: "owner",
    displayName: "しろ",
    joinedAt: "2027-01-01T00:00:00+09:00",
    isOwner: true,
    ...overrides,
  };
}

function renderGroupSettings(overrides: Partial<RegistrationApi> = {}) {
  const router = createMemoryRouter([
    { path: "/groups/:groupId/settings", element: <GroupSettings /> },
    { path: "/groups/:groupId", element: <div>group home</div> },
  ], { initialEntries: ["/groups/band/settings"] });
  const store = createSessionStore();
  store.startSession(concertAccount.user.userId);
  const api: RegistrationApi = {
    ...createRegistrationApi(window.location.origin),
    readAccount: async () => concertAccount,
    group: async () => group(),
    members: async () => [member(), member({ userId: "user-b", displayName: "Ben", isOwner: false })],
    renameGroup: async () => group({ name: "新しい名前" }),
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

async function openRenameSheet() {
  fireEvent.click(await screen.findByRole("button", { name: "グループ名を変える" }));
  return await screen.findByRole("dialog", { name: "グループ名を変える" });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("GW-16 group settings display", () => {
  it("shows the name and owner, and gives the owner a rename entry", async () => {
    renderGroupSettings();

    expect(await screen.findByRole("heading", { name: "グループの設定" })).toBeTruthy();
    expect(screen.getByText("グループ名")).toBeTruthy();
    expect(screen.getByText("いつもの4人")).toBeTruthy();
    expect(screen.getByText("オーナー")).toBeTruthy();
    expect(screen.getByText("しろ")).toBeTruthy();
    expect(screen.getByRole("button", { name: "グループ名を変える" })).toBeTruthy();
  });

  it("shows a read-only name row to a member who is not the owner", async () => {
    renderGroupSettings({ group: async () => group({ isOwner: false }) });

    expect(await screen.findByRole("heading", { name: "グループの設定" })).toBeTruthy();
    expect(screen.getByText("いつもの4人")).toBeTruthy();
    expect(screen.getByText("しろ")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "グループ名を変える" })).toBeNull();
  });
});

describe("GW-17 personal group", () => {
  it("does not allow operations when a personal group is opened directly", async () => {
    renderGroupSettings({ group: async () => group({ kind: "personal" }) });

    expect(await screen.findByRole("heading", { name: "グループの設定" })).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("自分用グループでは設定を開けません。");
    expect(screen.queryByRole("button", { name: "グループ名を変える" })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("グループを解散する")).toBeNull();
  });
});

describe("GW-18 rename", () => {
  // iPhoneは押した操作の中で焦点を移さないとキーボードが開かないので、clickから戻った時点で確かめる。
  it("focuses the name field within the tap", async () => {
    renderGroupSettings();
    const button = await screen.findByRole("button", { name: "グループ名を変える" });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
    button.click();
    const focused = document.activeElement;
    vi.unstubAllGlobals();

    expect(focused).toBe(screen.getByRole("textbox"));
  });

  // jsdomはモーダルの外を操作不能にしないので、焦点を戻す時点でdialogが閉じていることを確かめる。
  it("closes the dialog before returning focus to the opener", async () => {
    renderGroupSettings();
    const button = await screen.findByRole("button", { name: "グループ名を変える" });
    button.focus();
    fireEvent.click(button);
    const dialog = screen.getByRole("dialog");
    const openAtFocus: boolean[] = [];
    button.addEventListener("focus", () => openAtFocus.push(dialog.hasAttribute("open")));

    fireEvent(dialog, new Event("cancel", { cancelable: true }));

    expect(openAtFocus).toEqual([false]);
    expect(document.activeElement).toBe(button);
  });

  it("sends PATCH, closes the sheet, and reads the group again", async () => {
    const updated = group({ name: "新しい名前" });
    let current = group();
    const readGroup = vi.fn<RegistrationApi["group"]>(async () => current);
    const renameGroup = vi.fn<RegistrationApi["renameGroup"]>(async () => {
      current = updated;
      return updated;
    });
    const { store } = renderGroupSettings({ group: readGroup, renameGroup });

    expect((await screen.findByRole("button", { name: "グループ名を変える" })).textContent).toContain("いつもの4人");
    await waitFor(() => expect(store.getSnapshot()).not.toBeNull());
    const session = store.getSnapshot()!;
    const cachedKeys = [
      appQueryKeys.home(session, "band"),
      appQueryKeys.concertList(session, "band"),
      appQueryKeys.concertDetail(session, "band", "concert"),
      appQueryKeys.attendanceList(session, null),
      appQueryKeys.myAttendance(session, "attendance"),
      appQueryKeys.guideGroups(session),
    ];
    for (const key of cachedKeys) session.queryClient.setQueryData(key, "stale");
    const artistKey = appQueryKeys.artistSummary(session);
    session.queryClient.setQueryData(artistKey, "artist-summary");
    readGroup.mockClear();
    const dialog = await openRenameSheet();
    const input = within(dialog).getByLabelText("グループ名") as HTMLInputElement;
    expect(input.value).toBe("いつもの4人");
    fireEvent.change(input, { target: { value: "新しい名前" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存する" }));

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "グループ名を変える" })).toBeNull());
    expect(renameGroup).toHaveBeenCalledTimes(1);
    expect(renameGroup).toHaveBeenCalledWith("band", { name: "新しい名前" });
    await waitFor(() => expect(readGroup).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole("button", { name: "グループ名を変える" }).textContent).toContain("新しい名前"));
    for (const key of cachedKeys) expect(session.queryClient.getQueryData(key)).toBeUndefined();
    expect(session.queryClient.getQueryData(artistKey)).toBe("artist-summary");
  });

  it("trims the name and accepts 50 code points", async () => {
    const fifty = `${"あ".repeat(49)}😊`;
    const updated = group({ name: fifty });
    const renameGroup = vi.fn<RegistrationApi["renameGroup"]>(async () => updated);
    renderGroupSettings({ group: vi.fn<RegistrationApi["group"]>().mockResolvedValue(group()).mockResolvedValueOnce(group()), renameGroup });

    const dialog = await openRenameSheet();
    const input = within(dialog).getByLabelText("グループ名") as HTMLInputElement;
    fireEvent.change(input, { target: { value: `  ${fifty}  ` } });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存する" }));

    await waitFor(() => expect(renameGroup).toHaveBeenCalledWith("band", { name: fifty }));
  });

  it("rejects an empty name and a name over 50 code points without sending", async () => {
    const renameGroup = vi.fn<RegistrationApi["renameGroup"]>();
    renderGroupSettings({ renameGroup });

    const dialog = await openRenameSheet();
    const input = within(dialog).getByLabelText("グループ名") as HTMLInputElement;
    for (const value of ["   ", `${"あ".repeat(50)}😊`]) {
      fireEvent.change(input, { target: { value } });
      fireEvent.click(within(dialog).getByRole("button", { name: "保存する" }));
      expect((await within(dialog).findByRole("alert")).textContent).toBe("グループ名は1〜50字で入力してください。");
    }
    expect(renameGroup).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "グループ名を変える" })).toBeTruthy();
  });
});

describe("GW-19 unchanged name", () => {
  it("closes without calling the API when the name is unchanged", async () => {
    const renameGroup = vi.fn<RegistrationApi["renameGroup"]>();
    const readGroup = vi.fn<RegistrationApi["group"]>(async () => group());
    renderGroupSettings({ group: readGroup, renameGroup });

    expect(await screen.findByRole("button", { name: "グループ名を変える" })).toBeTruthy();
    readGroup.mockClear();
    const dialog = await openRenameSheet();
    fireEvent.click(within(dialog).getByRole("button", { name: "保存する" }));

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "グループ名を変える" })).toBeNull());
    expect(renameGroup).not.toHaveBeenCalled();
    expect(readGroup).not.toHaveBeenCalled();
  });

  it("closes without calling the API when an unchanged existing name is over 50 code points", async () => {
    const existing = `${"あ".repeat(50)}😊`;
    const renameGroup = vi.fn<RegistrationApi["renameGroup"]>();
    renderGroupSettings({ group: async () => group({ name: existing }), renameGroup });

    const dialog = await openRenameSheet();
    fireEvent.click(within(dialog).getByRole("button", { name: "保存する" }));

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "グループ名を変える" })).toBeNull());
    expect(renameGroup).not.toHaveBeenCalled();
  });
});

describe("GW-20 rename failure", () => {
  it("reloads the group after forbidden while keeping the sheet, error, and input", async () => {
    let current = group();
    const readGroup = vi.fn<RegistrationApi["group"]>(async () => current);
    const renameGroup = vi.fn<RegistrationApi["renameGroup"]>(async () => {
      current = group({ isOwner: false });
      throw new RegistrationError(403, "forbidden");
    });
    renderGroupSettings({ group: readGroup, renameGroup });

    expect(await screen.findByRole("button", { name: "グループ名を変える" })).toBeTruthy();
    readGroup.mockClear();
    const dialog = await openRenameSheet();
    const input = within(dialog).getByLabelText("グループ名") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "別の名前" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存する" }));

    expect((await within(dialog).findByRole("alert")).textContent).toBe("名前を変えられませんでした。時間をおいて、もう一度お試しください。");
    await waitFor(() => expect(readGroup).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("button", { name: "グループ名を変える" })).toBeNull());
    expect(input.value).toBe("別の名前");
    expect(screen.getByRole("dialog", { name: "グループ名を変える" })).toBeTruthy();
  });

  it.each([
    ["403", new RegistrationError(403, "forbidden")],
    ["404", new RegistrationError(404, "not_found")],
    ["network", new Error("secret connection token")],
  ])("shows a generic error and keeps the input when saving fails with %s", async (_label, failure) => {
    const renameGroup = vi.fn<RegistrationApi["renameGroup"]>(async () => { throw failure; });
    renderGroupSettings({ renameGroup });

    const dialog = await openRenameSheet();
    const input = within(dialog).getByLabelText("グループ名") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "別の名前" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存する" }));

    expect((await within(dialog).findByRole("alert")).textContent).toBe("名前を変えられませんでした。時間をおいて、もう一度お試しください。");
    expect(input.value).toBe("別の名前");
    expect(dialog.textContent).not.toContain("secret connection token");
    expect(dialog.textContent).not.toContain("forbidden");
    expect(dialog.textContent).not.toContain("not_found");
    expect(screen.getByRole("dialog", { name: "グループ名を変える" })).toBeTruthy();
  });
});
