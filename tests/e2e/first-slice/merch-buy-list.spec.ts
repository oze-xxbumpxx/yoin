import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { newUuid7 } from "../../../src/contexts/group/index.ts";
import { japanDateInput } from "../../support/first-slice/dates.ts";
import { captureMobilePrScreen, createUserSession } from "../../support/first-slice/flows.ts";
import type { UserSession } from "../../support/first-slice/flows.ts";
import { createTestPushDevice } from "../../support/first-slice/push.ts";
import type { SeededMember, SeededOwner } from "../../support/first-slice/seeded-owner.ts";
import {
  cleanupFirstSliceMember,
  cleanupFirstSliceOwner,
  seedFirstSliceMember,
  seedFirstSliceOwner,
} from "../../support/first-slice/seeded-owner.ts";
import { executeD1, sqlText, voidServerInfo } from "../../support/first-slice/void-runtime.ts";
import { savePrVideo } from "../../support/pr-media.ts";

const userAgent = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";
const ownerName = "E2E買う物オーナー";
const memberName = "まい";
const groupName = `E2E買う物グループ ${japanDateInput(0)}`;
const concertTitle = "E2E買う物公演";
const emptyConcertTitle = "E2E買う物空の公演";
const tourName = "E2E買う物ツアー";
const venueName = "E2E買う物ホール";

let owner: UserSession | null = null;
let seededOwner: SeededOwner | null = null;
let seededMember: SeededMember | null = null;
let concertId: string | null = null;
let emptyConcertId: string | null = null;

function seedTourConcerts(groupId: string): { concertId: string; emptyConcertId: string; tourId: string } {
  const now = Date.now();
  const venueId = newUuid7(now + 10);
  const tourId = newUuid7(now + 11);
  const seededConcertId = newUuid7(now + 12);
  const seededEmptyConcertId = newUuid7(now + 13);
  executeD1(
    "DB",
    `INSERT INTO catalog_venues (id, group_id, name, nearest_station)
    VALUES (${sqlText(venueId)}, ${sqlText(groupId)}, ${sqlText(venueName)}, ${sqlText("E2E買う物駅")});
INSERT INTO catalog_tours (id, group_id, name, merch_sales_info, official_url)
    VALUES (${sqlText(tourId)}, ${sqlText(groupId)}, ${sqlText(tourName)}, ${sqlText("開場後")}, ${sqlText("https://example.invalid/tour")});
INSERT INTO catalog_concerts (id, group_id, tour_id, venue_id, title, date, doors_open_at, starts_at, official_url)
    VALUES (${sqlText(seededConcertId)}, ${sqlText(groupId)}, ${sqlText(tourId)}, ${sqlText(venueId)}, ${sqlText(concertTitle)}, ${sqlText(japanDateInput(30))}, '17:30', '18:00', ${sqlText("https://example.invalid/concert")});
INSERT INTO catalog_concerts (id, group_id, tour_id, venue_id, title, date, doors_open_at, starts_at, official_url)
    VALUES (${sqlText(seededEmptyConcertId)}, ${sqlText(groupId)}, ${sqlText(tourId)}, ${sqlText(venueId)}, ${sqlText(emptyConcertTitle)}, ${sqlText(japanDateInput(31))}, '17:30', '18:00', ${sqlText("https://example.invalid/concert")});`,
  );
  return { concertId: seededConcertId, emptyConcertId: seededEmptyConcertId, tourId };
}

