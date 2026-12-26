// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRegistrationApi } from "../../src/app/registration";
import type { ErasurePreview, MyGroup } from "../../src/app/registration";
import { clearLastGroup, readLastGroup, writeLastGroup } from "../../src/app/group-storage";
import { concertAccount, renderConcertApp } from "./concert-test-utils";

const origin = window.location.origin;

function preview(): ErasurePreview {
  return {
    lost: {
      attendances: 1,
      companions: 2,
      ticketApplications: 3,
      ticketDistributions: 4,
      merchRequests: 5,
      merchDrafts: 6,
      merchBuyerAssignments: 7,
      catalogDrafts: 8,
      changeNotices: 9,
      concerts: 10,
      merchItems: 11,
      members: 12,
      reminders: 13,
      pushSubscriptions: 14,
    },
    kept: { attendances: 15 },
    activeTickets: [{ concertName: "Spring Live", date: "2027-01-10", quantity: 2, recipientDisplayName: "Member" }],
  };
}

function groupEntry(id: string, overrides: Partial<MyGroup> = {}): MyGroup {
  return {
    id,
    name: `Group ${id}`,
    kind: "shared",
    status: "active",
    isOwner: false,
    joinedAt: "2026-01-01T00:00:00+09:00",
    memberCount: 2,
    ...overrides,
  };
}

