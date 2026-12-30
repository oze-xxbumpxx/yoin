// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appQueryKeys } from "../../src/app/app-cache";
import type { Group, Member, MyGroup, RemovalPreview } from "../../src/app/registration";
import { renderConcertApp } from "./concert-test-utils";

const ownerMember: Member = {
  userId: "owner-user",
  displayName: "しろ",
  joinedAt: "2026-01-01T00:00:00+09:00",
  isOwner: true,
};
const targetMember: Member = {
  userId: "target-user",
  displayName: "ゆう",
  joinedAt: "2026-01-02T00:00:00+09:00",
  isOwner: false,
};
const otherMember: Member = {
  userId: "other-user",
  displayName: "あや",
  joinedAt: "2026-01-03T00:00:00+09:00",
  isOwner: false,
};

function ownerAccount(canIssueRecoveryLinks = true) {
  return {
    kind: "registered" as const,
    user: { userId: ownerMember.userId, displayName: ownerMember.displayName, personalGroupId: "personal", canIssueRecoveryLinks },
  };
}

function groupFixture(overrides: Partial<Group> = {}): Group {
  return { id: "g", name: "ロゼリ友の会", kind: "shared", status: "active", isOwner: true, ...overrides };
}

function emptyLostCounts() {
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

function previewFixture({ lost = {}, activeTickets, keptAttendances = 5 }: {
  lost?: Partial<RemovalPreview["lost"]>;
  activeTickets?: RemovalPreview["activeTickets"];
  keptAttendances?: number;
} = {}): RemovalPreview {
  return {
    lost: {
      ...emptyLostCounts(),
      attendances: 3,
      ticketApplications: 2,
      merchRequests: 1,
      merchDrafts: 2,
      catalogDrafts: 1,
      ...lost,
    },
    kept: { attendances: keptAttendances },
    activeTickets: activeTickets ?? [{ concertName: "Roselia 15th", date: "2027-01-18", quantity: 2, recipientDisplayName: "あや" }],
    nextOwnerCandidates: null,
  };
}

function requestFrom(input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) {
  return input instanceof Request ? input : new Request(input, init);
}

function membersFetch({ accountCanIssueRecoveryLinks = true, group = groupFixture(), initialMembers = [ownerMember, targetMember], preview = previewFixture(), recover = undefined, remove = undefined }: {
  accountCanIssueRecoveryLinks?: boolean;
  group?: Group;
  initialMembers?: Member[];
  preview?: RemovalPreview;
  recover?: (() => Promise<Response> | Response) | undefined;
  remove?: ((setMembers: (next: Member[]) => void) => Promise<Response> | Response) | undefined;
} = {}) {
  let members = [...initialMembers];
  const setMembers = (next: Member[]) => {
    members = [...next];
  };
  const counts = { members: 0, removalPreview: 0, remove: 0, recoveryLinks: 0 };
  const recoveryBodies: unknown[] = [];
  const fetcher = vi.fn(async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const request = requestFrom(input, init);
    const url = new URL(request.url);
    if (url.pathname === "/api/groups/g" && request.method === "GET") return Response.json(group);
    if (url.pathname === "/api/groups/g/members" && request.method === "GET") {
      counts.members += 1;
      return Response.json(members);
    }
    if (url.pathname === "/api/groups/g/held-reminders" && request.method === "GET") return Response.json([]);
    if (url.pathname === `/api/groups/g/members/${targetMember.userId}/removal-preview` && request.method === "GET") {
      counts.removalPreview += 1;
      return preview instanceof Response ? preview.clone() : Response.json(preview);
    }
    if (url.pathname === `/api/groups/g/members/${targetMember.userId}/recovery-links` && request.method === "POST") {
      counts.recoveryLinks += 1;
      recoveryBodies.push(JSON.parse(await request.clone().text()));
      if (recover !== undefined) return recover();
      return Response.json({ url: `https://yoin.example/recover/recovery-${counts.recoveryLinks}` });
    }
    if (url.pathname === "/api/groups/g/invite-links" && request.method === "POST") {
      return Response.json({ url: "https://yoin.example/join/invite-token" }, { status: 201 });
    }
    if (url.pathname === `/api/groups/g/members/${targetMember.userId}` && request.method === "DELETE") {
      counts.remove += 1;
      if (remove !== undefined) return remove(setMembers);
      members = members.filter((member) => member.userId !== targetMember.userId);
      return Response.json({ accepted: true }, { status: 202 });
    }
    return Response.json({ code: "not_found" }, { status: 404 });
  });
  vi.stubGlobal("fetch", fetcher);
  return {
    counts,
    fetcher,
    recoveryBodies,
    setMembers,
    async account() {
      return ownerAccount(accountCanIssueRecoveryLinks);
    },
  };
}

