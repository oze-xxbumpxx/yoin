import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { japanDateInput } from "../../support/first-slice/dates.ts";
import { captureMobilePrScreen, createUserSession } from "../../support/first-slice/flows.ts";
import type { UserSession } from "../../support/first-slice/flows.ts";
import { createTestPushDevice } from "../../support/first-slice/push.ts";
import { capturePrScreen, savePrVideo } from "../../support/pr-media.ts";
import type { SeededMember, SeededOwner } from "../../support/first-slice/seeded-owner.ts";
import {
  cleanupFirstSliceMember,
  cleanupFirstSliceOwner,
  seedFirstSliceMember,
  seedFirstSliceOwner,
} from "../../support/first-slice/seeded-owner.ts";
import { voidServerInfo } from "../../support/first-slice/void-runtime.ts";

const ownerUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";
const memberUserAgent = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";
const passkeyTimeout = 15_000;
const ownerName = "E2E参戦オーナー";
const memberName = "E2E参戦メンバー";
const groupName = `E2E参戦知らせグループ ${japanDateInput(0)}`;

let owner: UserSession | null = null;
let member: UserSession | null = null;
let seededOwner: SeededOwner | null = null;
let seededMember: SeededMember | null = null;

test.beforeAll(async ({ browser }) => {
  owner = await createUserSession(browser, ownerUserAgent, await createTestPushDevice("attendance-owner"));
  member = await createUserSession(browser, memberUserAgent, await createTestPushDevice("attendance-member"));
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
      if (currentSeededMember !== null) cleanupFirstSliceMember(currentSeededMember);
    } finally {
      if (currentSeededOwner !== null) cleanupFirstSliceOwner(currentSeededOwner);
    }
  } finally {
    if (currentOwner !== null) {
      await currentOwner.context.close();
      await savePrVideo(currentOwner.page, "attendance-owner");
    }
    if (currentMember !== null) {
      await currentMember.context.close();
      await savePrVideo(currentMember.page, "attendance-member");
    }
  }
});

function requireOwner(): UserSession {
  if (owner === null) throw new Error("owner session is missing");
  return owner;
}

function requireMember(): UserSession {
  if (member === null) throw new Error("member session is missing");
  return member;
}

function requireSeededOwner(): SeededOwner {
  if (seededOwner === null) throw new Error("seeded owner is missing");
  return seededOwner;
}

type ConcertInput = {
  startsAt?: string;
  title: string;
  date: string;
  venueName: string;
  artistName: string;
};

async function createConcertAtDate(page: Page, groupId: string, input: ConcertInput): Promise<string> {
  await page.getByRole("navigation", { name: "グループのナビゲーション" }).getByRole("link", { name: "公演" }).click();
  await expect(page.getByRole("heading", { name: "公演", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "公演を追加" }).click();
  await expect(page.getByRole("heading", { name: "公演を追加", level: 1 })).toBeVisible();
  const row = page.getByRole("region", { name: "公演1" });
  await row.getByLabel("公演名").fill(input.title);
  await row.getByLabel("公演日").fill(input.date);
  await row.getByLabel("開場").fill(input.startsAt ?? "17:30");
  await row.getByLabel("開演").fill(input.startsAt ?? "18:00");
  await row.getByLabel("公演の公式サイトのURL").fill("https://example.invalid/concert");
  await row.getByLabel("会場").selectOption("new");
  await row.getByLabel("会場名").fill(input.venueName);
  await row.getByLabel("最寄り駅").fill("E2E駅");
  await row.getByRole("button", { name: "アーティストを追加" }).click();
  const inputMethod = row.getByLabel("入力方法");
  if ((await inputMethod.count()) > 0) await inputMethod.selectOption("new");
  await row.getByLabel("アーティスト名").fill(input.artistName);
  await page.getByRole("button", { name: "公演を確定する" }).click();
  await expect(page).toHaveURL(new RegExp(`/groups/${groupId}/concerts/[0-9a-f-]+$`, "u"), { timeout: passkeyTimeout });
  await expect(page.getByRole("heading", { name: input.title })).toBeVisible();
  return page.url();
}

async function saveSetlist(page: Page, groupId: string, concertId: string, titles: string[]): Promise<void> {
  const result = await page.evaluate(async ({ path, items }) => {
    const response = await fetch(path, {
      method: "PUT",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        version: 0,
        items: items.map((title) => ({ title, artistId: null, note: null })),
      }),
    });
    return { status: response.status, body: await response.text() };
  }, {
    path: `/api/groups/${encodeURIComponent(groupId)}/concerts/${encodeURIComponent(concertId)}/setlist`,
    items: titles,
  });
  expect(result.status, result.body).toBe(200);
}

