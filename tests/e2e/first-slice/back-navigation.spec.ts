import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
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
const ownerName = "E2E戻るオーナー";
const groupName = `E2E戻るグループ ${japanDateInput(0)}`;
const concertTitle = "E2E戻る公演";
const saleName = "E2E戻る先行";

let owner: UserSession | null = null;
let seededOwner: SeededOwner | null = null;
let concertId: string | null = null;
let applicationId: string | null = null;
let pastConcertId: string | null = null;

test.describe.configure({ mode: "serial" });

function seedConcert(groupId: string, title = concertTitle): string {
  const now = Date.now();
  const venueId = newUuid7(now + 10);
  const seededConcertId = newUuid7(now + 11);
  executeD1(
    "DB",
    `INSERT INTO catalog_venues (id, group_id, name, nearest_station)
    VALUES (${sqlText(venueId)}, ${sqlText(groupId)}, ${sqlText("E2E戻るホール")}, ${sqlText("E2E戻る駅")});
INSERT INTO catalog_concerts (id, group_id, tour_id, venue_id, title, date, doors_open_at, starts_at, official_url)
    VALUES (${sqlText(seededConcertId)}, ${sqlText(groupId)}, NULL, ${sqlText(venueId)}, ${sqlText(title)}, ${sqlText(japanDateInput(30))}, '17:30', '18:00', NULL);`,
  );
  return seededConcertId;
}

function seedPastAttendance(groupId: string, userId: string): string {
  const now = Date.now();
  const venueId = newUuid7(now + 20);
  const seededConcertId = newUuid7(now + 21);
  const attendanceId = newUuid7(now + 22);
  executeD1(
    "DB",
    `INSERT INTO catalog_venues (id, group_id, name, nearest_station)
    VALUES (${sqlText(venueId)}, ${sqlText(groupId)}, ${sqlText("E2E戻る過去ホール")}, ${sqlText("E2E戻る過去駅")});
INSERT INTO catalog_concerts (id, group_id, tour_id, venue_id, title, date, doors_open_at, starts_at, official_url)
    VALUES (${sqlText(seededConcertId)}, ${sqlText(groupId)}, NULL, ${sqlText(venueId)}, ${sqlText("E2E戻る過去公演")}, ${sqlText(japanDateInput(-1))}, '17:30', '18:00', NULL);
INSERT INTO attendance_attendances (id, user_id, group_id, concert_id, created_at)
    VALUES (${sqlText(attendanceId)}, ${sqlText(userId)}, ${sqlText(groupId)}, ${sqlText(seededConcertId)}, ${now});`,
  );
  return seededConcertId;
}

async function createApplication(page: Page, groupId: string, concert: string): Promise<string> {
  const id = newUuid7(Date.now());
  const result = await page.evaluate(async ({ path, payload }) => {
    const response = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return { status: response.status, body: await response.text() };
  }, {
    path: `/api/groups/${encodeURIComponent(groupId)}/ticket-applications`,
    payload: {
      id,
      concertId: concert,
      saleName,
      quantity: 1,
      pickupMethod: "smart",
      status: "applied",
      resultAnnouncedAt: null,
      paymentDeadline: null,
      pickupStartsAt: null,
      seatOrEntryNumber: null,
    },
  });
  expect(result.status, result.body).toBe(201);
  return id;
}

test.beforeAll(async ({ browser }) => {
  owner = await createUserSession(browser, userAgent, await createTestPushDevice("back-navigation-owner"));
  seededOwner = await seedFirstSliceOwner(owner.context, { displayName: ownerName, groupName });
  concertId = seedConcert(seededOwner.groupId);
  pastConcertId = seedPastAttendance(seededOwner.groupId, seededOwner.userId);
  await owner.page.goto(`${voidServerInfo().origin}/groups/${seededOwner.groupId}`);
  applicationId = await createApplication(owner.page, seededOwner.groupId, concertId);
});

test.afterAll(async () => {
  const currentOwner = owner;
  const currentSeededOwner = seededOwner;
  owner = null;
  seededOwner = null;
  concertId = null;
  applicationId = null;
  pastConcertId = null;
  try {
    if (currentSeededOwner !== null) cleanupFirstSliceOwner(currentSeededOwner);
  } finally {
    if (currentOwner !== null) {
      await currentOwner.context.close();
      await savePrVideo(currentOwner.page, "back-navigation-owner");
    }
  }
});