async function openManagementSheet(name = targetMember.displayName) {
  fireEvent.click(await screen.findByRole("button", { name: `${name}の管理` }));
  return screen.findByRole("dialog", { name: `${name}の管理` });
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("GW-29 メンバー一覧の管理ボタン", () => {
  it("共有グループのオーナーには、自分以外のメンバーだけ管理ボタンが出る", async () => {
    const harness = membersFetch();
    renderConcertApp("/groups/g/members", { readAccount: harness.account });

    await screen.findByText(targetMember.displayName);
    expect(screen.getByRole("button", { name: `${targetMember.displayName}の管理` })).toBeTruthy();
    expect(screen.queryByRole("button", { name: `${ownerMember.displayName}の管理` })).not.toBeTruthy();
  });

  it("オーナーでないメンバーには管理ボタンが出ない", async () => {
    const harness = membersFetch({ group: groupFixture({ isOwner: false }), initialMembers: [ownerMember, targetMember, otherMember] });
    renderConcertApp("/groups/g/members", { readAccount: async () => ({
      kind: "registered",
      user: { userId: targetMember.userId, displayName: targetMember.displayName, personalGroupId: "personal", canIssueRecoveryLinks: false },
    }) });

    await screen.findByText(targetMember.displayName);
    expect(screen.queryByRole("button", { name: `${otherMember.displayName}の管理` })).not.toBeTruthy();
    expect(screen.queryByRole("button", { name: `${ownerMember.displayName}の管理` })).not.toBeTruthy();
    expect(harness.counts.members).toBeGreaterThan(0);
  });

  it("個人グループには管理ボタンが出ない", async () => {
    membersFetch({ group: groupFixture({ kind: "personal" }), initialMembers: [ownerMember] });
    renderConcertApp("/groups/g/members", { readAccount: async () => ownerAccount() });

    await screen.findByText(ownerMember.displayName);
    expect(screen.queryByRole("button", { name: `${ownerMember.displayName}の管理` })).not.toBeTruthy();
  });

  it("別のグループへ移ったあとに届いた古い一覧は反映しない", async () => {
    let resolveOldMembers: ((response: Response) => void) | undefined;
    const oldMembers = new Promise<Response>((resolve) => {
      resolveOldMembers = resolve;
    });
    const memberRequests: string[] = [];
    const fetcher = vi.fn(async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      const request = requestFrom(input, init);
      const url = new URL(request.url);
      if (url.pathname === "/api/groups/g" && request.method === "GET") return Response.json(groupFixture());
      if (url.pathname === "/api/groups/h" && request.method === "GET") return Response.json(groupFixture({ id: "h", name: "ほかのグループ" }));
      if (url.pathname === "/api/groups/g/members" && request.method === "GET") {
        memberRequests.push("g");
        return oldMembers;
      }
      if (url.pathname === "/api/groups/h/members" && request.method === "GET") {
        memberRequests.push("h");
        return Response.json([ownerMember]);
      }
      if ((url.pathname === "/api/groups/g/held-reminders" || url.pathname === "/api/groups/h/held-reminders") && request.method === "GET") return Response.json([]);
      return Response.json({ code: "not_found" }, { status: 404 });
    });
    vi.stubGlobal("fetch", fetcher);
    const { router } = renderConcertApp("/groups/g/members", { readAccount: async () => ownerAccount() });

    await waitFor(() => expect(memberRequests).toContain("g"));
    await act(async () => { await router.navigate("/groups/h/members"); });
    expect(await screen.findByRole("heading", { name: "ほかのグループ" })).toBeTruthy();

    await act(async () => {
      resolveOldMembers?.(Response.json([ownerMember, targetMember]));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByRole("heading", { name: "ほかのグループ" })).toBeTruthy();
    expect(screen.queryByText(targetMember.displayName)).not.toBeTruthy();
  });
});

describe("GW-30 と GW-31 管理シートと再ログイン用リンク", () => {
  it("管理シートから再ログイン用リンクを発行し、コピーできる形で出す", async () => {
    const harness = membersFetch();
    renderConcertApp("/groups/g/members", { readAccount: harness.account });

    const dialog = await openManagementSheet();
    expect(within(dialog).getByRole("button", { name: /再ログイン用のリンクを発行/ })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "グループから外す" })).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: /再ログイン用のリンクを発行/ }));
    const input = await within(dialog).findByRole("textbox", { name: "再ログイン用のリンク" });
    expect((input as HTMLInputElement).value).toBe("https://yoin.example/recover/recovery-1");
    expect(within(dialog).getByRole("button", { name: "コピー" })).toBeTruthy();
    expect(harness.counts.recoveryLinks).toBe(1);
    expect(harness.recoveryBodies[0]).toEqual({ id: expect.stringMatching(/^[0-9a-f-]{36}$/u) });

    fireEvent.click(within(dialog).getByRole("button", { name: "閉じる" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: `${targetMember.displayName}の管理` })).not.toBeTruthy());
    const reopened = await openManagementSheet();
    expect((within(reopened).getByRole("textbox", { name: "再ログイン用のリンク" }) as HTMLInputElement).value).toBe("https://yoin.example/recover/recovery-1");
    expect(harness.counts.recoveryLinks).toBe(1);
  });

  it("シートを閉じても失敗した発行のrequest IDを保つ", async () => {
    let failRecovery = true;
    const harness = membersFetch({
      recover: () => {
        if (failRecovery) {
          failRecovery = false;
          return Response.json({ code: "internal" }, { status: 500 });
        }
        return Response.json({ url: "https://yoin.example/recover/recovery-after-retry" });
      },
    });
    renderConcertApp("/groups/g/members", { readAccount: harness.account });

    const dialog = await openManagementSheet();
    fireEvent.click(within(dialog).getByRole("button", { name: /再ログイン用のリンクを発行/ }));
    await within(dialog).findByRole("alert");
    fireEvent.click(within(dialog).getByRole("button", { name: "閉じる" }));

    const reopened = await openManagementSheet();
    fireEvent.click(within(reopened).getByRole("button", { name: /再ログイン用のリンクを発行/ }));

    expect((await within(reopened).findByRole<HTMLInputElement>("textbox", { name: "再ログイン用のリンク" })).value).toBe("https://yoin.example/recover/recovery-after-retry");
    expect(harness.counts.recoveryLinks).toBe(2);
    expect(harness.recoveryBodies[1]).toEqual(harness.recoveryBodies[0]);
  });

  it("復旧権限がないオーナーには再ログイン用リンクの操作を出さない", async () => {
    const harness = membersFetch({ accountCanIssueRecoveryLinks: false });
    renderConcertApp("/groups/g/members", { readAccount: harness.account });

    const dialog = await openManagementSheet();
    expect(within(dialog).queryByRole("button", { name: /再ログイン用のリンクを発行/ })).not.toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "グループから外す" })).toBeTruthy();
  });
});

