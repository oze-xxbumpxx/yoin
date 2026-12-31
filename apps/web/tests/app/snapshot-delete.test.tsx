// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountProvider } from "../../src/app/account-provider";
import { ArtistSummary } from "../../src/app/artist-summary";
import { AttendanceList } from "../../src/app/attendance-list";
import {
  createRegistrationApi,
  RegistrationError,
} from "../../src/app/registration";
import type {
  MyAttendance,
  MyAttendanceListItem,
} from "../../src/app/registration";
import { createSessionStore } from "../../src/app/session";
import { SessionProvider } from "../../src/app/session-provider";
import { concertAccount } from "./concert-test-utils";

type SnapshotAttendance = Extract<MyAttendance, { snapshot: true }>;
type NormalAttendance = Extract<MyAttendance, { snapshot: false }>;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderAttendanceList(
  path: string,
  overrides: Partial<ReturnType<typeof createRegistrationApi>>,
) {
  const router = createMemoryRouter(
    [
      { path: "/me/attendances", element: <AttendanceList /> },
      { path: "/me/artist-summary", element: <ArtistSummary /> },
      {
        path: "/groups/:groupId/concerts/:concertId",
        element: <div>公演の画面</div>,
      },
    ],
    { initialEntries: [path] },
  );
  const store = createSessionStore();
  const api = {
    ...createRegistrationApi(window.location.origin),
    readAccount: async () => concertAccount,
    groups: async () => [],
    myAttendances: async () => [],
    attendanceYears: async () => [],
    artistSummary: async () => [],
    myAttendance: async () => {
      throw new RegistrationError(404, "not_found");
    },
    ...overrides,
  };
  render(
    <AccountProvider store={store} api={api}>
      <SessionProvider store={store}>
        <RouterProvider router={router} />
      </SessionProvider>
    </AccountProvider>,
  );
  return { router, api };
}

function attendanceItem(
  overrides: Partial<MyAttendanceListItem> = {},
): MyAttendanceListItem {
  return {
    attendanceId: "attendance-1",
    title: "Spring Live",
    date: "2027-01-10",
    venueName: "Hall",
    artistColor: null,
    concertId: "concert-1",
    groupId: "group-a",
    groupName: "Group A",
    hasRecord: false,
    snapshot: false,
    ...overrides,
  };
}

function snapshotAttendance(
  overrides: Partial<SnapshotAttendance> = {},
): SnapshotAttendance {
  return {
    attendanceId: "snapshot-1",
    title: "解散前のライブ",
    date: "2024-05-01",
    venueName: "Old Hall",
    artistColor: null,
    concertId: null,
    groupId: null,
    groupName: null,
    hasRecord: true,
    snapshot: true,
    artistNames: ["First Act", "Second Act"],
    setlist: [
      {
        title: "Opening",
        position: 1,
        artistName: "First Act",
        note: "short version",
      },
    ],
    record: {
      seat: "2階B列",
      comment: "また行きたい",
      hiddenCompanionCount: 2,
      companions: [{ name: "母" }],
      companionCount: 4,
    },
    ...overrides,
  };
}

function snapshotRow(snapshot: SnapshotAttendance): MyAttendanceListItem {
  return attendanceItem({
    attendanceId: snapshot.attendanceId,
    title: snapshot.title,
    date: snapshot.date,
    venueName: snapshot.venueName,
    concertId: null,
    groupId: null,
    groupName: null,
    hasRecord: snapshot.hasRecord,
    snapshot: true,
  });
}

function normalAttendance(): NormalAttendance {
  return {
    ...attendanceItem(),
    artistNames: ["First Act"],
    snapshot: false,
    setlist: null,
    record: null,
  };
}

describe("GW-40 写しだけに消す入口", () => {
  it("写しの詳細には消す操作を出し、編集の入口は出さない", async () => {
    renderAttendanceList("/me/attendances?tab=past&attendance=snapshot-1", {
      myAttendance: async () => snapshotAttendance(),
    });

    expect(
      await screen.findByRole("heading", { name: "解散前のライブ" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "この公演の記録を消す" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "編集" })).toBeNull();
    expect(screen.queryByRole("link", { name: "編集" })).toBeNull();
  });

  it("写しでない参戦には消す操作を出さない", async () => {
    renderAttendanceList("/me/attendances?attendance=attendance-1", {
      myAttendance: async () => normalAttendance(),
    });

    expect(await screen.findByText("この参戦は公演の画面で開けます。"))
      .toBeTruthy();
    expect(screen.queryByRole("button", { name: "この公演の記録を消す" }))
      .toBeNull();
  });
});

