import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { japanDateInput } from "../../support/first-slice/dates.ts";
import { createUserSession } from "../../support/first-slice/flows.ts";
import type { UserSession } from "../../support/first-slice/flows.ts";
import { createTestPushDevice } from "../../support/first-slice/push.ts";
import { capturePrScreen, savePrVideo } from "../../support/pr-media.ts";
import type { SeededOwner } from "../../support/first-slice/seeded-owner.ts";
import { cleanupFirstSliceOwner, seedFirstSliceOwner } from "../../support/first-slice/seeded-owner.ts";
import { voidServerInfo } from "../../support/first-slice/void-runtime.ts";

const ownerUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";
const touchUserAgent = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";
const timeOrderMessage = "開場は開演より前か同じ時刻にしてください。";

let owner: UserSession | null = null;
let seeded: SeededOwner | null = null;

test.beforeAll(async ({ browser }) => {
  owner = await createUserSession(browser, ownerUserAgent, await createTestPushDevice("concert-time-order-owner"));
  seeded = await seedFirstSliceOwner(owner.context, { displayName: "E2E時刻オーナー", groupName: `E2E時刻グループ ${japanDateInput(0)}` });
});

test.afterAll(async () => {
  const current = owner;
  const seededOwner = seeded;
  owner = null;
  seeded = null;
  if (seededOwner !== null) cleanupFirstSliceOwner(seededOwner);
  if (current !== null) {
    await current.context.close();
    await savePrVideo(current.page, "concert-time-order-owner");
  }
});

function requireOwner(): UserSession {
  if (owner === null) throw new Error("owner session is missing");
  return owner;
}

function requireSeeded(): SeededOwner {
  if (seeded === null) throw new Error("seeded owner is missing");
  return seeded;
}

async function fillConcertDraft(page: Page, title: string): Promise<void> {
  const row = page.getByRole("region", { name: "公演1", exact: true });
  await row.getByLabel("公演名").fill(title);
  await row.getByLabel("公演日").fill(japanDateInput(30));
  await row.getByLabel("開場").fill("18:30");
  await row.getByLabel("開演").fill("18:00");
  await row.getByLabel("公演の公式サイトのURL").fill("https://example.invalid/concert");
  await row.getByRole("combobox", { name: "会場" }).fill(`E2E時刻ホール ${title}`);
  if ((await row.getByLabel("最寄り駅").count()) === 0) {
    await row.getByRole("button", { name: "＋ 最寄り駅とメモを足す" }).click();
  }
  await row.getByLabel("最寄り駅").fill("E2E時刻駅");
  await row.getByRole("combobox", { name: "アーティスト名" }).fill("E2E時刻アーティスト");
}

async function captureTopOfScreen(page: Page, name: string): Promise<void> {
  await page.evaluate(() => window.scrollTo(0, 0));
  await capturePrScreen(page, name);
}

