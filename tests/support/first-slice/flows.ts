import { expect } from "@playwright/test";
import type { Browser, BrowserContext, Page } from "@playwright/test";
import { capturePrScreen, prMediaContextOptions, startPrVideo } from "../pr-media.ts";
import { japanDateInput } from "./dates.ts";
import type { TestPushDevice } from "./push.ts";
import { installTestPush } from "./push.ts";
import { addVirtualAuthenticator } from "./webauthn.ts";
import type { VirtualAuthenticator } from "./webauthn.ts";

export type UserSession = {
  context: BrowserContext;
  page: Page;
  authenticator: VirtualAuthenticator;
  pushDevice: TestPushDevice;
};

const passkeyTimeout = 15_000;

export async function createUserSession(
  browser: Browser,
  userAgent: string,
  pushDevice: TestPushDevice,
): Promise<UserSession> {
  const context = await browser.newContext({ userAgent, ...prMediaContextOptions() });
  await installTestPush(context, pushDevice);
  const page = await context.newPage();
  await startPrVideo(page);
  const authenticator = await addVirtualAuthenticator(page);
  return { context, page, authenticator, pushDevice };
}

function groupNavigation(page: Page) {
  return page.getByRole("navigation", { name: "グループのナビゲーション" });
}

export async function registerOwner(page: Page, origin: string, passphrase: string, groupName: string, displayName: string): Promise<string> {
  await page.goto(`${origin}/setup`);
  await expect(page.getByRole("heading", { name: "はじめの登録" })).toBeVisible();
  await capturePrScreen(page, "setup");
  await page.getByLabel("はじめの合言葉").fill(passphrase);
  await page.getByRole("button", { name: "確かめる" }).click();
  await expect(page.getByRole("heading", { name: "最初のオーナーになる" })).toBeVisible();
  await page.getByLabel("グループ名").fill(groupName);
  await page.getByLabel("表示名").fill(displayName);
  await capturePrScreen(page, "setup-owner");
  await page.getByRole("button", { name: "パスキーを登録して始める" }).click();
  await expect(page).toHaveURL(/\/groups\/[0-9a-f-]+$/u, { timeout: passkeyTimeout });
  await expect(page.getByRole("heading", { name: groupName })).toBeVisible({ timeout: passkeyTimeout });
  await capturePrScreen(page, "group-home");
  const match = /\/groups\/([0-9a-f-]+)$/u.exec(page.url());
  if (match === null) throw new Error("owner registration did not reach a group");
  return match[1] as string;
}

export async function issueInvite(page: Page): Promise<string> {
  await page.getByRole("link", { name: /メンバーと招待/u }).click();
  await expect(page.getByRole("heading", { name: "メンバーと招待" })).toBeVisible();
  await page.getByRole("button", { name: "招待リンクを発行" }).click();
  const input = page.getByLabel("招待リンク");
  await expect(input).toBeVisible();
  await capturePrScreen(page, "members-invite");
  return await input.inputValue();
}

export async function joinInvite(page: Page, inviteUrl: string, displayName: string, groupName: string): Promise<string> {
  await page.goto(inviteUrl);
  await expect(page.getByRole("heading", { name: "ログイン" })).toBeVisible();
  await capturePrScreen(page, "invite-login");
  await page.getByRole("button", { name: "パスキーを登録" }).click();
  await expect(page.getByRole("heading", { name: `「${groupName}」に招待されました。` })).toBeVisible({ timeout: passkeyTimeout });
  await page.getByLabel("表示名").fill(displayName);
  await capturePrScreen(page, "invite-join");
  await page.getByRole("button", { name: "参加する" }).click();
  await expect(page).toHaveURL(/\/groups\/[0-9a-f-]+$/u, { timeout: passkeyTimeout });
  await expect(page.getByRole("heading", { name: groupName })).toBeVisible();
  const match = /\/groups\/([0-9a-f-]+)$/u.exec(page.url());
  if (match === null) throw new Error("invite acceptance did not reach a group");
  return match[1] as string;
}

async function fillConcertDraft(page: Page, title: string, date: string, complete: boolean): Promise<void> {
  await page.getByLabel("公演名").fill(title);
  await page.getByLabel("公演日").fill(date);
  await page.getByLabel("開場").fill("17:30");
  await page.getByLabel("開演").fill("18:00");
  if (!complete) return;
  await page.getByLabel("公式サイトのURL").fill("https://example.invalid/concert");
  await page.getByLabel("会場の選択").selectOption("new");
  await page.getByLabel("会場名").fill("E2Eホール");
  await page.getByLabel("最寄り駅").fill("E2E駅");
  await page.getByRole("button", { name: "アーティストを足す" }).click();
  await page.getByLabel("アーティスト名").fill("E2Eアーティスト");
}

