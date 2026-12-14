// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { concertDetail, concertDraft, concertListItem, renderConcertApp } from "./concert-test-utils";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("W03 concert list", () => {
  it("shows upcoming and past concerts and only the drafts returned for the member", async () => {
    const view = renderConcertApp("/groups/band/concerts", {
      concerts: async (_group, when) => when === "upcoming" ? [concertListItem({ title: "Next Live" })] : [concertListItem({ id: "past", title: "Past Live" })],
      concertDrafts: async () => [concertDraft()],
      concert: async () => concertDetail({ title: "Next Live" }),
      venues: async () => [], artists: async () => [],
    });
    expect((await screen.findByRole("heading", { name: "公演一覧" }))).toBeTruthy();
    expect(screen.getByRole("link", { name: /Past Live/u })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Draft Live/u })).toBeTruthy();
    expect(screen.getByRole("link", { name: "公演を追加する" })).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: /Next Live/u }));
    await screen.findByLabelText("公演の券");
    expect(view.router.state.location.pathname).toBe(`/groups/band/concerts/${concertListItem().id}`);
  });

  it("shows only whether a concert changed and keeps the link to open it", async () => {
    const view = renderConcertApp("/groups/band/concerts", {
      concerts: async (_group, when) => when === "upcoming"
        ? [concertListItem({ title: "Changed Live", changed: ["venue"] })]
        : [concertListItem({ id: "past", title: "Past Live", changed: null })],
      concertDrafts: async () => [],
      concert: async () => concertDetail({ title: "Changed Live" }),
      venues: async () => [], artists: async () => [],
    });
    const changedLink = await screen.findByRole("link", { name: /Changed Live/u });
    expect(within(changedLink).getByText("変更あり")).toBeTruthy();
    expect(within(changedLink).queryByText("日付")).toBeNull();
    expect(within(changedLink).queryByText("時刻")).toBeNull();
    expect(within(changedLink).queryByText("会場")).toBeNull();
    const pastLink = screen.getByRole("link", { name: /Past Live/u });
    expect(within(pastLink).queryByText("変更あり")).toBeNull();
    fireEvent.click(changedLink);
    await screen.findByLabelText("公演の券");
    expect(view.router.state.location.pathname).toBe(`/groups/band/concerts/${concertListItem().id}`);
  });
});