function seedBuyList(groupId: string, concert: string, tourId: string, ownerUserId: string, memberUserId: string): void {
  const now = Date.now();
  const listId = newUuid7(now + 20);
  const tshirtId = newUuid7(now + 21);
  const towelId = newUuid7(now + 22);
  const penlightId = newUuid7(now + 23);
  executeD1(
    "DB",
    `INSERT INTO merch_lists (id, group_id, concert_id)
    VALUES (${sqlText(listId)}, ${sqlText(groupId)}, ${sqlText(concert)});
INSERT INTO merch_items (id, group_id, tour_id, concert_id, name, price, image_key, position)
    VALUES (${sqlText(tshirtId)}, ${sqlText(groupId)}, ${sqlText(tourId)}, NULL, 'Tシャツ', 5000, NULL, 1);
INSERT INTO merch_items (id, group_id, tour_id, concert_id, name, price, image_key, position)
    VALUES (${sqlText(towelId)}, ${sqlText(groupId)}, ${sqlText(tourId)}, NULL, 'タオル', 2500, NULL, 2);
INSERT INTO merch_items (id, group_id, tour_id, concert_id, name, price, image_key, position)
    VALUES (${sqlText(penlightId)}, ${sqlText(groupId)}, ${sqlText(tourId)}, NULL, 'ペンライト', 4000, NULL, 3);
INSERT INTO merch_buyers (merch_list_id, merch_item_id, user_id, purchase_status)
    VALUES (${sqlText(listId)}, ${sqlText(tshirtId)}, ${sqlText(ownerUserId)}, 'bought');
INSERT INTO merch_buyers (merch_list_id, merch_item_id, user_id, purchase_status)
    VALUES (${sqlText(listId)}, ${sqlText(towelId)}, ${sqlText(ownerUserId)}, 'sold_out');
INSERT INTO merch_buyers (merch_list_id, merch_item_id, user_id, purchase_status)
    VALUES (${sqlText(listId)}, ${sqlText(penlightId)}, ${sqlText(ownerUserId)}, NULL);
INSERT INTO merch_requests (id, merch_list_id, merch_item_id, requested_by, quantity)
    VALUES (${sqlText(newUuid7(now + 30))}, ${sqlText(listId)}, ${sqlText(tshirtId)}, ${sqlText(ownerUserId)}, 1);
INSERT INTO merch_requests (id, merch_list_id, merch_item_id, requested_by, quantity)
    VALUES (${sqlText(newUuid7(now + 31))}, ${sqlText(listId)}, ${sqlText(tshirtId)}, ${sqlText(memberUserId)}, 2);
INSERT INTO merch_requests (id, merch_list_id, merch_item_id, requested_by, quantity)
    VALUES (${sqlText(newUuid7(now + 32))}, ${sqlText(listId)}, ${sqlText(towelId)}, ${sqlText(memberUserId)}, 2);
INSERT INTO merch_requests (id, merch_list_id, merch_item_id, requested_by, quantity)
    VALUES (${sqlText(newUuid7(now + 33))}, ${sqlText(listId)}, ${sqlText(penlightId)}, ${sqlText(memberUserId)}, 1);`,
  );
}

test.beforeAll(async ({ browser }) => {
  owner = await createUserSession(browser, userAgent, await createTestPushDevice("merch-buy-list-owner"));
  seededOwner = await seedFirstSliceOwner(owner.context, { displayName: ownerName, groupName });
  const memberContext = await browser.newContext();
  try {
    seededMember = await seedFirstSliceMember(memberContext, { displayName: memberName, groupId: seededOwner.groupId });
  } finally {
    await memberContext.close();
  }
  const seeded = seedTourConcerts(seededOwner.groupId);
  concertId = seeded.concertId;
  emptyConcertId = seeded.emptyConcertId;
  seedBuyList(seededOwner.groupId, seeded.concertId, seeded.tourId, seededOwner.userId, seededMember.userId);
});

test.afterAll(async () => {
  const currentOwner = owner;
  const currentSeededOwner = seededOwner;
  const currentSeededMember = seededMember;
  owner = null;
  seededOwner = null;
  seededMember = null;
  concertId = null;
  emptyConcertId = null;
  try {
    if (currentSeededMember !== null) cleanupFirstSliceMember(currentSeededMember);
  } finally {
    try {
      if (currentSeededOwner !== null) cleanupFirstSliceOwner(currentSeededOwner);
    } finally {
      if (currentOwner !== null) {
        await currentOwner.context.close();
        await savePrVideo(currentOwner.page, "merch-buy-list-owner");
      }
    }
  }
});