describe("管理シートへの移動中にリンクを保つ", () => {
  it("外す確かめをやめても発行済みの招待リンクが残る", async () => {
    membersFetch();
    renderConcertApp("/groups/g/members", { readAccount: async () => ownerAccount() });

    fireEvent.click(await screen.findByRole("button", { name: "招待リンクを発行" }));
    const input = await screen.findByRole<HTMLInputElement>("textbox", { name: "招待リンク" });
    expect(input.value).toBe("https://yoin.example/join/invite-token");

    const dialog = await openManagementSheet();
    fireEvent.click(within(dialog).getByRole("button", { name: "グループから外す" }));
    fireEvent.click(await screen.findByRole("button", { name: "やめる" }));
    const reopened = await screen.findByRole("dialog", { name: `${targetMember.displayName}の管理` });
    fireEvent.click(within(reopened).getByRole("button", { name: "閉じる" }));

    const preserved = await screen.findByRole<HTMLInputElement>("textbox", { name: "招待リンク" });
    expect(preserved.value).toBe("https://yoin.example/join/invite-token");
  });

  it("発行中に別のグループへ移っても、招待リンクは発行したグループにだけ残る", async () => {
    let resolveInvite: ((response: Response) => void) | undefined;
    const inviteResponse = new Promise<Response>((resolve) => {
      resolveInvite = resolve;
    });
    const inviteRequests: string[] = [];
    const fetcher = vi.fn(async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      const request = requestFrom(input, init);
      const url = new URL(request.url);
      if (url.pathname === "/api/groups/g" && request.method === "GET") return Response.json(groupFixture());
      if (url.pathname === "/api/groups/h" && request.method === "GET") return Response.json(groupFixture({ id: "h", name: "ほかのグループ" }));
      if (url.pathname === "/api/groups/g/members" && request.method === "GET") return Response.json([ownerMember, targetMember]);
      if (url.pathname === "/api/groups/h/members" && request.method === "GET") return Response.json([ownerMember]);
      if ((url.pathname === "/api/groups/g/held-reminders" || url.pathname === "/api/groups/h/held-reminders") && request.method === "GET") return Response.json([]);
      if (url.pathname === "/api/groups/g/invite-links" && request.method === "POST") {
        inviteRequests.push("g");
        return inviteResponse;
      }
      return Response.json({ code: "not_found" }, { status: 404 });
    });
    vi.stubGlobal("fetch", fetcher);
    const { router } = renderConcertApp("/groups/g/members", { readAccount: async () => ownerAccount() });

    fireEvent.click(await screen.findByRole("button", { name: "招待リンクを発行" }));
    await waitFor(() => expect(inviteRequests).toContain("g"));
    await act(async () => { await router.navigate("/groups/h/members"); });
    expect(await screen.findByRole("heading", { name: "ほかのグループ" })).toBeTruthy();

    await act(async () => {
      resolveInvite?.(Response.json({ url: "https://yoin.example/join/g-invite" }, { status: 201 }));
      await new Promise((resolve) => { setTimeout(resolve, 0); });
    });
    expect(screen.queryByRole("textbox", { name: "招待リンク" })).not.toBeTruthy();

    await act(async () => { await router.navigate("/groups/g/members"); });
    expect((await screen.findByRole<HTMLInputElement>("textbox", { name: "招待リンク" })).value).toBe("https://yoin.example/join/g-invite");
  });

  it("外せたら発行済みの招待リンクを消す", async () => {
    membersFetch();
    renderConcertApp("/groups/g/members", { readAccount: async () => ownerAccount() });

    fireEvent.click(await screen.findByRole("button", { name: "招待リンクを発行" }));
    expect((await screen.findByRole<HTMLInputElement>("textbox", { name: "招待リンク" })).value).toBe("https://yoin.example/join/invite-token");

    const dialog = await openManagementSheet();
    fireEvent.click(within(dialog).getByRole("button", { name: "グループから外す" }));
    fireEvent.click(await screen.findByRole("button", { name: "グループから外す" }));

    await waitFor(() => expect(screen.queryByRole("heading", { name: `${targetMember.displayName}を外す` })).not.toBeTruthy());
    expect(screen.queryByRole("textbox", { name: "招待リンク" })).not.toBeTruthy();
  });
});

