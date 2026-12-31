// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RegistrationError } from "../../src/app/registration";
import type { Member, TicketApplication } from "../../src/app/registration";
import { concertDetail, renderConcertApp } from "./concert-test-utils";

const selfId = "user";
const memberBId = "user-b";
const memberCId = "user-c";

function member(overrides: Partial<Member> = {}): Member {
  return {
    userId: selfId,
    displayName: "User",
    joinedAt: "2027-01-01T00:00:00+09:00",
    isOwner: true,
    ...overrides,
  };
}

const members = [
  member(),
  member({ userId: memberBId, displayName: "Ben", isOwner: false }),
  member({ userId: memberCId, displayName: "Coco", isOwner: false }),
];

function ticketApplication(overrides: Partial<TicketApplication> = {}): TicketApplication {
  return {
    id: "application-1",
    concertId: "concert",
    applicantUserId: selfId,
    saleName: "FC先行",
    quantity: 3,
    pickupMethod: "smart",
    status: "won",
    displayStatus: "won",
    pickupAvailable: false,
    resultAnnouncedAt: null,
    paymentDeadline: null,
    pickupStartsAt: null,
    seatOrEntryNumber: null,
    concertTitle: "Spring Live",
    concertDate: "2027-01-10",
    applicantDisplayName: "User",
    createdAt: "2027-01-01T10:00:00.000+09:00",
    updatedAt: "2027-01-01T10:00:00.000+09:00",
    ...overrides,
  };
}

function distribution(seq: number, overrides: Partial<NonNullable<TicketApplication["distributions"]>[number]> = {}) {
  return { seq, userId: null, displayName: null, guestName: null, distributedAt: null, ...overrides };
}

function apiOverrides(application: TicketApplication, overrides: Record<string, unknown> = {}) {
  return {
    ticketApplication: vi.fn(async () => application),
    concert: async () => concertDetail(),
    pushSubscriptions: async () => [],
    members: vi.fn(async () => members),
    saveTicketDistributions: vi.fn(async () => application),
    ...overrides,
  };
}

function renderTicketDetail(application: TicketApplication, overrides: Record<string, unknown> = {}) {
  return renderConcertApp(`/groups/band/ticket-applications/${application.id}`, apiOverrides(application, overrides));
}

async function openSheet() {
  fireEvent.click(await screen.findByRole("button", { name: /分配先を記録/u }));
  return await screen.findByRole("dialog", { name: "スマチケの分配" });
}

async function clickSave(dialog: HTMLElement) {
  const saveButton = within(dialog).getByRole("button", { name: "保存" }) as HTMLButtonElement;
  await waitFor(() => expect(saveButton.disabled).toBe(false));
  fireEvent.click(saveButton);
}

async function openRecipientPicker(dialog: HTMLElement, seq: number) {
  const rowButton = within(dialog).getByRole("button", { name: `${seq}枚目の渡し先を選ぶ` }) as HTMLButtonElement;
  await waitFor(() => expect(rowButton.disabled).toBe(false));
  fireEvent.click(rowButton);
  return await within(dialog).findByRole("radiogroup", { name: `${seq}枚目の渡し先` });
}

function distributedControl(dialog: HTMLElement, seq: number) {
  return within(dialog).getByRole("button", { name: `${seq}枚目の「渡した」` });
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function forceCloseDialog(dialog: HTMLElement) {
  dialog.removeAttribute("open");
  act(() => { dialog.dispatchEvent(new Event("close")); });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ticket detail text", () => {
  it("names the applicant instead of asking a non-applicant to advance the status", async () => {
    renderTicketDetail(ticketApplication({
      applicantUserId: "other-user",
      applicantDisplayName: "Aya",
      status: "applied",
      displayStatus: "applied",
      resultAnnouncedAt: "2099-01-01T10:00:00.000+09:00",
    }));
    expect(await screen.findByText("Ayaさんが記録します。")).toBeTruthy();
    expect(screen.queryByText(/ここで記録してください/u)).toBeNull();
  });

  it("does not promise a notification for dates that are already over", async () => {
    renderTicketDetail(ticketApplication({ status: "picked_up", displayStatus: "picked_up", reminders: [] }));
    expect(await screen.findByRole("heading", { name: "日程と通知" })).toBeTruthy();
    expect(screen.queryByText("期限を入れると通知します。")).toBeNull();
    expect(screen.getAllByText("未入力").length).toBeGreaterThanOrEqual(3);
  });
});

