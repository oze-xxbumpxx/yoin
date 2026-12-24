import { expect, test } from "@playwright/test";
import {
  captureMobilePrScreen,
  createConcert,
  createTicketApplication,
  createUserSession,
} from "../../support/first-slice/flows.ts";
import type { UserSession } from "../../support/first-slice/flows.ts";
import { e2eDay, japanDateTimeInput } from "../../support/first-slice/dates.ts";
import { createTestPushDevice } from "../../support/first-slice/push.ts";
import {
  cleanupFirstSliceMember,
  cleanupFirstSliceOwner,
  seedFirstSliceMember,
  seedFirstSliceOwner,
} from "../../support/first-slice/seeded-owner.ts";
import type {
  SeededMember,
  SeededOwner,
} from "../../support/first-slice/seeded-owner.ts";
import { executeD1, sqlText, voidServerInfo } from "../../support/first-slice/void-runtime.ts";
import { savePrVideo } from "../../support/pr-media.ts";

const ownerUserAgent =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";
const memberUserAgent =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";
const ownerDisplayName = "E2E分配オーナー";
const memberDisplayName = "E2E分配メンバー";
const guestName = "E2Eゲスト";
const concertTitle = "E2E分配ライブ";

let owner: UserSession | null = null;
let member: UserSession | null = null;
let seededOwner: SeededOwner | null = null;
let seededMember: SeededMember | null = null;

test.beforeAll(async ({ browser }) => {
  owner = await createUserSession(
    browser,
    ownerUserAgent,
    await createTestPushDevice("ticket-distribution-owner"),
  );
  member = await createUserSession(
    browser,
    memberUserAgent,
    await createTestPushDevice("ticket-distribution-member"),
  );
  seededOwner = await seedFirstSliceOwner(owner.context, {
    displayName: ownerDisplayName,
    groupName: "E2E分配グループ",
  });
  seededMember = await seedFirstSliceMember(member.context, {
    displayName: memberDisplayName,
    groupId: seededOwner.groupId,
  });
});

test.afterAll(async () => {
  const currentOwner = owner;
  const currentMember = member;
  const currentSeededOwner = seededOwner;
  const currentSeededMember = seededMember;
  owner = null;
  member = null;
  seededOwner = null;
  seededMember = null;
  try {
    if (currentSeededMember !== null)
      cleanupFirstSliceMember(currentSeededMember);
    if (currentSeededOwner !== null) cleanupFirstSliceOwner(currentSeededOwner);
  } finally {
    if (currentOwner !== null) {
      await currentOwner.context.close();
      await savePrVideo(currentOwner.page, "ticket-distribution-owner");
    }
    if (currentMember !== null) {
      await currentMember.context.close();
      await savePrVideo(currentMember.page, "ticket-distribution-member");
    }
  }
});

