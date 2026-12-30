import { expect, test } from "@playwright/test";
import type { Browser, Page } from "@playwright/test";
import { captureMobilePrScreen, createUserSession } from "../../support/first-slice/flows.ts";
import type { UserSession } from "../../support/first-slice/flows.ts";
import { createTestPushDevice } from "../../support/first-slice/push.ts";
import { cleanupFirstSliceMember, cleanupFirstSliceOwner, seedFirstSliceMember, seedFirstSliceOwner } from "../../support/first-slice/seeded-owner.ts";
import type { SeededMember, SeededOwner } from "../../support/first-slice/seeded-owner.ts";
import { voidServerInfo } from "../../support/first-slice/void-runtime.ts";
import { savePrVideo } from "../../support/pr-media.ts";

const desktopUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";
const mobileUserAgent = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";

type OwnerResources = { session: UserSession; seeded: SeededOwner };
type MemberResources = { session: UserSession; seeded: SeededMember };

async function closeResources(resources: OwnerResources | MemberResources | null, label: string): Promise<void> {
  if (resources === null) return;
  await resources.session.context.close();
  await savePrVideo(resources.session.page, label);
}

async function expectLastGuideButtonClearOfTabs(page: Page): Promise<void> {
  const originalViewport = page.viewportSize();
  try {
    for (const width of [390, 375]) {
      await page.setViewportSize({ width, height: 844 });
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const button = page.getByRole("link", { name: "公演一覧を開く" }).last();
      await expect(button).toBeVisible();
      const buttonBox = await button.boundingBox();
      const navigationBox = await page.getByRole("navigation", { name: "グループのナビゲーション" }).boundingBox();
      if (buttonBox === null || navigationBox === null) throw new Error("guide button or bottom navigation is missing");
      expect(buttonBox.y + buttonBox.height).toBeLessThanOrEqual(navigationBox.y);
    }
  } finally {
    if (originalViewport !== null) await page.setViewportSize(originalViewport);
  }
}

test("UG-01: 参加した人が帯から使い方を開くと、戻ったホームでは帯が消えている", async ({ browser }) => {
  let owner: OwnerResources | null = null;
  let member: MemberResources | null = null;
  try {
    const ownerSession = await createUserSession(browser, desktopUserAgent, await createTestPushDevice("ug01-owner"));
    owner = { session: ownerSession, seeded: await seedFirstSliceOwner(ownerSession.context, { displayName: "しろ", groupName: "UG01使い方グループ" }) };
    const memberSession = await createUserSession(browser, mobileUserAgent, await createTestPushDevice("ug01-member"));
    member = { session: memberSession, seeded: await seedFirstSliceMember(memberSession.context, { displayName: "ゆう", groupId: owner.seeded.groupId }) };

    const { origin } = voidServerInfo();
    const page = member.session.page;
    await page.goto(`${origin}/groups/${owner.seeded.groupId}`);
    await expect(page.getByRole("heading", { name: "UG01使い方グループ" })).toBeVisible();
    const banner = page.getByRole("region", { name: "はじめての方へ" });
    await expect(banner).toBeVisible();
    await expect(banner.getByText("使い方をまとめました。")).toBeVisible();
    await captureMobilePrScreen(page, "guide-home-banner");

    await banner.getByRole("link", { name: /読む/u }).click();
    await expect(page).toHaveURL(new RegExp(`/groups/${owner.seeded.groupId}/guide$`, "u"));
    await expect(page.getByRole("heading", { name: "使い方", exact: true })).toBeVisible();
    for (const heading of ["通知を受け取る", "公演を追加する", "チケットの申込を追加する", "グッズを分担する", "終わったら記録を書く"]) {
      await expect(page.getByRole("heading", { name: heading })).toBeVisible();
    }
    const ticketDescription = page.getByText("結果発表と受取開始の時刻、入金期限の前日と3時間前に通知します。");
    await expect(ticketDescription).toBeVisible();
    await captureMobilePrScreen(page, "guide-page");
    await ticketDescription.evaluate((element) => element.scrollIntoView({ block: "center" }));
    await captureMobilePrScreen(page, "guide-ticket-section");
    await expectLastGuideButtonClearOfTabs(page);

    await page.getByRole("button", { name: "戻る" }).click();
    await expect(page).toHaveURL(new RegExp(`/groups/${owner.seeded.groupId}$`, "u"));
    await expect(page.getByRole("heading", { name: "UG01使い方グループ" })).toBeVisible();
    await expect(page.getByRole("region", { name: "はじめての方へ" })).toHaveCount(0);
    await captureMobilePrScreen(page, "guide-home-after-read");
  } finally {
    try {
      try {
        if (member !== null) cleanupFirstSliceMember(member.seeded);
      } finally {
        if (owner !== null) cleanupFirstSliceOwner(owner.seeded);
      }
    } finally {
      await closeResources(member, "ug01-member");
      await closeResources(owner, "ug01-owner");
    }
  }
});
