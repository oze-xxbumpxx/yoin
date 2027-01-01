import { expect } from "@playwright/test";
import type { Browser, BrowserContext, Locator, Page } from "@playwright/test";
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

export async function captureMobilePrScreen(page: Page, name: string): Promise<void> {
  const originalViewport = page.viewportSize();
  try {
    for (const viewportWidth of [390, 375]) {
      await page.setViewportSize({ width: viewportWidth, height: 844 });
      const width = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body?.scrollWidth ?? 0));
      expect(width).toBeLessThanOrEqual(viewportWidth);
    }
    await capturePrScreen(page, name);
  } finally {
    if (originalViewport !== null) await page.setViewportSize(originalViewport);
  }
}

function groupNavigation(page: Page) {
  return page.getByRole("navigation", { name: "グループのナビゲーション" });
}

export async function registerOwner(page: Page, origin: string, passphrase: string, groupName: string, displayName: string): Promise<string> {
  await page.goto(`${origin}/setup`);
  await expect(page.getByRole("heading", { name: "はじめの登録" })).toBeVisible();
  await captureMobilePrScreen(page, "setup");
  await page.getByLabel("はじめの合言葉").fill(passphrase);
  await page.getByRole("button", { name: "確かめる" }).click();
  await expect(page.getByRole("heading", { name: "最初のオーナーになる" })).toBeVisible();
  await page.getByLabel("グループ名").fill(groupName);
  await page.getByLabel("表示名").fill(displayName);
  await captureMobilePrScreen(page, "setup-owner");
  await page.getByRole("button", { name: "パスキーを登録して始める" }).click();
  await expect(page).toHaveURL(/\/groups\/[0-9a-f-]+$/u, { timeout: passkeyTimeout });
  await expect(page.getByRole("heading", { name: groupName })).toBeVisible({ timeout: passkeyTimeout });
  await captureMobilePrScreen(page, "home-empty");
  const match = /\/groups\/([0-9a-f-]+)$/u.exec(page.url());
  if (match === null) throw new Error("owner registration did not reach a group");
  return match[1] as string;
}

export async function issueInvite(page: Page): Promise<string> {
  await page.getByRole("link", { name: /メンバーと招待/u }).click();
  await expect(page.getByRole("heading", { name: "メンバーと招待" })).toBeVisible();
  await page.getByRole("button", { name: "招待リンクを発行" }).click();
  const input = page.getByRole("textbox", { name: "招待リンク" });
  await expect(input).toBeVisible();
  await captureMobilePrScreen(page, "members-invite");
  return await input.inputValue();
}

export async function joinInvite(page: Page, inviteUrl: string, displayName: string, groupName: string): Promise<string> {
  await page.goto(inviteUrl);
  await expect(page.getByRole("heading", { name: "招待に参加する" })).toBeVisible();
  await captureMobilePrScreen(page, "invite-login");
  await page.getByRole("button", { name: "パスキーを登録" }).click();
  await expect(page.getByRole("heading", { name: "招待が届いています" })).toBeVisible({ timeout: passkeyTimeout });
  await expect(page.getByText(groupName, { exact: true })).toBeVisible();
  await page.getByLabel("表示名").fill(displayName);
  await captureMobilePrScreen(page, "invite-join");
  await page.getByRole("button", { name: "参加する" }).click();
  await expect(page).toHaveURL(/\/groups\/[0-9a-f-]+$/u, { timeout: passkeyTimeout });
  await expect(page.getByRole("heading", { name: groupName })).toBeVisible();
  const match = /\/groups\/([0-9a-f-]+)$/u.exec(page.url());
  if (match === null) throw new Error("invite acceptance did not reach a group");
  return match[1] as string;
}

type ConcertRowInput = {
  title: string;
  date: string;
  venueName: string;
  nearestStation: string;
  artistName: string;
};

async function fillConcertRow(row: Locator, input: ConcertRowInput, complete: boolean): Promise<void> {
  await row.getByLabel("公演名").fill(input.title);
  await row.getByLabel("公演日").fill(input.date);
  await row.getByLabel("開場").fill("17:30");
  await row.getByLabel("開演").fill("18:00");
  if (!complete) return;
  await row.getByLabel("公演の公式サイトのURL").fill("https://example.invalid/concert");
  if ((await row.getByLabel("会場名").count()) === 0) {
    await row.getByLabel("会場").selectOption("new");
  }
  await row.getByLabel("会場名").fill(input.venueName);
  await row.getByLabel("最寄り駅").fill(input.nearestStation);
  if ((await row.getByLabel("アーティスト名").count()) === 0) {
    await row.getByRole("button", { name: "アーティストを追加" }).click();
  }
  const inputMethod = row.getByLabel("入力方法");
  if ((await inputMethod.count()) > 0) {
    await inputMethod.selectOption("new");
  }
  await row.getByLabel("アーティスト名").fill(input.artistName);
}

