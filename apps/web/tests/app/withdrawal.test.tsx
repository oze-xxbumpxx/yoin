// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const currentPushEndpointMock = vi.hoisted(() => vi.fn());
const unsubscribeCurrentPushDeviceMock = vi.hoisted(() => vi.fn());
vi.mock("../../src/app/push-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/app/push-client")>();
  return {
    ...actual,
    currentPushEndpoint: currentPushEndpointMock,
    unsubscribeCurrentPushDevice: unsubscribeCurrentPushDeviceMock,
  };
});

import { attendanceRecordDraftKey, writeAttendanceRecordDraft } from "../../src/app/attendance-record-draft";
import { clearLastGroup, readLastGroup, writeLastGroup } from "../../src/app/group-storage";
import { createRegistrationApi, RegistrationError } from "../../src/app/registration";
import type { ErasureLostCounts, WithdrawalPreview } from "../../src/app/registration";
import { concertAccount, renderConcertApp } from "./concert-test-utils";

type Api = ReturnType<typeof createRegistrationApi>;

const endpoint = "https://push.example/this-device";

function lostCounts(overrides: Partial<ErasureLostCounts> = {}): ErasureLostCounts {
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
    ...overrides,
  };
}

function preview(input: {
  lost?: Partial<ErasureLostCounts>;
  activeTickets?: WithdrawalPreview["activeTickets"];
  ownerGroups?: WithdrawalPreview["ownerGroups"];
} = {}): WithdrawalPreview {
  return {
    lost: lostCounts(input.lost),
    kept: { attendances: 0 },
    activeTickets: input.activeTickets ?? [],
    ownerGroups: input.ownerGroups ?? [
      { groupId: "shared-1", groupName: "いつもの4人", nextOwnerDisplayName: "ゆう" },
      { groupId: "shared-2", groupName: "遠征メモ", nextOwnerDisplayName: null },
      { groupId: concertAccount.user.personalGroupId, groupName: concertAccount.user.displayName, nextOwnerDisplayName: null },
    ],
  };
}

function renderWithdrawal(overrides: Partial<Api> = {}) {
  const signOut = vi.fn(async () => {});
  const api: Partial<Api> = {
    withdrawalPreview: async () => preview(),
    withdraw: async () => ({ accepted: true }),
    pushSubscriptions: async () => [],
    signOut,
    ...overrides,
  };
  const rendered = renderConcertApp("/groups/band/account", api);
  return { ...rendered, signOut };
}

async function openWithdrawal() {
  const button = await screen.findByRole("button", { name: "退会する" });
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(button);
  return await screen.findByRole("heading", { name: "退会する" });
}

