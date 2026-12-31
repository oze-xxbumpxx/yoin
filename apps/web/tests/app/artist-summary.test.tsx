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
import { createRegistrationApi } from "../../src/app/registration";
import type {
  ArtistSummary as ArtistSummaryEntry,
  MyAttendanceListItem,
} from "../../src/app/registration";
import { createSessionStore } from "../../src/app/session";
import { SessionProvider } from "../../src/app/session-provider";
import { concertAccount } from "./concert-test-utils";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderArtistSummary(
  path: string,
  overrides: Partial<ReturnType<typeof createRegistrationApi>>,
) {
  const router = createMemoryRouter(
    [
      { path: "/me/artist-summary", element: <ArtistSummary /> },
      { path: "/me/attendances", element: <AttendanceList /> },
      {
        path: "/groups/:groupId/concerts/:concertId",
        element: <div>公演の詳細</div>,
      },
    ],
    { initialEntries: [path] },
  );
  const store = createSessionStore();
  const api = {
    ...createRegistrationApi(window.location.origin),
    readAccount: async () => concertAccount,
    groups: async () => [],
    artistSummary: async () => [],
    myAttendances: async () => [],
    attendanceYears: async () => [],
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

function summaryItem(
  overrides: Partial<ArtistSummaryEntry> = {},
): ArtistSummaryEntry {
  return {
    nameKey: "firstact",
    displayName: "First Act",
    count: 1,
    dates: ["2026-12-20"],
    attendances: [
      {
        date: "2026-12-20",
        title: "Winter Live",
        concertId: "concert-1",
        groupId: "group-a",
      },
    ],
    artistColor: "#C2185B",
    ...overrides,
  };
}

function attendanceItem(
  overrides: Partial<MyAttendanceListItem> = {},
): MyAttendanceListItem {
  return {
    attendanceId: "attendance-1",
    title: "Winter Live",
    date: "2026-12-20",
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

describe("AW-19 アーティストごとの一覧", () => {
  it("表示名、回数、日付をサーバーの並びどおりに出し、開閉できる", async () => {
    const items = [
      summaryItem({
        nameKey: "lumentide",
        displayName: "Lumen Tide",
        count: 6,
        attendances: [
          { date: "2026-12-20", title: "Lumen Live", concertId: "concert-1", groupId: "group-a" },
        ],
        artistColor: "#283593",
      }),
      summaryItem({
        nameKey: "yuumagisen",
        displayName: "夕凪線",
        count: 12,
        attendances: [
          { date: "2026-12-18", title: "夕凪ワンマン", concertId: "concert-2", groupId: "group-a" },
          { date: "2024-05-01", title: "夕凪対バン", concertId: "concert-3", groupId: "group-b" },
        ],
        artistColor: "#C2185B",
      }),
      summaryItem({
        nameKey: "snapshotact",
        displayName: "写しの Act",
        count: 1,
        attendances: [
          { date: "2023-01-02", title: "写しの公演", concertId: null, groupId: null },
        ],
        artistColor: null,
      }),
    ];
    renderArtistSummary("/me/artist-summary", {
      artistSummary: async () => items,
    });

    expect(
      await screen.findByRole("heading", { name: "アーティストごと" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "参戦回数の多い順" }),
    ).toBeTruthy();
    const list = screen.getByRole("list", {
      name: "アーティストごとの参戦回数",
    });
    const rows = Array.from(list.children).map((row) => row.textContent ?? "");
    expect(rows[0]).toContain("Lumen Tide");
    expect(rows[1]).toContain("夕凪線");
    expect(rows[2]).toContain("写しの Act");
    expect(rows[1]).toContain("12 回");
    expect(screen.queryByText("2026年12月18日（金）")).toBeNull();

    const bars = document.querySelectorAll<HTMLElement>(
      "[data-artist-summary-bar]",
    );
    expect(bars).toHaveLength(3);
    expect(bars[0]?.style.width).toBe("50%");
    expect(bars[1]?.style.width).toBe("100%");
    expect(bars[0]?.style.backgroundColor).toBe("rgb(115, 124, 185)");
    expect(bars[1]?.style.backgroundColor).toBe("rgb(215, 105, 148)");
    expect(bars[2]?.style.backgroundColor).toBe("rgb(215, 105, 148)");

    const toggle = screen.getByRole("button", {
      name: "夕凪線の参戦日付を開く",
    });
    expect(toggle.className).toContain("size-11");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);

    expect(
      screen.getByRole("button", { name: "夕凪線の参戦日付を閉じる" })
        .getAttribute("aria-expanded"),
    ).toBe("true");
    const dates = screen.getByRole("list", { name: "夕凪線の参戦日付" });
    expect(within(dates).getByText("2026年12月18日（金）")).toBeTruthy();
    expect(within(dates).getByText("2024年5月1日（水）")).toBeTruthy();
    const concertLink = within(dates).getByRole("link", { name: /夕凪ワンマン/u });
    expect(concertLink.getAttribute("href")).toBe("/groups/group-a/concerts/concert-2");
    expect(
      within(dates).getByRole("link", { name: /夕凪対バン/u }).getAttribute("href"),
    ).toBe("/groups/group-b/concerts/concert-3");

    fireEvent.click(
      screen.getByRole("button", { name: "夕凪線の参戦日付を閉じる" }),
    );
    await waitFor(() =>
      expect(screen.queryByText("2026年12月18日（金）")).toBeNull(),
    );
  });

  it("長い表示名も全文出す", async () => {
    const longName = "とても長いアーティスト名 Super Long Artist Name 1234567890";
    renderArtistSummary("/me/artist-summary", {
      artistSummary: async () => [summaryItem({ displayName: longName })],
    });

    expect(await screen.findByText(longName)).toBeTruthy();
  });

  it("公演名を出し、グループのある公演は押すと詳細へ進む", async () => {
    const view = renderArtistSummary("/me/artist-summary", {
      artistSummary: async () => [summaryItem()],
    });

    fireEvent.click(
      await screen.findByRole("button", { name: "First Actの参戦日付を開く" }),
    );
    const dates = screen.getByRole("list", { name: "First Actの参戦日付" });
    const link = within(dates).getByRole("link", { name: /Winter Live/u });
    expect(link.textContent).toContain("2026年12月20日（日）");
    fireEvent.click(link);

    await waitFor(() =>
      expect(view.router.state.location.pathname).toBe(
        "/groups/group-a/concerts/concert-1",
      ),
    );
  });

  it("写しの公演は名前を出すがリンクにしない", async () => {
    renderArtistSummary("/me/artist-summary", {
      artistSummary: async () => [
        summaryItem({
          attendances: [
            { date: "2023-01-02", title: "写しの公演", concertId: null, groupId: null },
          ],
        }),
      ],
    });

    fireEvent.click(
      await screen.findByRole("button", { name: "First Actの参戦日付を開く" }),
    );
    const dates = screen.getByRole("list", { name: "First Actの参戦日付" });
    expect(within(dates).getByText("写しの公演")).toBeTruthy();
    expect(within(dates).queryByRole("link")).toBeNull();
  });
});

describe("AW-20 自分の参戦との行き来", () => {
  it("S-18からS-19へ進み、戻るボタンで年の選択を残したまま戻る", async () => {
    const view = renderArtistSummary("/me/attendances?tab=past&year=2026", {
      artistSummary: async () => [summaryItem()],
      myAttendances: async (filter: { when?: "upcoming" | "past"; year?: number } = {}) =>
        filter.when === "past" && filter.year === 2026 ? [attendanceItem()] : [],
      attendanceYears: async () => [
        { year: 2026, upcomingCount: 0, pastCount: 1 },
      ],
    });

    expect(
      await screen.findByRole("heading", { name: "自分の参戦" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: "アーティストごとに見る" }));
    expect(
      await screen.findByRole("heading", { name: "アーティストごと" }),
    ).toBeTruthy();
    expect(view.router.state.location.pathname).toBe("/me/artist-summary");

    fireEvent.click(
      screen.getByRole("button", { name: "自分の参戦へ戻る" }),
    );
    await waitFor(() =>
      expect(view.router.state.location.pathname).toBe("/me/attendances"),
    );
    expect(view.router.state.location.search).toBe("?tab=past&year=2026");
    expect(
      await screen.findByRole("button", { name: "2026" }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "2026" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
  });
  it("直接開いたときは戻るボタンで自分の参戦へ移る", async () => {
    const view = renderArtistSummary("/me/artist-summary", {
      artistSummary: async () => [summaryItem()],
    });

    expect(
      await screen.findByRole("heading", { name: "アーティストごと" }),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "自分の参戦へ戻る" }),
    );

    await waitFor(() =>
      expect(view.router.state.location.pathname).toBe("/me/attendances"),
    );
    expect(view.router.state.location.search).toBe("");
  });
});

describe("アーティストごとの状態", () => {
  it("読み込み中の表示を出す", async () => {
    renderArtistSummary("/me/artist-summary", {
      artistSummary: () => new Promise<ArtistSummaryEntry[]>(() => {}),
    });

    expect(await screen.findByText("読み込んでいます。")).toBeTruthy();
  });

  it("読み込めなかったときは例外のmessageを出さず案内を出す", async () => {
    renderArtistSummary("/me/artist-summary", {
      artistSummary: async () => {
        throw new Error("secret-token-in-message");
      },
    });

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("通信を確かめて、時間をおいてもう一度お試しください。");
    expect(alert.textContent).not.toContain("secret-token-in-message");
  });

  it("1件も無いときの案内を出す", async () => {
    renderArtistSummary("/me/artist-summary", {});

    expect(
      await screen.findByRole("heading", { name: "行った公演はまだありません" }),
    ).toBeTruthy();
    expect(
      screen.getByText("行った公演が増えると、アーティストごとの回数がここに出ます。"),
    ).toBeTruthy();
  });
});