async function fillConcertDraft(page: Page, title: string, date: string, complete: boolean): Promise<void> {
  await fillConcertRow(page.getByRole("region", { name: "公演1", exact: true }), {
    title,
    date,
    venueName: "E2Eホール",
    nearestStation: "E2E駅",
    artistName: "E2Eアーティスト",
  }, complete);
}

async function openNewConcertDraft(page: Page): Promise<void> {
  await groupNavigation(page).getByRole("link", { name: "公演" }).click();
  await expect(page.getByRole("heading", { name: "公演", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "公演を追加" }).click();
  await expect(page.getByRole("heading", { name: "公演を追加", level: 1 })).toBeVisible();
}

async function concertUrlFromList(page: Page, title: string): Promise<string> {
  const link = page.getByRole("link", { name: new RegExp(title, "u") });
  await expect(link).toBeVisible();
  const href = await link.getAttribute("href");
  if (href === null) throw new Error(`concert link has no href: ${title}`);
  return new URL(href, page.url()).toString();
}

async function captureConcertDraftScreens(page: Page, name: string): Promise<void> {
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    window.scrollTo(0, 0);
  });
  await capturePrScreen(page, name);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await capturePrScreen(page, `${name}-review`);
}

export async function createConcert(page: Page, groupId: string, title: string, options: {
  date?: string;
  detailCapture?: string;
  draftCapture?: string;
} = {}): Promise<string> {
  const { date = japanDateInput(30), detailCapture = "concert-detail", draftCapture = "concert-draft" } = options;
  await openNewConcertDraft(page);
  await fillConcertDraft(page, title, date, true);
  await captureConcertDraftScreens(page, draftCapture);
  await page.getByRole("button", { name: "公演を確定する" }).click();
  await expect(page).toHaveURL(new RegExp(`/groups/${groupId}/concerts/[0-9a-f-]+$`, "u"), { timeout: passkeyTimeout });
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await capturePrScreen(page, detailCapture);
  return page.url();
}

export async function createTourWithConcerts(page: Page, groupId: string, input: {
  tourName: string;
  merchSalesInfo: string;
  firstConcert: ConcertRowInput;
  secondConcert: ConcertRowInput;
}): Promise<[string, string]> {
  await openNewConcertDraft(page);
  await page.getByRole("radio", { name: "ツアー" }).click();
  await page.getByRole("combobox", { name: "ツアー", exact: true }).selectOption("");
  await page.getByLabel("ツアー名").fill(input.tourName);
  await page.getByLabel("グッズ販売時間").fill(input.merchSalesInfo);
  await page.getByLabel("ツアーの公式サイトのURL").fill("https://example.invalid/tour");
  await fillConcertRow(page.getByRole("region", { name: "公演1", exact: true }), input.firstConcert, true);
  await page.getByRole("button", { name: "公演をもう1件追加" }).click();
  await fillConcertRow(page.getByRole("region", { name: "公演2", exact: true }), input.secondConcert, true);
  await captureConcertDraftScreens(page, "concert-tour-draft");
  await page.getByRole("button", { name: "公演を確定する" }).click();
  await expect(page).toHaveURL(new RegExp(`/groups/${groupId}/concerts/[0-9a-f-]+$`, "u"), { timeout: passkeyTimeout });
  await expect(page.getByRole("heading", { name: input.firstConcert.title })).toBeVisible();
  await expect(page.getByText(input.tourName).first()).toBeVisible();
  await expect(page.getByText(`グッズ販売: ${input.merchSalesInfo}`)).toBeVisible();
  await capturePrScreen(page, "tour-concert-detail");

  await groupNavigation(page).getByRole("link", { name: "公演" }).click();
  await expect(page.getByRole("heading", { name: "公演", exact: true })).toBeVisible();
  const firstUrl = await concertUrlFromList(page, input.firstConcert.title);
  const secondUrl = await concertUrlFromList(page, input.secondConcert.title);
  await page.goto(secondUrl);
  await expect(page.getByRole("heading", { name: input.secondConcert.title })).toBeVisible();
  await expect(page.getByText(input.tourName).first()).toBeVisible();
  return [firstUrl, secondUrl];
}

