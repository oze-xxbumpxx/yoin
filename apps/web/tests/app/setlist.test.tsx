// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountProvider } from "../../src/app/account-provider";
import { appQueryKeys } from "../../src/app/app-cache";
import { createRegistrationApi, RegistrationError } from "../../src/app/registration";
import type { Setlist, SetlistItemInput } from "../../src/app/registration";
import { createSessionStore } from "../../src/app/session";
import { SessionProvider } from "../../src/app/session-provider";
import { SetlistScreen } from "../../src/app/setlist";
import { concertAccount, concertDetail } from "./concert-test-utils";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const performers = [
  { id: "artist-a", name: "Artist A", color: "#C2185B", position: 1 },
  { id: "artist-b", name: "Artist B", color: "#1565C0", position: 2 },
];

function setlist(items: SetlistItemInput[] = [], overrides: Partial<Setlist> = {}): Setlist {
  return {
    version: 0,
    items: items.map((item, index) => ({ id: `item-${index + 1}`, position: index + 1, ...item })),
    updatedBy: null,
    updatedAt: null,
    ...overrides,
  };
}

function openRowDetails() {
  for (const toggle of screen.getAllByRole("button", { name: /曲目の詳細と並べ替え$/u })) {
    if (toggle.getAttribute("aria-expanded") === "false") fireEvent.click(toggle);
  }
}

async function enterEditMode() {
  fireEvent.click(await screen.findByRole("button", { name: "編集" }));
  await screen.findByRole("button", { name: "保存" });
}

function renderSetlistScreen(overrides: Partial<ReturnType<typeof createRegistrationApi>>, initialEntry = "/groups/band/concerts/concert/setlist") {
  const router = createMemoryRouter([
    { path: "/groups/:groupId/concerts/:concertId/setlist", element: <SetlistScreen /> },
    { path: "/groups/:groupId/concerts/:concertId", element: <p>公演の画面</p> },
    { path: "/groups/:groupId/concerts", element: <p>公演一覧</p> },
  ], { initialEntries: [initialEntry] });
  const store = createSessionStore();
  const api = {
    ...createRegistrationApi(window.location.origin),
    readAccount: async () => concertAccount,
    ticketApplications: async () => [],
    concert: async () => concertDetail({ artists: performers }),
    setlist: async () => setlist(),
    ...overrides,
  };
  render(<AccountProvider store={store} api={api}><SessionProvider store={store}><RouterProvider router={router} /></SessionProvider></AccountProvider>);
  return { router, store };
}

