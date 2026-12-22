import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { newUuid7 } from "../../../src/contexts/group/index.ts";
import { japanDateInput } from "../../support/first-slice/dates.ts";
import { captureMobilePrScreen, createUserSession } from "../../support/first-slice/flows.ts";
import type { UserSession } from "../../support/first-slice/flows.ts";
import { createTestPushDevice } from "../../support/first-slice/push.ts";
import type { SeededOwner } from "../../support/first-slice/seeded-owner.ts";
import { cleanupFirstSliceOwner, seedFirstSliceOwner } from "../../support/first-slice/seeded-owner.ts";
import { executeD1, sqlText, voidServerInfo } from "../../support/first-slice/void-runtime.ts";
import { savePrVideo } from "../../support/pr-media.ts";

const userAgent = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";
const ownerName = "E2Eグッズオーナー";
const groupName = `E2Eグッズ下書きグループ ${japanDateInput(0)}`;
const concertTitle = "E2Eグッズ下書き公演";
const tourName = "E2Eグッズツアー";
const venueName = "E2Eグッズホール";
const pngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAKAAAABkCAIAAACO1KzYAAABUUlEQVR42u3c2VECAABDwVSCggrigSLeN94KaspOWfbgZ+bNbB2rDIxiyoZRTNk0iilDo5gyMoopW0YxZdsopuwYxZSxUUyZGMWUXaOYMjWKKXtGMWXfKKYcGMWUQ6OYMjOKKUdGMeXYKKbMjWLKiVFMWRjFlFOjmHJmFFPOjWLKhVFMuTSKKVdGMeXaKKbcGMWUW6OYcmcUU+6NYsqDUUx5NIopS6OY8mQUU56NYsqLUUx5NYopb0Yx5d0opnwYxZRPo5jyZRRTVkYxZW0UU76NYsqPUUz5NYqJE53xHYzvYHwH4zsY38H4DsZ3xncwvoPxHYzvYHwH4zsY3xnfwfgOxncwvoPxHYzvYHwH4zvjOxjfwfgOxncwvoPxHYzvjO9gfAfjOxjfwfgOxncwvjO+g/EdjO9gfAfjOxjfwfgOxnfGdzC+g/EdjO9gfMc//QEgVa8AMdq0bAAAAABJRU5ErkJggg==";

let owner: UserSession | null = null;
let seededOwner: SeededOwner | null = null;
let concertId: string | null = null;

function seedTourConcert(groupId: string): string {
  const now = Date.now();
  const venueId = newUuid7(now + 10);
  const tourId = newUuid7(now + 11);
  const seededConcertId = newUuid7(now + 12);
  executeD1(
    "DB",
    `INSERT INTO catalog_venues (id, group_id, name, nearest_station)
    VALUES (${sqlText(venueId)}, ${sqlText(groupId)}, ${sqlText(venueName)}, ${sqlText("E2Eグッズ駅")});
INSERT INTO catalog_tours (id, group_id, name, merch_sales_info, official_url)
    VALUES (${sqlText(tourId)}, ${sqlText(groupId)}, ${sqlText(tourName)}, ${sqlText("開場後")}, ${sqlText("https://example.invalid/tour")});
INSERT INTO catalog_concerts (id, group_id, tour_id, venue_id, title, date, doors_open_at, starts_at, official_url)
    VALUES (${sqlText(seededConcertId)}, ${sqlText(groupId)}, ${sqlText(tourId)}, ${sqlText(venueId)}, ${sqlText(concertTitle)}, ${sqlText(japanDateInput(30))}, '17:30', '18:00', ${sqlText("https://example.invalid/concert")});`,
  );
  return seededConcertId;
}

test.beforeAll(async ({ browser }) => {
  owner = await createUserSession(browser, userAgent, await createTestPushDevice("merch-draft-owner"));
  seededOwner = await seedFirstSliceOwner(owner.context, { displayName: ownerName, groupName });
  concertId = seedTourConcert(seededOwner.groupId);
});

test.afterAll(async () => {
  const currentOwner = owner;
  const currentSeededOwner = seededOwner;
  owner = null;
  seededOwner = null;
  concertId = null;
  try {
    if (currentSeededOwner !== null) cleanupFirstSliceOwner(currentSeededOwner);
  } finally {
    if (currentOwner !== null) {
      await currentOwner.context.close();
      await savePrVideo(currentOwner.page, "merch-draft-owner");
    }
  }
});

function requirePage(): Page {
  if (owner === null) throw new Error("owner session is missing");
  return owner.page;
}

function requireIds(): { groupId: string; concertId: string } {
  if (seededOwner === null || concertId === null) throw new Error("seeded concert is missing");
  return { groupId: seededOwner.groupId, concertId };
}

async function blurBeforeCapture(page: Page): Promise<void> {
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    window.scrollTo(0, 0);
  });
}

