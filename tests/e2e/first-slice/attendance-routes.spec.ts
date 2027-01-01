import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { newUuid7 } from "../../../src/contexts/group/index.ts";
import { japanDateInput } from "../../support/first-slice/dates.ts";
import { captureMobilePrScreen, createUserSession } from "../../support/first-slice/flows.ts";
import type { UserSession } from "../../support/first-slice/flows.ts";
import { createTestPushDevice } from "../../support/first-slice/push.ts";
import { capturePrScreen, savePrVideo } from "../../support/pr-media.ts";
import type { SeededOwner } from "../../support/first-slice/seeded-owner.ts";
import { cleanupFirstSliceOwner, seedFirstSliceOwner } from "../../support/first-slice/seeded-owner.ts";
import { voidServerInfo } from "../../support/first-slice/void-runtime.ts";

const ownerUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";
const passkeyTimeout = 15_000;
const seededGroupName = `E2E参戦グループ ${japanDateInput(0)}`;

let owner: UserSession | null = null;
let seeded: SeededOwner | null = null;

test.beforeAll(async ({ browser }) => {
  owner = await createUserSession(browser, ownerUserAgent, await createTestPushDevice("attendance-routes-owner"));
  seeded = await seedFirstSliceOwner(owner.context, { displayName: "E2E参戦オーナー", groupName: seededGroupName });
});

