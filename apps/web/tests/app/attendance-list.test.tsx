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
      {
        path: "/me/artist-summary",
        element: <div>アーティストごとの画面</div>,
      },
      {
        path: "/groups/:groupId/concerts/:concertId",
        element: <div>公演の画面</div>,
      },
      {
        path: "/groups/:groupId/attendances/:attendanceId/record",
        element: <div>記録の画面</div>,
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
      { title: "Encore", position: 2, artistName: null, note: null },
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

describe("AW-16 自分の参戦の一覧", () => {
  it("2つのグループの参戦をこれからと行ったに分け、グループのある行を公演の画面へつなぐ", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-01T12:00:00+09:00"));
    const upcomingA = attendanceItem({
      title: "Next A",
      venueName: "Venue A",
      groupName: "Group A",
    });
    const upcomingB = attendanceItem({
      attendanceId: "attendance-2",
      title: "Next B",
      venueName: "Venue B",
      concertId: "concert-2",
      groupId: "group-b",
      groupName: "Group B",
      hasRecord: true,
    });
    const past = attendanceItem({
      attendanceId: "attendance-past",
      title: "Past A",
      date: "2026-12-20",
      concertId: "concert-past",
      hasRecord: true,
    });
    const myAttendances = vi.fn(
      async (filter: { when?: "upcoming" | "past"; year?: number } = {}) =>
        filter.when === "past" ? [past] : [upcomingA, upcomingB],
    );
    const view = renderAttendanceList("/me/attendances", { myAttendances });

    expect(
      await screen.findByRole("heading", { name: "自分の参戦" }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("radio", { name: "これから" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    const nextA = screen.getByRole("link", { name: /Next A/u });
    expect(nextA).toBeTruthy();
    expect(nextA.getAttribute("href")).toBe("/groups/group-a/concerts/concert-1");
    expect(within(nextA).getByText("2027")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Next B/u })).toBeTruthy();
    expect(screen.getByText("Group A")).toBeTruthy();
    expect(screen.getByText("Group B")).toBeTruthy();
    expect(screen.getAllByText(/Venue [AB]/u)).toHaveLength(2);
    expect(screen.getByText("記録なし")).toBeTruthy();
    expect(screen.getByText("記録あり")).toBeTruthy();
    expect(screen.queryByText("Past A")).toBeNull();
    expect(myAttendances).toHaveBeenCalledWith({ when: "upcoming" });
    expect(myAttendances).toHaveBeenCalledWith({ when: "past" });

    fireEvent.click(screen.getByRole("radio", { name: "行った" }));
    expect(await screen.findByRole("link", { name: /Past A/u })).toBeTruthy();
    expect(screen.queryByText("Next A")).toBeNull();
    expect(view.router.state.location.search).toBe("?tab=past");

    fireEvent.click(screen.getByRole("link", { name: /Past A/u }));
    await waitFor(() =>
      expect(view.router.state.location.pathname).toBe(
        "/groups/group-a/concerts/concert-past",
      ),
    );
    expect(screen.getByText("公演の画面")).toBeTruthy();
  });

  it("記録なしの行を記録の画面へつなぎ、過去の公演の絵を薄める", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-01T12:00:00+09:00"));
    const past = attendanceItem({
      attendanceId: "attendance-no-record",
      title: "No Record Live",
      date: "2026-12-20",
      concertId: "concert-no-record",
      hasRecord: false,
    });
    const view = renderAttendanceList("/me/attendances?tab=past", {
      myAttendances: async (filter: { when?: "upcoming" | "past"; year?: number } = {}) =>
        filter.when === "past" ? [past] : [],
    });

    const row = await screen.findByRole("link", { name: /No Record Live/u });
    expect(row.getAttribute("href")).toBe("/groups/group-a/attendances/attendance-no-record/record");
    expect(row.querySelector("[data-slot=concert-art-fade]")).not.toBeNull();

    fireEvent.click(row);
    await waitFor(() =>
      expect(view.router.state.location.pathname).toBe(
        "/groups/group-a/attendances/attendance-no-record/record",
      ),
    );
    expect(screen.getByText("記録の画面")).toBeTruthy();
  });

  it("公演当日の記録なしの行は公演の画面へつなぐ", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-01T12:00:00+09:00"));
    const today = attendanceItem({
      attendanceId: "attendance-today",
      title: "Today Live",
      date: "2027-01-01",
      concertId: "concert-today",
      hasRecord: false,
    });
    renderAttendanceList("/me/attendances", {
      myAttendances: async (filter: { when?: "upcoming" | "past"; year?: number } = {}) =>
        filter.when === "upcoming" ? [today] : [],
    });

    const row = await screen.findByRole("link", { name: /Today Live/u });
    expect(row.getAttribute("href")).toBe("/groups/group-a/concerts/concert-today");
  });

  it("アーティストごとの画面へのリンクを置く", async () => {
    const view = renderAttendanceList("/me/attendances", {});
    expect(
      await screen.findByRole("heading", { name: "自分の参戦" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: "アーティストごとに見る" }));
    await waitFor(() =>
      expect(view.router.state.location.pathname).toBe("/me/artist-summary"),
    );
    expect(screen.getByText("アーティストごとの画面")).toBeTruthy();
  });
});

