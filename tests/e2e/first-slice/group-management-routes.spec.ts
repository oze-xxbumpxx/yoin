import { expect, test } from "@playwright/test";
import type { BrowserContext } from "@playwright/test";
import { newUuid7 } from "../../../src/contexts/group/index.ts";
import { japanDateInput } from "../../support/first-slice/dates.ts";
import { captureMobilePrScreen, createUserSession } from "../../support/first-slice/flows.ts";
import type { UserSession } from "../../support/first-slice/flows.ts";
import { createTestPushDevice } from "../../support/first-slice/push.ts";
import { savePrVideo } from "../../support/pr-media.ts";
import { cleanupFirstSliceMember, cleanupFirstSliceOwner, seedFirstSliceMember, seedFirstSliceOwner } from "../../support/first-slice/seeded-owner.ts";
import type { SeededMember, SeededOwner } from "../../support/first-slice/seeded-owner.ts";
import { voidServerInfo } from "../../support/first-slice/void-runtime.ts";

const ownerUserAgent = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";
const ownerName = "E2E経路オーナー";
const memberName = "E2E経路メンバー";
const groupName = `E2E経路グループ ${japanDateInput(0)}`;

let owner: UserSession | null = null;
let memberContext: BrowserContext | null = null;
let seededOwner: SeededOwner | null = null;
let seededMember: SeededMember | null = null;

test.beforeAll(async ({ browser }) => {
  owner = await createUserSession(browser, ownerUserAgent, await createTestPushDevice("group-routes-owner"));
  seededOwner = await seedFirstSliceOwner(owner.context, { displayName: ownerName, groupName });
  memberContext = await browser.newContext();
  seededMember = await seedFirstSliceMember(memberContext, { displayName: memberName, groupId: seededOwner.groupId });
});

test.afterAll(async () => {
  const currentOwner = owner;
  const currentMemberContext = memberContext;
  const currentSeededOwner = seededOwner;
  const currentSeededMember = seededMember;
  owner = null;
  memberContext = null;
  seededOwner = null;
  seededMember = null;
  try {
    try {
      if (currentSeededMember !== null) cleanupFirstSliceMember(currentSeededMember);
    } finally {
      if (currentSeededOwner !== null) cleanupFirstSliceOwner(currentSeededOwner);
    }
  } finally {
    if (currentMemberContext !== null) await currentMemberContext.close();
    if (currentOwner !== null) {
      await currentOwner.context.close();
      await savePrVideo(currentOwner.page, "group-routes-owner");
    }
  }
});

function requireOwnerPage() {
  if (owner === null) throw new Error("owner session is missing");
  return owner.page;
}

function requireSeeded(): { owner: SeededOwner; member: SeededMember } {
  if (seededOwner === null || seededMember === null) throw new Error("seeded users are missing");
  return { owner: seededOwner, member: seededMember };
}

test("GX-11: つないだ画面を直接開いて撮る", async () => {
  const page = requireOwnerPage();
  const seeded = requireSeeded();
  const { origin } = voidServerInfo();
  const groupUrl = `${origin}/groups/${seeded.owner.groupId}`;

  await page.goto(`${groupUrl}/switch`);
  await expect(page.getByRole("heading", { name: "グループの切り替え" })).toBeVisible();
  await expect(page.getByRole("button", { name: new RegExp(groupName, "u") })).toBeVisible();
  await captureMobilePrScreen(page, "group-switch-route");

  await page.getByRole("button", { name: "グループを作る" }).click();
  const createSheet = page.getByRole("dialog", { name: "グループを作る" });
  await expect(createSheet).toBeVisible();
  await expect(createSheet.getByText("作ったあと、招待リンクでメンバーを招待できます。")).toBeVisible();
  await captureMobilePrScreen(page, "group-create-sheet");
  await page.keyboard.press("Escape");
  await expect(createSheet).toHaveCount(0);

  await page.goto(`${groupUrl}/settings`);
  await expect(page.getByRole("heading", { name: "グループの設定" })).toBeVisible();
  await expect(page.getByText(groupName)).toBeVisible();
  await expect(page.getByText(ownerName)).toBeVisible();
  await captureMobilePrScreen(page, "group-settings-route");

  await page.getByRole("button", { name: "グループ名を変える" }).click();
  const renameSheet = page.getByRole("dialog", { name: "グループ名を変える" });
  await expect(renameSheet).toBeVisible();
  await expect(renameSheet.getByLabel("グループ名")).toHaveValue(groupName);
  await captureMobilePrScreen(page, "group-rename-sheet");
  await page.keyboard.press("Escape");
  await expect(renameSheet).toHaveCount(0);

  await page.getByRole("button", { name: "グループを抜ける" }).click();
  await expect(page.getByRole("heading", { name: "グループを抜ける" })).toBeVisible();
  await expect(page.getByText("抜けるとどうなるか")).toBeVisible();
  await expect(page.getByText(memberName, { exact: true })).toBeVisible();
  await captureMobilePrScreen(page, "group-leave-confirm");
  await page.getByRole("button", { name: "グループの設定へ戻る" }).click();
  await expect(page.getByRole("heading", { name: "グループの設定" })).toBeVisible();

  await page.getByRole("button", { name: "グループを解散する" }).click();
  await expect(page.getByRole("heading", { name: "グループを解散する" })).toBeVisible();
  await expect(page.getByText("消えるもの")).toBeVisible();
  await expect(page.getByText(`確かめのため、グループ名「${groupName}」を入力してください。`)).toBeVisible();
  await captureMobilePrScreen(page, "group-disband-confirm");

  const missingGroupId = newUuid7(Date.now());
  await page.goto(`${origin}/groups/${missingGroupId}`);
  await expect(page.getByRole("heading", { name: "このグループは表示できません" })).toBeVisible();
  await expect(page.getByText("解散したか、メンバーから外れています。行った公演の記録は「自分」に残っています。")).toBeVisible();
  await expect(page.getByRole("link", { name: "自分用グループを開く" })).toBeVisible();
  await expect(page.getByRole("link", { name: "グループを切り替える" })).toBeVisible();
  await expect(page.getByText(groupName)).toHaveCount(0);
  await captureMobilePrScreen(page, "group-unavailable");
});
