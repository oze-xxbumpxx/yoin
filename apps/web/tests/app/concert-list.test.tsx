// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { concertDetail, concertDraft, concertListItem, renderConcertApp } from "./concert-test-utils";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("W03 concert list", () => {
  it("shows upcoming concerts in the selected segment, past concerts after switching, drafts, and artwork thumbnails", async () => {
    const view = renderConcertApp("/groups/band/concerts", {
      concerts: async (_group, when) => when === "upcoming" ? [concertListItem({ title: "Next Live" })] : [concertListItem({ id: "past", title: "Past Live" })],
      concertDrafts: async () => [concertDraft()],
      concert: async () => concertDetail({ title: "Next Live" }),
      venues: async () => [], artists: async () => [],
    });
    expect((await screen.findByRole("heading", { name: "公演" }))).toBeTruthy();
    expect(screen.getByRole("radio", { name: "これから" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("link", { name: /Next Live/u })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Past Live/u })).toBeNull();
    expect(screen.getByRole("link", { name: /Draft Live/u })).toBeTruthy();
    expect(screen.getByRole("link", { name: "公演を追加" })).toBeTruthy();
    const nextLink = screen.getByRole("link", { name: /Next Live/u });
    expect(nextLink.querySelector("[data-artwork=orbit][data-shape=thumbnail]")).not.toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: "過去" }));
    expect(screen.queryByRole("link", { name: /Next Live/u })).toBeNull();
    expect(screen.getByRole("link", { name: /Past Live/u })).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "これから" }));
    fireEvent.click(screen.getByRole("link", { name: /Next Live/u }));
    await screen.findByLabelText("公演の概要");
    expect(view.router.state.location.pathname).toBe(`/groups/band/concerts/${concertListItem().id}`);
  });

  it("groups concerts by year and shows only whether a concert changed", async () => {
    const view = renderConcertApp("/groups/band/concerts", {
      concerts: async (_group, when) => when === "upcoming"
        ? [
          concertListItem({ title: "Changed Live", changed: ["venue"] }),
          concertListItem({ id: "next-year", title: "Next Year Live", date: "2028-02-01", changed: null }),
        ]
        : [],
      concertDrafts: async () => [],
      concert: async () => concertDetail({ title: "Changed Live" }),
      venues: async () => [], artists: async () => [],
    });
    expect((await screen.findByRole("heading", { name: "2027年" }))).toBeTruthy();
    expect(screen.getByRole("heading", { name: "2028年" })).toBeTruthy();
    const changedLink = screen.getByRole("link", { name: /Changed Live/u });
    expect(within(changedLink).getByText("変更あり")).toBeTruthy();
    expect(within(changedLink).queryByText("日付")).toBeNull();
    expect(within(changedLink).queryByText("時刻")).toBeNull();
    expect(within(changedLink).queryByText("会場")).toBeNull();
    fireEvent.click(changedLink);
    await screen.findByLabelText("公演の概要");
    expect(view.router.state.location.pathname).toBe(`/groups/band/concerts/${concertListItem().id}`);
  });
});