test("TX-01: AがBとゲストへ分配し、Bの公演の画面に「あなたに1枚」を出す", async () => {
  if (owner === null || member === null || seededOwner === null || seededMember === null)
    throw new Error("seeded ticket distribution users are missing");
  const { origin } = voidServerInfo();

  await owner.page.goto(`${origin}/groups/${seededOwner.groupId}`);
  const concertUrl = await createConcert(owner.page, seededOwner.groupId, concertTitle);
  const applicationUrl = await createTicketApplication(owner.page, concertUrl, {
    saleName: "E2E分配FC先行",
    quantity: "2",
    pickupMethod: "smart",
    resultAnnouncedAt: japanDateTimeInput(e2eDay),
    paymentDeadline: japanDateTimeInput(7 * e2eDay),
    pickupStartsAt: japanDateTimeInput(8 * e2eDay),
    seatOrEntryNumber: "E2E-A1",
  });

  await owner.page.getByRole("button", { name: "当選にする" }).click();
  const entry = owner.page.getByRole("button", { name: /分配先を記録/u });
  await expect(entry).toBeVisible();
  await entry.click();
  const sheet = owner.page.getByRole("dialog", { name: "スマチケの分配" });
  await expect(sheet).toBeVisible();

  await sheet.getByRole("button", { name: "1枚目の渡し先を選ぶ" }).click();
  await sheet.getByRole("radio", { name: memberDisplayName }).click();
  await sheet.getByRole("button", { name: "2枚目の渡し先を選ぶ" }).click();
  await sheet.getByLabel("yoinを使っていない人の名前").fill(guestName);
  await captureMobilePrScreen(owner.page, "ticket-distribution-sheet");
  await sheet.getByRole("button", { name: "保存する" }).click();

  await expect(sheet).toBeHidden();
  await expect(owner.page.getByText(`2枚・${memberDisplayName}、${guestName}`)).toBeVisible();

  const rows = executeD1(
    "DB",
    `SELECT d.seq, d.user_id, d.guest_name FROM ticket_distributions d
    JOIN ticket_ticket_applications a ON a.id = d.ticket_application_id
    WHERE a.applicant_user_id = ${sqlText(seededOwner.userId)} ORDER BY d.seq;`,
  );
  expect(rows[0]?.results).toEqual([
    { seq: 1, user_id: seededMember.userId, guest_name: null },
    { seq: 2, user_id: null, guest_name: guestName },
  ]);

  await entry.click();
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("button", { name: "1枚目の渡し先を選ぶ" }).getByText(memberDisplayName)).toBeVisible();
  await expect(sheet.getByRole("button", { name: "2枚目の渡し先を選ぶ" }).getByText(guestName)).toBeVisible();

  await sheet.getByRole("button", { name: "1枚目の渡し先を選ぶ" }).click();
  await sheet.getByRole("radio", { name: `自分（${ownerDisplayName}）` }).click();
  const firstRow = sheet.getByRole("button", { name: "1枚目の渡し先を選ぶ" });
  await expect(firstRow.getByText("自分")).toBeVisible();
  const closeConfirm = owner.page.getByRole("alertdialog", { name: "入力を捨てて閉じますか" });

  await owner.page.keyboard.press("Escape");
  await expect(closeConfirm).toBeVisible();
  await owner.page.keyboard.press("Escape");
  await expect(closeConfirm).toHaveCount(0);
  await owner.page.keyboard.press("Escape");
  await expect(sheet).toBeVisible();
  await expect(firstRow.getByText("自分")).toBeVisible();
  await owner.page.evaluate(() => new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(null)));
  }));
  const confirmCovered = await owner.page.evaluate(() => {
    const confirm = document.querySelector('dialog[aria-labelledby="ticket-distribution-close-title"]');
    if (!(confirm instanceof HTMLDialogElement) || !confirm.open) return false;
    const rect = confirm.getBoundingClientRect();
    return document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)?.closest("dialog") !== confirm;
  });
  expect(confirmCovered).toBe(false);
  if ((await closeConfirm.count()) > 0) {
    await closeConfirm.getByRole("button", { name: "シートに残る" }).click();
    await expect(closeConfirm).toHaveCount(0);
  }
  await captureMobilePrScreen(owner.page, "ticket-distribution-escape-input-kept");

  await sheet.getByRole("heading", { name: "スマチケの分配" }).click();
  await owner.page.keyboard.press("Escape");
  await expect(closeConfirm).toBeVisible();
  await captureMobilePrScreen(owner.page, "ticket-distribution-close-confirm");
  await closeConfirm.getByRole("button", { name: "シートに残る" }).click();
  await expect(closeConfirm).toHaveCount(0);
  await expect(firstRow.getByText("自分")).toBeVisible();

  await sheet.getByRole("button", { name: "閉じる" }).click();
  await expect(closeConfirm).toBeVisible();
  await closeConfirm.getByRole("button", { name: "捨てて閉じる" }).click();
  await expect(sheet).toBeHidden();

  await entry.click();
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("button", { name: "1枚目の渡し先を選ぶ" }).getByText(memberDisplayName)).toBeVisible();
  await expect(sheet.getByRole("button", { name: "2枚目の渡し先を選ぶ" }).getByText(guestName)).toBeVisible();
  await owner.page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(closeConfirm).toHaveCount(0);

  await member.page.goto(concertUrl);
  await expect(member.page.getByRole("heading", { name: concertTitle })).toBeVisible();
  const applicationRow = member.page.getByRole("link", { name: /E2E分配FC先行/u });
  await expect(applicationRow.getByText("あなたに1枚")).toBeVisible();
  await applicationRow.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await captureMobilePrScreen(member.page, "concert-my-ticket");

  expect(applicationUrl).toMatch(/\/ticket-applications\/[0-9a-f-]+$/u);
});