async function pressAttendance(page: Page, concertUrl: string, title: string, label: "行く" | "行った"): Promise<void> {
  await page.goto(concertUrl);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  const button = page.getByRole("button", { name: label, exact: true });
  await expect(button).toHaveAttribute("aria-pressed", "false");
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText(`1人が${label}`)).toBeVisible();
}

test("AX-01: 2人で参戦と同行者の知らせを通し、参戦の画面を撮る", async () => {
  const ownerSession = requireOwner();
  const memberSession = requireMember();
  const ownerPage = ownerSession.page;
  const memberPage = memberSession.page;
  const { origin } = voidServerInfo();
  const groupId = requireSeededOwner().groupId;

  const futureTitle = `E2E未来の参戦公演 ${japanDateInput(30)}`;
  const todayTitle = `E2E今日の参戦公演 ${japanDateInput(0)}`;
  const yesterdayTitle = `E2E昨日の参戦公演 ${japanDateInput(-1)}`;
  const futureArtist = "E2E未来アーティスト";
  const todayArtist = "E2E今日アーティスト";
  const yesterdayArtist = "E2E昨日アーティスト";

  await ownerPage.goto(`${origin}/groups/${groupId}`);
  await expect(ownerPage.getByRole("heading", { name: groupName })).toBeVisible();
  await expect(ownerPage.getByText("公演はまだありません。")).toBeVisible();
  await expect(ownerPage.getByRole("region", { name: "行った公演" })).toHaveCount(0);
  await captureMobilePrScreen(ownerPage, "attendance-e2e-home-zero");

  const futureUrl = await createConcertAtDate(ownerPage, groupId, {
    title: futureTitle,
    date: japanDateInput(30),
    venueName: "E2E未来ホール",
    artistName: futureArtist,
  });
  const todayUrl = await createConcertAtDate(ownerPage, groupId, {
    title: todayTitle,
    date: japanDateInput(0),
    venueName: "E2E今日ホール",
    artistName: todayArtist,
    // 開演を0時にして、試験を流す時刻にかかわらず「行った」になるようにする。
    startsAt: "00:00",
  });
  const yesterdayUrl = await createConcertAtDate(ownerPage, groupId, {
    title: yesterdayTitle,
    date: japanDateInput(-1),
    venueName: "E2E昨日ホール",
    artistName: yesterdayArtist,
  });
  const yesterdayConcertId = yesterdayUrl.split("/").at(-1) ?? "";
  if (yesterdayConcertId === "") throw new Error("yesterday concert id is missing");
  await saveSetlist(ownerPage, groupId, yesterdayConcertId, ["E2E昨日の開幕の曲", "E2E昨日の終わりの曲"]);

  await pressAttendance(ownerPage, futureUrl, futureTitle, "行く");
  await memberPage.goto(futureUrl);
  await expect(memberPage.getByRole("heading", { name: futureTitle })).toBeVisible();
  await expect(memberPage.getByText("1人が行く")).toBeVisible();
  await captureMobilePrScreen(memberPage, "attendance-e2e-future-concert");

  await ownerPage.goto(`${futureUrl}/edit`);
  await expect(ownerPage.getByRole("heading", { name: "公演の編集" })).toBeVisible();
  const blocker = ownerPage.getByText("この公演は削除できません。参戦が1人あります。");
  await expect(blocker).toBeVisible();
  await expect(ownerPage.getByRole("button", { name: "公演を削除" })).toHaveCount(0);
  await blocker.scrollIntoViewIfNeeded();
  await capturePrScreen(ownerPage, "attendance-e2e-edit-blocker");

  await ownerPage.goto(`${origin}/groups/${groupId}`);
  const attendancePrompt = ownerPage.getByRole("region", { name: `${yesterdayTitle}に行きましたか` });
  await expect(attendancePrompt.getByRole("button", { name: "行った" })).toBeVisible();
  await captureMobilePrScreen(ownerPage, "home-attendance-prompt");

  await pressAttendance(ownerPage, todayUrl, todayTitle, "行った");
  await ownerPage.getByRole("link", { name: "記録を書く" }).click();
  await expect(ownerPage.getByRole("heading", { name: todayTitle })).toBeVisible();
  await ownerPage.getByLabel("座席").fill("アリーナA2");
  await ownerPage.getByLabel("ひとこと").fill("E2E同行の記録");
  const companions = ownerPage.getByRole("region", { name: "同行者" });
  const memberCompanion = companions.getByRole("button", { name: memberName, exact: true });
  await memberCompanion.click();
  // 選んだメンバーは上の一覧に移り、選ぶ札からは消える。
  await expect(memberCompanion).toHaveCount(0);
  await expect(companions.getByRole("button", { name: `${memberName}を外す` })).toBeVisible();
  await capturePrScreen(ownerPage, "attendance-e2e-record");
  await ownerPage.getByRole("button", { name: "保存" }).click();
  await expect(ownerPage).toHaveURL(new RegExp(`/groups/${groupId}/concerts/[0-9a-f-]+$`, "u"), { timeout: passkeyTimeout });

  await memberPage.goto(todayUrl);
  await expect(memberPage.getByRole("heading", { name: todayTitle })).toBeVisible();
  const invitation = memberPage.getByRole("region", { name: "同行者に入れられた知らせ" });
  await expect(invitation.getByText(`${ownerName}さんが同行者に入れました`)).toBeVisible();
  await invitation.getByRole("button", { name: "行ったにする" }).click();
  await expect(memberPage.getByText("2人が行った")).toBeVisible();
  await capturePrScreen(memberPage, "attendance-e2e-today-concert");

  await pressAttendance(ownerPage, yesterdayUrl, yesterdayTitle, "行った");
  await ownerPage.goto(`${origin}/groups/${groupId}`);
  await expect(ownerPage.getByRole("heading", { name: groupName })).toBeVisible();
  const shelf = ownerPage.getByRole("region", { name: "行った公演" });
  await expect(shelf.getByText(yesterdayTitle)).toBeVisible();
  await expect(shelf.getByText("記録を書く")).toBeVisible();
  // iPhoneの上端のぼやけを隠す帯が、本番と同じVoidの画面に出ている
  await expect(ownerPage.locator(".status-bar-cover")).toHaveCount(1);
  // ステータスバーの指定が無いとsafe-areaは0になる。そのときも帯の高さが残る
  await expect(ownerPage.locator(".status-bar-cover")).toHaveCSS("height", "12px");
  await capturePrScreen(ownerPage, "attendance-e2e-shelf-ticket");

  const shelfCard = shelf.getByRole("link", { name: new RegExp(yesterdayTitle, "u") });
  await expect(shelfCard).toHaveAttribute("href", new RegExp(`/groups/${groupId}/attendances/[^/]+/record$`, "u"));
  await shelfCard.click();
  await expect(ownerPage).toHaveURL(new RegExp(`/groups/${groupId}/attendances/[^/]+/record$`, "u"));
  await expect(ownerPage.getByRole("heading", { name: yesterdayTitle })).toBeVisible();
  await capturePrScreen(ownerPage, "attendance-e2e-record-shortcut");
  await ownerPage.goBack();
  await expect(ownerPage.getByRole("heading", { name: groupName })).toBeVisible();
  await expect(shelf.getByText(yesterdayTitle)).toBeVisible();

  await shelf.getByRole("link", { name: "すべて見る（1）" }).click();
  await expect(ownerPage).toHaveURL(/\/me\/attendances\?tab=past$/u);
  await expect(ownerPage.getByRole("heading", { name: "自分の参戦" })).toBeVisible();
  await expect(ownerPage.getByRole("link", { name: new RegExp(yesterdayTitle, "u") }))
    .toHaveAttribute("href", new RegExp(`/groups/${groupId}/attendances/[^/]+/record$`, "u"));
  await captureMobilePrScreen(ownerPage, "attendance-e2e-my-attendances");

  await ownerPage.getByRole("link", { name: "アーティストごとに見る" }).click();
  await expect(ownerPage).toHaveURL(/\/me\/artist-summary$/u);
  await expect(ownerPage.getByRole("heading", { name: "アーティストごと" })).toBeVisible();
  await expect(ownerPage.getByText(yesterdayArtist)).toBeVisible();
  await expect(ownerPage.getByText("1 回")).toBeVisible();
  await capturePrScreen(ownerPage, "attendance-e2e-artist-summary");

  await ownerPage.getByRole("button", { name: `${yesterdayArtist}の参戦日付を開く` }).click();
  const summaryDates = ownerPage.getByRole("list", { name: `${yesterdayArtist}の参戦日付` });
  const concertLink = summaryDates.getByRole("link", { name: new RegExp(yesterdayTitle, "u") });
  await expect(concertLink).toBeVisible();
  await capturePrScreen(ownerPage, "attendance-e2e-artist-summary-expanded");
  await concertLink.click();
  await expect(ownerPage).toHaveURL(new RegExp(`/groups/${groupId}/concerts/[0-9a-f-]+$`, "u"));
  await expect(ownerPage.getByRole("heading", { name: yesterdayTitle })).toBeVisible();
  await expect(ownerPage.getByText("E2E昨日の開幕の曲")).toBeVisible();
  await captureMobilePrScreen(ownerPage, "attendance-e2e-past-concert");
});