describe("GW-32 外す前の確かめ", () => {
  it("件数、招待リンクの説明、有効なチケットの警告を出し、0件の行は出さない", async () => {
    const harness = membersFetch({ preview: previewFixture({ lost: { merchRequests: 0, merchDrafts: 0, catalogDrafts: 0, ticketDistributions: 2, merchBuyerAssignments: 1, companions: 3 } }) });
    renderConcertApp("/groups/g/members", { readAccount: harness.account });

    const dialog = await openManagementSheet();
    fireEvent.click(within(dialog).getByRole("button", { name: "グループから外す" }));

    expect(await screen.findByRole("heading", { name: `${targetMember.displayName}を外す` })).toBeTruthy();
    expect(screen.getByText("みんなのチケットの記録も消えます")).toBeTruthy();
    expect(screen.getByText(/1\/18 Roselia 15thの2枚は、ゆうの申込です。/u)).toBeTruthy();
    expect(screen.getByText(/あやに渡す分を含みます。/u)).toBeTruthy();
    expect(screen.getByText(`${targetMember.displayName}のチケットの申込`)).toBeTruthy();
    expect(screen.getByText(`${targetMember.displayName}のこれからの参戦`)).toBeTruthy();
    expect(screen.queryByText(`${targetMember.displayName}が頼んだグッズと下書き`)).not.toBeTruthy();
    expect(screen.getByText(`${targetMember.displayName}に渡す予定のチケット`)).toBeTruthy();
    expect(screen.getByText(`${targetMember.displayName}が購入担当のグッズ`)).toBeTruthy();
    expect(screen.getByText(`${targetMember.displayName}が同行者に入っている記録`)).toBeTruthy();
    expect(screen.queryByText("0件")).not.toBeTruthy();
    expect(screen.getByText(/出してある招待リンクは、すべて使えなくなります。/u)).toBeTruthy();
    expect(screen.getByText(/行った公演の参戦（ゆうだけが見られます）/u)).toBeTruthy();
    expect(screen.getByText("公演、セトリ、確定したグッズ")).toBeTruthy();
    expect(harness.counts.removalPreview).toBe(1);
  });
});