function renderWelcome(
  groups: MyGroup[],
  userId = "user",
  path = "/",
  apiOverrides: Partial<ReturnType<typeof createRegistrationApi>> = {},
) {
  const account = {
    ...concertAccount,
    user: { ...concertAccount.user, userId },
  };
  return renderConcertApp(path, {
    readAccount: async () => account,
    groups: async () => groups,
    group: async (id) => ({ id, name: `Group ${id}`, kind: "shared", status: "active", isOwner: false }),
    members: async () => [],
    concerts: async () => [],
    ticketApplications: async () => [],
    myAttendances: async () => [],
    pushSubscriptions: async () => [],
    ...apiOverrides,
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("GW-01 group management API client", () => {
  it("uses the planned URLs, methods, and bodies", async () => {
    const group = { id: "group id", name: "Renamed", kind: "shared", status: "active", isOwner: true };
    const removal = { ...preview(), nextOwnerCandidates: [{ userId: "next owner", displayName: "Next Owner" }] };
    const withdrawal = {
      ...preview(),
      ownerGroups: [{ groupId: "group id", groupName: "Renamed", nextOwnerDisplayName: "Next Owner" }],
    };
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(group))
      .mockResolvedValueOnce(Response.json(removal))
      .mockResolvedValueOnce(Response.json({ accepted: true }, { status: 202 }))
      .mockResolvedValueOnce(Response.json({ accepted: true }, { status: 202 }))
      .mockResolvedValueOnce(Response.json(preview()))
      .mockResolvedValueOnce(Response.json({ accepted: true }, { status: 202 }))
      .mockResolvedValueOnce(Response.json(withdrawal))
      .mockResolvedValueOnce(Response.json({ accepted: true }, { status: 202 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const api = createRegistrationApi(origin, fetcher);

    await expect(api.renameGroup("group id", { name: "Renamed" })).resolves.toEqual(group);
    await expect(api.removalPreview("group id", "member id")).resolves.toEqual(removal);
    await expect(api.removeMember("group id", "member id")).resolves.toEqual({ accepted: true });
    await expect(api.removeMember("group id", "owner id", { nextOwnerUserId: "next owner" })).resolves.toEqual({ accepted: true });
    await expect(api.disbandPreview("group id")).resolves.toEqual(preview());
    await expect(api.disbandGroup("group id", { name: "Renamed" })).resolves.toEqual({ accepted: true });
    await expect(api.withdrawalPreview()).resolves.toEqual(withdrawal);
    await expect(api.withdraw()).resolves.toEqual({ accepted: true });
    await expect(api.deleteSnapshotAttendance("attendance id")).resolves.toBeNull();

    const requests = fetcher.mock.calls.map(([request]) => request as Request);
    expect(requests.map(({ url, method }) => [url, method])).toEqual([
      [origin + "/api/groups/group%20id", "PATCH"],
      [origin + "/api/groups/group%20id/members/member%20id/removal-preview", "GET"],
      [origin + "/api/groups/group%20id/members/member%20id", "DELETE"],
      [origin + "/api/groups/group%20id/members/owner%20id", "DELETE"],
      [origin + "/api/groups/group%20id/disband-preview", "GET"],
      [origin + "/api/groups/group%20id", "DELETE"],
      [origin + "/api/me/withdrawal-preview", "GET"],
      [origin + "/api/me", "DELETE"],
      [origin + "/api/me/attendances/attendance%20id", "DELETE"],
    ]);
    expect(await requests[0].json()).toEqual({ name: "Renamed" });
    expect(requests[1].body).toBeNull();
    expect(requests[2].body).toBeNull();
    expect(await requests[3].json()).toEqual({ nextOwnerUserId: "next owner" });
    expect(requests[4].body).toBeNull();
    expect(await requests[5].json()).toEqual({ name: "Renamed" });
    expect(requests[6].body).toBeNull();
    expect(requests[7].body).toBeNull();
    expect(requests[8].body).toBeNull();
  });
});

describe("GW-02〜GW-04 last group storage", () => {
  it("stores only the group ID under the user-scoped key", () => {
    writeLastGroup("user-u", "group-g");

    const stored = window.localStorage.getItem("yoin:last-group:user-u");
    expect(stored).toBe(JSON.stringify("group-g"));
    expect(JSON.parse(stored ?? "null")).toBe("group-g");
    expect(stored).not.toContain("Group group-g");
  });

  it("clears the stored group ID", () => {
    writeLastGroup("user-u", "group-g");
    clearLastGroup("user-u");

    expect(window.localStorage.getItem("yoin:last-group:user-u")).toBeNull();
    expect(readLastGroup("user-u")).toBeNull();
  });

  it("ignores malformed JSON and non-string JSON", () => {
    window.localStorage.setItem("yoin:last-group:user-u", "not-json");
    expect(readLastGroup("user-u")).toBeNull();
    window.localStorage.setItem("yoin:last-group:user-u", JSON.stringify({ groupId: "group-g" }));
    expect(readLastGroup("user-u")).toBeNull();
  });

  it("ignores storage exceptions", () => {
    const storage = {
      getItem: vi.fn(() => { throw new Error("read failed"); }),
      setItem: vi.fn(() => { throw new Error("write failed"); }),
      removeItem: vi.fn(() => { throw new Error("remove failed"); }),
    };

    expect(() => writeLastGroup("user-u", "group-g", storage)).not.toThrow();
    expect(readLastGroup("user-u", storage)).toBeNull();
    expect(() => clearLastGroup("user-u", storage)).not.toThrow();
  });
});

describe("GW-03〜GW-08 welcome group selection", () => {
  it("opens the remembered active group even when another shared group was joined earlier (GW-05)", async () => {
    writeLastGroup("user", "g2");
    const { router } = renderWelcome([
      groupEntry("g1", { joinedAt: "2025-01-01T00:00:00+09:00" }),
      groupEntry("g2", { joinedAt: "2026-01-01T00:00:00+09:00" }),
    ]);

    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/g2"));
    expect(readLastGroup("user")).toBe("g2");
  });

  it("remembers an invited group after joining and uses it on the next launch", async () => {
    writeLastGroup("user", "g1");
    const token = "a".repeat(64);
    const { router } = renderWelcome([
      groupEntry("g1", { joinedAt: "2025-01-01T00:00:00+09:00" }),
      groupEntry("g2", { joinedAt: "2026-01-01T00:00:00+09:00" }),
    ], "user", `/join?token=${token}`, {
      readInvite: async () => ({ groupName: "Group g2", usable: true, registered: true, member: false }),
      acceptInvite: async () => ({ groupId: "g2" }),
    });

    fireEvent.click(await screen.findByRole("button", { name: "参加する" }));
    await waitFor(() => expect(readLastGroup("user")).toBe("g2"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/g2"));
    await act(async () => { await router.navigate("/"); });
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/g2"));
  });

  it("remembers a group opened from an invite when already a member", async () => {
    writeLastGroup("user", "g1");
    const token = "b".repeat(64);
    const { router } = renderWelcome([
      groupEntry("g1", { joinedAt: "2025-01-01T00:00:00+09:00" }),
      groupEntry("g2", { joinedAt: "2026-01-01T00:00:00+09:00" }),
    ], "user", `/join?token=${token}`, {
      readInvite: async () => ({ groupName: "Group g2", usable: true, registered: true, member: true }),
      acceptInvite: async () => ({ groupId: "g2" }),
    });

    await waitFor(() => expect(readLastGroup("user")).toBe("g2"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/g2"));
    await act(async () => { await router.navigate("/"); });
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/g2"));
  });

  it("opens the remembered group after login when returnTo is absent", async () => {
    writeLastGroup("user", "g2");
    const { router } = renderWelcome([
      groupEntry("g1", { joinedAt: "2025-01-01T00:00:00+09:00" }),
      groupEntry("g2", { joinedAt: "2026-01-01T00:00:00+09:00" }),
    ], "user", "/login");

    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/g2"));
    expect(readLastGroup("user")).toBe("g2");
  });

  it("opens the earliest joined shared group after login when the remembered group is absent", async () => {
    writeLastGroup("user", "missing");
    const { router } = renderWelcome([
      groupEntry("newer", { joinedAt: "2026-02-01T00:00:00+09:00" }),
      groupEntry("older", { joinedAt: "2026-01-01T00:00:00+09:00" }),
      groupEntry("personal", { kind: "personal", joinedAt: "2025-01-01T00:00:00+09:00" }),
    ], "user", "/login");

    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/older"));
    expect(readLastGroup("user")).toBe("older");
  });

  it("keeps returnTo after login", async () => {
    writeLastGroup("user", "g2");
    const { router } = renderWelcome([
      groupEntry("g1", { joinedAt: "2025-01-01T00:00:00+09:00" }),
      groupEntry("g2", { joinedAt: "2026-01-01T00:00:00+09:00" }),
    ], "user", `/login?returnTo=${encodeURIComponent("/groups/g1")}`);

    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/g1"));
    expect(readLastGroup("user")).toBe("g2");
  });

  it("falls back to the earliest joined active shared group when the remembered group is absent (GW-06)", async () => {
    writeLastGroup("user", "missing");
    const { router } = renderWelcome([
      groupEntry("newer", { joinedAt: "2026-02-01T00:00:00+09:00" }),
      groupEntry("older", { joinedAt: "2026-01-01T00:00:00+09:00" }),
      groupEntry("personal", { kind: "personal", joinedAt: "2025-01-01T00:00:00+09:00" }),
    ]);

    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/older"));
    expect(readLastGroup("user")).toBe("older");
  });

  it("falls back to the personal group when no active shared group belongs to the user (GW-06)", async () => {
    writeLastGroup("user", "missing");
    const { router } = renderWelcome([
      groupEntry("personal", { kind: "personal" }),
    ]);

    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/personal"));
    expect(readLastGroup("user")).toBe("personal");
  });

  it("does not use another user's remembered group on the same device (GW-07)", async () => {
    writeLastGroup("user-u", "g2");
    const getItem = vi.spyOn(Storage.prototype, "getItem");
    const { router } = renderWelcome([
      groupEntry("g1", { joinedAt: "2025-01-01T00:00:00+09:00" }),
      groupEntry("g2", { joinedAt: "2026-01-01T00:00:00+09:00" }),
    ], "user-v");

    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/g1"));
    expect(getItem).toHaveBeenCalledWith("yoin:last-group:user-v");
    expect(getItem).not.toHaveBeenCalledWith("yoin:last-group:user-u");
    expect(readLastGroup("user-u")).toBe("g2");
    expect(readLastGroup("user-v")).toBe("g1");
  });

  it("ignores groups whose status is not active (GW-08)", async () => {
    writeLastGroup("user", "closing");
    const { router } = renderWelcome([
      groupEntry("closing", { status: "disbanding", joinedAt: "2025-01-01T00:00:00+09:00" }),
      groupEntry("active", { joinedAt: "2026-01-01T00:00:00+09:00" }),
    ]);

    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/active"));
    expect(readLastGroup("user")).toBe("active");
  });

  it("continues to the selected group when storage cannot save it (GW-03)", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("write failed"); });
    const { router } = renderWelcome([groupEntry("shared")]);

    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/shared"));
    expect(readLastGroup("user")).toBeNull();
  });

  it("uses the fixed order when the stored JSON is malformed (GW-04)", async () => {
    window.localStorage.setItem("yoin:last-group:user", "not-json");
    const { router } = renderWelcome([
      groupEntry("personal", { kind: "personal", joinedAt: "2025-01-01T00:00:00+09:00" }),
      groupEntry("shared", { joinedAt: "2026-01-01T00:00:00+09:00" }),
    ]);

    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/shared"));
    expect(readLastGroup("user")).toBe("shared");
  });

  it("uses the fixed order when storage cannot be read (GW-04)", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("read failed"); });
    const { router } = renderWelcome([
      groupEntry("personal", { kind: "personal", joinedAt: "2025-01-01T00:00:00+09:00" }),
      groupEntry("shared", { joinedAt: "2026-01-01T00:00:00+09:00" }),
    ]);

    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/shared"));
  });
});