beforeEach(() => {
  currentPushEndpointMock.mockReset().mockResolvedValue(endpoint);
  unsubscribeCurrentPushDeviceMock.mockReset().mockResolvedValue(true);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("GW-35 withdrawal confirmation", () => {
  it("shows personal counts, owner group outcomes, active tickets, and no zero-count rows", async () => {
    renderWithdrawal({
      withdrawalPreview: async () => preview({
        lost: {
          attendances: 2,
          companions: 0,
          ticketApplications: 5,
          ticketDistributions: 0,
          merchRequests: 1,
          merchDrafts: 1,
          merchBuyerAssignments: 1,
          catalogDrafts: 1,
          changeNotices: 1,
          reminders: 2,
          pushSubscriptions: 4,
        },
        activeTickets: [{ concertName: "Spring Live", date: "2027-01-10", quantity: 2, recipientDisplayName: "ゆう" }],
      }),
    });

    await openWithdrawal();

    const activeTickets = screen.getByText("これからの公演のチケット");
    const erasure = screen.getByText("消えるもの");
    expect(activeTickets.compareDocumentPosition(erasure) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("Spring Live")).toBeTruthy();
    expect(screen.getByText(/2枚/u)).toBeTruthy();
    expect(screen.getAllByText(/ゆう/u).length).toBeGreaterThan(0);
    expect(screen.getByText("消えるもの")).toBeTruthy();
    expect(screen.getByText("アカウントとパスキー")).toBeTruthy();
    expect(screen.getByText("参戦と記録")).toBeTruthy();
    expect(screen.getByText("2件")).toBeTruthy();
    expect(screen.queryByText("同行者として入っている記録")).toBeNull();
    expect(screen.getByText("チケットの申込")).toBeTruthy();
    expect(screen.getByText("5件")).toBeTruthy();
    expect(screen.queryByText("あなたに渡す予定のチケット")).toBeNull();
    expect(screen.getByText("頼んだグッズと下書き")).toBeTruthy();
    expect(screen.getByText("4件")).toBeTruthy();
    expect(screen.getByText("「変更あり」の印")).toBeTruthy();
    expect(screen.getByText("1件")).toBeTruthy();
    expect(screen.getByText("自分用グループと通知先")).toBeTruthy();
    expect(screen.getByText("6件")).toBeTruthy();
    expect(screen.getByText("残るもの")).toBeTruthy();
    expect(screen.getByText("グループの公演、セトリ、確定したグッズ")).toBeTruthy();
    expect(screen.getByText("オーナーのグループ")).toBeTruthy();
    expect(screen.getByText("いつもの4人")).toBeTruthy();
    expect(screen.getByText("ゆうに引き継ぎます")).toBeTruthy();
    expect(screen.getByText("遠征メモ")).toBeTruthy();
    expect(screen.getByText("ほかに人がいないので解散します")).toBeTruthy();
    expect(screen.queryByText(concertAccount.user.displayName)).toBeNull();
  });

  it("shows companion records and tickets for the user as separate rows", async () => {
    renderWithdrawal({
      withdrawalPreview: async () => preview({
        lost: { attendances: 0, companions: 5, ticketApplications: 0, ticketDistributions: 2 },
        ownerGroups: [],
      }),
    });
    await openWithdrawal();

    expect(screen.queryByText("参戦と記録")).toBeNull();
    expect(screen.getByText("同行者として入っている記録")).toBeTruthy();
    expect(screen.getByText("5件")).toBeTruthy();
    expect(screen.queryByText("チケットの申込")).toBeNull();
    expect(screen.getByText("あなたに渡す予定のチケット")).toBeTruthy();
    expect(screen.getByText("2件")).toBeTruthy();
  });
});

describe("GW-36 withdrawal input", () => {
  it("enables confirmation only for the exact phrase and does not ask for a passkey", async () => {
    renderWithdrawal();
    await openWithdrawal();

    const input = screen.getByLabelText("退会する") as HTMLInputElement;
    const submit = screen.getByRole("button", { name: "退会する" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.change(input, { target: { value: "退会" } });
    expect(submit.disabled).toBe(true);
    fireEvent.change(input, { target: { value: "退会する " } });
    expect(submit.disabled).toBe(true);
    fireEvent.change(input, { target: { value: "退会する" } });
    expect(submit.disabled).toBe(false);
    expect(screen.queryByRole("button", { name: /パスキー/u })).toBeNull();
  });
});

describe("GW-37 accepted withdrawal", () => {
  it("clears screen data, the last group, attendance drafts, and this device subscription, then shows the accepted screen", async () => {
    writeLastGroup(concertAccount.user.userId, "band");
    writeAttendanceRecordDraft(concertAccount.user.userId, "attendance-1", { seat: "A-1", comment: "", companions: [], companionName: "" });
    writeAttendanceRecordDraft("another-user", "attendance-1", { seat: "B-1", comment: "", companions: [], companionName: "" });
    const withdraw = vi.fn<Api["withdraw"]>(async () => ({ accepted: true }));
    const { router, store, signOut } = renderWithdrawal({ withdraw });
    await openWithdrawal();
    const session = store.getSnapshot();
    if (session === null) throw new Error("session is missing");
    session.queryClient.setQueryData(["withdrawal-test"], "cached");

    fireEvent.change(screen.getByLabelText("退会する"), { target: { value: "退会する" } });
    fireEvent.click(screen.getByRole("button", { name: "退会する" }));

    expect(await screen.findByRole("heading", { name: "退会を受け付けました" })).toBeTruthy();
    expect(screen.getByText("ログアウトしました。データの削除は、このあと自動で進みます。画面を閉じて大丈夫です。")).toBeTruthy();
    expect(withdraw).toHaveBeenCalledTimes(1);
    expect(readLastGroup(concertAccount.user.userId)).toBeNull();
    expect(window.localStorage.getItem(attendanceRecordDraftKey(concertAccount.user.userId, "attendance-1"))).toBeNull();
    expect(window.localStorage.getItem(attendanceRecordDraftKey("another-user", "attendance-1"))).not.toBeNull();
    expect(currentPushEndpointMock).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(unsubscribeCurrentPushDeviceMock).toHaveBeenCalledWith(endpoint));
    expect(session.queryClient.getQueryData(["withdrawal-test"])).toBeUndefined();
    expect(router.state.location.pathname).toBe("/login");
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
  });

  it("does not send twice while the first request is pending", async () => {
    const pending = Promise.withResolvers<{ accepted: boolean }>();
    const withdraw = vi.fn<Api["withdraw"]>(() => pending.promise);
    renderWithdrawal({ withdraw });
    await openWithdrawal();

    fireEvent.change(screen.getByLabelText("退会する"), { target: { value: "退会する" } });
    const submit = screen.getByRole("button", { name: "退会する" });
    fireEvent.click(submit);
    fireEvent.click(submit);
    expect(withdraw).toHaveBeenCalledTimes(1);

    pending.resolve({ accepted: true });
    expect(await screen.findByRole("heading", { name: "退会を受け付けました" })).toBeTruthy();
    expect(withdraw).toHaveBeenCalledTimes(1);
  });

  it("does not show the accepted screen or sign out when the accepted URL is opened directly", async () => {
    const signOut = vi.fn(async () => {});
    const { router } = renderConcertApp("/login?withdrawal=accepted", {
      groups: async () => [],
      signOut,
    });

    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(screen.queryByRole("heading", { name: "退会を受け付けました" })).toBeNull();
    expect(signOut).not.toHaveBeenCalled();
  });
});

describe("GW-38 unsubscribe failure", () => {
  it("keeps the accepted result and does not retry the API when unsubscribing this device fails", async () => {
    unsubscribeCurrentPushDeviceMock.mockRejectedValue(new Error("browser failure"));
    const withdraw = vi.fn<Api["withdraw"]>(async () => ({ accepted: true }));
    renderWithdrawal({ withdraw });
    await openWithdrawal();

    fireEvent.change(screen.getByLabelText("退会する"), { target: { value: "退会する" } });
    fireEvent.click(screen.getByRole("button", { name: "退会する" }));

    expect(await screen.findByRole("heading", { name: "退会を受け付けました" })).toBeTruthy();
    expect(withdraw).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(unsubscribeCurrentPushDeviceMock).toHaveBeenCalledWith(endpoint));
  });
});

describe("GW-39 retry after a lost response", () => {
  it("does not claim success when the retry is unauthenticated, and lets the user continue to login", async () => {
    const withdraw = vi.fn<Api["withdraw"]>()
      .mockRejectedValueOnce(new Error("network failure"))
      .mockRejectedValueOnce(new RegistrationError(401, "unauthenticated"));
    const { router, signOut } = renderWithdrawal({ withdraw });
    await openWithdrawal();

    fireEvent.change(screen.getByLabelText("退会する"), { target: { value: "退会する" } });
    fireEvent.click(screen.getByRole("button", { name: "退会する" }));
    expect(await screen.findByText(/もう一度送ってください/u)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "もう一度送る" }));
    expect(await screen.findByText(/退会できたか確かめられません/u)).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "退会を受け付けました" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "ログインへ進む" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(screen.queryByRole("heading", { name: "退会を受け付けました" })).toBeNull();
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
  });

  it("shows the authentication message instead of uncertainty when the first response is 401", async () => {
    const withdraw = vi.fn<Api["withdraw"]>(async () => {
      throw new RegistrationError(401, "unauthenticated");
    });
    renderWithdrawal({ withdraw });
    await openWithdrawal();

    fireEvent.change(screen.getByLabelText("退会する"), { target: { value: "退会する" } });
    fireEvent.click(screen.getByRole("button", { name: "退会する" }));

    expect(await screen.findByText("もう一度ログインしてください。")).toBeTruthy();
    expect(screen.queryByText(/退会できたか確かめられません/u)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "退会する" }));
    await waitFor(() => expect(withdraw).toHaveBeenCalledTimes(2));
    expect(screen.getByText("もう一度ログインしてください。")).toBeTruthy();
    expect(screen.queryByText(/退会できたか確かめられません/u)).toBeNull();
  });

  it("shows the server failure message when a failure response arrived", async () => {
    const withdraw = vi.fn<Api["withdraw"]>(async () => {
      throw new RegistrationError(500, "internal");
    });
    renderWithdrawal({ withdraw });
    await openWithdrawal();

    fireEvent.change(screen.getByLabelText("退会する"), { target: { value: "退会する" } });
    fireEvent.click(screen.getByRole("button", { name: "退会する" }));

    expect(await screen.findByText("処理できませんでした。時間をおいて、もう一度お試しください。")).toBeTruthy();
    expect(screen.queryByText(/退会の応答が届きませんでした/u)).toBeNull();
    expect(screen.getByRole("button", { name: "もう一度送る" })).toBeTruthy();
  });
});

