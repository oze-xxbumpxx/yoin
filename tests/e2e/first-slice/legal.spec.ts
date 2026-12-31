import { expect, test } from "@playwright/test";
import { japanDateInput } from "../../support/first-slice/dates.ts";
import { captureMobilePrScreen, createUserSession, issueInvite } from "../../support/first-slice/flows.ts";
import type { UserSession } from "../../support/first-slice/flows.ts";
import { createTestPushDevice } from "../../support/first-slice/push.ts";
import { cleanupFirstSliceOwner, seedFirstSliceOwner } from "../../support/first-slice/seeded-owner.ts";
import type { SeededOwner } from "../../support/first-slice/seeded-owner.ts";
import { voidServerInfo } from "../../support/first-slice/void-runtime.ts";
import { savePrVideo } from "../../support/pr-media.ts";

const userAgent = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";
const ownerName = "E2E法務オーナー";
const memberName = "E2E法務メンバー";
const groupName = `E2E法務グループ ${japanDateInput(0)}`;

test("LG-01: 法務文書をログインなしで読み、招待の入力を保ったまま往復する", async ({ browser }) => {
  let owner: UserSession | null = null;
  let member: UserSession | null = null;
  let seededOwner: SeededOwner | null = null;
  try {
    owner = await createUserSession(browser, userAgent, await createTestPushDevice("legal-owner"));
    seededOwner = await seedFirstSliceOwner(owner.context, { displayName: ownerName, groupName });
    member = await createUserSession(browser, userAgent, await createTestPushDevice("legal-member"));
    const { origin } = voidServerInfo();

    await member.page.goto(`${origin}/terms`);
    await expect(member.page.getByRole("heading", { name: "利用規約" })).toBeVisible();
    await expect(member.page.locator('[data-legal-document="terms"]')).toContainText("yoinは、いつもの仲間でグループを作り");
    await expect(member.page.locator('[data-legal-document="terms"]')).toContainText("E2E運営者");
    await expect(member.page.getByRole("navigation", { name: "グループのナビゲーション" })).toHaveCount(0);
    await captureMobilePrScreen(member.page, "legal-terms");

    await member.page.goto(`${origin}/privacy`);
    await expect(member.page.getByRole("heading", { name: "プライバシーポリシー" })).toBeVisible();
    await expect(member.page.locator('[data-legal-document="privacy"]')).toContainText("氏名：E2E運営者");
    await expect(member.page.locator('[data-legal-document="privacy"]')).toContainText("登録の情報");
    await expect(member.page.getByRole("navigation", { name: "グループのナビゲーション" })).toHaveCount(0);
    await captureMobilePrScreen(member.page, "legal-privacy");

    await owner.page.goto(`${origin}/groups/${seededOwner.groupId}`);
    await expect(owner.page.getByRole("heading", { name: groupName })).toBeVisible();
    const inviteUrl = await issueInvite(owner.page);

    await member.page.goto(inviteUrl);
    await expect(member.page.getByRole("heading", { name: "招待に参加する" })).toBeVisible();
    await member.page.getByRole("button", { name: "パスキーを登録" }).click();
    await expect(member.page.getByRole("heading", { name: "招待が届いています" })).toBeVisible({ timeout: 15_000 });
    await expect(member.page.getByText(groupName, { exact: true })).toBeVisible();
    await member.page.getByLabel("表示名").fill(memberName);
    await expect(member.page.getByText("参加すると、利用規約とプライバシーポリシーに同意したことになります。")).toBeVisible();
    await captureMobilePrScreen(member.page, "legal-invite-join");

    await member.page.getByRole("button", { name: "利用規約" }).click();
    await expect(member.page.getByRole("heading", { name: "利用規約" })).toBeVisible();
    await expect(member.page.locator('[data-legal-document="terms"]')).toBeVisible();
    expect(member.page.url()).toBe(inviteUrl);

    await member.page.goBack();
    await expect(member.page.getByRole("heading", { name: "招待が届いています" })).toBeVisible();
    await expect(member.page.getByLabel("表示名")).toHaveValue(memberName);
    expect(member.page.url()).toBe(inviteUrl);

    await member.page.getByRole("button", { name: "利用規約" }).click();
    await expect(member.page.getByRole("heading", { name: "利用規約" })).toBeVisible();
    await member.page.locator('[data-legal-document="terms"]').getByRole("button", { name: "プライバシーポリシー" }).click();
    await expect(member.page.getByRole("heading", { name: "プライバシーポリシー" })).toBeVisible();
    await expect(member.page.locator('[data-legal-document="privacy"]')).toBeVisible();
    expect(member.page.url()).toBe(inviteUrl);

    await member.page.getByRole("button", { name: "戻る" }).click();
    await expect(member.page.getByRole("heading", { name: "招待が届いています" })).toBeVisible();
    await expect(member.page.getByLabel("表示名")).toHaveValue(memberName);
    expect(member.page.url()).toBe(inviteUrl);
  } finally {
    try {
      if (seededOwner !== null) cleanupFirstSliceOwner(seededOwner);
    } finally {
      if (member !== null) {
        await member.context.close();
        await savePrVideo(member.page, "legal-member");
      }
      if (owner !== null) {
        await owner.context.close();
        await savePrVideo(owner.page, "legal-owner");
      }
    }
  }
});