async function cropLoadedImage(page: Page): Promise<void> {
  await page.locator('input[type="file"]').setInputFiles({
    name: "goods-lineup.png",
    mimeType: "image/png",
    buffer: Buffer.from(pngBase64, "base64"),
  });
  await expect(page.getByRole("dialog", { name: "写真の切り抜き" })).toBeVisible();
  await page.getByRole("button", { name: "切り抜く", exact: true }).click();
  await page.getByRole("button", { name: "閉じる" }).click();
  await expect(page.getByRole("dialog", { name: "写真の切り抜き" })).toBeHidden();
}

test("S-14: 切り抜きと入力の画面を撮り、写真なしで確定できる", async () => {
  const page = requirePage();
  const { groupId, concertId: concert } = requireIds();
  const { origin } = voidServerInfo();
  const draftUrl = `${origin}/groups/${groupId}/concerts/${concert}/merch-drafts/new`;

  await page.goto(draftUrl);
  await expect(page.getByRole("heading", { name: "品目を追加" })).toBeVisible();
  await expect(page.getByText("ツアー", { exact: true })).toBeVisible();
  await expect(page.getByText("この公演", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "確定する" }).click();
  await expect(page.getByText("品名を入力してください。")).toBeVisible();
  await captureMobilePrScreen(page, "merch-draft-error");

  await page.getByLabel("品名").fill("E2Eタオル");
  await page.getByLabel("価格（円）").fill("2500");
  await blurBeforeCapture(page);
  await captureMobilePrScreen(page, "merch-draft");
  await cropLoadedImage(page);
  await expect(page.getByRole("img", { name: "品目の写真" })).toBeVisible();
  await blurBeforeCapture(page);
  await captureMobilePrScreen(page, "merch-draft-cropped");

  await page.goto(draftUrl);
  await expect(page.getByRole("heading", { name: "品目を追加" })).toBeVisible();
  await page.getByLabel("品名").fill("E2E写真なしペンライト");
  await page.getByLabel("価格（円）").fill("3000");
  await page.getByRole("button", { name: "確定する" }).click();
  await expect(page).toHaveURL(new RegExp(`/groups/${groupId}/concerts/${concert}/merch$`, "u"));

  const rows = executeD1(
    "DB",
    `SELECT name, price FROM merch_items WHERE group_id = ${sqlText(groupId)};
SELECT count(*) AS count FROM merch_drafts WHERE group_id = ${sqlText(groupId)};`,
  ).flatMap((result) => result.results);
  const items = rows.filter((row) => typeof row.name === "string");
  const draftCounts = rows.filter((row) => typeof row.count === "number");
  expect(items).toEqual([expect.objectContaining({ name: "E2E写真なしペンライト", price: 3000 })]);
  expect(draftCounts[0]).toEqual(expect.objectContaining({ count: 0 }));
});

test("S-14: 写真を切り抜いて確定できる", async () => {
  const page = requirePage();
  const { groupId, concertId: concert } = requireIds();
  const { origin } = voidServerInfo();
  const draftUrl = `${origin}/groups/${groupId}/concerts/${concert}/merch-drafts/new`;

  await page.goto(draftUrl);
  await expect(page.getByRole("heading", { name: "品目を追加" })).toBeVisible();
  await cropLoadedImage(page);
  await expect(page.getByRole("img", { name: "品目の写真" })).toBeVisible();
  await page.getByLabel("品名").fill("E2E写真つきTシャツ");
  await page.getByLabel("価格（円）").fill("4500");

  const draftsPath = `/api/groups/${groupId}/merch-drafts`;
  const createResponsePromise = page.waitForResponse((response) => {
    const pathname = new URL(response.url()).pathname;
    return response.request().method() === "POST" && pathname === draftsPath;
  });
  const confirmResponsePromise = page.waitForResponse((response) => {
    const pathname = new URL(response.url()).pathname;
    return response.request().method() === "POST" && pathname.startsWith(`${draftsPath}/`) && pathname.endsWith("/confirm");
  });
  await page.getByRole("button", { name: "確定する" }).click();
  const [createResponse, confirmResponse] = await Promise.all([createResponsePromise, confirmResponsePromise]);

  expect(createResponse.status()).toBe(201);
  expect(confirmResponse.status()).toBe(201);
  const confirmedBody = await confirmResponse.json() as { item?: { imageUrl?: unknown } };
  expect(typeof confirmedBody.item?.imageUrl).toBe("string");
  await expect(page.getByRole("dialog", { name: "次の品目を切り抜きますか。" })).toBeVisible();

  const itemRows = executeD1(
    "DB",
    `SELECT image_key AS imageKey FROM merch_items WHERE group_id = ${sqlText(groupId)} AND name = 'E2E写真つきTシャツ';`,
  )[0]?.results ?? [];
  expect(itemRows).toHaveLength(1);
  expect(typeof itemRows[0]?.imageKey).toBe("string");

  await page.getByRole("button", { name: "グッズリストへ" }).click();
  await expect(page).toHaveURL(new RegExp(`/groups/${groupId}/concerts/${concert}/merch$`, "u"));
});