test("公演の追加と編集で、開場が開演より後のまま保存できない", async () => {
  const session = requireOwner();
  const page = session.page;
  const { origin } = voidServerInfo();
  const groupId = requireSeeded().groupId;
  const title = `E2E時刻公演 ${japanDateInput(30)}`;

  await page.goto(`${origin}/groups/${groupId}/concert-drafts/new`);
  await expect(page.getByRole("heading", { name: "公演を追加", level: 1 })).toBeVisible();
  await fillConcertDraft(page, title);
  const draftRow = page.getByRole("region", { name: "公演1", exact: true });
  const venueInput = draftRow.getByRole("combobox", { name: "会場" });
  await venueInput.click();
  await expect(draftRow.getByRole("option", { name: `＋ 「E2E時刻ホール ${title}」を新しく登録` })).toBeVisible();
  await capturePrScreen(page, "concert-draft-venue-detail");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "公演を確定する" }).click();
  await expect(draftRow.getByText(`公演1の${timeOrderMessage}`)).toBeVisible();
  await expect(draftRow.getByLabel("開場")).toHaveValue("18:30");
  await expect(draftRow.getByLabel("開演")).toHaveValue("18:00");
  await captureTopOfScreen(page, "concert-draft-time-order-error");

  await draftRow.getByLabel("開場").fill("17:30");
  await expect(draftRow.getByText(`公演1の${timeOrderMessage}`)).toHaveCount(0);
  await page.getByRole("button", { name: "公演を確定する" }).click();
  await expect(page).toHaveURL(new RegExp(`/groups/${groupId}/concerts/[0-9a-f-]+$`, "u"));
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await expect(page.getByText("E2E時刻アーティスト")).toBeVisible();
  const concertUrl = page.url();

  await page.goto(`${concertUrl}/edit`);
  await expect(page.getByRole("heading", { name: "公演の編集", level: 1 })).toBeVisible();
  await page.getByRole("combobox", { name: "会場" }).click();
  await expect(page.getByRole("option", { name: new RegExp(`E2E時刻ホール ${title}`, "u") })).toBeVisible();
  await capturePrScreen(page, "concert-edit-venue-suggestions");
  await page.keyboard.press("Escape");
  await page.getByLabel("開場").fill("19:00");
  await page.getByLabel("開演").fill("18:00");
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page.getByText(timeOrderMessage)).toBeVisible();
  await expect(page.getByLabel("開場")).toHaveValue("19:00");
  await expect(page.getByLabel("開演")).toHaveValue("18:00");
  await captureTopOfScreen(page, "concert-edit-time-order-error");

  await page.getByLabel("開場").fill("17:45");
  await expect(page.getByText(timeOrderMessage)).toHaveCount(0);
  const saved = page.waitForResponse((response) => response.url().includes(`/api/groups/${groupId}/concerts/`) && response.request().method() === "PATCH");
  await page.getByRole("button", { name: "保存" }).click();
  expect((await saved).status()).toBe(200);
  await expect(page.getByText(timeOrderMessage)).toHaveCount(0);

  await page.getByLabel("公演名").fill(`${title} 仮`);
  await page.getByRole("link", { name: "戻る" }).click();
  const leaveDialog = page.getByRole("alertdialog");
  await expect(leaveDialog).toBeVisible();
  await expect(page.getByText("この画面を離れると、保存していない変更は残りません。離れますか。")).toBeVisible();
  await captureTopOfScreen(page, "concert-edit-leave-confirm");
  await page.getByRole("button", { name: "この画面に残る" }).click();
  await expect(leaveDialog).toHaveCount(0);
});

test("タッチで打ったまま確定を押しても1回で進む", async ({ browser }) => {
  const touchOwner = await createUserSession(
    browser,
    touchUserAgent,
    await createTestPushDevice("concert-time-order-touch-owner"),
    { hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } },
  );
  let seededTouch: SeededOwner | null = null;
  try {
    seededTouch = await seedFirstSliceOwner(touchOwner.context, {
      displayName: "E2Eタッチオーナー",
      groupName: `E2Eタッチグループ ${japanDateInput(0)}`,
    });
    const page = touchOwner.page;
    const { origin } = voidServerInfo();
    const title = `E2Eタッチ公演 ${japanDateInput(30)}`;

    await page.goto(`${origin}/groups/${seededTouch.groupId}/concert-drafts/new`);
    await expect(page.getByRole("heading", { name: "公演を追加", level: 1 })).toBeVisible();
    const row = page.getByRole("region", { name: "公演1", exact: true });
    await row.getByLabel("公演名").fill(title);
    await row.getByLabel("公演日").fill(japanDateInput(30));
    await row.getByLabel("開場").fill("17:30");
    await row.getByLabel("開演").fill("18:00");
    await row.getByLabel("公演の公式サイトのURL").fill("https://example.invalid/concert");
    await row.getByRole("combobox", { name: "会場" }).fill(`E2Eタッチホール ${title}`);
    if ((await row.getByLabel("最寄り駅").count()) === 0) {
      await row.getByRole("button", { name: "＋ 最寄り駅とメモを足す" }).click();
    }
    await row.getByLabel("最寄り駅").fill("E2Eタッチ駅");
    await row.getByRole("combobox", { name: "アーティスト名" }).fill("E2Eタッチアーティスト");

    await page.getByRole("button", { name: "公演を確定する" }).tap();
    await expect(page).toHaveURL(new RegExp(`/groups/${seededTouch.groupId}/concerts/[0-9a-f-]+$`, "u"), { timeout: 15_000 });
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await expect(page.getByText("E2Eタッチアーティスト")).toBeVisible();
  } finally {
    if (seededTouch !== null) cleanupFirstSliceOwner(seededTouch);
    await touchOwner.context.close();
    await savePrVideo(touchOwner.page, "concert-time-order-touch-owner");
  }
});
