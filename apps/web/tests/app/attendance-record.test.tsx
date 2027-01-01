// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountProvider } from "../../src/app/account-provider";
import { AttendanceRecordScreen } from "../../src/app/attendance-record";
import { attendanceRecordDraftKey, writeAttendanceRecordDraft } from "../../src/app/attendance-record-draft";
import { createRegistrationApi, RegistrationError } from "../../src/app/registration";
import type { AttendanceRecord, AttendanceRecordInput, MyAttendance, Setlist } from "../../src/app/registration";
import { createSessionStore } from "../../src/app/session";
import { SessionProvider } from "../../src/app/session-provider";
import { concertAccount, concertDetail } from "./concert-test-utils";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

const selfId = "018f0c1a-0000-7000-8000-000000000001";
const ayaId = "018f0c1a-0000-7000-8000-000000000002";
const benId = "018f0c1a-0000-7000-8000-000000000003";
const attendanceId = "018f0c1a-0000-7000-8000-000000000010";
const recordPath = `/groups/band/attendances/${attendanceId}/record`;

const membersFixture = [
  { userId: selfId, displayName: "Me", joinedAt: "2027-01-01T00:00:00+09:00", isOwner: true },
  { userId: ayaId, displayName: "Aya", joinedAt: "2027-01-01T00:01:00+09:00", isOwner: false },
  { userId: benId, displayName: "Ben", joinedAt: "2027-01-01T00:02:00+09:00", isOwner: false },
];

function normalAttendance(record: AttendanceRecord | null = null): MyAttendance {
  return {
    attendanceId,
    title: "Spring Live",
    date: "2027-01-10",
    venueName: "Hall",
    artistColor: "#C2185B",
    concertId: "concert",
    groupId: "band",
    groupName: "Band",
    hasRecord: record !== null,
    snapshot: false,
    artistNames: ["First Act"],
    setlist: null,
    record,
  };
}

function snapshotAttendance(): MyAttendance {
  return {
    attendanceId,
    title: "Spring Live",
    date: "2026-12-01",
    venueName: "Hall",
    artistColor: null,
    concertId: null,
    groupId: null,
    groupName: null,
    hasRecord: true,
    snapshot: true,
    artistNames: ["First Act"],
    setlist: [],
    record: { seat: "A-1", comment: null, hiddenCompanionCount: 0, companions: [], companionCount: 1 },
  };
}

function recordResponse(input: AttendanceRecordInput): AttendanceRecord {
  return {
    seat: input.seat,
    comment: input.comment,
    hiddenCompanionCount: 0,
    companions: input.companions.map((companion) => "userId" in companion
      ? { userId: companion.userId, displayName: companion.userId === ayaId ? "Aya" : "Ben" }
      : { name: companion.name }),
  };
}

function setlistResponse(titles: string[] = []): Setlist {
  return {
    version: 1,
    items: titles.map((title, index) => ({
      id: `song-${index + 1}`,
      position: index + 1,
      title,
      artistId: null,
      note: null,
    })),
    updatedBy: null,
    updatedAt: null,
  };
}

function expectBefore(first: Element, second: Element) {
  expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
}

function mockNow(value = "2027-01-10T12:00:00+09:00") {
  vi.spyOn(Date, "now").mockReturnValue(Date.parse(value));
}

function renderRecordScreen(overrides: Partial<ReturnType<typeof createRegistrationApi>> = {}, initialEntry = recordPath) {
  const router = createMemoryRouter([
    { path: "/groups/:groupId/attendances/:attendanceId/record", element: <AttendanceRecordScreen /> },
    { path: "/groups/:groupId/concerts/:concertId", element: <p>公演の画面</p> },
    { path: "/groups/:groupId/concerts/:concertId/setlist", element: <p>セトリの画面</p> },
    { path: "/me/attendances", element: <p>自分の参戦の画面</p> },
  ], { initialEntries: [initialEntry] });
  const store = createSessionStore();
  const api = {
    ...createRegistrationApi(window.location.origin),
    readAccount: async () => ({ ...concertAccount, user: { ...concertAccount.user, userId: selfId, displayName: "Me" } }),
    ticketApplications: async () => [],
    myAttendance: async () => normalAttendance(),
    concert: async () => concertDetail({ id: "concert" }),
    members: async () => membersFixture,
    companionNames: async () => [],
    setlist: async () => setlistResponse(),
    ...overrides,
  };
  render(<AccountProvider store={store} api={api}><SessionProvider store={store}><RouterProvider router={router} /></SessionProvider></AccountProvider>);
  return { router };
}