test.afterAll(async () => {
  const current = owner;
  const seededOwner = seeded;
  owner = null;
  seeded = null;
  if (seededOwner !== null) cleanupFirstSliceOwner(seededOwner);
  if (current !== null) {
    await current.context.close();
    await savePrVideo(current.page, "attendance-routes-owner");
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

async function createPastConcert(page: Page, groupId: string, title: string): Promise<string> {
  await page.getByRole("navigation", { name: "グループのナビゲーション" }).getByRole("link", { name: "公演" }).click();
  await expect(page.getByRole("heading", { name: "公演", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "公演を追加" }).click();
  await expect(page.getByRole("heading", { name: "公演を追加", level: 1 })).toBeVisible();
  // 保存した下書きを削除確かめを撮り、そのまま消して空の下書きから始め直す。
  await page.getByRole("button", { name: "下書きを保存" }).click();
  // 保存すると下書きのURLへ移って画面を作り直すので、移り終わるのを待つ。
  await expect(page.getByRole("heading", { name: "公演の下書きを編集" })).toBeVisible();
  await page.getByRole("button", { name: "下書きを削除" }).click();
  await capturePrScreen(page, "concert-draft-delete-confirm");
  await page.getByRole("button", { name: "削除する", exact: true }).click();
  await expect(page.getByRole("heading", { name: "公演", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "公演を追加" }).click();
  await expect(page.getByRole("heading", { name: "公演を追加", level: 1 })).toBeVisible();
  const row = page.getByRole("region", { name: "公演1" });
  await row.getByLabel("公演名").fill(title);
  await row.getByLabel("公演日").fill(japanDateInput(-1));
  await row.getByLabel("開場").fill("17:30");
  await row.getByLabel("開演").fill("18:00");
  await row.getByLabel("公演の公式サイトのURL").fill("https://example.invalid/concert");
  await row.getByLabel("会場").selectOption("new");
  await row.getByLabel("会場名").fill("E2E参戦ホール");
  await row.getByLabel("最寄り駅").fill("E2E駅");
  await row.getByRole("button", { name: "アーティストを追加" }).click();
  const inputMethod = row.getByLabel("入力方法");
  if ((await inputMethod.count()) > 0) await inputMethod.selectOption("new");
  await row.getByLabel("アーティスト名").fill("E2E参戦アーティスト");
  await page.getByRole("button", { name: "公演を確定する" }).click();
  await expect(page).toHaveURL(new RegExp(`/groups/${groupId}/concerts/[0-9a-f-]+$`, "u"), { timeout: passkeyTimeout });
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  return page.url();
}

async function createAttendance(page: Page, groupId: string, concertId: string): Promise<string> {
  const result = await page.evaluate(async ({ path, id }) => {
    const response = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    });
    const body = await response.json() as { id?: unknown };
    return { status: response.status, body };
  }, { path: `/api/groups/${encodeURIComponent(groupId)}/concerts/${encodeURIComponent(concertId)}/attendances`, id: newUuid7(Date.now()) });
  expect(result.status, JSON.stringify(result.body)).toBe(201);
  if (typeof result.body.id !== "string") throw new Error("attendance id is missing");
  return result.body.id;
}

async function saveSetlist(page: Page, groupId: string, concertId: string, titles: string[]): Promise<void> {
  const result = await page.evaluate(async ({ path, items }) => {
    const response = await fetch(path, {
      method: "PUT",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ version: 0, items }),
    });
    const body = await response.json().catch(() => null);
    return { status: response.status, body };
  }, {
    path: `/api/groups/${encodeURIComponent(groupId)}/concerts/${encodeURIComponent(concertId)}/setlist`,
    items: titles.map((title) => ({ title, note: null, artistId: null })),
  });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
}

test("AT16: S-11、S-18、S-19をルートと画面のつながりで開く", async () => {
  const session = requireOwner();
  const page = session.page;
  const { origin } = voidServerInfo();
  const groupId = requireSeeded().groupId;
  const concertTitle = `E2E参戦公演 ${japanDateInput(-1)}`;
  await page.goto(`${origin}/groups/${groupId}`);
  // ログイン確認が終わるまで見出しは出ない。確認が5秒を超えると既定の待ちでは足りない。
  await expect(page.getByRole("heading", { name: seededGroupName })).toBeVisible({ timeout: passkeyTimeout });
  const concertUrl = await createPastConcert(page, groupId, concertTitle);
  const concertId = concertUrl.split("/").at(-1);
  if (concertId === undefined) throw new Error("concert id is missing");
  const attendanceId = await createAttendance(page, groupId, concertId);

  await page.goto(`${origin}/groups/${groupId}/attendances/${attendanceId}/record`);
  await expect(page.getByRole("heading", { name: "参戦記録", exact: true })).toBeVisible({ timeout: passkeyTimeout });
  await expect(page.getByRole("heading", { name: concertTitle })).toBeVisible();
  await expect(page.getByLabel("座席")).toBeVisible();
  await expect(page.getByText("セトリはまだありません。")).toBeVisible();
  await expect(page.getByRole("link", { name: "セトリを残す" })).toHaveAttribute("href", `/groups/${groupId}/concerts/${concertId}/setlist`);
  await capturePrScreen(page, "attendance-record");

  const setlistTitles = ["E2E記録の1曲目", "E2E記録の2曲目", "E2E記録の3曲目", "E2E記録の4曲目", "E2E記録の5曲目", "E2E記録の6曲目"];
  await saveSetlist(page, groupId, concertId, setlistTitles);
  await page.reload();
  await expect(page.getByRole("heading", { name: "参戦記録", exact: true })).toBeVisible({ timeout: passkeyTimeout });
  await expect(page.getByRole("heading", { name: "セトリ" })).toBeVisible();
  await expect(page.getByRole("link", { name: "直す" })).toHaveAttribute("href", `/groups/${groupId}/concerts/${concertId}/setlist`);
  await expect(page.getByText("E2E記録の5曲目")).toBeVisible();
  await expect(page.getByText("E2E記録の6曲目")).toHaveCount(0);
  await captureMobilePrScreen(page, "attendance-record-setlist");
  await page.getByRole("button", { name: "残り1曲を開く" }).click();
  await expect(page.getByText("E2E記録の6曲目")).toBeVisible();

  await page.getByLabel("座席").fill("アリーナA1");
  await page.getByLabel("ひとこと").fill("E2Eの参戦記録");
  await page.waitForFunction(() => Object.keys(window.localStorage).some((key) => key.startsWith("yoin:attendance-record-draft:")));
  await page.reload();
  await expect(page.getByLabel("座席")).toHaveValue("アリーナA1", { timeout: passkeyTimeout });
  await expect(page.getByLabel("ひとこと")).toHaveValue("E2Eの参戦記録");
  await expect(page.getByText("保存していない書きかけを出しています。")).toBeVisible();
  await capturePrScreen(page, "attendance-record-draft");
  await page.getByRole("button", { name: "保存", exact: true }).evaluate((element) => element.scrollIntoView({ block: "center" }));
  await capturePrScreen(page, "attendance-record-save");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/groups/${groupId}/concerts/${concertId}$`, "u"));
  await expect(page.getByText("E2Eの参戦記録")).toBeVisible();

  await page.goto(`${origin}/groups/${groupId}/attendances/${attendanceId}/record`);
  // 記録の読み込みが終わるまで削除ボタンは出ない。保存したひとことで、記録が載ったことを見る。
  await expect(page.getByLabel("ひとこと")).toHaveValue("E2Eの参戦記録", { timeout: passkeyTimeout });
  await expect(page.getByRole("button", { name: "記録を削除" })).toBeVisible();
  await page.getByRole("button", { name: "記録を削除" }).evaluate((element) => element.scrollIntoView({ block: "center" }));
  await capturePrScreen(page, "attendance-record-delete");
  await page.getByRole("button", { name: "記録を削除" }).click();
  await expect(page.getByRole("button", { name: "削除する" })).toBeVisible();
  await capturePrScreen(page, "attendance-record-delete-confirm");
  await page.getByRole("button", { name: "やめる" }).click();

  await page.goto(`${origin}/groups/${groupId}`);
  await expect(page.getByRole("heading", { name: seededGroupName })).toBeVisible({ timeout: passkeyTimeout });
  const shelf = page.getByRole("region", { name: "行った公演" });
  await expect(shelf.getByText(concertTitle)).toBeVisible();
  await shelf.getByRole("link", { name: "すべて見る（1）" }).click();
  await expect(page).toHaveURL(new RegExp(`/me/attendances\\?tab=past$`, "u"));
  await expect(page.getByRole("heading", { name: "自分の参戦" })).toBeVisible();
  await expect(page.getByRole("link", { name: new RegExp(concertTitle, "u") })).toBeVisible();
  await expect(page.getByText("記録あり")).toBeVisible();
  const attendanceNavigation = page.getByRole("navigation", { name: "グループのナビゲーション" });
  await expect(attendanceNavigation.getByRole("link", { name: "ホーム" })).toHaveAttribute("href", `/groups/${groupId}`);
  await expect(attendanceNavigation.getByRole("link", { name: "自分" })).toHaveAttribute("aria-current", "page");
  await capturePrScreen(page, "my-attendances");

  await page.getByRole("link", { name: "アーティストごとに見る" }).click();
  await expect(page).toHaveURL(/\/me\/artist-summary$/u);
  await expect(page.getByRole("heading", { name: "アーティストごと" })).toBeVisible();
  await expect(page.getByText("E2E参戦アーティスト")).toBeVisible();
  await expect(page.getByText("1 回")).toBeVisible();
  const summaryNavigation = page.getByRole("navigation", { name: "グループのナビゲーション" });
  await expect(summaryNavigation.getByRole("link", { name: "ホーム" })).toHaveAttribute("href", `/groups/${groupId}`);
  await expect(summaryNavigation.getByRole("link", { name: "自分" })).toHaveAttribute("aria-current", "page");
  await capturePrScreen(page, "artist-summary");

  await page.getByRole("button", { name: "自分の参戦へ戻る" }).click();
  await expect(page).toHaveURL(new RegExp(`/me/attendances\\?tab=past$`, "u"));
  await expect(page.getByRole("link", { name: new RegExp(concertTitle, "u") })).toBeVisible();
});
