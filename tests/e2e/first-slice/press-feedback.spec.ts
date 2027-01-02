import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { newUuid7 } from "../../../src/contexts/group/index.ts";
import { japanDateInput } from "../../support/first-slice/dates.ts";
import { createUserSession } from "../../support/first-slice/flows.ts";
import type { UserSession } from "../../support/first-slice/flows.ts";
import { createTestPushDevice } from "../../support/first-slice/push.ts";
import { cleanupFirstSliceOwner, seedFirstSliceOwner } from "../../support/first-slice/seeded-owner.ts";
import type { SeededOwner } from "../../support/first-slice/seeded-owner.ts";
import { executeD1, sqlText, voidServerInfo } from "../../support/first-slice/void-runtime.ts";
import { capturePrScreen, savePrVideo } from "../../support/pr-media.ts";

const userAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";
const ownerName = "E2E押反応オーナー";
const groupName = `E2E押反応グループ ${japanDateInput(0)}`;
const concertTitle = "E2E押反応公演";

let owner: UserSession | null = null;
let seededOwner: SeededOwner | null = null;
let concertId: string | null = null;

test.describe.configure({ mode: "serial" });

function requireOwner(): UserSession {
  if (owner === null) throw new Error("owner session is missing");
  return owner;
}

function requireSeededOwner(): SeededOwner {
  if (seededOwner === null) throw new Error("seeded owner is missing");
  return seededOwner;
}

function requireConcertId(): string {
  if (concertId === null) throw new Error("concert is missing");
  return concertId;
}

function seedConcert(groupId: string): string {
  const now = Date.now();
  const venueId = newUuid7(now + 10);
  const seededConcertId = newUuid7(now + 11);
  executeD1(
    "DB",
    `INSERT INTO catalog_venues (id, group_id, name, nearest_station)
    VALUES (${sqlText(venueId)}, ${sqlText(groupId)}, ${sqlText("E2E押反応ホール")}, ${sqlText("E2E押反応駅")});
INSERT INTO catalog_concerts (id, group_id, tour_id, venue_id, title, date, doors_open_at, starts_at, official_url)
    VALUES (${sqlText(seededConcertId)}, ${sqlText(groupId)}, NULL, ${sqlText(venueId)}, ${sqlText(concertTitle)}, ${sqlText(japanDateInput(30))}, '17:30', '18:00', NULL);`,
  );
  return seededConcertId;
}

test.beforeAll(async ({ browser }) => {
  owner = await createUserSession(browser, userAgent, await createTestPushDevice("press-feedback-owner"));
  seededOwner = await seedFirstSliceOwner(owner.context, { displayName: ownerName, groupName });
  concertId = seedConcert(seededOwner.groupId);
});

test.afterAll(async () => {
  const current = owner;
  const seeded = seededOwner;
  owner = null;
  seededOwner = null;
  concertId = null;
  if (seeded !== null) cleanupFirstSliceOwner(seeded);
  if (current !== null) {
    await current.context.close();
    await savePrVideo(current.page, "press-feedback-owner");
  }
});


async function gotoWelcome(page: Page, origin: string): Promise<void> {
  const me = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/me");
  await page.goto(origin);
  await me;
}