describe("AW-08 attendance record screen", () => {
  it("saves seat, member and named companions, and comment as a full replacement, then returns to the concert", async () => {
    mockNow();
    const saveAttendanceRecord = vi.fn(async (_groupId: string, _attendance: string, input: AttendanceRecordInput) => recordResponse(input));
    const { router } = renderRecordScreen({ saveAttendanceRecord });

    fireEvent.change(await screen.findByLabelText("座席"), { target: { value: "  アリーナA1  " } });
    expect(screen.getByText("メンバーから選ぶか、名前を書いて追加できます。20人までです。")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Aya" }));
    fireEvent.click(screen.getByRole("button", { name: "Ben" }));
    // 選んだメンバーは上の一覧に出るので、選ぶ札からは消える。
    expect(screen.queryByRole("button", { name: "Ben" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Benを外す" }));
    fireEvent.change(screen.getByLabelText("同行者の名前"), { target: { value: "母" } });
    fireEvent.click(screen.getByRole("button", { name: "名前を追加" }));
    fireEvent.change(screen.getByLabelText("ひとこと"), { target: { value: "  最高でした  " } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(saveAttendanceRecord).toHaveBeenCalledTimes(1));
    expect(saveAttendanceRecord).toHaveBeenCalledWith("band", attendanceId, {
      seat: "  アリーナA1  ",
      comment: "  最高でした  ",
      companions: [{ userId: ayaId }, { name: "母" }],
    });
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band/concerts/concert"));
    expect(await screen.findByText("公演の画面")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "記録を削除" })).toBeNull();
    expect(window.localStorage.getItem(attendanceRecordDraftKey(selfId, attendanceId))).toBeNull();
  });

  it("sends null for whitespace-only seat and comment without trimming other values", async () => {
    mockNow();
    const saveAttendanceRecord = vi.fn(async (_groupId: string, _attendance: string, input: AttendanceRecordInput) => recordResponse(input));
    renderRecordScreen({ saveAttendanceRecord });

    fireEvent.change(await screen.findByLabelText("座席"), { target: { value: "   " } });
    fireEvent.change(screen.getByLabelText("ひとこと"), { target: { value: "\n\t  " } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(saveAttendanceRecord).toHaveBeenCalledTimes(1));
    expect(saveAttendanceRecord).toHaveBeenCalledWith("band", attendanceId, {
      seat: null,
      comment: null,
      companions: [],
    });
  });

  it("does not limit seat, companion names, or comment in UTF-16 units", async () => {
    mockNow();
    const saveAttendanceRecord = vi.fn(async (_groupId: string, _attendance: string, input: AttendanceRecordInput) => recordResponse(input));
    renderRecordScreen({ saveAttendanceRecord });

    const seatInput = await screen.findByLabelText("座席");
    const companionInput = screen.getByLabelText("同行者の名前");
    const commentInput = screen.getByLabelText("ひとこと");
    expect(seatInput.getAttribute("maxlength")).toBeNull();
    expect(companionInput.getAttribute("maxlength")).toBeNull();
    expect(commentInput.getAttribute("maxlength")).toBeNull();
    const seat = "🎵".repeat(100);
    const companionName = "𠮷".repeat(50);
    const comment = "🎵".repeat(1000);
    fireEvent.change(seatInput, { target: { value: seat } });
    fireEvent.change(companionInput, { target: { value: companionName } });
    fireEvent.keyDown(companionInput, { key: "Enter" });
    fireEvent.change(commentInput, { target: { value: comment } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(saveAttendanceRecord).toHaveBeenCalledTimes(1));
    expect(saveAttendanceRecord).toHaveBeenCalledWith("band", attendanceId, {
      seat,
      comment,
      companions: [{ name: companionName }],
    });
  });

  it("saves a typed companion name that was not added before saving", async () => {
    mockNow();
    const saveAttendanceRecord = vi.fn(async (_groupId: string, _attendance: string, input: AttendanceRecordInput) => recordResponse(input));
    const { router } = renderRecordScreen({ saveAttendanceRecord });

    fireEvent.click(await screen.findByRole("button", { name: "Aya" }));
    fireEvent.change(screen.getByLabelText("同行者の名前"), { target: { value: "  母  " } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(saveAttendanceRecord).toHaveBeenCalledTimes(1));
    expect(saveAttendanceRecord).toHaveBeenCalledWith("band", attendanceId, {
      seat: null,
      comment: null,
      companions: [{ userId: ayaId }, { name: "母" }],
    });
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band/concerts/concert"));
  });

  it("sends the chosen companions as before when the typed companion name is whitespace only", async () => {
    mockNow();
    const saveAttendanceRecord = vi.fn(async (_groupId: string, _attendance: string, input: AttendanceRecordInput) => recordResponse(input));
    renderRecordScreen({ saveAttendanceRecord });

    fireEvent.click(await screen.findByRole("button", { name: "Aya" }));
    fireEvent.change(screen.getByLabelText("同行者の名前"), { target: { value: "  \n\t  " } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(saveAttendanceRecord).toHaveBeenCalledTimes(1));
    expect(saveAttendanceRecord).toHaveBeenCalledWith("band", attendanceId, {
      seat: null,
      comment: null,
      companions: [{ userId: ayaId }],
    });
  });

  it("sends only one named companion when the typed name duplicates an added one", async () => {
    mockNow();
    const saveAttendanceRecord = vi.fn(async (_groupId: string, _attendance: string, input: AttendanceRecordInput) => recordResponse(input));
    renderRecordScreen({ saveAttendanceRecord });

    const input = await screen.findByLabelText("同行者の名前");
    fireEvent.change(input, { target: { value: "母" } });
    fireEvent.click(screen.getByRole("button", { name: "名前を追加" }));
    fireEvent.change(input, { target: { value: "  母  " } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(saveAttendanceRecord).toHaveBeenCalledTimes(1));
    expect(saveAttendanceRecord).toHaveBeenCalledWith("band", attendanceId, {
      seat: null,
      comment: null,
      companions: [{ name: "母" }],
    });
  });

  it("does not save when a typed companion name would exceed twenty companions", async () => {
    mockNow();
    const initialRecord: AttendanceRecord = {
      seat: null,
      comment: null,
      hiddenCompanionCount: 0,
      companions: Array.from({ length: 19 }, (_, index) => ({ name: `同行者${index + 1}` })),
    };
    const saveAttendanceRecord = vi.fn(async (_groupId: string, _attendance: string, input: AttendanceRecordInput) => recordResponse(input));
    renderRecordScreen({
      myAttendance: async () => normalAttendance(initialRecord),
      saveAttendanceRecord,
    });

    const input = await screen.findByLabelText("同行者の名前");
    fireEvent.change(input, { target: { value: "新しい名前" } });
    fireEvent.click(screen.getByRole("button", { name: "Aya" }));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    expect((await screen.findByRole("alert")).textContent).toContain("同行者は20人までです。");
    expect((input as HTMLInputElement).value).toBe("新しい名前");
    expect(saveAttendanceRecord).not.toHaveBeenCalled();
  });

});

describe("attendance record setlist panel", () => {
  it("shows up to five songs above the inputs, expands the rest, and links to the setlist screen", async () => {
    mockNow();
    const titles = ["第1曲", "第2曲", "第3曲", "第4曲", "第5曲", "第6曲"];
    renderRecordScreen({ setlist: async () => setlistResponse(titles) });

    const heading = await screen.findByRole("heading", { name: "セトリ" });
    expect(screen.getByText("第1曲")).toBeTruthy();
    expect(screen.getByText("第5曲")).toBeTruthy();
    expect(screen.queryByText("第6曲")).toBeNull();
    expect(screen.getByText("01")).toBeTruthy();
    expect(screen.getByRole("link", { name: "直す" }).getAttribute("href")).toBe("/groups/band/concerts/concert/setlist");

    fireEvent.click(screen.getByRole("button", { name: "残り1曲を開く" }));
    expect(screen.getByText("第6曲")).toBeTruthy();
    expect(screen.getByRole("button", { name: "畳む" }).getAttribute("aria-expanded")).toBe("true");

    const commentInput = screen.getByLabelText("ひとこと");
    const seatInput = screen.getByLabelText("座席");
    const companionsHeading = screen.getByRole("heading", { name: "同行者" });
    const saveButton = screen.getByRole("button", { name: "保存" });
    expectBefore(heading, commentInput);
    expectBefore(commentInput, seatInput);
    expectBefore(seatInput, companionsHeading);
    expectBefore(companionsHeading, saveButton);
  });

  it("shows the empty setlist action without a zero-song list", async () => {
    mockNow();
    renderRecordScreen({ setlist: async () => setlistResponse() });

    expect(await screen.findByText("セトリはまだありません。")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "セトリ" })).toBeNull();
    expect(screen.getByRole("link", { name: "セトリを残す" }).getAttribute("href")).toBe("/groups/band/concerts/concert/setlist");
  });

  it("keeps the record inputs and save usable while the setlist is loading", async () => {
    mockNow();
    let finishSetlist: (setlist: Setlist) => void = () => undefined;
    const pendingSetlist = new Promise<Setlist>((resolve) => { finishSetlist = resolve; });
    const saveAttendanceRecord = vi.fn(async (_groupId: string, _attendance: string, input: AttendanceRecordInput) => recordResponse(input));
    renderRecordScreen({ setlist: async () => pendingSetlist, saveAttendanceRecord });

    const commentInput = await screen.findByLabelText("ひとこと");
    expect(screen.getByText("セトリを読み込んでいます。")).toBeTruthy();
    expect(screen.queryByText("セトリはまだありません。")).toBeNull();
    expect((commentInput as HTMLTextAreaElement).disabled).toBe(false);

    fireEvent.change(commentInput, { target: { value: "読み込み中の記録" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(saveAttendanceRecord).toHaveBeenCalledTimes(1));
    expect(saveAttendanceRecord).toHaveBeenCalledWith("band", attendanceId, {
      seat: null,
      comment: "読み込み中の記録",
      companions: [],
    });
    finishSetlist(setlistResponse());
  });

  it("keeps the record inputs and save usable when the setlist fails to load", async () => {
    mockNow();
    const saveAttendanceRecord = vi.fn(async (_groupId: string, _attendance: string, input: AttendanceRecordInput) => recordResponse(input));
    renderRecordScreen({
      setlist: async () => { throw new RegistrationError(500, "internal"); },
      saveAttendanceRecord,
    });

    const commentInput = await screen.findByLabelText("ひとこと");
    expect(await screen.findByText("セトリを読み込めませんでした。記録の入力と保存は使えます。")).toBeTruthy();
    expect(screen.queryByText("セトリはまだありません。")).toBeNull();
    expect((commentInput as HTMLTextAreaElement).disabled).toBe(false);

    fireEvent.change(commentInput, { target: { value: "失敗時の記録" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(saveAttendanceRecord).toHaveBeenCalledTimes(1));
    expect(saveAttendanceRecord).toHaveBeenCalledWith("band", attendanceId, {
      seat: null,
      comment: "失敗時の記録",
      companions: [],
    });
  });
});

describe("AW-09 companion name candidates", () => {
  it("shows at most twenty candidates in the received order and puts the chosen name into the input", async () => {
    mockNow();
    const companionNames = ["母", "父", ...Array.from({ length: 19 }, (_, index) => `名前${index + 1}`)];
    renderRecordScreen({ companionNames: async () => companionNames });

    const group = await screen.findByRole("group", { name: "名前の候補" });
    const options = within(group).getAllByRole("button").map((button) => button.textContent);
    expect(options).toHaveLength(20);
    expect(options.slice(0, 2)).toEqual(["+ 母", "+ 父"]);
    expect(options).not.toContain("+ 名前19");

    fireEvent.click(within(group).getByRole("button", { name: "母" }));
    expect(screen.getByRole("button", { name: "母を外す" })).toBeTruthy();
    expect(within(group).queryByRole("button", { name: "母" })).toBeNull();
  });
});

describe("AW-09 companion name input", () => {
  it("does not add a companion for an Enter key during IME composition", async () => {
    mockNow();
    renderRecordScreen();

    const input = await screen.findByLabelText("同行者の名前");
    fireEvent.change(input, { target: { value: "山田" } });
    fireEvent.keyDown(input, { key: "Enter", keyCode: 229, isComposing: true });
    expect((input as HTMLInputElement).value).toBe("山田");
    expect(screen.queryByRole("button", { name: "山田を外す" })).toBeNull();

    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("button", { name: "山田を外す" })).toBeTruthy();
  });
});

describe("AW-10 attendance record validation errors", () => {
  it("shows server invalid_input errors under their fields and keeps the input values", async () => {
    mockNow();
    const saveAttendanceRecord = vi.fn(async () => {
      throw new RegistrationError(422, "invalid_input", [
        { path: "seat", code: "too_big" },
        { path: "comment", code: "too_big" },
        { path: "companions", code: "too_big" },
      ]);
    });
    const { router } = renderRecordScreen({ saveAttendanceRecord });

    fireEvent.change(await screen.findByLabelText("座席"), { target: { value: "長い座席" } });
    fireEvent.change(screen.getByLabelText("ひとこと"), { target: { value: "長いひとこと" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    expect((await screen.findByText("座席は100字までです。"))).toBeTruthy();
    expect(screen.getByText("ひとことは1000字までです。")).toBeTruthy();
    expect(screen.getByText("同行者は20人までです。")).toBeTruthy();
    expect((screen.getByLabelText("座席") as HTMLInputElement).value).toBe("長い座席");
    expect((screen.getByLabelText("ひとこと") as HTMLTextAreaElement).value).toBe("長いひとこと");
    expect(screen.getByLabelText("座席").getAttribute("aria-invalid")).toBe("true");
    expect(router.state.location.pathname).toBe(recordPath);
  });

  it("shows the server's concert not_started error without dropping the input", async () => {
    mockNow();
    const saveAttendanceRecord = vi.fn(async () => {
      throw new RegistrationError(422, "invalid_input", [{ path: "concert", code: "not_started" }]);
    });
    renderRecordScreen({ saveAttendanceRecord });

    fireEvent.change(await screen.findByLabelText("座席"), { target: { value: "A-1" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    expect((await screen.findByText("公演日の前なので、まだ記録を保存できません。"))).toBeTruthy();
    expect((screen.getByLabelText("座席") as HTMLInputElement).value).toBe("A-1");
    expect(saveAttendanceRecord).toHaveBeenCalledTimes(1);
  });

  it("does not offer the form before the concert date and does not send the record", async () => {
    mockNow("2027-01-09T23:30:00+09:00");
    const saveAttendanceRecord = vi.fn(async (_groupId: string, _attendance: string, input: AttendanceRecordInput) => recordResponse(input));
    renderRecordScreen({ saveAttendanceRecord });

    expect((await screen.findByText("公演日の前なので、記録はまだ書けません。公演日に開いてください。"))).toBeTruthy();
    expect(screen.queryByLabelText("座席")).toBeNull();
    expect(screen.queryByRole("button", { name: "保存" })).toBeNull();
    expect(screen.getByText("1月10日（日）")).toBeTruthy();
    expect(screen.queryByText("1/10 SUN")).toBeNull();
    expect(screen.getByRole("link", { name: "公演の画面へ戻る" }).getAttribute("href")).toBe("/groups/band/concerts/concert");
    expect(saveAttendanceRecord).not.toHaveBeenCalled();
  });

  it("fades the concert art after the concert date", async () => {
    mockNow("2027-01-11T12:00:00+09:00");
    renderRecordScreen();

    expect(await screen.findByLabelText("座席")).toBeTruthy();
    expect(document.querySelector("[data-slot=concert-art-fade]")).not.toBeNull();
  });
});

describe("AW-11 delete attendance record", () => {
  it("explains that attendance remains, deletes only the record, and returns to the concert", async () => {
    mockNow();
    const initialRecord: AttendanceRecord = {
      seat: "A-1",
      comment: "楽しかった",
      hiddenCompanionCount: 0,
      companions: [{ userId: ayaId, displayName: "Aya" }, { name: "母" }],
    };
    const deleteAttendanceRecord = vi.fn(async () => null);
    const { router } = renderRecordScreen({
      myAttendance: async () => normalAttendance(initialRecord),
      deleteAttendanceRecord,
    });

    expect((await screen.findByLabelText("座席") as HTMLInputElement).value).toBe("A-1");
    expect((screen.getByLabelText("ひとこと") as HTMLTextAreaElement).value).toBe("楽しかった");
    expect(screen.getAllByText("Aya").length).toBeGreaterThan(0);
    expect(screen.getByRole("listitem", { name: "母" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("座席"), { target: { value: "A-2" } });
    await waitFor(() => expect(window.localStorage.getItem(attendanceRecordDraftKey(selfId, attendanceId))).not.toBeNull());
    expect(screen.getByText("記録だけが消えます。参戦は残ります。")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "記録を削除" }));
    expect(screen.getByText("座席、同行者、ひとことが消えます。元には戻せません。")).toBeTruthy();
    expect(deleteAttendanceRecord).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "やめる" }));
    fireEvent.click(screen.getByRole("button", { name: "やめる" }));
    fireEvent.click(screen.getByRole("button", { name: "記録を削除" }));
    fireEvent.click(screen.getByRole("button", { name: "削除する" }));

    await waitFor(() => expect(deleteAttendanceRecord).toHaveBeenCalledTimes(1));
    expect(deleteAttendanceRecord).toHaveBeenCalledWith("band", attendanceId);
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band/concerts/concert"));
    expect(await screen.findByText("公演の画面")).toBeTruthy();
    expect(window.localStorage.getItem(attendanceRecordDraftKey(selfId, attendanceId))).toBeNull();
  });

  it("uses the concert as the direct-link back destination", async () => {
    mockNow();
    const { router } = renderRecordScreen();

    expect(await screen.findByLabelText("座席")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "戻る" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band/concerts/concert"));
  });
});

describe("attendance record drafts", () => {
  it("restores seat, companions, a typed companion name, and comment after leaving and reopening", async () => {
    mockNow();
    const { router } = renderRecordScreen();

    fireEvent.change(await screen.findByLabelText("ひとこと"), { target: { value: "書きかけのひとこと" } });
    fireEvent.change(screen.getByLabelText("座席"), { target: { value: "アリーナA1" } });
    fireEvent.click(screen.getByRole("button", { name: "Aya" }));
    fireEvent.change(screen.getByLabelText("同行者の名前"), { target: { value: "母" } });
    await waitFor(() => expect(window.localStorage.getItem(attendanceRecordDraftKey(selfId, attendanceId))).not.toBeNull());

    await act(async () => { await router.navigate("/me/attendances"); });
    expect(await screen.findByText("自分の参戦の画面")).toBeTruthy();
    await act(async () => { await router.navigate(recordPath); });

    expect((await screen.findByLabelText("ひとこと") as HTMLTextAreaElement).value).toBe("書きかけのひとこと");
    expect((screen.getByLabelText("座席") as HTMLInputElement).value).toBe("アリーナA1");
    expect((screen.getByLabelText("同行者の名前") as HTMLInputElement).value).toBe("母");
    expect(screen.getByRole("listitem", { name: "Aya" })).toBeTruthy();
    expect(screen.getByText("保存していない書きかけを出しています。")).toBeTruthy();
    expect(screen.getByRole("button", { name: "保存した内容に戻す" })).toBeTruthy();
  });

  it("restores the saved record and clears the draft with the revert action", async () => {
    mockNow();
    const savedRecord: AttendanceRecord = {
      seat: "A-1",
      comment: "保存済み",
      hiddenCompanionCount: 0,
      companions: [{ userId: ayaId, displayName: "Aya" }, { name: "母" }],
    };
    writeAttendanceRecordDraft(selfId, attendanceId, {
      seat: "B-2",
      comment: "書きかけ",
      companions: [{ kind: "member", userId: benId, label: "Ben" }],
      companionName: "父",
    });
    renderRecordScreen({ myAttendance: async () => normalAttendance(savedRecord) });

    expect((await screen.findByLabelText("座席") as HTMLInputElement).value).toBe("B-2");
    expect(screen.getByRole("listitem", { name: "Ben" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "保存した内容に戻す" }));

    expect((screen.getByLabelText("座席") as HTMLInputElement).value).toBe("A-1");
    expect((screen.getByLabelText("ひとこと") as HTMLTextAreaElement).value).toBe("保存済み");
    expect((screen.getByLabelText("同行者の名前") as HTMLInputElement).value).toBe("");
    expect(screen.getByRole("listitem", { name: "Aya" })).toBeTruthy();
    expect(screen.getByRole("listitem", { name: "母" })).toBeTruthy();
    expect(screen.queryByRole("listitem", { name: "Ben" })).toBeNull();
    expect(screen.queryByText("保存していない書きかけを出しています。")).toBeNull();
    await waitFor(() => expect(window.localStorage.getItem(attendanceRecordDraftKey(selfId, attendanceId))).toBeNull());
  });

  it("writes only the fields that differ from the saved record", async () => {
    mockNow();
    const savedRecord: AttendanceRecord = {
      seat: "A-1",
      comment: "保存済みのひとこと",
      hiddenCompanionCount: 0,
      companions: [{ userId: ayaId, displayName: "Aya" }],
    };
    renderRecordScreen({ myAttendance: async () => normalAttendance(savedRecord) });

    fireEvent.change(await screen.findByLabelText("ひとこと"), { target: { value: "ひとことだけ書きかけ" } });

    await waitFor(() => {
      const text = window.localStorage.getItem(attendanceRecordDraftKey(selfId, attendanceId));
      expect(text).not.toBeNull();
      expect(JSON.parse(text ?? "")).toEqual({
        version: 1,
        seat: null,
        comment: "ひとことだけ書きかけ",
        companions: null,
        companionName: null,
      });
    });
  });

  it("keeps newly saved values in fields the draft did not change", async () => {
    mockNow();
    const savedRecord: AttendanceRecord = {
      seat: "A-1",
      comment: "保存済みのひとこと",
      hiddenCompanionCount: 0,
      companions: [{ userId: ayaId, displayName: "Aya" }],
    };
    writeAttendanceRecordDraft(selfId, attendanceId, {
      seat: null,
      comment: "ひとことだけ書きかけ",
      companions: null,
      companionName: null,
    });
    renderRecordScreen({ myAttendance: async () => normalAttendance(savedRecord) });

    expect((await screen.findByLabelText("座席") as HTMLInputElement).value).toBe("A-1");
    expect((screen.getByLabelText("ひとこと") as HTMLTextAreaElement).value).toBe("ひとことだけ書きかけ");
    expect(screen.getByRole("listitem", { name: "Aya" })).toBeTruthy();
    expect(screen.getByText("保存していない書きかけを出しています。")).toBeTruthy();
  });

  it("clears the draft when the input becomes the same as the saved record", async () => {
    mockNow();
    const savedRecord: AttendanceRecord = {
      seat: "A-1",
      comment: null,
      hiddenCompanionCount: 0,
      companions: [],
    };
    renderRecordScreen({ myAttendance: async () => normalAttendance(savedRecord) });

    const seat = await screen.findByLabelText("座席");
    fireEvent.change(seat, { target: { value: "A-2" } });
    await waitFor(() => expect(window.localStorage.getItem(attendanceRecordDraftKey(selfId, attendanceId))).not.toBeNull());
    fireEvent.change(seat, { target: { value: "A-1" } });
    await waitFor(() => expect(window.localStorage.getItem(attendanceRecordDraftKey(selfId, attendanceId))).toBeNull());
  });

  it("does not show another user's draft", async () => {
    mockNow();
    writeAttendanceRecordDraft("another-user", attendanceId, {
      seat: "別の人の座席",
      comment: "別の人のひとこと",
      companions: [],
      companionName: "",
    });
    renderRecordScreen();

    expect((await screen.findByLabelText("座席") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("ひとこと") as HTMLTextAreaElement).value).toBe("");
    expect(screen.queryByText("保存していない書きかけを出しています。")).toBeNull();
    expect(window.localStorage.getItem(attendanceRecordDraftKey("another-user", attendanceId))).not.toBeNull();
  });

  it("discards a broken draft without breaking the screen", async () => {
    mockNow();
    window.localStorage.setItem(attendanceRecordDraftKey(selfId, attendanceId), "not-json");
    renderRecordScreen();

    expect((await screen.findByLabelText("座席") as HTMLInputElement).value).toBe("");
    expect(screen.queryByText("保存していない書きかけを出しています。")).toBeNull();
    expect(window.localStorage.getItem(attendanceRecordDraftKey(selfId, attendanceId))).toBeNull();
  });

  it("does not restore draft values over the field limits", async () => {
    mockNow();
    window.localStorage.setItem(attendanceRecordDraftKey(selfId, attendanceId), JSON.stringify({
      version: 1,
      seat: "🎵".repeat(101),
      comment: "上限内のひとこと",
      companions: [],
      companionName: "𠮷".repeat(51),
    }));
    renderRecordScreen();

    expect((await screen.findByLabelText("座席") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("ひとこと") as HTMLTextAreaElement).value).toBe("上限内のひとこと");
    expect((screen.getByLabelText("同行者の名前") as HTMLInputElement).value).toBe("");
    expect(screen.getByText("保存していない書きかけを出しています。")).toBeTruthy();
  });

  it("does not offer a draft where the record cannot be edited", async () => {
    mockNow("2027-01-09T23:30:00+09:00");
    writeAttendanceRecordDraft(selfId, attendanceId, {
      seat: "A-1",
      comment: "書きかけ",
      companions: [],
      companionName: "",
    });
    renderRecordScreen();

    expect((await screen.findByText("公演日の前なので、記録はまだ書けません。公演日に開いてください。"))).toBeTruthy();
    expect(screen.queryByText("保存していない書きかけを出しています。")).toBeNull();
  });
});

describe("attendance record loading boundaries", () => {
  it("shows a read-only notice for a snapshot attendance and does not read the concert, members, or candidates", async () => {
    const concert = vi.fn(async () => concertDetail());
    const members = vi.fn(async () => membersFixture);
    const companionNames = vi.fn(async () => ["母"]);
    const saveAttendanceRecord = vi.fn(async (_groupId: string, _attendance: string, input: AttendanceRecordInput) => recordResponse(input));
    writeAttendanceRecordDraft(selfId, attendanceId, { seat: "A-1", comment: "書きかけ", companions: [], companionName: "" });
    renderRecordScreen({
      myAttendance: async () => snapshotAttendance(),
      concert,
      members,
      companionNames,
      saveAttendanceRecord,
    });

    expect((await screen.findByText("グループを離れたあとの参戦なので、この画面では記録を書き換えられません。"))).toBeTruthy();
    expect(screen.queryByLabelText("座席")).toBeNull();
    expect(screen.queryByText("保存していない書きかけを出しています。")).toBeNull();
    expect(concert).not.toHaveBeenCalled();
    expect(members).not.toHaveBeenCalled();
    expect(companionNames).not.toHaveBeenCalled();
    expect(saveAttendanceRecord).not.toHaveBeenCalled();
  });

  it("shows a safe notice when the attendance is missing", async () => {
    writeAttendanceRecordDraft(selfId, attendanceId, { seat: "A-1", comment: "書きかけ", companions: [], companionName: "" });
    const { router } = renderRecordScreen({ myAttendance: async () => { throw new RegistrationError(404, "not_found"); } });

    expect((await screen.findByRole("alert")).textContent).toContain("参戦または公演が見つかりません");
    expect(screen.getByRole("link", { name: "自分の参戦へ戻る" })).toBeTruthy();
    expect(screen.queryByLabelText("座席")).toBeNull();
    expect(screen.queryByText("保存していない書きかけを出しています。")).toBeNull();
    await waitFor(() => expect(router.state.location.pathname).toBe("/me/attendances"), { timeout: 2000 });
    expect(screen.getByText("自分の参戦の画面")).toBeTruthy();
  });
});