function requirePage(): Page {
  if (owner === null) throw new Error("owner session is missing");
  return owner.page;
}

function requireIds(): { groupId: string; concertId: string; emptyConcertId: string } {
  if (seededOwner === null || concertId === null || emptyConcertId === null) throw new Error("seeded buy list is missing");
  return { groupId: seededOwner.groupId, concertId, emptyConcertId };
}

async function actAndExpectPurchaseStatusResponse(page: Page, action: () => Promise<void>): Promise<void> {
  const responsePromise = page.waitForResponse((response) => {
    const pathname = new URL(response.url()).pathname;
    return response.request().method() === "PUT" && /\/merch-list\/buyers\/[^/]+\/purchase-status$/.test(pathname);
  });
  await action();
  const response = await responsePromise;
  expect(response.status()).toBe(200);
}

test("S-16: 買う物の内訳と合計を表示し、売り切れにすると合計が切り替わる", async () => {
  const page = requirePage();
  const { groupId, concertId: concert } = requireIds();
  const { origin } = voidServerInfo();

  await page.goto(`${origin}/groups/${groupId}/concerts/${concert}/merch/buy`);
  await expect(page.getByRole("heading", { name: "買う物", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "合計" })).toContainText("¥19,000");
  await expect(page.getByRole("region", { name: "合計" })).toContainText("全品の合計");
  await expect(page.getByRole("region", { name: "合計" })).toContainText("¥24,000");
  await expect(page.getByText("自分 1・まい 2")).toBeVisible();
  await expect(page.getByText("まい 2", { exact: true })).toBeVisible();
  await expect(page.getByText("まい 1", { exact: true })).toBeVisible();
  await captureMobilePrScreen(page, "merch-buy-list");

  await page.setViewportSize({ width: 320, height: 844 });
  const narrowBoughtButton = page.getByRole("button", { name: "ペンライトの買えた" });
  const narrowSoldOutButton = page.getByRole("button", { name: "ペンライトの売り切れ" });
  const narrowRow = page.locator("article", { has: narrowSoldOutButton });
  const rowBox = await narrowRow.boundingBox();
  expect(rowBox).not.toBeNull();
  for (const button of [narrowBoughtButton, narrowSoldOutButton]) {
    const buttonBox = await button.boundingBox();
    expect(buttonBox).not.toBeNull();
    expect(buttonBox!.x + buttonBox!.width).toBeLessThanOrEqual(rowBox!.x + rowBox!.width);
  }

  await actAndExpectPurchaseStatusResponse(page, async () => {
    await narrowSoldOutButton.click();
  });
  await expect(page.getByRole("region", { name: "合計" })).toContainText("¥15,000");
  const statusRows = executeD1(
    "DB",
    `SELECT purchase_status AS purchaseStatus FROM merch_buyers b
JOIN merch_items i ON i.id = b.merch_item_id
WHERE i.name = 'ペンライト' AND b.user_id = ${sqlText(seededOwner?.userId ?? "")};`,
  )[0]?.results ?? [];
  expect(statusRows).toEqual([expect.objectContaining({ purchaseStatus: "sold_out" })]);
});

test("S-16: 担当の品目が無いときは空の案内を表示する", async () => {
  const page = requirePage();
  const { groupId, emptyConcertId: concert } = requireIds();
  const { origin } = voidServerInfo();

  await page.goto(`${origin}/groups/${groupId}/concerts/${concert}/merch/buy`);
  await expect(page.getByRole("heading", { name: "買う物は、まだありません" })).toBeVisible();
  await expect(page.getByText("購入を担当する品目がここに並びます。")).toBeVisible();
  await captureMobilePrScreen(page, "merch-buy-list-empty");
});