describe("GW-33 メンバーを外す", () => {
  it("外せたらメンバー一覧を読み直し、送っている間は重ねて送れない", async () => {
    let finishRemove: (() => void) | undefined;
    const harness = membersFetch({
      remove: () => new Promise<Response>((resolve) => {
        finishRemove = () => {
          harness.setMembers([ownerMember]);
          resolve(Response.json({ accepted: true }, { status: 202 }));
        };
      }),
    });
    const { store } = renderConcertApp("/groups/g/members", { readAccount: harness.account });

    await waitFor(() => expect(store.getSnapshot()).not.toBeNull());
    const session = store.getSnapshot()!;
    const homeKey = appQueryKeys.home(session, "g");
    const detailKey = appQueryKeys.concertDetail(session, "g", "concert");
    const attendanceKey = appQueryKeys.attendanceList(session, null);
    session.queryClient.setQueryData(homeKey, "stale-home");
    session.queryClient.setQueryData(detailKey, "stale-detail");
    session.queryClient.setQueryData(attendanceKey, "stale-attendances");
    const dialog = await openManagementSheet();
    fireEvent.click(within(dialog).getByRole("button", { name: "グループから外す" }));
    const button = await screen.findByRole("button", { name: "グループから外す" });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(harness.counts.remove).toBe(1);
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "戻る" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "戻る" }));
    expect(screen.getByRole("heading", { name: `${targetMember.displayName}を外す` })).toBeTruthy();

    finishRemove?.();
    await waitFor(() => expect(screen.queryByRole("heading", { name: `${targetMember.displayName}を外す` })).not.toBeTruthy());
    await waitFor(() => expect(harness.counts.members).toBeGreaterThanOrEqual(2));
    expect(screen.queryByText(targetMember.displayName)).not.toBeTruthy();
    expect(session.queryClient.getQueryData(homeKey)).toBeUndefined();
    expect(session.queryClient.getQueryData(detailKey)).toBeUndefined();
    expect(session.queryClient.getQueryData(attendanceKey)).toBeUndefined();
  });

  it.each(["forbidden", "not_found"] as const)("外す処理が %s なら一覧を読み直し、内部の文言は出さない", async (code) => {
    const harness = membersFetch({ remove: () => Response.json({ code, detail: "raw internal detail" }, { status: code === "forbidden" ? 403 : 404 }) });
    renderConcertApp("/groups/g/members", { readAccount: harness.account });

    const dialog = await openManagementSheet();
    fireEvent.click(within(dialog).getByRole("button", { name: "グループから外す" }));
    fireEvent.click(await screen.findByRole("button", { name: "グループから外す" }));

    await screen.findByText(code === "forbidden" ? "この操作はできません。" : "グループが見つかりません。");
    await waitFor(() => expect(harness.counts.members).toBeGreaterThanOrEqual(2));
    expect(screen.queryByText(/raw internal detail/u)).not.toBeTruthy();
  });

  it("not_foundで本人が一覧から消えたあとにやめると管理シートを開かない", async () => {
    membersFetch({
      remove: (setMembers) => {
        setMembers([ownerMember]);
        return Response.json({ code: "not_found" }, { status: 404 });
      },
    });
    renderConcertApp("/groups/g/members", { readAccount: async () => ownerAccount() });

    const dialog = await openManagementSheet();
    fireEvent.click(within(dialog).getByRole("button", { name: "グループから外す" }));
    fireEvent.click(await screen.findByRole("button", { name: "グループから外す" }));
    await screen.findByText("グループが見つかりません。");

    fireEvent.click(screen.getByRole("button", { name: "やめる" }));

    expect(await screen.findByRole("heading", { name: "メンバーと招待" })).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: `${targetMember.displayName}の管理` })).not.toBeTruthy();
  });
});