describe("TW ticket distribution sheet", () => {
  it.each([
    ["won", "won"],
    ["paid", "paid"],
    ["won", "expired"],
    ["picked_up", "picked_up"],
  ] as const)("shows the entry for a smart ticket in status %s/%s (TW-01)", async (status, displayStatus) => {
    renderTicketDetail(ticketApplication({ status, displayStatus }));
    expect(await screen.findByRole("button", { name: /分配先を記録/u })).toBeTruthy();
  });

  it.each([
    ["applied", "applied", "smart"],
    ["lost", "lost", "smart"],
    ["won", "won", "convenience"],
  ] as const)("hides the entry for status %s and pickup %s (TW-02)", async (status, displayStatus, pickupMethod) => {
    renderTicketDetail(ticketApplication({ status, displayStatus, pickupMethod }));
    expect(await screen.findByRole("heading", { name: "チケット申込" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /分配先を記録/u })).toBeNull();
  });

  it("shows the count and recipient names in the entry supplement (TW-03)", async () => {
    renderTicketDetail(ticketApplication({
      distributions: [
        distribution(1, { userId: memberBId, displayName: "Ben" }),
        distribution(2, { guestName: "母" }),
      ],
    }));
    const entry = await screen.findByRole("button", { name: /分配先を記録/u });
    expect(entry.textContent).toContain("3枚・Ben、母");
  });

  it("opens the sheet with one row per ticket and the saved recipients (TW-04)", async () => {
    renderTicketDetail(ticketApplication({
      distributions: [
        distribution(1, { userId: selfId, displayName: "User", distributedAt: "2027-01-02T10:00:00.000+09:00" }),
        distribution(2, { userId: memberBId, displayName: "Ben" }),
        distribution(3, { guestName: "母" }),
      ],
    }));
    const dialog = await openSheet();
    expect(within(dialog).getByRole("button", { name: "1枚目の渡し先を選ぶ" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "2枚目の渡し先を選ぶ" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "3枚目の渡し先を選ぶ" })).toBeTruthy();
    expect(dialog.textContent).toContain("自分");
    expect(dialog.textContent).toContain("Ben");
    expect(dialog.textContent).toContain("母");
    expect(within(dialog).getByRole("button", { name: "閉じる" }).className).toContain("size-11");
    expect(distributedControl(dialog, 1).getAttribute("aria-pressed")).toBe("true");
    expect(distributedControl(dialog, 2).getAttribute("aria-pressed")).toBe("false");
  });

  it("lets a non-applicant read the sheet without editable inputs (TW-05)", async () => {
    renderTicketDetail(ticketApplication({
      applicantUserId: "other-user",
      applicantDisplayName: "Aya",
      distributions: [distribution(1, { userId: memberBId, displayName: "Ben" })],
    }));
    const dialog = await openSheet();
    expect(dialog.textContent).toContain("Ben");
    expect(within(dialog).queryByRole("button", { name: "保存" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: /渡し先を選ぶ/u })).toBeNull();
    expect(within(dialog).queryByLabelText("yoinを使っていない人の名前")).toBeNull();
  });

  it("keeps a member and a guest name mutually exclusive on the same seq (TW-06)", async () => {
    renderTicketDetail(ticketApplication());
    const dialog = await openSheet();
    await openRecipientPicker(dialog, 1);
    const ben = within(dialog).getByRole("radio", { name: "Ben" });
    fireEvent.click(ben);
    expect(ben.getAttribute("aria-checked")).toBe("true");
    const guestInput = within(dialog).getByLabelText("yoinを使っていない人の名前") as HTMLInputElement;
    fireEvent.change(guestInput, { target: { value: "母" } });
    expect(guestInput.value).toBe("母");
    expect(ben.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(ben);
    expect(ben.getAttribute("aria-checked")).toBe("true");
    expect(guestInput.value).toBe("");
  });

  it("clears the recipient, guest name, and distributed mark (TW-07)", async () => {
    renderTicketDetail(ticketApplication({
      quantity: 1,
      distributions: [distribution(1, { userId: memberBId, displayName: "Ben", distributedAt: "2027-01-02T10:00:00.000+09:00" })],
    }));
    const dialog = await openSheet();
    await openRecipientPicker(dialog, 1);
    fireEvent.click(within(dialog).getByRole("button", { name: "空に戻す" }));
    expect(dialog.textContent).toContain("渡し先を選ぶ");
    expect(distributedControl(dialog, 1).getAttribute("aria-pressed")).toBe("false");
  });

  it("saves every seq in one PUT and prevents a double send (TW-08)", async () => {
    const application = ticketApplication({ quantity: 2 });
    const request = deferred<TicketApplication>();
    const saveTicketDistributions = vi.fn(() => request.promise);
    renderTicketDetail(application, { saveTicketDistributions });
    const dialog = await openSheet();
    await openRecipientPicker(dialog, 1);
    fireEvent.click(within(dialog).getByRole("radio", { name: "Ben" }));
    fireEvent.click(distributedControl(dialog, 2));
    const saveButton = within(dialog).getByRole("button", { name: "保存" });
    fireEvent.click(saveButton);
    fireEvent.click(saveButton);
    expect(saveTicketDistributions).toHaveBeenCalledTimes(1);
    expect(saveTicketDistributions).toHaveBeenCalledWith("band", application.id, {
      updatedAt: application.updatedAt,
      items: [
        { seq: 1, userId: memberBId, guestName: null, distributed: false },
        { seq: 2, userId: null, guestName: null, distributed: true },
      ],
    });
    request.resolve(application);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "スマチケの分配" })).toBeNull());
    expect(screen.queryByRole("alertdialog", { name: "入力を捨てて閉じますか" })).toBeNull();
  });

  it("closes the sheet after saving and reloads the entry supplement (TW-09)", async () => {
    const initial = ticketApplication({ quantity: 2 });
    const updated = ticketApplication({
      quantity: 2,
      updatedAt: "2027-01-01T11:00:00.000+09:00",
      distributions: [distribution(1, { userId: memberBId, displayName: "Ben" }), distribution(2, { guestName: "母" })],
    });
    const read = vi.fn(async () => initial);
    renderTicketDetail(initial, { ticketApplication: read });
    const dialog = await openSheet();
    read.mockResolvedValue(updated);
    await clickSave(dialog);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "スマチケの分配" })).toBeNull());
    expect(await screen.findByText("2枚・Ben、母")).toBeTruthy();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("reloads and reopens the sheet after stale_version without exposing the exception message (TW-10)", async () => {
    const initial = ticketApplication();
    const updated = ticketApplication({ updatedAt: "2027-01-01T11:00:00.000+09:00" });
    const read = vi.fn(async () => initial);
    const saveTicketDistributions = vi.fn()
      .mockRejectedValueOnce(new RegistrationError(409, "stale_version"))
      .mockResolvedValue(updated);
    renderTicketDetail(initial, { ticketApplication: read, saveTicketDistributions });
    const dialog = await openSheet();
    await openRecipientPicker(dialog, 1);
    fireEvent.click(await within(dialog).findByRole("radio", { name: "Ben" }));
    read.mockResolvedValue(updated);
    await clickSave(dialog);
    await waitFor(() => {
      const reopened = screen.getByRole("dialog", { name: "スマチケの分配" });
      expect(within(reopened).getByText("申込が変わっていました。最新の内容を読み直しました。")).toBeTruthy();
    });
    expect(screen.queryByRole("alertdialog", { name: "入力を捨てて閉じますか" })).toBeNull();
    expect(screen.queryByText("stale_version")).toBeNull();
    expect(read).toHaveBeenCalledTimes(2);
    const reopened = screen.getByRole("dialog", { name: "スマチケの分配" });
    const saveButton = within(reopened).getByRole("button", { name: "保存" }) as HTMLButtonElement;
    await waitFor(() => expect(saveButton.disabled).toBe(false));
    fireEvent.click(saveButton);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "スマチケの分配" })).toBeNull());
    expect(screen.queryByText("申込が変わっていました。最新の内容を読み直しました。")).toBeNull();
  });

  it("keeps the sheet open and editable after an input invalid_input (TW-11)", async () => {
    const saveTicketDistributions = vi.fn(async () => {
      throw new RegistrationError(422, "invalid_input", [{ path: "items.0.guestName", code: "too_long" }]);
    });
    renderTicketDetail(ticketApplication(), { saveTicketDistributions });
    const dialog = await openSheet();
    await clickSave(dialog);
    expect(await within(dialog).findByText("入力内容を確かめてください。直してからもう一度保存できます。")).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "スマチケの分配" })).toBeTruthy();
    await waitFor(() => expect((within(dialog).getByRole("button", { name: "保存" }) as HTMLButtonElement).disabled).toBe(false));
  });

  it("reports a missing member and reloads the member list (TW-11)", async () => {
    const membersApi = vi.fn(async () => members);
    const saveTicketDistributions = vi.fn(async () => {
      throw new RegistrationError(404, "not_found");
    });
    renderTicketDetail(ticketApplication(), { members: membersApi, saveTicketDistributions });
    const dialog = await openSheet();
    await clickSave(dialog);
    expect(await within(dialog).findByText("選んだメンバーが見つかりません。")).toBeTruthy();
    await waitFor(() => expect(membersApi).toHaveBeenCalledTimes(2));
    await waitFor(() => expect((within(dialog).getByRole("button", { name: "保存" }) as HTMLButtonElement).disabled).toBe(false));
  });

  it("asks before saving when reducing the quantity removes distributions (TW-12)", async () => {
    const initial = ticketApplication({
      distributions: [
        distribution(1, { userId: memberBId, displayName: "Ben" }),
        distribution(2, { guestName: "母" }),
        distribution(3, { userId: memberCId, displayName: "Coco" }),
      ],
    });
    const updateTicketApplication = vi.fn(async (_groupId: string, _applicationId: string, _input: unknown) => initial);
    renderConcertApp(`/groups/band/ticket-applications/${initial.id}?edit=1`, apiOverrides(initial, { updateTicketApplication }));
    expect(await screen.findByRole("heading", { name: "申込を編集" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("枚数"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    const confirmation = await screen.findByRole("alertdialog");
    expect(confirmation.textContent).toContain("記録した分配1件が消えます");
    expect(updateTicketApplication).not.toHaveBeenCalled();
    fireEvent.click(within(confirmation).getByRole("button", { name: "やめる" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(updateTicketApplication).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    const secondConfirmation = await screen.findByRole("alertdialog");
    fireEvent.click(within(secondConfirmation).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(updateTicketApplication).toHaveBeenCalledTimes(1));
    expect(updateTicketApplication.mock.calls[0]?.[2]).toMatchObject({ quantity: 2, pickupMethod: "smart", updatedAt: initial.updatedAt });
  });

  it("asks before saving when switching to convenience pickup removes all distributions (TW-12)", async () => {
    const initial = ticketApplication({
      distributions: [
        distribution(1, { userId: memberBId, displayName: "Ben" }),
        distribution(2, { guestName: "母" }),
        distribution(3, { userId: memberCId, displayName: "Coco" }),
      ],
    });
    const updateTicketApplication = vi.fn(async (_groupId: string, _applicationId: string, _input: unknown) => initial);
    renderConcertApp(`/groups/band/ticket-applications/${initial.id}?edit=1`, apiOverrides(initial, { updateTicketApplication }));
    expect(await screen.findByRole("heading", { name: "申込を編集" })).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "コンビニ発券" }));
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    const confirmation = await screen.findByRole("alertdialog");
    expect(confirmation.textContent).toContain("記録した分配3件が消えます");
    fireEvent.click(within(confirmation).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(updateTicketApplication).toHaveBeenCalledTimes(1));
    expect(updateTicketApplication.mock.calls[0]?.[2]).toMatchObject({ quantity: 3, pickupMethod: "convenience" });
  });

  it("shows a generic member-list failure, disables saving, and reloads on reopen (TW-13)", async () => {
    const membersApi = vi.fn(async () => {
      throw new RegistrationError(500, "internal");
    });
    renderTicketDetail(ticketApplication(), { members: membersApi });
    const dialog = await openSheet();
    expect(await within(dialog).findByText("メンバー一覧を読み込めませんでした。閉じて開き直すと読み直します。")).toBeTruthy();
    expect((within(dialog).getByRole("button", { name: "保存" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "閉じる" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "スマチケの分配" })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: /分配先を記録/u }));
    await screen.findByRole("dialog", { name: "スマチケの分配" });
    await waitFor(() => expect(membersApi).toHaveBeenCalledTimes(2));
  });

  it("reloads the application when status or pickupMethod is invalid (TW-14)", async () => {
    const initial = ticketApplication();
    const updated = ticketApplication({ status: "applied", displayStatus: "applied", updatedAt: "2027-01-01T11:00:00.000+09:00" });
    const read = vi.fn(async () => initial);
    const saveTicketDistributions = vi.fn(async () => {
      throw new RegistrationError(422, "invalid_input", [{ path: "status", code: "invalid_state" }]);
    });
    renderTicketDetail(initial, { ticketApplication: read, saveTicketDistributions });
    const dialog = await openSheet();
    const control = distributedControl(dialog, 1);
    await waitFor(() => expect((control as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(control);
    read.mockResolvedValue(updated);
    await clickSave(dialog);
    await waitFor(() => expect(screen.queryByRole("button", { name: /分配先を記録/u })).toBeNull());
    expect(screen.getByText("申込の状態か受取方法が変わっています。最新の内容を読み直しました。")).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "スマチケの分配" })).toBeNull();
    expect(screen.queryByRole("alertdialog", { name: "入力を捨てて閉じますか" })).toBeNull();
  });

  it("toggles the distributed mark off again and saves false (TW-18)", async () => {
    const application = ticketApplication({
      quantity: 1,
      distributions: [distribution(1, { userId: memberBId, displayName: "Ben" })],
    });
    const saveTicketDistributions = vi.fn(async (_groupId: string, _applicationId: string, _input: unknown) => application);
    renderTicketDetail(application, { saveTicketDistributions });
    const dialog = await openSheet();
    const control = distributedControl(dialog, 1);
    fireEvent.click(control);
    expect(control.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(control);
    expect(control.getAttribute("aria-pressed")).toBe("false");
    await clickSave(dialog);
    await waitFor(() => expect(saveTicketDistributions).toHaveBeenCalledTimes(1));
    expect(saveTicketDistributions.mock.calls[0]?.[2]).toMatchObject({
      items: [{ seq: 1, userId: memberBId, guestName: null, distributed: false }],
    });
  });

  it("asks before closing changed inputs and can stay or discard them", async () => {
    renderTicketDetail(ticketApplication({
      quantity: 1,
      distributions: [distribution(1, { userId: memberBId, displayName: "Ben", distributedAt: "2027-01-02T10:00:00.000+09:00" })],
    }));
    const dialog = await openSheet();
    await openRecipientPicker(dialog, 1);
    const coco = await within(dialog).findByRole("radio", { name: "Coco" });
    fireEvent.click(coco);

    fireEvent.click(within(dialog).getByRole("button", { name: "閉じる" }));
    const confirmation = await screen.findByRole("alertdialog", { name: "入力を捨てて閉じますか" });
    expect(confirmation.textContent).toContain("保存していない渡し先や「渡した」の入力は残りません");
    expect(document.activeElement).toBe(within(confirmation).getByRole("button", { name: "シートに残る" }));

    fireEvent.click(within(confirmation).getByRole("button", { name: "シートに残る" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: "入力を捨てて閉じますか" })).toBeNull());
    expect(screen.getByRole("dialog", { name: "スマチケの分配" })).toBeTruthy();
    expect(coco.getAttribute("aria-checked")).toBe("true");

    fireEvent.click(within(dialog).getByRole("button", { name: "閉じる" }));
    const secondConfirmation = await screen.findByRole("alertdialog", { name: "入力を捨てて閉じますか" });
    fireEvent.click(within(secondConfirmation).getByRole("button", { name: "捨てて閉じる" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "スマチケの分配" })).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: /分配先を記録/u }));
    const reopened = await screen.findByRole("dialog", { name: "スマチケの分配" });
    const firstRow = within(reopened).getByRole("button", { name: "1枚目の渡し先を選ぶ" });
    expect(firstRow.textContent).toContain("Ben");
    expect(firstRow.textContent).not.toContain("Coco");
    expect(distributedControl(reopened, 1).getAttribute("aria-pressed")).toBe("true");
  });

  it("closes without asking when nothing changed or a change was put back", async () => {
    renderTicketDetail(ticketApplication({ quantity: 1 }));
    let dialog = await openSheet();
    fireEvent.click(within(dialog).getByRole("button", { name: "閉じる" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "スマチケの分配" })).toBeNull());
    expect(screen.queryByRole("alertdialog", { name: "入力を捨てて閉じますか" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /分配先を記録/u }));
    dialog = await screen.findByRole("dialog", { name: "スマチケの分配" });
    const control = distributedControl(dialog, 1) as HTMLButtonElement;
    await waitFor(() => expect(control.disabled).toBe(false));
    fireEvent.click(control);
    expect(control.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(control);
    expect(control.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(within(dialog).getByRole("button", { name: "閉じる" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "スマチケの分配" })).toBeNull());
    expect(screen.queryByRole("alertdialog", { name: "入力を捨てて閉じますか" })).toBeNull();
  });

  it("closes without asking for a non-applicant reading the sheet", async () => {
    renderTicketDetail(ticketApplication({
      applicantUserId: "other-user",
      applicantDisplayName: "Aya",
      distributions: [distribution(1, { userId: memberBId, displayName: "Ben" })],
    }));
    const dialog = await openSheet();
    fireEvent.click(within(dialog).getByRole("button", { name: "閉じる" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "スマチケの分配" })).toBeNull());
    expect(screen.queryByRole("alertdialog", { name: "入力を捨てて閉じますか" })).toBeNull();
  });

  it("does not close or ask while saving is in flight", async () => {
    const application = ticketApplication({ quantity: 1 });
    const request = deferred<TicketApplication>();
    const saveTicketDistributions = vi.fn(() => request.promise);
    renderTicketDetail(application, { saveTicketDistributions });
    const dialog = await openSheet();
    const control = distributedControl(dialog, 1) as HTMLButtonElement;
    await waitFor(() => expect(control.disabled).toBe(false));
    fireEvent.click(control);

    await clickSave(dialog);
    const closeButton = within(dialog).getByRole("button", { name: "閉じる" }) as HTMLButtonElement;
    expect(closeButton.disabled).toBe(true);
    fireEvent.click(closeButton);
    act(() => { dialog.dispatchEvent(new Event("cancel", { bubbles: true, cancelable: true })); });
    expect(screen.getByRole("dialog", { name: "スマチケの分配" })).toBeTruthy();
    expect(screen.queryByRole("alertdialog", { name: "入力を捨てて閉じますか" })).toBeNull();

    request.resolve(application);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "スマチケの分配" })).toBeNull());
    expect(screen.queryByRole("alertdialog", { name: "入力を捨てて閉じますか" })).toBeNull();
  });

  it("reopens and keeps changed inputs when the browser force-closes the sheet", async () => {
    renderTicketDetail(ticketApplication({ quantity: 1 }));
    const dialog = await openSheet();
    const control = distributedControl(dialog, 1) as HTMLButtonElement;
    await waitFor(() => expect(control.disabled).toBe(false));
    fireEvent.click(control);
    expect(control.getAttribute("aria-pressed")).toBe("true");

    forceCloseDialog(dialog);
    expect(screen.getByRole("dialog", { name: "スマチケの分配" })).toBeTruthy();
    expect(control.getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(within(dialog).getByRole("button", { name: "閉じる" }));
    expect(await screen.findByRole("alertdialog", { name: "入力を捨てて閉じますか" })).toBeTruthy();
  });

  it("closes cleanly when the browser force-closes an unchanged sheet", async () => {
    renderTicketDetail(ticketApplication({ quantity: 1 }));
    const dialog = await openSheet();

    forceCloseDialog(dialog);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "スマチケの分配" })).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: /分配先を記録/u }));
    expect(await screen.findByRole("dialog", { name: "スマチケの分配" })).toBeTruthy();
  });

  it("does not open the close confirmation for an uncancelable cancel before a browser close", async () => {
    renderTicketDetail(ticketApplication({ quantity: 1 }));
    const dialog = await openSheet();
    const control = distributedControl(dialog, 1) as HTMLButtonElement;
    await waitFor(() => expect(control.disabled).toBe(false));
    fireEvent.click(control);
    expect(control.getAttribute("aria-pressed")).toBe("true");

    act(() => { dialog.dispatchEvent(new Event("cancel", { bubbles: true, cancelable: false })); });
    expect(screen.queryByRole("alertdialog", { name: "入力を捨てて閉じますか" })).toBeNull();
    forceCloseDialog(dialog);
    expect(screen.getByRole("dialog", { name: "スマチケの分配" })).toBeTruthy();
    expect(control.getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("alertdialog", { name: "入力を捨てて閉じますか" })).toBeNull();

    fireEvent.click(within(dialog).getByRole("button", { name: "閉じる" }));
    expect(await screen.findByRole("alertdialog", { name: "入力を捨てて閉じますか" })).toBeTruthy();
  });

  it("reopens and keeps inputs when the browser force-closes the sheet while saving", async () => {
    const application = ticketApplication({ quantity: 1 });
    const request = deferred<TicketApplication>();
    const saveTicketDistributions = vi.fn(() => request.promise);
    renderTicketDetail(application, { saveTicketDistributions });
    const dialog = await openSheet();
    const control = distributedControl(dialog, 1) as HTMLButtonElement;
    await waitFor(() => expect(control.disabled).toBe(false));
    fireEvent.click(control);
    await clickSave(dialog);

    act(() => { dialog.dispatchEvent(new Event("cancel", { bubbles: true, cancelable: false })); });
    forceCloseDialog(dialog);
    expect(screen.getByRole("dialog", { name: "スマチケの分配" })).toBeTruthy();
    expect(control.getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("alertdialog", { name: "入力を捨てて閉じますか" })).toBeNull();
    expect((within(dialog).getByRole("button", { name: "閉じる" }) as HTMLButtonElement).disabled).toBe(true);

    request.resolve(application);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "スマチケの分配" })).toBeNull());
  });

  it("keeps confirmation state aligned when the browser force-closes it", async () => {
    renderTicketDetail(ticketApplication({ quantity: 1 }));
    const dialog = await openSheet();
    const control = distributedControl(dialog, 1) as HTMLButtonElement;
    await waitFor(() => expect(control.disabled).toBe(false));
    fireEvent.click(control);

    fireEvent.click(within(dialog).getByRole("button", { name: "閉じる" }));
    const confirmation = await screen.findByRole("alertdialog", { name: "入力を捨てて閉じますか" });
    forceCloseDialog(confirmation);
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: "入力を捨てて閉じますか" })).toBeNull());
    expect(screen.getByRole("dialog", { name: "スマチケの分配" })).toBeTruthy();
    expect(control.getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(within(dialog).getByRole("button", { name: "閉じる" }));
    expect(await screen.findByRole("alertdialog", { name: "入力を捨てて閉じますか" })).toBeTruthy();
  });

  it("keeps changed inputs and dialog state aligned when cancel is repeated", async () => {
    renderTicketDetail(ticketApplication({ quantity: 1 }));
    const dialog = await openSheet();
    const control = distributedControl(dialog, 1) as HTMLButtonElement;
    await waitFor(() => expect(control.disabled).toBe(false));
    fireEvent.click(control);
    expect(control.getAttribute("aria-pressed")).toBe("true");

    act(() => { dialog.dispatchEvent(new Event("cancel", { bubbles: true, cancelable: true })); });
    const firstConfirmation = await screen.findByRole("alertdialog", { name: "入力を捨てて閉じますか" });
    act(() => { firstConfirmation.dispatchEvent(new Event("cancel", { bubbles: true, cancelable: true })); });
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: "入力を捨てて閉じますか" })).toBeNull());
    expect(screen.getByRole("dialog", { name: "スマチケの分配" })).toBeTruthy();
    expect(control.getAttribute("aria-pressed")).toBe("true");

    act(() => { dialog.dispatchEvent(new Event("cancel", { bubbles: true, cancelable: true })); });
    const secondConfirmation = await screen.findByRole("alertdialog", { name: "入力を捨てて閉じますか" });
    act(() => { secondConfirmation.dispatchEvent(new Event("cancel", { bubbles: true, cancelable: true })); });
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: "入力を捨てて閉じますか" })).toBeNull());
    expect(screen.getByRole("dialog", { name: "スマチケの分配" })).toBeTruthy();
    expect(control.getAttribute("aria-pressed")).toBe("true");
  });

  it("opens with focus on close and restores focus to the opener", async () => {
    renderTicketDetail(ticketApplication({ quantity: 1 }));
    const opener = await screen.findByRole("button", { name: /分配先を記録/u });
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole("dialog", { name: "スマチケの分配" });
    expect(dialog.getAttribute("aria-labelledby")).toBe("ticket-distribution-sheet-title");
    expect(document.getElementById("ticket-distribution-sheet-title")?.textContent).toBe("スマチケの分配");
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "閉じる" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "閉じる" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "スマチケの分配" })).toBeNull());
    expect(document.activeElement).toBe(opener);
  });

  it("toggles the recipient picker and labels the current user as 自分", async () => {
    renderTicketDetail(ticketApplication({ quantity: 1, saleName: null }));
    const dialog = await openSheet();
    expect(dialog.textContent).toContain("受付名なし 1枚");
    const rowButton = within(dialog).getByRole("button", { name: "1枚目の渡し先を選ぶ" });
    await waitFor(() => expect((rowButton as HTMLButtonElement).disabled).toBe(false));
    expect(rowButton.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(rowButton);
    expect(rowButton.getAttribute("aria-expanded")).toBe("true");
    expect(within(dialog).getByRole("radio", { name: "自分（User）" })).toBeTruthy();
    fireEvent.click(rowButton);
    expect(rowButton.getAttribute("aria-expanded")).toBe("false");
    expect(within(dialog).queryByRole("radiogroup", { name: "1枚目の渡し先" })).toBeNull();
  });

  it("trims a guest name and sends a blank guest name as null", async () => {
    const application = ticketApplication({ quantity: 2 });
    const saveTicketDistributions = vi.fn(async (_groupId: string, _applicationId: string, _input: unknown) => application);
    renderTicketDetail(application, { saveTicketDistributions });
    const dialog = await openSheet();
    await openRecipientPicker(dialog, 1);
    fireEvent.change(within(dialog).getByLabelText("yoinを使っていない人の名前"), { target: { value: "  母  " } });
    await openRecipientPicker(dialog, 2);
    fireEvent.change(within(dialog).getByLabelText("yoinを使っていない人の名前"), { target: { value: "   " } });
    await clickSave(dialog);
    await waitFor(() => expect(saveTicketDistributions).toHaveBeenCalledTimes(1));
    expect(saveTicketDistributions.mock.calls[0]?.[2]).toMatchObject({
      items: [
        { seq: 1, userId: null, guestName: "母", distributed: false },
        { seq: 2, userId: null, guestName: null, distributed: false },
      ],
    });
  });

  it("shows the member-list loading text and keeps save disabled until members arrive", async () => {
    const request = deferred<Member[]>();
    renderTicketDetail(ticketApplication({ quantity: 1 }), { members: vi.fn(() => request.promise) });
    const dialog = await openSheet();
    expect(within(dialog).getByText("メンバー一覧を読み込んでいます。")).toBeTruthy();
    expect((within(dialog).getByRole("button", { name: "保存" }) as HTMLButtonElement).disabled).toBe(true);
    request.resolve(members);
    await waitFor(() => expect((within(dialog).getByRole("button", { name: "保存" }) as HTMLButtonElement).disabled).toBe(false));
    expect(within(dialog).queryByText("メンバー一覧を読み込んでいます。")).toBeNull();
  });

  it("keeps the sheet open after a generic save failure and reloads when pickupMethod is invalid", async () => {
    const initial = ticketApplication({ quantity: 1 });
    const updated = ticketApplication({
      quantity: 1,
      pickupMethod: "convenience",
      updatedAt: "2027-01-01T11:00:00.000+09:00",
    });
    const read = vi.fn(async () => initial);
    const saveTicketDistributions = vi.fn()
      .mockRejectedValueOnce(new RegistrationError(500, "internal"))
      .mockRejectedValueOnce(new RegistrationError(422, "invalid_input", [{ path: "pickupMethod", code: "invalid_state" }]));
    renderTicketDetail(initial, { ticketApplication: read, saveTicketDistributions });
    const dialog = await openSheet();
    await clickSave(dialog);
    expect(await within(dialog).findByText("処理できませんでした。時間をおいて、もう一度お試しください。")).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "スマチケの分配" })).toBeTruthy();
    expect(screen.queryByText("internal")).toBeNull();
    read.mockResolvedValue(updated);
    await clickSave(dialog);
    await waitFor(() => expect(screen.queryByRole("button", { name: /分配先を記録/u })).toBeNull());
    expect(screen.getByText("申込の状態か受取方法が変わっています。最新の内容を読み直しました。")).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "スマチケの分配" })).toBeNull();
  });
});

describe("申込の削除", () => {
  it("確かめの前には消さず、「やめる」で戻り、「削除する」で1回だけ消す", async () => {
    const deleteTicketApplication = vi.fn(async () => null);
    renderTicketDetail(ticketApplication(), { deleteTicketApplication });

    fireEvent.click(await screen.findByRole("button", { name: "申込を削除" }));
    expect(deleteTicketApplication).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "やめる" }));
    fireEvent.click(screen.getByRole("button", { name: "申込を削除" }));
    fireEvent.click(screen.getByRole("button", { name: "削除する" }));

    await waitFor(() => expect(deleteTicketApplication).toHaveBeenCalledTimes(1));
    expect(deleteTicketApplication).toHaveBeenCalledWith("band", "application-1");
  });
});