describe("S-28 faq entry in withdrawal confirmation", () => {
  it("keeps the typed phrase after opening the faq and disables the entry while sending", async () => {
    let finishWithdrawal: (value: { accepted: boolean }) => void = () => undefined;
    const withdrawalRequest = new Promise<{ accepted: boolean }>((resolve) => {
      finishWithdrawal = resolve;
    });
    const withdraw = vi.fn<Api["withdraw"]>(() => withdrawalRequest);
    renderWithdrawal({ withdraw });
    await openWithdrawal();

    fireEvent.change(screen.getByLabelText("退会する"), { target: { value: "退会する" } });
    fireEvent.click(screen.getByRole("button", { name: "よくある質問を見る" }));

    expect(await screen.findByRole("heading", { name: "よくある質問" })).toBeTruthy();
    expect(screen.getByText("アカウント、参戦と記録（以前のグループから残っていた分も含みます）、申し込んだチケット、頼んだグッズ、下書き、通知先、自分用グループが消えます。すべての端末でログアウトします。申し込んだチケットは、ほかの人に渡す分の記録も一緒に消えます。これからの公演の当選分があるときは、確かめの画面の上に目立つように出ます。", { exact: false })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "戻る" }));

    expect(await screen.findByRole("heading", { name: "退会する" })).toBeTruthy();
    expect((screen.getByLabelText("退会する") as HTMLInputElement).value).toBe("退会する");

    fireEvent.click(screen.getByRole("button", { name: "退会する" }));
    expect((screen.getByRole("button", { name: "よくある質問を見る" }) as HTMLButtonElement).disabled).toBe(true);
    finishWithdrawal({ accepted: true });
    expect(await screen.findByRole("heading", { name: "退会を受け付けました" })).toBeTruthy();
  });
});