describe("GW-34 再ログイン後の遷移", () => {
  it("最後に使ったグループがあればそこへ進み、無ければ最初の共有グループへ進む", async () => {
    vi.stubGlobal("PublicKeyCredential", class {});
    localStorage.setItem("yoin:last-group:owner-user", JSON.stringify("shared-2"));
    const groups = vi.fn(async (): Promise<MyGroup[]> => [
      { id: "personal", name: "自分", kind: "personal", status: "active", isOwner: true },
      { id: "shared-1", name: "最初の仲間", kind: "shared", status: "active", isOwner: false },
      { id: "shared-2", name: "最後に使った仲間", kind: "shared", status: "active", isOwner: false },
    ]);
    const registerPasskey = vi.fn(async () => {});
    const { router } = renderConcertApp("/recover/recovery-token", {
      readAccount: async () => ownerAccount(false),
      readRecovery: async () => ({ displayName: targetMember.displayName }),
      completeRecovery: vi.fn(async () => ({ recovered: false })),
      groups,
      registerPasskey,
    });

    const button = await screen.findByRole<HTMLButtonElement>("button", { name: /パスキーを登録して戻る/ });
    await waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);

    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/shared-2"));
    expect(registerPasskey).toHaveBeenCalledTimes(1);
  });

  it("再ログイン画面の題名は「もう一度ログインする」", async () => {
    renderConcertApp("/recover/recovery-token", {
      readAccount: async () => ownerAccount(false),
      readRecovery: async () => ({ displayName: targetMember.displayName }),
    });
    expect(await screen.findByRole("heading", { name: "もう一度ログインする" })).toBeTruthy();
  });
});