function requireSession(): { page: Page; groupId: string; concertId: string; applicationId: string } {
  if (owner === null || seededOwner === null || concertId === null || applicationId === null) throw new Error("seeded owner is missing");
  return { page: owner.page, groupId: seededOwner.groupId, concertId, applicationId };
}

function paths(groupId: string, concert: string, application: string) {
  const { origin } = voidServerInfo();
  return {
    list: `${origin}/groups/${groupId}/concerts`,
    concert: `${origin}/groups/${groupId}/concerts/${concert}`,
    application: `${origin}/groups/${groupId}/ticket-applications/${application}`,
  };
}

test("公演と申込を開いた逆順で戻る", async () => {
  const { page, groupId, concertId: concert, applicationId: application } = requireSession();
  const target = paths(groupId, concert, application);

  await page.goto(target.list);
  await page.getByRole("link", { name: new RegExp(concertTitle, "u") }).click();
  await expect(page).toHaveURL(target.concert);
  await capturePrScreen(page, "back-navigation-concert-detail");
  await page.getByRole("link", { name: new RegExp(saleName, "u") }).click();
  await expect(page).toHaveURL(target.application);
  await capturePrScreen(page, "back-navigation-ticket-detail");

  await page.getByRole("button", { name: "戻る" }).click();
  await expect(page).toHaveURL(target.concert);
  await page.getByRole("button", { name: "戻る" }).click();
  await expect(page).toHaveURL(target.list);
  await capturePrScreen(page, "back-navigation-concert-list");
});

test("一度開いた公演一覧は前の中身を出して裏で取り直す", async () => {
  const { page, groupId } = requireSession();
  const { origin } = voidServerInfo();
  const cacheConcertId = seedConcert(groupId, "E2E取り置き公演");
  const list = `${origin}/groups/${groupId}/concerts`;
  const detail = `${origin}/groups/${groupId}/concerts/${cacheConcertId}`;

  await page.goto(list);
  await page.getByRole("link", { name: /E2E取り置き公演/u }).click();
  await expect(page).toHaveURL(detail);
  await expect(page.getByRole("heading", { name: "E2E取り置き公演" })).toBeVisible();

  executeD1(
    "DB",
    `UPDATE catalog_concerts SET title = ${sqlText("E2E取り置き公演・更新")} WHERE id = ${sqlText(cacheConcertId)};`,
  );
  let releaseRequest: () => void = () => undefined;
  const requestGate = new Promise<void>((resolve) => { releaseRequest = resolve; });
  let gateRequest = true;
  await page.route("**/api/groups/*/concerts?when=upcoming", async (route) => {
    if (gateRequest) {
      gateRequest = false;
      await requestGate;
    }
    await route.continue();
  });
  try {
    await page.getByRole("button", { name: "戻る" }).click();
    await expect(page).toHaveURL(list);
    const concertLink = page.locator(`a[href$="/concerts/${cacheConcertId}"]`);
    await expect(concertLink).toContainText("E2E取り置き公演");
    await expect(concertLink).not.toContainText("・更新");

    releaseRequest();
    await expect(concertLink).toContainText("E2E取り置き公演・更新");
    await capturePrScreen(page, "navigation-cache-concert-list");
  } finally {
    releaseRequest();
    await page.unroute("**/api/groups/*/concerts?when=upcoming");
  }
});

test("直接開いた公演と申込はアプリ内の親画面へ戻る", async () => {
  const { page, groupId, concertId: concert, applicationId: application } = requireSession();
  const target = paths(groupId, concert, application);

  await page.goto(target.concert);
  await expect(page.getByRole("heading", { name: concertTitle })).toBeVisible();
  await page.getByRole("button", { name: "戻る" }).click();
  await expect(page).toHaveURL(target.list);

  await page.goto(target.application);
  await expect(page.getByRole("heading", { name: "チケット申込" })).toBeVisible();
  await page.getByRole("button", { name: "戻る" }).click();
  await expect(page).toHaveURL(target.concert);
  await page.getByRole("button", { name: "戻る" }).click();
  await expect(page).toHaveURL(target.list);
});