describe("GW-41 写しを消す", () => {
  it("確かめて消すと一覧を読み直し、アーティストごとの回数も新しい状態で開ける", async () => {
    const snapshot = snapshotAttendance();
    const row = snapshotRow(snapshot);
    let deleted = false;
    const myAttendances = vi.fn(
      async (filter: { when?: "upcoming" | "past"; year?: number } = {}) =>
        filter.when === "past" && !deleted ? [row] : [],
    );
    const deletion = Promise.withResolvers<null>();
    const deleteSnapshotAttendance = vi.fn(async () => {
      await deletion.promise;
      deleted = true;
      return null;
    });
    const artistSummary = vi.fn(async () =>
      deleted
        ? []
        : [{
          nameKey: "first act",
          displayName: "First Act",
          count: 1,
          dates: [snapshot.date],
          attendances: [
            { date: snapshot.date, title: snapshot.title, concertId: null, groupId: null },
          ],
          artistColor: null,
        }],
    );
    const view = renderAttendanceList(
      "/me/attendances?tab=past&attendance=snapshot-1",
      {
        myAttendances,
        myAttendance: async () => snapshot,
        deleteSnapshotAttendance,
        artistSummary,
      },
    );

    await waitFor(() => expect(myAttendances).toHaveBeenCalledTimes(2));
    const initialReads = myAttendances.mock.calls.length;
    fireEvent.click(
      await screen.findByRole("button", { name: "この公演の記録を消す" }),
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: "この公演の記録を消しますか",
    });
    expect(dialog.textContent).toContain(
      "5/1 Old Hallの公演、セトリ、あなたの記録が「自分」から消えます。元には戻せません。",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "消す" }));
    expect(await within(dialog).findByText("消しています")).toBeTruthy();
    deletion.resolve(null);

    await waitFor(() => expect(deleteSnapshotAttendance).toHaveBeenCalledWith("snapshot-1"));
    await waitFor(() => expect(view.router.state.location.search).toBe("?tab=past"));
    await waitFor(() => expect(myAttendances).toHaveBeenCalledTimes(initialReads + 2));
    const artistSummaryLink = await screen.findByRole("link", {
      name: "アーティストごとに見る",
    });
    expect(await screen.findByText("行った公演は、まだありません。")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /解散前のライブ/u })).toBeNull();

    fireEvent.click(artistSummaryLink);
    expect(await screen.findByRole("heading", { name: "アーティストごと" }))
      .toBeTruthy();
    expect(artistSummary).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("行った公演はまだありません")).toBeTruthy();
    expect(screen.queryByText("First Act")).toBeNull();
  });
});

describe("GW-42 写しの削除失敗", () => {
  it("404なら既に無いものとして一覧を読み直す", async () => {
    const snapshot = snapshotAttendance();
    const row = snapshotRow(snapshot);
    let pastReads = 0;
    const myAttendances = vi.fn(
      async (filter: { when?: "upcoming" | "past"; year?: number } = {}) => {
        if (filter.when !== "past") return [];
        pastReads += 1;
        return pastReads === 1 ? [row] : [];
      },
    );
    const deleteSnapshotAttendance = vi.fn(async () => {
      throw new RegistrationError(404, "not_found");
    });
    const view = renderAttendanceList(
      "/me/attendances?tab=past&attendance=snapshot-1",
      {
        myAttendances,
        myAttendance: async () => snapshot,
        deleteSnapshotAttendance,
      },
    );

    await waitFor(() => expect(myAttendances).toHaveBeenCalledTimes(2));
    const initialReads = myAttendances.mock.calls.length;
    fireEvent.click(
      await screen.findByRole("button", { name: "この公演の記録を消す" }),
    );
    fireEvent.click(
      within(
        await screen.findByRole("alertdialog", { name: "この公演の記録を消しますか" }),
      ).getByRole("button", { name: "消す" }),
    );

    await waitFor(() => expect(deleteSnapshotAttendance).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(view.router.state.location.search).toBe("?tab=past"));
    await waitFor(() => expect(myAttendances).toHaveBeenCalledTimes(initialReads + 2));
    await screen.findByRole("link", { name: "アーティストごとに見る" });
    expect(await screen.findByText("行った公演は、まだありません。")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /解散前のライブ/u })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  for (const [name, failure] of [
    ["403", new RegistrationError(403, "forbidden")],
    ["通信失敗", new Error("secret-token-in-delete-message")],
  ] as const) {
    it(`${name}なら例外のmessageを出さず汎用の文言を出し、読み直さない`, async () => {
      const myAttendances = vi.fn(
        async (filter: { when?: "upcoming" | "past"; year?: number } = {}) => [],
      );
      const deleteSnapshotAttendance = vi.fn(async () => {
        throw failure;
      });
      let initialReads = 0;
      const view = renderAttendanceList(
        "/me/attendances?tab=past&attendance=snapshot-1",
        {
          myAttendances,
          myAttendance: async () => snapshotAttendance(),
          deleteSnapshotAttendance,
        },
      );
      await waitFor(() => expect(myAttendances).toHaveBeenCalledTimes(2));
      initialReads = myAttendances.mock.calls.length;

      fireEvent.click(
        await screen.findByRole("button", { name: "この公演の記録を消す" }),
      );
      const dialog = await screen.findByRole("alertdialog", {
        name: "この公演の記録を消しますか",
      });
      fireEvent.click(within(dialog).getByRole("button", { name: "消す" }));

      const alert = await within(dialog).findByRole("alert");
      expect(alert.textContent).toContain(
        "通信を確かめて、時間をおいてもう一度お試しください。",
      );
      expect(alert.textContent).not.toContain("secret-token-in-delete-message");
      expect(view.router.state.location.search).toContain("attendance=snapshot-1");
      expect(myAttendances).toHaveBeenCalledTimes(initialReads);
      expect(screen.getByRole("alertdialog")).toBeTruthy();
    });
  }
});