describe("CC13 setlist screen", () => {
  it("uses the concert as the direct-link back destination", async () => {
    const { router } = renderSetlistScreen({});

    expect(await screen.findByLabelText("貼り付け文")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "戻る" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band/concerts/concert"));
  });

  it("shows saved songs in a read view first and switches to edit with focus", async () => {
    renderSetlistScreen({
      setlist: async () => setlist([
        { title: "Opening song", note: null, artistId: "artist-a" },
        { title: "Closing song", note: "MC", artistId: "artist-b" },
      ], { updatedBy: "Aya", updatedAt: "2027-01-01T10:00:00+09:00" }),
    });

    expect(await screen.findByRole("button", { name: "編集" })).toBeTruthy();
    expect(screen.getByText("Opening song")).toBeTruthy();
    expect(screen.getByText("Closing song")).toBeTruthy();
    expect(screen.getByText("MC・Artist B")).toBeTruthy();
    expect(screen.getByText((_, element) => element?.tagName === "P" && element.textContent === "最後に保存: Aya・1/1 10:00")).toBeTruthy();
    expect(screen.queryByLabelText("1曲目の曲名")).toBeNull();
    expect(screen.queryByLabelText("貼り付け文")).toBeNull();
    expect(screen.queryByRole("button", { name: "保存" })).toBeNull();
    expect(screen.queryByRole("button", { name: "曲を追加" })).toBeNull();
    expect(screen.queryByRole("button", { name: /曲目の詳細と並べ替え/u })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "編集" }));
    expect((await screen.findByLabelText("1曲目の曲名") as HTMLInputElement).value).toBe("Opening song");
    expect((screen.getByLabelText("2曲目の曲名") as HTMLInputElement).value).toBe("Closing song");
    expect(document.activeElement).toBe(screen.getByLabelText("1曲目の曲名"));
  });

  it("returns to the read view after saving songs and moves focus to edit", async () => {
    const saveSetlist = vi.fn(async (_group: string, _concert: string, input: { version: number; items: SetlistItemInput[] }) => setlist(input.items, { version: input.version + 1 }));
    renderSetlistScreen({ saveSetlist });

    fireEvent.click(await screen.findByRole("button", { name: "曲を追加" }));
    fireEvent.change(screen.getByLabelText("1曲目の曲名"), { target: { value: "Saved song" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    const editButton = await screen.findByRole("button", { name: "編集" });
    expect(screen.getByText("Saved song")).toBeTruthy();
    expect(screen.queryByLabelText("1曲目の曲名")).toBeNull();
    expect(screen.queryByLabelText("貼り付け文")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("保存しました");
    await waitFor(() => expect(document.activeElement).toBe(editButton));
  });

  it("stays in edit when pasted text is not added before saving", async () => {
    const saveSetlist = vi.fn(async (_group: string, _concert: string, input: { version: number; items: SetlistItemInput[] }) => setlist(input.items, { version: input.version + 1 }));
    renderSetlistScreen({ saveSetlist });

    fireEvent.click(await screen.findByRole("button", { name: "曲を追加" }));
    fireEvent.change(screen.getByLabelText("1曲目の曲名"), { target: { value: "Saved song" } });
    fireEvent.change(screen.getByLabelText("貼り付け文"), { target: { value: "1. Not added yet" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(saveSetlist).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("保存しました"));
    expect(screen.queryByRole("button", { name: "編集" })).toBeNull();
    expect((screen.getByLabelText("貼り付け文") as HTMLTextAreaElement).value).toBe("1. Not added yet");
    expect((screen.getByLabelText("1曲目の曲名") as HTMLTextAreaElement).value).toBe("Saved song");
  });

  it("clears the concert detail cache after saving", async () => {
    const saveSetlist = vi.fn(async (_group: string, _concert: string, input: { version: number; items: SetlistItemInput[] }) => ({
      ...setlist(input.items, { version: input.version + 1 }),
      items: input.items.map((item, index) => ({ id: `saved-${index + 1}`, position: index + 1, ...item })),
    }));
    const { store } = renderSetlistScreen({ setlist: async () => setlist([{ title: "First song", note: null, artistId: null }]), saveSetlist });
    await waitFor(() => expect(store.getSnapshot()).not.toBeNull());
    const session = store.getSnapshot()!;
    const detailKey = appQueryKeys.concertDetail(session, "band", "concert");
    const setlistKey = appQueryKeys.concertSetlist(session, "band", "concert");
    session.queryClient.setQueryData(detailKey, "stale-detail");
    await enterEditMode();
    session.queryClient.setQueryData(setlistKey, "stale-setlist");
    fireEvent.change(screen.getByLabelText("1曲目の曲名"), { target: { value: "First song changed" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(saveSetlist).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("button", { name: "編集" })).toBeTruthy();
    expect(session.queryClient.getQueryData(detailKey)).toBeUndefined();
    expect(session.queryClient.getQueryData(setlistKey)).toBeUndefined();
  });

  it("shows the paste textarea and save button, edits and reorders rows, and saves them with the version", async () => {
    const saveSetlist = vi.fn(async (_group: string, _concert: string, input: { version: number; items: SetlistItemInput[] }) => setlist(input.items, {
      version: input.version + 1,
      updatedBy: "Ben",
      updatedAt: "2027-01-02T12:34:00+09:00",
    }));
    renderSetlistScreen({
      setlist: async () => setlist([
        { title: "First song", note: null, artistId: "artist-a" },
        { title: "Second song", note: "MC", artistId: "artist-b" },
      ], { version: 2, updatedBy: "Aya", updatedAt: "2027-01-01T10:00:00+09:00" }),
      saveSetlist,
    });

    await enterEditMode();
    expect(await screen.findByLabelText("貼り付け文")).toBeTruthy();
    expect(screen.getByRole("button", { name: "保存" })).toBeTruthy();
    expect(screen.getByText((_, element) => element?.tagName === "P" && element.textContent === "最後に保存: Aya・1/1 10:00")).toBeTruthy();
    expect((screen.getByLabelText("1曲目の曲名") as HTMLInputElement).value).toBe("First song");
    expect((screen.getByLabelText("1曲目のアーティスト") as unknown as HTMLSelectElement).value).toBe("artist-a");
    expect((screen.getByLabelText("2曲目のメモ") as HTMLInputElement).value).toBe("MC");

    fireEvent.change(screen.getByLabelText("1曲目の曲名"), { target: { value: "First changed" } });
    openRowDetails();
    fireEvent.click(screen.getByRole("button", { name: "2曲目を上へ" }));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(saveSetlist).toHaveBeenCalledTimes(1));
    expect(saveSetlist).toHaveBeenCalledWith("band", "concert", {
      version: 2,
      items: [
        { title: "Second song", note: "MC", artistId: "artist-b" },
        { title: "First changed", note: null, artistId: "artist-a" },
      ],
    });
    expect((await screen.findByText((_, element) => element?.tagName === "P" && element.textContent === "最後に保存: Ben・1/2 12:34"))).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("保存しました");

    fireEvent.click(screen.getByRole("button", { name: "編集" }));
    fireEvent.change(await screen.findByLabelText("1曲目の曲名"), { target: { value: "Edited again" } });
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("shows a save error before the item fields", async () => {
    const saveSetlist = vi.fn(async () => {
      throw new RegistrationError(422, "invalid_input", []);
    });
    const items = Array.from({ length: 20 }, (_, index) => ({ title: `Song ${index + 1}`, note: null, artistId: null }));
    renderSetlistScreen({
      setlist: async () => setlist(items),
      saveSetlist,
    });

    await enterEditMode();
    fireEvent.change(await screen.findByLabelText("1曲目の曲名"), { target: { value: "Song 1 changed" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("入力内容を確かめてください。");
    const firstInput = screen.getByLabelText("1曲目の曲名");
    expect(alert.compareDocumentPosition(firstInput) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("splits 20 pasted lines, appends them after the current items, and keeps encore notes editable", async () => {
    const saveSetlist = vi.fn(async (_group: string, _concert: string, input: { version: number; items: SetlistItemInput[] }) => setlist(input.items, { version: input.version + 1 }));
    renderSetlistScreen({
      setlist: async () => setlist([{ title: "Existing song", note: null, artistId: null }]),
      saveSetlist,
    });
    await enterEditMode();
    const pasted = [...Array.from({ length: 19 }, (_, index) => `${index + 1}. Song ${index + 1}`), "EN1 Encore song"].join("\n");

    fireEvent.change(await screen.findByLabelText("貼り付け文"), { target: { value: `${pasted}\n\n3.` } });
    fireEvent.click(screen.getByRole("button", { name: "分けて曲目に追加" }));

    expect(screen.getAllByLabelText(/曲目の曲名$/u)).toHaveLength(21);
    expect((screen.getByLabelText("1曲目の曲名") as HTMLInputElement).value).toBe("Existing song");
    expect((screen.getByLabelText("2曲目の曲名") as HTMLInputElement).value).toBe("Song 1");
    expect((screen.getByLabelText("20曲目の曲名") as HTMLInputElement).value).toBe("Song 19");
    expect((screen.getByLabelText("21曲目の曲名") as HTMLInputElement).value).toBe("Encore song");
    expect((screen.getByLabelText("21曲目のメモ") as HTMLInputElement).value).toBe("アンコール");

    fireEvent.change(screen.getByLabelText("2曲目の曲名"), { target: { value: "Song 1 changed" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(saveSetlist).toHaveBeenCalledTimes(1));
    const input = (saveSetlist.mock.calls[0] as unknown as [string, string, { version: number; items: SetlistItemInput[] }])[2];
    expect(input.version).toBe(0);
    expect(input.items).toHaveLength(21);
    expect(input.items[0]).toEqual({ title: "Existing song", note: null, artistId: null });
    expect(input.items[1]).toEqual({ title: "Song 1 changed", note: null, artistId: null });
    expect(input.items[20]).toEqual({ title: "Encore song", note: "アンコール", artistId: null });
  });

  it("moves rows down and back up", async () => {
    renderSetlistScreen({
      setlist: async () => setlist([
        { title: "First song", note: null, artistId: null },
        { title: "Second song", note: null, artistId: null },
      ]),
    });

    await enterEditMode();
    await screen.findByLabelText("2曲目の曲名");
    openRowDetails();
    fireEvent.click(screen.getByRole("button", { name: "1曲目を下へ" }));
    expect((screen.getByLabelText("1曲目の曲名") as HTMLInputElement).value).toBe("Second song");
    expect((screen.getByLabelText("2曲目の曲名") as HTMLInputElement).value).toBe("First song");

    fireEvent.click(screen.getByRole("button", { name: "2曲目を上へ" }));
    expect((screen.getByLabelText("1曲目の曲名") as HTMLInputElement).value).toBe("First song");
    expect((screen.getByLabelText("2曲目の曲名") as HTMLInputElement).value).toBe("Second song");
  });

  it("adds and removes rows and can save an empty setlist", async () => {
    const saveSetlist = vi.fn(async (_group: string, _concert: string, input: { version: number; items: SetlistItemInput[] }) => setlist(input.items, { version: input.version + 1 }));
    renderSetlistScreen({
      setlist: async () => setlist([{ title: "Only song", note: null, artistId: null }], { version: 4 }),
      saveSetlist,
    });

    await enterEditMode();
    fireEvent.click(await screen.findByRole("button", { name: "曲を追加" }));
    expect(document.activeElement).toBe(screen.getByLabelText("2曲目の曲名"));
    fireEvent.change(screen.getByLabelText("2曲目の曲名"), { target: { value: "Added song" } });
    expect((screen.getByLabelText("2曲目の曲名") as HTMLInputElement).value).toBe("Added song");
    openRowDetails();
    fireEvent.click(screen.getAllByRole("button", { name: "削除" })[0] as HTMLButtonElement);
    fireEvent.click(screen.getAllByRole("button", { name: "削除" })[0] as HTMLButtonElement);
    expect(screen.queryByLabelText("1曲目の曲名")).toBeNull();
    expect(screen.getByText("曲目はまだありません。")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(saveSetlist).toHaveBeenCalledWith("band", "concert", { version: 4, items: [] }));
    expect(await screen.findByRole("button", { name: "保存" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "編集" })).toBeNull();
    expect(screen.getByText("曲目はまだありません。")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("保存しました");
  });

  it("does not add items beyond 100 and shows the limit", async () => {
    const initialItems = Array.from({ length: 99 }, (_, index) => ({ title: `Song ${index + 1}`, note: null, artistId: null }));
    renderSetlistScreen({ setlist: async () => setlist(initialItems) });

    await enterEditMode();
    fireEvent.change(await screen.findByLabelText("貼り付け文"), { target: { value: "100曲目\n101曲目" } });
    fireEvent.click(screen.getByRole("button", { name: "分けて曲目に追加" }));

    expect(await screen.findByLabelText("100曲目の曲名")).toHaveProperty("value", "100曲目");
    expect(screen.queryByLabelText("101曲目の曲名")).toBeNull();
    expect(screen.getByLabelText("1曲目の曲名")).toBeTruthy();
    expect(screen.getByText("曲目は100曲までです。1件は追加できませんでした。")).toBeTruthy();
    expect(screen.getByText("曲目は100曲までです。")).toBeTruthy();
    expect((screen.getByRole("button", { name: "曲を追加" }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "分けて曲目に追加" }));
    expect(screen.getByText("曲目は100曲までです。これ以上は追加できません。")).toBeTruthy();
    // 100行の描画は、手元で約2秒、CPUが混むとVitest既定の5秒を超える。上限の確認は変えていない。
  }, 20_000);

  it("does not add empty lines or number-only lines", async () => {
    renderSetlistScreen({});
    fireEvent.change(await screen.findByLabelText("貼り付け文"), { target: { value: "\n  \n3.\n01．" } });
    fireEvent.click(screen.getByRole("button", { name: "分けて曲目に追加" }));

    expect(await screen.findByText("貼り付けた文から曲目が見つかりませんでした。")).toBeTruthy();
    expect(screen.queryByLabelText("1曲目の曲名")).toBeNull();
    expect(screen.getByText("曲目はまだありません。")).toBeTruthy();
  });

  it("shows the current items on stale_version and can save the kept own items with the current version", async () => {
    const serverItems = [{ title: "Server song", note: "最新", artistId: "artist-b" }];
    const saveSetlist = vi.fn()
      .mockRejectedValueOnce(new RegistrationError(409, "stale_version", [], {
        current: { version: 3, items: [{ id: "server-item", position: 1, ...serverItems[0] }] },
      }))
      .mockImplementationOnce(async (_group: string, _concert: string, input: { version: number; items: SetlistItemInput[] }) => setlist(input.items, { version: input.version + 1 }));
    renderSetlistScreen({
      setlist: async () => setlist([{ title: "Original song", note: null, artistId: "artist-a" }], { version: 1 }),
      saveSetlist,
    });

    await enterEditMode();
    fireEvent.change(await screen.findByLabelText("1曲目の曲名"), { target: { value: "My song" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(await screen.findByRole("heading", { name: "ほかの変更と重なっています" })).toBeTruthy();
    expect(within(screen.getByLabelText("自分が入れていた曲目")).getByText(/My song/u)).toBeTruthy();
    expect(within(screen.getByLabelText("保存されている曲目")).getByText(/Server song/u)).toBeTruthy();
    expect((screen.getByLabelText("1曲目の曲名") as HTMLInputElement).value).toBe("My song");

    const disabledSave = screen.getByRole("button", { name: "保存" }) as HTMLButtonElement;
    expect(disabledSave.disabled).toBe(true);
    fireEvent.click(disabledSave);
    const form = document.getElementById("setlist-form");
    expect(form).not.toBeNull();
    fireEvent.submit(form as HTMLFormElement);
    expect(saveSetlist).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "自分の曲目を使う" }));
    expect((screen.getByRole("button", { name: "保存" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(saveSetlist).toHaveBeenCalledTimes(2));
    expect(saveSetlist).toHaveBeenNthCalledWith(2, "band", "concert", {
      version: 3,
      items: [{ title: "My song", note: null, artistId: "artist-a" }],
    });
  });

  it("can replace the edited rows with the current version after stale_version", async () => {
    const saveSetlist = vi.fn(async () => {
      throw new RegistrationError(409, "stale_version", [], {
        current: { version: 5, items: [{ id: "server-item", position: 1, title: "Server song", note: null, artistId: null }] },
      });
    });
    renderSetlistScreen({
      setlist: async () => setlist([{ title: "Original song", note: null, artistId: null }], { version: 1 }),
      saveSetlist,
    });

    await enterEditMode();
    fireEvent.change(await screen.findByLabelText("1曲目の曲名"), { target: { value: "My song" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    fireEvent.click(await screen.findByRole("button", { name: "保存されている曲目を使う" }));

    expect((screen.getByLabelText("1曲目の曲名") as HTMLInputElement).value).toBe("Server song");
    expect(screen.queryByRole("heading", { name: "ほかの変更と重なっています" })).toBeNull();
  });

  it("confirms before leaving with unsaved items and can stay or leave", async () => {
    const { router } = renderSetlistScreen({});
    fireEvent.click(await screen.findByRole("button", { name: "曲を追加" }));
    fireEvent.change(screen.getByLabelText("1曲目の曲名"), { target: { value: "Unsaved song" } });
    (screen.getByLabelText("1曲目の曲名") as HTMLInputElement).focus();
    const beforeUnload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(beforeUnload);
    expect(beforeUnload.defaultPrevented).toBe(true);

    await act(async () => { await router.navigate("/groups/band/concerts/concert"); });
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
    expect(screen.getByText("この画面を離れると、保存していない曲目は残りません。離れますか。")).toBeTruthy();
    expect(router.state.location.pathname).toBe("/groups/band/concerts/concert/setlist");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "この画面に残る" }));

    fireEvent.click(screen.getByRole("button", { name: "この画面に残る" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(router.state.location.pathname).toBe("/groups/band/concerts/concert/setlist");
    expect(document.activeElement).toBe(screen.getByLabelText("1曲目の曲名"));

    await act(async () => { await router.navigate("/groups/band/concerts/concert"); });
    const cancelDialog = await screen.findByRole("alertdialog");
    act(() => { cancelDialog.dispatchEvent(new Event("cancel", { bubbles: true, cancelable: true })); });
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(router.state.location.pathname).toBe("/groups/band/concerts/concert/setlist");
    expect((screen.getByLabelText("1曲目の曲名") as HTMLInputElement).value).toBe("Unsaved song");
    expect(document.activeElement).toBe(screen.getByLabelText("1曲目の曲名"));

    await act(async () => { await router.navigate("/groups/band/concerts/concert"); });
    fireEvent.click(await screen.findByRole("button", { name: "離れる" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band/concerts/concert"));
  });
  it("restores focus to the heading when the page body had focus before canceling", async () => {
    const { router } = renderSetlistScreen({});
    fireEvent.click(await screen.findByRole("button", { name: "曲を追加" }));
    fireEvent.change(screen.getByLabelText("1曲目の曲名"), { target: { value: "Unsaved song" } });
    // 足した行に焦点が移るので、本体に焦点がある状態を作り直す。
    act(() => (document.activeElement as HTMLElement).blur());
    expect(document.activeElement).toBe(document.body);

    await act(async () => { await router.navigate("/groups/band/concerts/concert"); });
    const cancelDialog = await screen.findByRole("alertdialog");
    act(() => { cancelDialog.dispatchEvent(new Event("cancel", { bubbles: true, cancelable: true })); });

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "セトリ" }));
  });

  it("confirms before leaving with pasted text that is not added yet", async () => {
    const { router } = renderSetlistScreen({});
    fireEvent.change(await screen.findByLabelText("貼り付け文"), { target: { value: "1. Unsaved song" } });

    await act(async () => { await router.navigate("/groups/band/concerts/concert"); });
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
    expect(router.state.location.pathname).toBe("/groups/band/concerts/concert/setlist");

    fireEvent.click(screen.getByRole("button", { name: "離れる" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band/concerts/concert"));
  });

  it("does not block navigation after unsaved items are saved", async () => {
    const saveSetlist = vi.fn(async (_group: string, _concert: string, input: { version: number; items: SetlistItemInput[] }) => setlist(input.items, { version: input.version + 1 }));
    const { router } = renderSetlistScreen({ saveSetlist });
    fireEvent.click(await screen.findByRole("button", { name: "曲を追加" }));
    fireEvent.change(screen.getByLabelText("1曲目の曲名"), { target: { value: "Saved song" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(saveSetlist).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("button", { name: "編集" })).toBeTruthy();
    expect(screen.getByText("Saved song")).toBeTruthy();

    await act(async () => { await router.navigate("/groups/band/concerts/concert"); });
    expect(router.state.location.pathname).toBe("/groups/band/concerts/concert");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

});
