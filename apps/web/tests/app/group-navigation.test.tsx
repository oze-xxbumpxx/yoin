// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readLastGroup, writeLastGroup } from "../../src/app/group-storage";
import { RegistrationError } from "../../src/app/registration";
import type { Group, Member, MyAttendance, MyGroup } from "../../src/app/registration";
import { concertDetail, concertListItem, renderConcertApp } from "./concert-test-utils";

function groupEntry(id: string, overrides: Partial<MyGroup> = {}): MyGroup {
  return {
    id,
    name: `Group ${id}`,
    kind: "shared",
    status: "active",
    isOwner: true,
    joinedAt: "2026-01-01T00:00:00+09:00",
    memberCount: 2,
    ...overrides,
  };
}

function member(overrides: Partial<Member> = {}): Member {
  return {
    userId: "user",
    displayName: "User",
    joinedAt: "2026-01-01T00:00:00+09:00",
    isOwner: true,
    ...overrides,
  };
}

function asGroup(group: MyGroup): Group {
  return {
    id: group.id,
    name: group.name,
    kind: group.kind,
    status: group.status,
    isOwner: group.isOwner,
  };
}

const personal = groupEntry("personal", { name: "自分だけ", kind: "personal", memberCount: 1 });
const band = groupEntry("band", { name: "いつもの4人", memberCount: 4 });

