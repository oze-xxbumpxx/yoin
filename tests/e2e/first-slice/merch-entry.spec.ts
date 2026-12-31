import { expect, test } from "@playwright/test";
import type { APIRequestContext, APIResponse, Page } from "@playwright/test";
import { newUuid7 } from "../../../src/contexts/group/index.ts";
import { japanDateInput } from "../../support/first-slice/dates.ts";
import { captureMobilePrScreen, createUserSession } from "../../support/first-slice/flows.ts";
import type { UserSession } from "../../support/first-slice/flows.ts";
import { createTestPushDevice } from "../../support/first-slice/push.ts";
import { cleanupFirstSliceOwner, seedFirstSliceOwner } from "../../support/first-slice/seeded-owner.ts";
import type { SeededOwner } from "../../support/first-slice/seeded-owner.ts";
import { executeD1, sqlText, voidServerInfo } from "../../support/first-slice/void-runtime.ts";
import { savePrVideo } from "../../support/pr-media.ts";

const userAgent = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";
const ownerName = "E2Eグッズ入口オーナー";
const groupName = `E2Eグッズ入口グループ ${japanDateInput(0)}`;
const concertTitle = "E2Eグッズ入口公演";
const tourName = "E2Eグッズ入口ツアー";
const venueName = "E2Eグッズ入口ホール";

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
    VALUES (${sqlText(venueId)}, ${sqlText(groupId)}, ${sqlText(venueName)}, ${sqlText("E2Eグッズ入口駅")});
INSERT INTO catalog_tours (id, group_id, name, merch_sales_info, official_url)
    VALUES (${sqlText(tourId)}, ${sqlText(groupId)}, ${sqlText(tourName)}, NULL, NULL);
INSERT INTO catalog_concerts (id, group_id, tour_id, venue_id, title, date, doors_open_at, starts_at, official_url)
    VALUES (${sqlText(seededConcertId)}, ${sqlText(groupId)}, ${sqlText(tourId)}, ${sqlText(venueId)}, ${sqlText(concertTitle)}, ${sqlText(japanDateInput(30))}, '17:30', '18:00', NULL);`,
  );
  return seededConcertId;
}

async function expectStatus(response: APIResponse, status: number): Promise<void> {
  const body = await response.text();
  expect(response.status(), body).toBe(status);
}

async function postJson(request: APIRequestContext, url: string, data: unknown, status: number): Promise<void> {
  await expectStatus(await request.post(url, { data, headers: { Origin: voidServerInfo().origin } }), status);
}

async function putJson(request: APIRequestContext, url: string, data: unknown): Promise<void> {
  await expectStatus(await request.put(url, { data, headers: { Origin: voidServerInfo().origin } }), 200);
}

async function createMerchItem(request: APIRequestContext, groupId: string, concert: string, input: {
  name: string;
  price: number;
  idOffset: number;
}): Promise<string> {
  const { origin } = voidServerInfo();
  const now = Date.now() + input.idOffset;
  const draftId = newUuid7(now);
  const itemId = newUuid7(now + 1);
  await postJson(request, `${origin}/api/groups/${groupId}/merch-drafts`, {
    id: draftId,
    name: input.name,
    price: input.price,
    owner: { kind: "concert", id: concert },
  }, 201);
  await postJson(request, `${origin}/api/groups/${groupId}/merch-drafts/${draftId}/confirm`, { itemId }, 201);
  return itemId;
}

async function seedMerchEntry(): Promise<void> {
  if (owner === null || seededOwner === null || concertId === null) throw new Error("seeded merch entry prerequisites are missing");
  const { origin } = voidServerInfo();
  const request = owner.context.request;
  const groupId = seededOwner.groupId;
  const concert = concertId;
  const inputs = [
    { name: "E2E入口Tシャツ", price: 5000, idOffset: 100 },
    { name: "E2E入口タオル", price: 2500, idOffset: 200 },
    { name: "E2E入口ペンライト", price: 4000, idOffset: 300 },
  ];
  const itemIds: string[] = [];
  for (const input of inputs) itemIds.push(await createMerchItem(request, groupId, concert, input));
  for (const [index, itemId] of itemIds.entries()) {
    await putJson(request, `${origin}/api/groups/${groupId}/concerts/${concert}/merch-list/requests/${itemId}`, { quantity: index + 1 });
  }
  for (const itemId of itemIds.slice(0, 2)) {
    await putJson(request, `${origin}/api/groups/${groupId}/concerts/${concert}/merch-list/buyers/${itemId}`, { userId: seededOwner.userId });
  }

  const summaryResponse = await request.get(`${origin}/api/groups/${groupId}/concerts/${concert}/merch-summary`);
  await expectStatus(summaryResponse, 200);
  expect(await summaryResponse.json()).toEqual({ itemCount: 3, myPurchaseCount: 2 });
}

test.beforeAll(async ({ browser }) => {
  owner = await createUserSession(browser, userAgent, await createTestPushDevice("merch-entry-owner"));
  seededOwner = await seedFirstSliceOwner(owner.context, { displayName: ownerName, groupName });
  concertId = seedTourConcert(seededOwner.groupId);
  await seedMerchEntry();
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
      await savePrVideo(currentOwner.page, "merch-entry-owner");
    }
  }
});

function requireSession(): { page: Page; groupId: string; concertId: string } {
  if (owner === null || seededOwner === null || concertId === null) throw new Error("seeded owner is missing");
  return { page: owner.page, groupId: seededOwner.groupId, concertId };
}

test("MX-05: S-07のグッズ入口に品目の数と買う物の数を出して撮る", async () => {
  const { page, groupId, concertId: concert } = requireSession();
  const concertPath = `${voidServerInfo().origin}/groups/${groupId}/concerts/${concert}`;

  await page.goto(concertPath);
  // ログイン確認が終わるまで公演名は出ない。確認が5秒を超えると既定の待ちでは足りない。
  await expect(page.getByRole("heading", { name: concertTitle })).toBeVisible({ timeout: 15_000 });
  const entry = page.getByRole("link", { name: "グッズ、品目3件、買う物2件" });
  await expect(entry).toBeVisible();
  await expect(entry).toContainText("グッズ3件");
  await expect(entry).toContainText("買う物2件");
  await captureMobilePrScreen(page, "merch-entry-concert");

  await entry.click();
  await expect(page).toHaveURL(`${concertPath}/merch`);
  await expect(page.getByRole("heading", { name: "グッズ", exact: true })).toBeVisible();
});
