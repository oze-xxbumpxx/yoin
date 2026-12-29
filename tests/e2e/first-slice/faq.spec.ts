import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import { japanDateInput } from "../../support/first-slice/dates.ts";
import { captureMobilePrScreen, createUserSession } from "../../support/first-slice/flows.ts";
import type { UserSession } from "../../support/first-slice/flows.ts";
import { createTestPushDevice } from "../../support/first-slice/push.ts";
import { cleanupFirstSliceMember, cleanupFirstSliceOwner, seedFirstSliceMember, seedFirstSliceOwner } from "../../support/first-slice/seeded-owner.ts";
import type { SeededMember, SeededOwner } from "../../support/first-slice/seeded-owner.ts";
import { voidServerInfo } from "../../support/first-slice/void-runtime.ts";
import { savePrVideo } from "../../support/pr-media.ts";

const ownerUserAgent = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";
const ownerName = "E2E質問オーナー";
const memberName = "E2E質問メンバー";
const groupName = `E2E質問グループ ${japanDateInput(0)}`;

async function expectLastQuestionClearOfTabs(page: Page): Promise<void> {
  const originalViewport = page.viewportSize();
  try {
    for (const width of [390, 375]) {
      await page.setViewportSize({ width, height: 844 });
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const question = page.getByText("完全に消えますか。", { exact: true });
      await expect(question).toBeVisible();
      const questionBox = await question.boundingBox();
      const navigationBox = await page.getByRole("navigation", { name: "グループのナビゲーション" }).boundingBox();
      if (questionBox === null || navigationBox === null) throw new Error("last faq question or bottom navigation is missing");
      expect(questionBox.y + questionBox.height).toBeLessThanOrEqual(navigationBox.y);
    }
  } finally {
    if (originalViewport !== null) await page.setViewportSize(originalViewport);
  }
}

test("FQ-01: 自分と抜ける確かめからよくある質問を開いて戻る", async ({ browser }) => {
  let owner: UserSession | null = null;
  let memberContext: BrowserContext | null = null;
  let seededOwner: SeededOwner | null = null;
  let seededMember: SeededMember | null = null;
  try {
    owner = await createUserSession(browser, ownerUserAgent, await createTestPushDevice("faq-owner"));
    seededOwner = await seedFirstSliceOwner(owner.context, { displayName: ownerName, groupName });
    memberContext = await browser.newContext();
    seededMember = await seedFirstSliceMember(memberContext, { displayName: memberName, groupId: seededOwner.groupId });

    const page = owner.page;
    const groupId = seededOwner.groupId;
    const { origin } = voidServerInfo();
    await page.goto(`${origin}/groups/${groupId}/account`);
    await expect(page.getByRole("heading", { name: "自分の設定" })).toBeVisible();
    await expect(page.getByRole("link", { name: "使い方" })).toBeVisible();
    await captureMobilePrScreen(page, "faq-account-entry");

    await page.getByRole("link", { name: "よくある質問" }).click();
    await expect(page).toHaveURL(new RegExp(`/groups/${groupId}/faq$`, "u"));
    await expect(page.getByRole("heading", { name: "よくある質問" })).toBeVisible();
    await expect(page.getByText("どの操作も元には戻せません。実行する前の画面で、消えるものと残るものを件数つきで確かめられます。")).toBeVisible();
    await expect(page.locator("details")).toHaveCount(21);
    for (const operation of ["グループを抜ける・外す", "グループを解散する", "退会する"]) {
      await expect(page.getByRole("heading", { name: operation })).toBeVisible();
    }
    await expectLastQuestionClearOfTabs(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    await captureMobilePrScreen(page, "faq-page");

    await page.getByText("グループを抜けるには、どうしますか。", { exact: true }).click();
    await expect(page.getByText("ホームの上にある「メンバー」の丸い印から「メンバーと招待」を開き、「グループの設定」の「グループを抜ける」を押します。")).toBeVisible();
    await captureMobilePrScreen(page, "faq-answer-open");

    await page.getByRole("button", { name: "戻る" }).click();
    await expect(page).toHaveURL(new RegExp(`/groups/${groupId}/account$`, "u"));
    await expect(page.getByRole("heading", { name: "自分の設定" })).toBeVisible();

    await page.goto(`${origin}/groups/${groupId}/settings`);
    await expect(page.getByRole("heading", { name: "グループの設定" })).toBeVisible();
    await page.getByRole("button", { name: "グループを抜ける" }).click();
    await expect(page.getByRole("heading", { name: "グループを抜ける" })).toBeVisible();
    await expect(page.getByRole("radio", { name: new RegExp(memberName, "u") })).toBeChecked();
    await captureMobilePrScreen(page, "faq-leave-confirm");

    await page.getByRole("button", { name: "よくある質問を見る" }).click();
    await expect(page.getByRole("heading", { name: "よくある質問" })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/groups/${groupId}/settings$`, "u"));
    await captureMobilePrScreen(page, "faq-over-leave-confirm");

    await page.getByRole("button", { name: "戻る" }).click();
    await expect(page.getByRole("heading", { name: "グループを抜ける" })).toBeVisible();
    await expect(page.getByRole("radio", { name: new RegExp(memberName, "u") })).toBeChecked();
  } finally {
    try {
      try {
        if (seededMember !== null) cleanupFirstSliceMember(seededMember);
      } finally {
        if (seededOwner !== null) cleanupFirstSliceOwner(seededOwner);
      }
    } finally {
      if (memberContext !== null) await memberContext.close();
      if (owner !== null) {
        await owner.context.close();
        await savePrVideo(owner.page, "faq-owner");
      }
    }
  }
});
