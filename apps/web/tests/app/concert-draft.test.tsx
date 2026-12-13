// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RegistrationError } from "../../src/app/registration";
import type { ConcertDraft, ConcertDraftPayload } from "../../src/app/registration";
import { concertDraft, renderConcertApp } from "./concert-test-utils";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("W03 concert draft", () => {
  function twoConcertDraft() {
    const first = concertDraft().concerts[0];
    if (first === undefined) throw new Error("test draft requires one concert");
    return concertDraft({ concerts: [first, { ...first, title: "Second Draft" }] });
  }

  it.each<[string, ConcertDraft]>([
    ["multiple concerts", twoConcertDraft()],
    ["a tour", concertDraft({ tour: { name: "Draft Tour", merchSalesInfo: null, officialUrl: null } })],
  ])("does not save or confirm a draft with %s in the single-concert editor", async (_label, draft) => {
    const updateConcertDraft = vi.fn(async () => concertDraft());
    const confirmConcertDraft = vi.fn(async () => ({ concertIds: [] }));
    const deleteConcertDraft = vi.fn(async () => null);
    renderConcertApp(`/groups/band/concert-drafts/${draft.id}`, {
      venues: async () => [], artists: async () => [], concerts: async () => [],
      concertDrafts: async () => [draft], updateConcertDraft, confirmConcertDraft, deleteConcertDraft,
    });

    expect(await screen.findByText("この下書きはツアーか複数の公演を含むため、この画面では直せません。消すことはできます。")).toBeTruthy();
    expect(screen.queryByLabelText("公演名")).toBeNull();
    expect(screen.queryByRole("button", { name: "下書きを保存" })).toBeNull();
    expect(screen.queryByRole("button", { name: "公演を確定する" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "下書きを消す" }));
    await waitFor(() => expect(deleteConcertDraft).toHaveBeenCalledWith("band", draft.id));
    expect(updateConcertDraft).not.toHaveBeenCalled();
    expect(confirmConcertDraft).not.toHaveBeenCalled();
  });

  it("loads a single-concert draft for editing", async () => {
    const draft = concertDraft();
    renderConcertApp(`/groups/band/concert-drafts/${draft.id}`, {
      venues: async () => [], artists: async () => [], concertDrafts: async () => [draft],
    });

    expect(((await screen.findByLabelText("公演名")) as HTMLInputElement).value).toBe("Draft Live");
    expect(screen.getByRole("button", { name: "下書きを保存" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "公演を確定する" })).toBeTruthy();
  });

  it("creates a draft and confirms it with UUIDv7 ids", async () => {
    const createConcertDraft = vi.fn(async () => concertDraft());
    const confirmConcertDraft = vi.fn(async () => ({ concertIds: ["00000000-0000-7000-8000-000000000103"] }));
    const router = renderConcertApp("/groups/band/concert-drafts/new", {
      venues: async () => [], artists: async () => [], createConcertDraft, confirmConcertDraft,
    }).router;
    fireEvent.change(await screen.findByLabelText("公演名"), { target: { value: "New Live" } });
    fireEvent.change(screen.getByLabelText("公演日"), { target: { value: "2027-01-10" } });
    fireEvent.change(screen.getByLabelText("会場の選択"), { target: { value: "new" } });
    fireEvent.change(screen.getByLabelText("会場名"), { target: { value: "New Hall" } });
    fireEvent.click(screen.getByRole("button", { name: "追加" }));
    fireEvent.change(screen.getByLabelText("入力方法"), { target: { value: "new" } });
    fireEvent.change(screen.getByLabelText("アーティスト名"), { target: { value: "New Act" } });
    fireEvent.click(screen.getByRole("button", { name: "公演を確定する" }));
    await waitFor(() => expect(confirmConcertDraft).toHaveBeenCalledTimes(1));
    expect(createConcertDraft).toHaveBeenCalledTimes(1);
    const [, createInput] = createConcertDraft.mock.calls[0] as unknown as [string, ConcertDraftPayload & { id: string }];
    expect(createInput).toMatchObject({
      tour: null,
      concerts: [{
        title: "New Live", date: "2027-01-10",
        venue: { name: "New Hall", nearestStation: null, memo: null }, artists: [{ name: "New Act" }],
      }],
    });
    expect(createInput.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
    const confirmInput = (confirmConcertDraft.mock.calls[0] as unknown as [string, string, { tourId: string; concertIds: string[] }])[2];
    expect(confirmInput.tourId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
    expect(confirmInput.concertIds).toHaveLength(1);
    expect(confirmInput.concertIds[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
    await waitFor(() => expect(router.state.location.pathname).toBe("/groups/band/concerts/00000000-0000-7000-8000-000000000103"));
  });

  it("retries an uncertain confirmation without creating the draft again", async () => {
    const concertId = "00000000-0000-7000-8000-000000000104";
    const createConcertDraft = vi.fn(async () => concertDraft());
    const updateConcertDraft = vi.fn(async () => {
      throw new RegistrationError(404, "not_found");
    });
    const confirmConcertDraft = vi.fn()
      .mockRejectedValueOnce(new RegistrationError(0, "request_failed"))
      .mockResolvedValueOnce({ concertIds: [concertId] });
    const router = renderConcertApp("/groups/band/concert-drafts/new", {
      venues: async () => [], artists: async () => [], createConcertDraft, updateConcertDraft, confirmConcertDraft,
    }).router;
    fireEvent.change(await screen.findByLabelText("公演名"), { target: { value: "New Live" } });
    fireEvent.change(screen.getByLabelText("公演日"), { target: { value: "2027-01-10" } });
    fireEvent.change(screen.getByLabelText("会場の選択"), { target: { value: "new" } });
    fireEvent.change(screen.getByLabelText("会場名"), { target: { value: "New Hall" } });
    fireEvent.click(screen.getByRole("button", { name: "公演を確定する" }));
    await waitFor(() => expect(confirmConcertDraft).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "公演を確定する" }));
    await waitFor(() => expect(confirmConcertDraft).toHaveBeenCalledTimes(2));
    expect(createConcertDraft).toHaveBeenCalledTimes(1);
    expect(updateConcertDraft).toHaveBeenCalledTimes(1);
    const firstInput = (confirmConcertDraft.mock.calls[0] as unknown as [string, string, { tourId: string; concertIds: string[] }])[2];
    const secondInput = (confirmConcertDraft.mock.calls[1] as unknown as [string, string, { tourId: string; concertIds: string[] }])[2];
    expect(secondInput.concertIds).toEqual(firstInput.concertIds);
    expect(secondInput.tourId).toBe(firstInput.tourId);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/groups/band/concerts/${concertId}`));
  });

  it("shows the missing fields returned when confirmation is invalid", async () => {
    const confirmConcertDraft = vi.fn(async () => {
      throw new RegistrationError(422, "invalid_input", [{ path: "title", code: "required" }, { path: "venue", code: "required" }]);
    });
    renderConcertApp("/groups/band/concert-drafts/new", {
      venues: async () => [], artists: async () => [],
      createConcertDraft: async () => concertDraft(), confirmConcertDraft,
    });
    fireEvent.click(await screen.findByRole("button", { name: "公演を確定する" }));
    expect((await screen.findByRole("alert")).textContent).toContain("公演名、会場");
  });
});