export async function saveUnfinishedConcertDraft(page: Page, groupId: string, title: string): Promise<void> {
  await openNewConcertDraft(page);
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
  pickupMethod?: "convenience" | "smart";
  invalidPaymentDeadline?: string;
}): Promise<string> {
  await page.goto(concertUrl);
  await page.getByRole("link", { name: "申込を追加" }).click();
  await expect(page.getByRole("heading", { name: "申込を追加" })).toBeVisible();
  await page.getByLabel("受付名").fill(input.saleName);
  await page.getByLabel("枚数").fill(input.quantity);
  await page.getByLabel("座席・整理番号").fill(input.seatOrEntryNumber);
  if (input.pickupMethod === "smart") await page.getByRole("radio", { name: "スマチケ" }).click();
  await capturePrScreen(page, "ticket-application-form-basic");
  await page.getByRole("button", { name: "次へ" }).click();
  await page.getByLabel("結果発表日時").fill(input.resultAnnouncedAt);
  if (input.invalidPaymentDeadline !== undefined) {
    await page.getByLabel("入金期限").fill(input.invalidPaymentDeadline);
    await expect(page.getByText("入金期限は、今の時刻より後の日時を入れてください。")).toBeVisible();
    await capturePrScreen(page, "ticket-date-error");
    await page.getByRole("button", { name: "次へ" }).click();
    await expect(page.getByRole("heading", { name: "日付" })).toBeVisible();
  }
  await page.getByLabel("入金期限").fill(input.paymentDeadline);
  if (input.invalidPaymentDeadline !== undefined) {
    await expect(page.getByText("入金期限は、今の時刻より後の日時を入れてください。")).toHaveCount(0);
  }
  await page.getByLabel("受取開始日時").fill(input.pickupStartsAt);
  await page.getByRole("button", { name: "次へ" }).click();
  await page.getByRole("button", { name: "保存" }).scrollIntoViewIfNeeded();
  await capturePrScreen(page, "ticket-application-form");
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(/\/ticket-applications\/[0-9a-f-]+$/u);
  await expect(page.getByText(input.saleName).first()).toBeVisible();
  await capturePrScreen(page, "ticket-state-applied");
  return page.url();
}

async function captureTicketState(page: Page, name: string): Promise<void> {
  await page.evaluate(() => window.scrollTo(0, 0));
  await capturePrScreen(page, name);
}

export async function progressTicketToPickedUp(page: Page): Promise<void> {
  await page.getByRole("button", { name: "当選にする" }).click();
  await expect(page.getByRole("button", { name: "入金済みにする" })).toBeVisible();
  await captureTicketState(page, "ticket-state-won");
  await page.getByRole("button", { name: "入金済みにする" }).click();
  await expect(page.getByRole("button", { name: "受取済みにする" })).toBeVisible();
  await captureTicketState(page, "ticket-state-paid");
  await page.getByRole("button", { name: "受取済みにする" }).click();
  await expect(page.getByRole("button", { name: "受取済みにする" })).toBeHidden();
  await expect(page.getByText("受取できます。")).toBeHidden();
  await captureTicketState(page, "ticket-state-picked-up");
}

export async function logout(page: Page): Promise<void> {
  await groupNavigation(page).getByRole("link", { name: "自分" }).click();
  await expect(page.getByRole("heading", { name: "自分の設定" })).toBeVisible();
  await captureMobilePrScreen(page, "settings");
  await page.getByRole("button", { name: "ログアウト" }).click();
  await expect(page.getByRole("heading", { name: "ログイン" })).toBeVisible();
}

export async function loginWithPasskey(page: Page, expectedHeading: string): Promise<void> {
  await page.getByRole("button", { name: "パスキーでログイン" }).click();
  await expect(page.getByRole("heading", { name: expectedHeading })).toBeVisible({ timeout: passkeyTimeout });
}

export async function registerPushDevice(page: Page, label: string, captureEmpty = false): Promise<void> {
  await groupNavigation(page).getByRole("link", { name: "自分" }).click();
  await expect(page.getByRole("heading", { name: "自分の設定" })).toBeVisible();
  await page.getByRole("link", { name: "通知先を確かめる" }).click();
  await expect(page.getByRole("heading", { name: "通知先", exact: true })).toBeVisible();
  if (captureEmpty) await captureMobilePrScreen(page, "push-devices-empty");
  await page.getByRole("button", { name: "この端末を登録する" }).click();
  await expect(page.getByText(label)).toBeVisible();
  await captureMobilePrScreen(page, "push-devices");
}