export async function createConcert(page: Page, groupId: string, title: string): Promise<string> {
  await groupNavigation(page).getByRole("link", { name: "公演" }).click();
  await expect(page.getByRole("heading", { name: "公演一覧" })).toBeVisible();
  await page.getByRole("link", { name: "公演を追加する" }).click();
  await expect(page.getByRole("heading", { name: "公演の下書き" })).toBeVisible();
  await fillConcertDraft(page, title, japanDateInput(30), true);
  await capturePrScreen(page, "concert-draft");
  await page.getByRole("button", { name: "公演を確定する" }).click();
  await expect(page).toHaveURL(new RegExp(`/groups/${groupId}/concerts/[0-9a-f-]+$`, "u"), { timeout: passkeyTimeout });
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await capturePrScreen(page, "concert-detail");
  return page.url();
}

export async function saveUnfinishedConcertDraft(page: Page, groupId: string, title: string): Promise<void> {
  await groupNavigation(page).getByRole("link", { name: "公演" }).click();
  await expect(page.getByRole("heading", { name: "公演一覧" })).toBeVisible();
  await page.getByRole("link", { name: "公演を追加する" }).click();
  await fillConcertDraft(page, title, japanDateInput(31), false);
  await page.getByRole("button", { name: "下書きを保存" }).click();
  await expect(page).toHaveURL(new RegExp(`/groups/${groupId}/concert-drafts/[0-9a-f-]+$`, "u"));
}

export async function createTicketApplication(page: Page, concertUrl: string, input: {
  saleName: string;
  quantity: string;
  resultAnnouncedAt: string;
  paymentDeadline: string;
  pickupStartsAt: string;
  seatOrEntryNumber: string;
}): Promise<string> {
  await page.goto(concertUrl);
  await page.getByRole("link", { name: "申込を足す" }).click();
  await expect(page.getByRole("heading", { name: "申込を足す" })).toBeVisible();
  await page.getByLabel("受付名").fill(input.saleName);
  await page.getByLabel("枚数").fill(input.quantity);
  await page.getByLabel("結果発表日時").fill(input.resultAnnouncedAt);
  await page.getByLabel("入金期限").fill(input.paymentDeadline);
  await page.getByLabel("受取開始日時").fill(input.pickupStartsAt);
  await page.getByLabel("座席・整理番号").fill(input.seatOrEntryNumber);
  await capturePrScreen(page, "ticket-application-form");
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(/\/ticket-applications\/[0-9a-f-]+$/u);
  await expect(page.getByText(input.saleName).first()).toBeVisible();
  await capturePrScreen(page, "ticket-application");
  return page.url();
}

export async function progressTicketToPickedUp(page: Page): Promise<void> {
  await page.getByRole("button", { name: "当選にする" }).click();
  await expect(page.getByRole("button", { name: "入金済みにする" })).toBeVisible();
  await page.getByRole("button", { name: "入金済みにする" }).click();
  await expect(page.getByRole("button", { name: "受取済みにする" })).toBeVisible();
  await page.getByRole("button", { name: "受取済みにする" }).click();
  await expect(page.getByRole("button", { name: "受取済みにする" })).toBeHidden();
  await expect(page.getByText("受取できます。")).toBeHidden();
  await capturePrScreen(page, "ticket-picked-up");
}

export async function logout(page: Page): Promise<void> {
  await groupNavigation(page).getByRole("link", { name: "自分" }).click();
  await expect(page.getByRole("heading", { name: "自分の設定" })).toBeVisible();
  await capturePrScreen(page, "settings");
  await page.getByRole("button", { name: "ログアウト" }).click();
  await expect(page.getByRole("heading", { name: "ログイン" })).toBeVisible();
}

export async function loginWithPasskey(page: Page, expectedHeading: string): Promise<void> {
  await page.getByRole("button", { name: "パスキーでログイン" }).click();
  await expect(page.getByRole("heading", { name: expectedHeading })).toBeVisible({ timeout: passkeyTimeout });
}

export async function registerPushDevice(page: Page, label: string): Promise<void> {
  await groupNavigation(page).getByRole("link", { name: "自分" }).click();
  await expect(page.getByRole("heading", { name: "自分の設定" })).toBeVisible();
  await page.getByRole("link", { name: "通知先を確かめる" }).click();
  await expect(page.getByRole("heading", { name: "通知先" })).toBeVisible();
  await page.getByRole("button", { name: "この端末を登録する" }).click();
  await expect(page.getByText(label)).toBeVisible();
  await capturePrScreen(page, "push-devices");
}