describe("AW-17 行った公演の年代と年", () => {
  const items = [
    attendanceItem({
      attendanceId: "past-2026",
      title: "2026 Live",
      date: "2026-12-20",
    }),
    attendanceItem({
      attendanceId: "past-2020",
      title: "2020 Live",
      date: "2020-02-01",
    }),
    attendanceItem({
      attendanceId: "past-2019",
      title: "2019 Live",
      date: "2019-12-31",
    }),
  ];
  const years = [
    { year: 2026, upcomingCount: 0, pastCount: 1 },
    { year: 2020, upcomingCount: 0, pastCount: 1 },
    { year: 2019, upcomingCount: 0, pastCount: 1 },
    { year: 2027, upcomingCount: 1, pastCount: 0 },
  ];

  function yearMock() {
    return vi.fn(
      async (filter: { when?: "upcoming" | "past"; year?: number } = {}) => {
        if (filter.when !== "past")
          return [attendanceItem({ title: "Future Live" })];
        if (filter.year !== undefined)
          return items.filter((item) =>
            item.date.startsWith(String(filter.year)),
          );
        return items;
      },
    );
  }

  it("年代の中に年を並べ、選んだ年だけをAPIへ読み直す。これからは年で絞らない", async () => {
    const myAttendances = yearMock();
    const view = renderAttendanceList("/me/attendances?tab=past", {
      myAttendances,
      attendanceYears: async () => years,
    });

    expect(
      await screen.findByRole("link", { name: /2026 Live/u }),
    ).toBeTruthy();
    const filter = screen.getByRole("navigation", { name: "行った公演の年" });
    expect(within(filter).getByText("2020年代")).toBeTruthy();
    expect(within(filter).getByText("2010年代")).toBeTruthy();
    expect(within(filter).getByRole("button", { name: "2026" })).toBeTruthy();
    expect(within(filter).getByRole("button", { name: "2020" })).toBeTruthy();
    expect(within(filter).queryByRole("button", { name: "2019" })).toBeNull();
    expect(within(filter).queryByRole("button", { name: "2027" })).toBeNull();

    fireEvent.click(within(filter).getByRole("button", { name: "2010年代" }));
    expect(
      within(filter)
        .getByRole("button", { name: "2010年代" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(within(filter).getByRole("button", { name: "2019" })).toBeTruthy();
    expect(within(filter).queryByRole("button", { name: "2026" })).toBeNull();
    fireEvent.click(within(filter).getByRole("button", { name: "2020年代" }));
    expect(screen.getByRole("heading", { name: "2020年代" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "2010年代" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "2026" }));
    await waitFor(() =>
      expect(view.router.state.location.search).toBe("?tab=past&year=2026"),
    );
    await waitFor(() =>
      expect(myAttendances).toHaveBeenCalledWith({ when: "past", year: 2026 }),
    );
    await waitFor(() => expect(screen.queryByText("2020 Live")).toBeNull());
    expect(screen.getByText("2026 Live")).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "これから" }));
    expect(
      await screen.findByRole("link", { name: /Future Live/u }),
    ).toBeTruthy();
    expect(myAttendances).not.toHaveBeenCalledWith({
      when: "upcoming",
      year: 2026,
    });
    expect(view.router.state.location.search).toBe("?tab=upcoming&year=2026");

    fireEvent.click(screen.getByRole("radio", { name: "行った" }));
    await waitFor(() =>
      expect(view.router.state.location.search).toBe("?tab=past&year=2026"),
    );
    expect(
      screen
        .getByRole("button", { name: "2026" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("年の絞り込みは8px間隔で、選んでいない年も同じ札の形にする", async () => {
    renderAttendanceList("/me/attendances?tab=past", {
      myAttendances: yearMock(),
      attendanceYears: async () => years,
    });

    expect(await screen.findByRole("link", { name: /2026 Live/u })).toBeTruthy();
    const allYears = screen.getByRole("button", { name: "すべて" });
    expect(allYears.parentElement?.className).toContain("gap-2");
    expect(allYears.parentElement?.className).not.toContain("gap-12");
    const unselectedYear = screen.getByRole("button", { name: "2026" });
    for (const className of ["min-h-11", "rounded-full", "px-4", "bg-card"]) {
      expect(unselectedYear.className).toContain(className);
    }

    fireEvent.click(unselectedYear);
    await waitFor(() => expect(screen.getByRole("button", { name: "2026" }).getAttribute("aria-pressed")).toBe("true"));
    const selectedYear = screen.getByRole("button", { name: "2026" });
    expect(selectedYear.className).toContain("bg-border");
    expect(selectedYear.className).toContain("shadow-[inset_0_0_0_1px_var(--field-line)]");
  });

  it("再読み込みしたURLの年の選択を引き継ぐ", async () => {
    const myAttendances = yearMock();
    renderAttendanceList("/me/attendances?tab=past&year=2026", {
      myAttendances,
      attendanceYears: async () => years,
    });

    expect(
      await screen.findByRole("link", { name: /2026 Live/u }),
    ).toBeTruthy();
    expect(screen.queryByText("2020 Live")).toBeNull();
    expect(
      screen
        .getByRole("button", { name: "2026" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(myAttendances).toHaveBeenCalledWith({ when: "past", year: 2026 });
  });
});

describe("AW-18 写しの参戦", () => {
  it("写しの詳細にセトリと自分の記録を出し、同行者は人数だけにする", async () => {
    const snapshot = snapshotAttendance();
    const row = attendanceItem({
      attendanceId: snapshot.attendanceId,
      title: snapshot.title,
      date: snapshot.date,
      venueName: snapshot.venueName,
      concertId: null,
      groupId: null,
      groupName: null,
      hasRecord: true,
      snapshot: true,
    });
    const myAttendance = vi.fn(async () => snapshot);
    const view = renderAttendanceList("/me/attendances?tab=past", {
      myAttendances: async (filter: { when?: "upcoming" | "past" } = {}) =>
        filter.when === "past" ? [row] : [],
      myAttendance,
    });

    const snapshotRow = await screen.findByRole("link", {
      name: /解散前のライブ/u,
    });
    expect(within(snapshotRow).getByText("以前のグループ")).toBeTruthy();
    expect(within(snapshotRow).queryByText("Group A")).toBeNull();
    fireEvent.click(snapshotRow);

    expect(
      await screen.findByRole("heading", { name: "解散前のライブ" }),
    ).toBeTruthy();
    expect(myAttendance).toHaveBeenCalledWith(snapshot.attendanceId);
    expect(view.router.state.location.search).toContain(
      "attendance=snapshot-1",
    );
    expect(screen.getByText("2024年5月1日（水）")).toBeTruthy();
    expect(screen.getByText("Old Hall")).toBeTruthy();
    expect(screen.getByText("First Act・Second Act")).toBeTruthy();
    expect(screen.getByText("Opening")).toBeTruthy();
    expect(screen.getByText("First Act・short version")).toBeTruthy();
    expect(screen.getByText("Encore")).toBeTruthy();
    expect(screen.getByText("2階B列")).toBeTruthy();
    expect(screen.getByText("また行きたい")).toBeTruthy();
    expect(screen.getByText("同行者")).toBeTruthy();
    expect(screen.getByText("4人")).toBeTruthy();
    expect(screen.queryByText("母")).toBeNull();
    expect(screen.queryByText("Group A")).toBeNull();
    expect(screen.queryByRole("button", { name: "編集" })).toBeNull();
    expect(screen.queryByRole("link", { name: "編集" })).toBeNull();

    fireEvent.click(screen.getByRole("link", { name: "参戦の一覧へ戻る" }));
    await waitFor(() =>
      expect(view.router.state.location.search).toBe("?tab=past"),
    );
    expect(
      await screen.findByRole("link", { name: /解散前のライブ/u }),
    ).toBeTruthy();
  });

  it("写しに記録が無ければ案内を出す", async () => {
    const snapshot = snapshotAttendance({ hasRecord: false, record: null });
    renderAttendanceList(
      `/me/attendances?tab=past&attendance=${snapshot.attendanceId}`,
      {
        myAttendance: async () => snapshot,
      },
    );

    expect(
      await screen.findByRole("heading", { name: "解散前のライブ" }),
    ).toBeTruthy();
    expect(screen.getByText("記録はまだありません。")).toBeTruthy();
  });
});

describe("自分の参戦の空状態と異常系", () => {
  it("参戦が1件も無いときの案内を出す", async () => {
    renderAttendanceList("/me/attendances", {});
    expect(
      await screen.findByText("これからの参戦は、まだありません。"),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "行った" }));
    expect(await screen.findByText("行った公演は、まだありません。")).toBeTruthy();
  });

  it("読み込みに失敗したときは例外のmessageを出さず案内を出す", async () => {
    renderAttendanceList("/me/attendances", {
      myAttendances: async () => {
        throw new Error("secret-token-in-message");
      },
    });

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("通信を確かめて、時間をおいてもう一度お試しください。");
    expect(alert.textContent).not.toContain("secret-token-in-message");
  });

  it("知らないtabはこれからへ戻し、案内を出す", async () => {
    renderAttendanceList("/me/attendances?tab=unknown", {
      myAttendances: async (filter: { when?: "upcoming" | "past" } = {}) =>
        filter.when === "past"
          ? []
          : [attendanceItem({ title: "Future Live" })],
    });

    expect((await screen.findByRole("alert")).textContent).toContain(
      "タブの指定が正しくありません。「これから」を表示しています。",
    );
    expect(screen.getByRole("link", { name: /Future Live/u })).toBeTruthy();
    expect(
      screen
        .getByRole("radio", { name: "これから" })
        .getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("4桁でないyearは外し、案内を出す", async () => {
    const myAttendances = vi.fn(
      async (filter: { when?: "upcoming" | "past"; year?: number } = {}) =>
        filter.when === "past"
          ? [attendanceItem({ title: "Past Live", date: "2026-12-20" })]
          : [],
    );
    renderAttendanceList("/me/attendances?tab=past&year=26", { myAttendances });

    expect((await screen.findByRole("alert")).textContent).toContain(
      "年の指定が正しくありません。年の絞り込みを外して表示しています。",
    );
    expect(screen.getByRole("link", { name: /Past Live/u })).toBeTruthy();
    expect(myAttendances).toHaveBeenCalledWith({ when: "past" });
    expect(myAttendances).not.toHaveBeenCalledWith({ when: "past", year: 26 });
  });
});