function snapshotAttendance(): MyAttendance {
  return {
    attendanceId: "attendance-snapshot",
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

function navigationApi(overrides = {}) {
  return {
    groups: async () => [band, personal],
    group: async (id: string) => asGroup([band, personal].find((group) => group.id === id) ?? band),
    members: async () => [member()],
    concerts: async () => [],
    ticketApplications: async () => [],
    myAttendances: async () => [],
    pushSubscriptions: async () => [],
    heldReminders: async () => [],
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe("GW-43 group unavailable", () => {
  it("shows the unavailable guidance without the group name or reason when the group is absent from the list", async () => {
    renderConcertApp("/groups/missing", navigationApi({
      groups: async () => [personal],
      group: async (id: string) => {
        if (id === "missing") throw new RegistrationError(404, "not_found");
        return asGroup(personal);
      },
    }));

    // グループ確認のあと一覧を読み直すので、Testing Library既定の1秒では足りないことがある。
    expect(await screen.findByRole("heading", { name: "このグループは表示できません" }, { timeout: 5_000 })).toBeTruthy();
    expect(screen.getByText("解散したか、メンバーから外れています。行った公演の記録は「自分」に残っています。")).toBeTruthy();
    expect(screen.queryByText(/missing/u)).toBeNull();
    expect(screen.queryByText(/^解散しました/u)).toBeNull();
    expect(screen.queryByText(/^メンバーから外れました/u)).toBeNull();
    expect(screen.getByRole("link", { name: "自分用グループを開く" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "グループを切り替える" })).toBeTruthy();
  });

  it("keeps the current error display when the group remains in the reloaded list", async () => {
    renderConcertApp("/groups/band", navigationApi({
      group: async () => { throw new RegistrationError(404, "not_found"); },
    }));

    expect((await screen.findAllByText("グループが見つかりません。")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("heading", { name: "このグループは表示できません" })).toBeNull();
  });

  it("shows the guidance after losing membership while moving inside the same group", async () => {
    let removed = false;
    const groups = vi.fn(async () => removed ? [personal] : [band, personal]);
    const { router } = renderConcertApp("/groups/band", navigationApi({
      groups,
      group: async (id: string) => {
        if (id === "band" && removed) throw new RegistrationError(404, "not_found");
        return asGroup([band, personal].find((group) => group.id === id) ?? band);
      },
      concerts: async () => {
        if (removed) throw new RegistrationError(404, "not_found");
        return [];
      },
    }));

    expect(await screen.findByRole("heading", { name: "いつもの4人" })).toBeTruthy();
    removed = true;
    fireEvent.click(within(screen.getByRole("navigation", { name: "グループのナビゲーション" })).getByRole("link", { name: "公演" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band/concerts"));
    expect(await screen.findByRole("heading", { name: "このグループは表示できません" })).toBeTruthy();
    expect(groups).toHaveBeenCalled();
  });

  it("does not keep showing a cached concert list after the group is lost", async () => {
    let removed = false;
    const groups = vi.fn(async () => removed ? [personal] : [band, personal]);
    renderConcertApp("/groups/band/concerts", navigationApi({
      groups,
      concerts: async () => {
        if (removed) throw new RegistrationError(404, "not_found");
        return [concertListItem({ title: "Band Cached Live" })];
      },
      concertDrafts: async () => [],
    }));

    expect(await screen.findByRole("link", { name: /Band Cached Live/u })).toBeTruthy();
    fireEvent.click(within(screen.getByRole("navigation", { name: "グループのナビゲーション" })).getByRole("link", { name: "ホーム" }));
    expect(await screen.findByRole("heading", { name: "いつもの4人" })).toBeTruthy();
    removed = true;
    fireEvent.click(within(screen.getByRole("navigation", { name: "グループのナビゲーション" })).getByRole("link", { name: "公演" }));

    expect(await screen.findByRole("heading", { name: "このグループは表示できません" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Band Cached Live/u })).toBeNull();
    expect(groups).toHaveBeenCalled();
  });

  it("keeps a snapshot attendance record readable when its group cannot be opened", async () => {
    renderConcertApp("/groups/missing/attendances/attendance-snapshot/record", navigationApi({
      groups: async () => [personal],
      group: async (id: string) => {
        if (id === "missing") throw new RegistrationError(404, "not_found");
        return asGroup(personal);
      },
      myAttendance: async () => snapshotAttendance(),
    }));

    expect(await screen.findByText("グループを離れたあとの参戦なので、この画面では記録を書き換えられません。")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "このグループは表示できません" })).toBeNull();
  });

  it("shows the guidance when issuing an invite fails with not_found after membership is lost", async () => {
    let removed = false;
    const groups = vi.fn(async () => removed ? [personal] : [band, personal]);
    vi.stubGlobal("fetch", vi.fn(async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);
      if (url.pathname === "/api/groups/band" && request.method === "GET") return Response.json(asGroup(band));
      if (url.pathname === "/api/groups/band/members" && request.method === "GET") return Response.json([member()]);
      if (url.pathname === "/api/groups/band/held-reminders" && request.method === "GET") return Response.json([]);
      if (url.pathname === "/api/groups/band/invite-links" && request.method === "POST") {
        return Response.json({ code: "not_found" }, { status: 404 });
      }
      return Response.json({ code: "not_found" }, { status: 404 });
    }));
    renderConcertApp("/groups/band/members", navigationApi({ groups }));

    expect(await screen.findByRole("heading", { name: "メンバーと招待" })).toBeTruthy();
    removed = true;
    fireEvent.click(screen.getByRole("button", { name: "招待リンクを発行" }));

    expect(await screen.findByRole("heading", { name: "このグループは表示できません" })).toBeTruthy();
  });
});

describe("GW-45 opening the app after removal", () => {
  it("opens the personal group when the remembered shared group is absent", async () => {
    writeLastGroup("user", "missing");
    const { router } = renderConcertApp("/", navigationApi({
      groups: async () => [personal],
      group: async () => asGroup(personal),
    }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/personal"));
    expect(readLastGroup("user")).toBe("personal");
    expect(await screen.findByRole("heading", { name: "自分だけ" })).toBeTruthy();
  });
});

describe("GW-44 missing content in an available group", () => {
  it("does not replace a missing concert with the group unavailable guidance", async () => {
    const groups = vi.fn(async () => [band, personal]);
    renderConcertApp("/groups/band/concerts/concert", navigationApi({
      groups,
      concert: async () => { throw new RegistrationError(404, "not_found"); },
    }));

    expect(await screen.findByText(/公演が見つかりません。すでに削除されている可能性があります。/u)).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "このグループは表示できません" })).toBeNull();
    expect(groups).toHaveBeenCalled();
  });

  it("reloads the group list when a group-scoped API returns not_found after the screen loaded", async () => {
    const groups = vi.fn(async () => [band, personal]);
    renderConcertApp("/groups/band/concerts/concert", navigationApi({
      groups,
      concert: async () => concertDetail({ id: "concert", date: "2027-01-10" }),
      ticketApplications: async () => [],
      concertAttendances: async () => ({ attendances: [], invitedBy: [] }),
      createAttendance: async () => { throw new RegistrationError(404, "not_found"); },
    }));

    fireEvent.click(await screen.findByRole("button", { name: "行く" }));
    await waitFor(() => expect(groups).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("heading", { name: "このグループは表示できません" })).toBeNull();
  });

  it("shows the guidance when a group-scoped API returns not_found after membership is lost", async () => {
    let removed = false;
    const groups = vi.fn(async () => removed ? [personal] : [band, personal]);
    renderConcertApp("/groups/band/concerts/concert", navigationApi({
      groups,
      concert: async () => concertDetail({ id: "concert", date: "2027-01-10" }),
      ticketApplications: async () => [],
      concertAttendances: async () => ({ attendances: [], invitedBy: [] }),
      createAttendance: async () => { throw new RegistrationError(404, "not_found"); },
    }));

    removed = true;
    fireEvent.click(await screen.findByRole("button", { name: "行く" }));

    expect(await screen.findByRole("heading", { name: "このグループは表示できません" })).toBeTruthy();
  });
});

describe("GW-46 navigation from the unavailable guidance", () => {
  function renderUnavailable() {
    return renderConcertApp("/groups/missing", navigationApi({
      groups: async () => [band, personal],
      group: async (id: string) => {
        if (id === "missing") throw new RegistrationError(404, "not_found");
        return asGroup([band, personal].find((group) => group.id === id) ?? band);
      },
    }));
  }

  it("opens the personal group and remembers it", async () => {
    const { router } = renderUnavailable();

    fireEvent.click(await screen.findByRole("link", { name: "自分用グループを開く" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/personal"));
    expect(readLastGroup("user")).toBe("personal");
    expect(await screen.findByRole("heading", { name: "自分だけ" })).toBeTruthy();
  });

  it("points the bottom navigation at the personal group", async () => {
    const { router } = renderUnavailable();

    await screen.findByRole("heading", { name: "このグループは表示できません" });
    fireEvent.click(within(screen.getByRole("navigation", { name: "グループのナビゲーション" })).getByRole("link", { name: "自分" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/personal/account"));
    expect(await screen.findByRole("heading", { name: "自分の設定" })).toBeTruthy();
  });

  it("opens the switch screen even when the current group cannot be opened", async () => {
    const { router } = renderUnavailable();

    fireEvent.click(await screen.findByRole("link", { name: "グループを切り替える" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/missing/switch"));
    expect(await screen.findByRole("heading", { name: "グループの切り替え" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /いつもの4人/u })).toBeTruthy();
  });
});

describe("group navigation entries", () => {
  it("opens the switch screen from the group name on home", async () => {
    const { router } = renderConcertApp("/groups/band", navigationApi());

    fireEvent.click(await screen.findByRole("link", { name: "グループを切り替える（現在: いつもの4人）" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band/switch"));
    expect(await screen.findByRole("heading", { name: "グループの切り替え" })).toBeTruthy();
  });

  it("does not show the members entry on the personal group home", async () => {
    renderConcertApp("/groups/personal", navigationApi({
      group: async () => asGroup(personal),
      members: async () => [member()],
    }));

    expect(await screen.findByRole("heading", { name: "自分だけ" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /メンバーと招待/u })).toBeNull();
    expect(screen.queryByRole("link", { name: "仲間を招待する" })).toBeNull();
  });

  it("opens group settings from members and hides that entry for a personal group", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);
      const groupMatch = /^\/api\/groups\/(band|personal)$/u.exec(url.pathname);
      if (groupMatch !== null && request.method === "GET") return Response.json(asGroup(groupMatch[1] === "band" ? band : personal));
      if (/^\/api\/groups\/(band|personal)\/members$/u.test(url.pathname) && request.method === "GET") return Response.json([member()]);
      if (/^\/api\/groups\/(band|personal)\/held-reminders$/u.test(url.pathname) && request.method === "GET") return Response.json([]);
      return Response.json({ code: "not_found" }, { status: 404 });
    }));
    const { router } = renderConcertApp("/groups/band/members", navigationApi());

    fireEvent.click(await screen.findByRole("link", { name: "グループの設定" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band/settings"));
    expect(await screen.findByRole("heading", { name: "グループの設定" })).toBeTruthy();

    cleanup();
    renderConcertApp("/groups/personal/members", navigationApi({
      group: async () => asGroup(personal),
    }));
    expect(await screen.findByRole("heading", { name: "メンバーと招待" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "グループの設定" })).toBeNull();
    expect(screen.queryByRole("button", { name: /の管理/u })).toBeNull();
  });
});
