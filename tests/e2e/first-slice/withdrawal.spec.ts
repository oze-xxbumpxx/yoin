import { expect, test } from "@playwright/test";
import { japanDateInput } from "../../support/first-slice/dates.ts";
import { captureMobilePrScreen, createConcert, createUserSession } from "../../support/first-slice/flows.ts";
import type { UserSession } from "../../support/first-slice/flows.ts";
import { createTestPushDevice } from "../../support/first-slice/push.ts";
import { savePrVideo } from "../../support/pr-media.ts";
import type { SeededMember, SeededOwner } from "../../support/first-slice/seeded-owner.ts";
import {
  cleanupFirstSliceMember,
  cleanupFirstSliceOwner,
  seedFirstSliceMember,
  seedFirstSliceOwner,
} from "../../support/first-slice/seeded-owner.ts";
import { voidServerInfo } from "../../support/first-slice/void-runtime.ts";

const ownerUserAgent = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";
const memberUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";
const ownerName = "E2E退会オーナー";
const memberName = "E2E退会メンバー";
const groupName = `E2E退会グループ ${japanDateInput(0)}`;

let owner: UserSession | null = null;
let member: UserSession | null = null;
let seededOwner: SeededOwner | null = null;
let seededMember: SeededMember | null = null;

test.beforeAll(async ({ browser }) => {
  owner = await createUserSession(browser, ownerUserAgent, await createTestPushDevice("withdrawal-owner"));
  member = await createUserSession(browser, memberUserAgent, await createTestPushDevice("withdrawal-member"));
  seededOwner = await seedFirstSliceOwner(owner.context, { displayName: ownerName, groupName });
  seededMember = await seedFirstSliceMember(member.context, { displayName: memberName, groupId: seededOwner.groupId });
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
    try {
      if (currentSeededOwner !== null) cleanupFirstSliceOwner(currentSeededOwner);
    } finally {
      if (currentSeededMember !== null) cleanupFirstSliceMember(currentSeededMember);
    }
  } finally {
    if (currentOwner !== null) {
      await currentOwner.context.close();
      await savePrVideo(currentOwner.page, "withdrawal-owner");
    }
    if (currentMember !== null) {
      await currentMember.context.close();
      await savePrVideo(currentMember.page, "withdrawal-member");
    }
  }
});

function requireOwner(): UserSession {
  if (owner === null) throw new Error("owner session is missing");
  return owner;
}

function requireSeededOwner(): SeededOwner {
  if (seededOwner === null) throw new Error("seeded owner is missing");
  return seededOwner;
}

test("GX-09: 退会の確かめに本人の件数と引き継ぎが出て、受け付けた画面が開く", async () => {
  const ownerPage = requireOwner().page;
  const seeded = requireSeededOwner();
  const { origin } = voidServerInfo();
  const concertTitle = `E2E退会の公演 ${japanDateInput(30)}`;

  await ownerPage.goto(`${origin}/groups/${seeded.groupId}`);
  await expect(ownerPage.getByRole("heading", { name: groupName })).toBeVisible();
  const concertUrl = await createConcert(ownerPage, seeded.groupId, concertTitle, {
    detailCapture: "withdrawal-concert-detail",
    draftCapture: "withdrawal-concert-draft",
  });
  await ownerPage.goto(concertUrl);
  await ownerPage.getByRole("button", { name: "行く", exact: true }).click();
  await expect(ownerPage.getByRole("button", { name: "行く", exact: true })).toHaveAttribute("aria-pressed", "true");

  await ownerPage.getByRole("navigation", { name: "グループのナビゲーション" }).getByRole("link", { name: "自分" }).click();
  await expect(ownerPage.getByRole("heading", { name: "自分の設定" })).toBeVisible();
  await captureMobilePrScreen(ownerPage, "withdraw-account-settings");
  await ownerPage.getByRole("button", { name: "退会する" }).click();
  await expect(ownerPage.getByRole("heading", { name: "退会する" })).toBeVisible();

  await expect(ownerPage.getByText("消えるもの")).toBeVisible();
  await expect(ownerPage.getByText("参戦と記録")).toBeVisible();
  await expect(ownerPage.getByText("1件").first()).toBeVisible();
  await expect(ownerPage.getByText("オーナーのグループ")).toBeVisible();
  await expect(ownerPage.getByText(groupName)).toBeVisible();
  await expect(ownerPage.getByText(`${memberName}に引き継ぎます`)).toBeVisible();
  await ownerPage.getByLabel("退会する").fill("退会する");
  await expect(ownerPage.getByRole("button", { name: "退会する" })).toBeEnabled();
  await captureMobilePrScreen(ownerPage, "withdraw-confirm");

  await ownerPage.getByRole("button", { name: "退会する" }).click();
  await expect(ownerPage.getByRole("heading", { name: "退会を受け付けました" })).toBeVisible({ timeout: 15_000 });
  await expect(ownerPage.getByText("ログアウトしました。データの削除は、このあと自動で進みます。画面を閉じて大丈夫です。")).toBeVisible();
  await captureMobilePrScreen(ownerPage, "withdraw-accepted");
});
