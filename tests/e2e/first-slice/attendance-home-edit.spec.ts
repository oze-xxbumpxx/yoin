import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { newUuid7 } from "../../../src/contexts/group/index.ts";
import { japanDateInput } from "../../support/first-slice/dates.ts";
import {
  createUserSession,
  issueInvite,
  joinInvite,
  registerOwner,
} from "../../support/first-slice/flows.ts";
import type { UserSession } from "../../support/first-slice/flows.ts";
import { createTestPushDevice } from "../../support/first-slice/push.ts";
import { voidServerInfo } from "../../support/first-slice/void-runtime.ts";
import { capturePrScreen, savePrVideo } from "../../support/pr-media.ts";

const ownerUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";
const memberUserAgent = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";

let owner: UserSession | null = null;
let member: UserSession | null = null;
let idClock = 0;

function nextId() {
  idClock += 1;
  return newUuid7(Date.now() + idClock);
}

test.beforeAll(async ({ browser }) => {
  owner = await createUserSession(browser, ownerUserAgent, await createTestPushDevice("attendance-owner"));
  member = await createUserSession(browser, memberUserAgent, await createTestPushDevice("attendance-member"));
});

test.afterAll(async () => {
  const currentOwner = owner;
  const currentMember = member;
  owner = null;
  member = null;
  if (currentOwner !== null) {
    await currentOwner.context.close();
    await savePrVideo(currentOwner.page, "attendance-owner");
  }
  if (currentMember !== null) {
    await currentMember.context.close();
    await savePrVideo(currentMember.page, "attendance-member");
  }
});

function requireSessions(): { owner: UserSession; member: UserSession } {
  if (owner === null || member === null) throw new Error("attendance E2E sessions are missing");
  return { owner, member };
}

async function createPastConcert(page: Page, groupId: string, title: string): Promise<string> {
  await page.getByRole("navigation", { name: "グループのナビゲーション" }).getByRole("link", { name: "公演" }).click();
  await expect(page.getByRole("heading", { name: "公演一覧" })).toBeVisible();
  await page.getByRole("link", { name: "公演を追加する" }).click();
  await expect(page.getByRole("heading", { name: "公演の下書き" })).toBeVisible();
  const row = page.getByRole("region", { name: "1行目の公演" });
  await row.getByLabel("公演名").fill(title);
  await row.getByLabel("公演日").fill(japanDateInput(-1));
  await row.getByLabel("開場").fill("17:30");
  await row.getByLabel("開演").fill("18:00");
  await row.getByLabel("公演の公式サイトのURL").fill("https://example.invalid/concert");
  await row.getByLabel("会場の選択").selectOption("new");
  await row.getByLabel("会場名").fill("E2E参戦ホール");
  await row.getByLabel("最寄り駅").fill("E2E駅");
  await row.getByRole("button", { name: "アーティストを足す" }).click();
  const inputMethod = row.getByLabel("入力方法");
  if ((await inputMethod.count()) > 0) await inputMethod.selectOption("new");
  await row.getByLabel("アーティスト名").fill("E2E参戦アーティスト");
  await page.getByRole("button", { name: "公演を確定する" }).click();
  await expect(page).toHaveURL(new RegExp(`/groups/${groupId}/concerts/[0-9a-f-]+$`, "u"), { timeout: 15_000 });
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  return page.url();
}

async function createAttendance(page: Page, groupId: string, concertId: string): Promise<void> {
  const result = await page.evaluate(async ({ path, id }) => {
    const response = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    });
    return { status: response.status, body: await response.text() };
  }, { path: `/api/groups/${encodeURIComponent(groupId)}/concerts/${encodeURIComponent(concertId)}/attendances`, id: nextId() });
  expect(result.status, result.body).toBe(201);
}

test("AT13: 参戦した昨日の公演がホームの棚に出て、編集では参戦数で消せない", async () => {
  const { owner: ownerSession, member: memberSession } = requireSessions();
  const { origin, setupPassphrase } = voidServerInfo();
  const groupName = `E2E参戦グループ ${japanDateInput(0)}`;
  const concertTitle = `E2E昨日の公演 ${japanDateInput(-1)}`;

  const groupId = await registerOwner(ownerSession.page, origin, setupPassphrase, groupName, "E2E棚オーナー");
  const inviteUrl = await issueInvite(ownerSession.page);
  expect(await joinInvite(memberSession.page, inviteUrl, "E2E棚メンバー", groupName)).toBe(groupId);

  const concertUrl = await createPastConcert(ownerSession.page, groupId, concertTitle);
  const concertId = concertUrl.split("/").at(-1) ?? null;
  if (concertId === null) throw new Error("concert id is missing");
  await createAttendance(ownerSession.page, groupId, concertId);
  await createAttendance(memberSession.page, groupId, concertId);

  await ownerSession.page.goto(`${origin}/groups/${groupId}`);
  await expect(ownerSession.page.getByRole("heading", { name: groupName })).toBeVisible();
  const shelf = ownerSession.page.getByRole("region", { name: "行った公演" });
  await expect(shelf.getByText(concertTitle)).toBeVisible();
  await expect(shelf.getByText("記録を書く")).toBeVisible();
  await expect(shelf.getByRole("link", { name: "すべての半券（1）" })).toHaveAttribute("href", "/me/attendances?tab=past");

  const originalViewport = ownerSession.page.viewportSize();
  if (originalViewport === null) throw new Error("owner viewport is missing");
  for (const width of [390, 375]) {
    for (const colorScheme of ["light", "dark"] as const) {
      await ownerSession.page.setViewportSize({ width, height: 720 });
      await ownerSession.page.emulateMedia({ colorScheme });
      await expect(shelf).toBeVisible();
      await expect(shelf.getByText("記録を書く")).toBeVisible();
      const overflow = await ownerSession.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(1);
    }
  }
  await ownerSession.page.emulateMedia({ colorScheme: "light" });
  await ownerSession.page.setViewportSize(originalViewport);
  await capturePrScreen(ownerSession.page, "attendance-home-shelf");

  await shelf.getByRole("link", { name: new RegExp(concertTitle, "u") }).click();
  await expect(ownerSession.page).toHaveURL(new RegExp(`/groups/${groupId}/concerts/${concertId}$`, "u"));

  await ownerSession.page.goto(`${concertUrl}/edit`);
  await expect(ownerSession.page.getByRole("heading", { name: `${concertTitle}の編集` })).toBeVisible();
  const blocker = ownerSession.page.getByText("参戦が2人あるので消せません。");
  await expect(blocker).toBeVisible();
  await expect(ownerSession.page.getByRole("button", { name: "この公演を消す" })).toHaveCount(0);
  await blocker.scrollIntoViewIfNeeded();
  await expect(blocker).toBeInViewport();
  await capturePrScreen(ownerSession.page, "attendance-edit-delete-blocker");
});
