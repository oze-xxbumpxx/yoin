// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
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
});