async function holdPress(page: Page, locator: Locator, edge = false): Promise<void> {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  if (box === null) throw new Error("press target is not visible");
  await page.mouse.move(edge ? box.x + box.width - 1 : box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(180);
  await expect(locator).toHaveAttribute("data-tapped", "");
}

test("主なボタンの端を押してもクリックが届く", async ({ page }) => {
  const { origin } = voidServerInfo();
  await gotoWelcome(page, origin);
  const login = page.getByRole("link", { name: "ログインへ" });
  await expect(login).toBeVisible();
  await holdPress(page, login, true);
  await expect(login).toHaveAttribute("data-tapped-kind", "primary");
  await capturePrScreen(page, "press-feedback-primary");
  await page.mouse.up();
  await expect(page).toHaveURL(/\/login$/u);
});

test("ボタンの外で離したときはクリックしない", async ({ page }) => {
  const { origin } = voidServerInfo();
  await gotoWelcome(page, origin);
  const login = page.getByRole("link", { name: "ログインへ" });
  await expect(login).toBeVisible();
  const box = await login.boundingBox();
  if (box === null) throw new Error("login link is not visible");
  const startX = box.x + box.width - 5;
  const y = box.y + box.height / 2;
  await page.mouse.move(startX, y);
  await page.mouse.down();
  await page.waitForTimeout(180);
  await page.mouse.move(startX + 7, y);
  await page.mouse.up();
  await page.waitForTimeout(300);
  expect(page.url()).toBe(`${origin}/`);
});

test("動きを減らす設定では縮まずに反応する", async ({ page }) => {
  const { origin } = voidServerInfo();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await gotoWelcome(page, origin);
  const login = page.getByRole("link", { name: "ログインへ" });
  await holdPress(page, login);
  const pressed = await login.evaluate((element) => {
    const style = window.getComputedStyle(element);
    return { transform: style.transform, transitionDuration: style.transitionDuration, filter: style.filter };
  });
  expect(pressed.transform).toBe("none");
  expect(pressed.transitionDuration).toBe("0s");
  expect(pressed.filter).toBe("brightness(0.9)");
  await page.mouse.up();
});

test("形ごとの反応が出て、札の端を押してもクリックが届く", async () => {
  const session = requireOwner();
  const seeded = requireSeededOwner();
  const concert = requireConcertId();
  const page = session.page;
  const { origin } = voidServerInfo();
  const homeUrl = `${origin}/groups/${seeded.groupId}`;

  await page.goto(homeUrl);
  // グループ名は案内の確認が終わる前にも出る。次の公演の札は読み込みが終わってから出る。
  await expect(page.getByRole("heading", { name: groupName })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("読み込んでいます。")).toHaveCount(0, { timeout: 15_000 });
  const card = page.getByRole("link", { name: new RegExp(`次の公演 ${concertTitle}`, "u") });
  await holdPress(page, card, true);
  await expect(card).toHaveAttribute("data-tapped-kind", "filled");
  await capturePrScreen(page, "press-feedback-card");
  await page.mouse.up();
  await expect(page).toHaveURL(new RegExp(`/groups/${seeded.groupId}/concerts/${concert}$`, "u"));

  const back = page.getByRole("button", { name: "戻る" });
  await holdPress(page, back);
  await expect(back).toHaveAttribute("data-tapped-kind", "icon");
  await capturePrScreen(page, "press-feedback-icon");
  await page.mouse.up();
  await expect(page.getByRole("heading", { name: groupName })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("読み込んでいます。")).toHaveCount(0, { timeout: 15_000 });

  await page.goto(homeUrl);
  await expect(page.getByRole("heading", { name: groupName })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("読み込んでいます。")).toHaveCount(0, { timeout: 15_000 });
  const textLink = page.getByRole("link", { name: "公演一覧 ›" });
  await holdPress(page, textLink);
  await expect(textLink).toHaveAttribute("data-tapped-kind", "text");
  await capturePrScreen(page, "press-feedback-text");
  await page.mouse.up();
  await expect(page.getByRole("heading", { name: "公演", exact: true })).toBeVisible();

  const segmented = page.getByRole("radio", { name: "これから" });
  await holdPress(page, segmented);
  await expect(segmented).toHaveAttribute("data-tapped-kind", "row");
  await capturePrScreen(page, "press-feedback-segmented");
  await page.mouse.up();

  const row = page.getByRole("link", { name: new RegExp(concertTitle, "u") });
  await holdPress(page, row);
  await expect(row).toHaveAttribute("data-tapped-kind", "row");
  await capturePrScreen(page, "press-feedback-row");
  await page.mouse.up();
  await expect(page.getByRole("heading", { name: concertTitle })).toBeVisible();

  const bottomTab = page.getByRole("navigation", { name: "グループのナビゲーション" }).getByRole("link", { name: "公演" });
  await holdPress(page, bottomTab);
  await expect(bottomTab).toHaveAttribute("data-tapped-kind", "text");
  await page.mouse.up();

  await page.goto(`${origin}/groups/${seeded.groupId}/concerts/${concert}/edit`);
  await expect(page.getByRole("heading", { name: "公演の編集", level: 1 })).toBeVisible();
  await expect(page.getByText("読み込んでいます。")).toHaveCount(0, { timeout: 15_000 });
  const summary = page.locator("summary", { hasText: "会場の一覧を編集" });
  await holdPress(page, summary);
  await expect(summary).toHaveAttribute("data-tapped-kind", "row");
  await page.mouse.up();

  await page.goto(`${origin}/groups/${seeded.groupId}/concert-drafts/new`);
  await expect(page.getByRole("heading", { name: "公演を追加", level: 1 })).toBeVisible();
  await expect(page.getByText("読み込んでいます。")).toHaveCount(0, { timeout: 15_000 });
  const titleField = page.getByLabel("公演名").first();
  await titleField.click();
  await expect(titleField).toBeFocused();
  const focus = await titleField.evaluate((element) => {
    const style = window.getComputedStyle(element);
    return { borderColor: style.borderTopColor, outlineStyle: style.outlineStyle, boxShadow: style.boxShadow, backgroundColor: style.backgroundColor };
  });
  expect(focus.backgroundColor).toBe("rgb(61, 66, 86)");
  expect(focus.borderColor).toBe("rgb(255, 203, 90)");
  expect(focus.outlineStyle).toBe("none");
  expect(focus.boxShadow).toContain("rgba(255, 203, 90, 0.14)");
  expect(focus.boxShadow).toContain("3px");
  await capturePrScreen(page, "press-feedback-input-focus");
  await titleField.evaluate((element) => element.setAttribute("aria-invalid", "true"));
  await expect(titleField).toHaveCSS("border-top-color", "rgb(255, 155, 173)");
  await page.emulateMedia({ forcedColors: "active" });
  await expect(titleField).toHaveCSS("outline-style", "solid");
  await page.emulateMedia({ forcedColors: null });

  await page.goto(`${origin}/groups/${seeded.groupId}/ticket-applications/new?concertId=${concert}`);
  await expect(page.getByRole("heading", { name: "申込を追加", level: 1 })).toBeVisible();
  // 見出しは読み込み中にも出る。発券の選択は読み込みが終わってから出る。
  await expect(page.getByText("読み込んでいます。")).toHaveCount(0, { timeout: 15_000 });
  const pickupChoice = page.getByRole("radio", { name: "コンビニ発券" });
  await pickupChoice.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await holdPress(page, pickupChoice);
  await expect(pickupChoice).toHaveAttribute("data-tapped-kind", "row");
  await page.mouse.up();

  await page.goto(`${origin}/groups/${seeded.groupId}/concerts/${concert}/merch-drafts/new`);
  await expect(page.getByRole("heading", { name: "品目を追加", level: 1 })).toBeVisible();
  const photoPicker = page.locator("label", { hasText: "写真を追加（任意）" });
  await holdPress(page, photoPicker);
  await expect(photoPicker).toHaveAttribute("data-tapped-kind", "filled");
  await page.mouse.up();
});