test("申込を追加して保存したあと、戻るは入力画面へ戻らない", async () => {
  const { page, groupId, concertId: concert, applicationId: application } = requireSession();
  const target = paths(groupId, concert, application);

  await page.goto(target.concert);
  await page.getByRole("link", { name: "申込を追加" }).click();
  await expect(page.getByRole("heading", { name: "申込を追加" })).toBeVisible();
  await page.getByRole("button", { name: "次へ" }).click();
  await page.getByRole("button", { name: "次へ" }).click();
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(/\/ticket-applications\/[0-9a-f-]+$/u);

  await page.getByRole("button", { name: "戻る" }).click();
  await expect(page).toHaveURL(target.concert);
});

test("申込を編集して保存したあと、戻るは入力画面へ戻らない", async () => {
  const { page, groupId, concertId: concert, applicationId: application } = requireSession();
  const target = paths(groupId, concert, application);

  await page.goto(target.concert);
  await page.getByRole("link", { name: new RegExp(saleName, "u") }).click();
  await expect(page).toHaveURL(target.application);
  await page.getByRole("link", { name: "編集" }).click();
  await expect(page).toHaveURL(`${target.application}?edit=1`);
  await page.getByLabel("受付名").fill(`${saleName}変更`);
  await page.getByRole("button", { name: "次へ" }).click();
  await page.getByRole("button", { name: "次へ" }).click();
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(target.application);
  await expect(page.getByRole("link", { name: "編集" })).toBeVisible();

  await page.getByRole("button", { name: "戻る" }).click();
  await expect(page).toHaveURL(target.concert);
});

test("公演を確定したあと、戻るは入力画面へ戻らない", async () => {
  const { page, groupId, concertId: concert, applicationId: application } = requireSession();
  const target = paths(groupId, concert, application);
  const title = "E2E戻る確定公演";

  await page.goto(target.list);
  await page.getByRole("link", { name: "公演を追加" }).click();
  await expect(page.getByRole("heading", { name: "公演を追加", level: 1 })).toBeVisible();
  const row = page.getByRole("region", { name: "公演1" });
  await row.getByLabel("公演名").fill(title);
  await row.getByLabel("公演日").fill(japanDateInput(31));
  await row.getByLabel("会場").selectOption("new");
  await row.getByLabel("会場名").fill("E2E戻る確定ホール");
  await page.getByRole("button", { name: "公演を確定する" }).click();
  await expect(page).toHaveURL(new RegExp(`/groups/${groupId}/concerts/[0-9a-f-]+$`, "u"), { timeout: 15_000 });
  await expect(page.getByRole("heading", { name: title })).toBeVisible();

  await page.getByRole("button", { name: "戻る" }).click();
  await expect(page).toHaveURL(target.list);
});

test("参戦記録を保存したあと、戻るは入力画面へ戻らない", async () => {
  const { page, groupId } = requireSession();
  if (pastConcertId === null) throw new Error("seeded past concert is missing");
  const { origin } = voidServerInfo();
  const list = `${origin}/groups/${groupId}/concerts`;
  const concert = `${origin}/groups/${groupId}/concerts/${pastConcertId}`;

  await page.goto(list);
  await page.getByRole("radio", { name: "過去" }).click();
  await expect(page).toHaveURL(`${list}?tab=past`);
  await capturePrScreen(page, "concert-list-past-tab");
  await page.getByRole("link", { name: /E2E戻る過去公演/u }).click();
  await expect(page).toHaveURL(concert);
  await page.getByRole("link", { name: "記録を書く" }).click();
  await expect(page.getByRole("heading", { name: "参戦記録", level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(concert);

  await page.getByRole("button", { name: "戻る" }).click();
  await expect(page).toHaveURL(`${list}?tab=past`);
});

test("申込を削除したあと、戻るは削除した申込へ戻らない", async () => {
  const { page, groupId, concertId: concert, applicationId: application } = requireSession();
  const target = paths(groupId, concert, application);

  await page.goto(target.list);
  await page.getByRole("link", { name: new RegExp(concertTitle, "u") }).click();
  await expect(page).toHaveURL(target.concert);
  await page.getByRole("link", { name: new RegExp(`${saleName}変更`, "u") }).click();
  await expect(page).toHaveURL(target.application);
  await expect(page.getByRole("heading", { name: "チケット申込" })).toBeVisible();
  await page.getByRole("button", { name: "申込を削除" }).click();
  await page.getByRole("button", { name: "削除する" }).click();
  await expect(page).toHaveURL(target.concert);

  await page.getByRole("button", { name: "戻る" }).click();
  await expect(page).toHaveURL(target.list);
});
