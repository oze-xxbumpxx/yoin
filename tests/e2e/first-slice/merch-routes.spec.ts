import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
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
const ownerName = "E2Eグッズルートオーナー";
const groupName = `E2Eグッズルートグループ ${japanDateInput(0)}`;
const concertTitle = "E2Eグッズルート公演";
const tourName = "E2Eグッズルートツアー";
const venueName = "E2Eグッズルートホール";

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
    VALUES (${sqlText(venueId)}, ${sqlText(groupId)}, ${sqlText(venueName)}, ${sqlText("E2Eグッズルート駅")});
INSERT INTO catalog_tours (id, group_id, name, merch_sales_info, official_url)
    VALUES (${sqlText(tourId)}, ${sqlText(groupId)}, ${sqlText(tourName)}, NULL, NULL);
INSERT INTO catalog_concerts (id, group_id, tour_id, venue_id, title, date, doors_open_at, starts_at, official_url)
    VALUES (${sqlText(seededConcertId)}, ${sqlText(groupId)}, ${sqlText(tourId)}, ${sqlText(venueId)}, ${sqlText(concertTitle)}, ${sqlText(japanDateInput(30))}, '17:30', '18:00', NULL);`,
  );
  return seededConcertId;
}

test.beforeAll(async ({ browser }) => {
  owner = await createUserSession(browser, userAgent, await createTestPushDevice("merch-routes-owner"));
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
      await savePrVideo(currentOwner.page, "merch-routes-owner");
    }
  }
});

function requireSession(): { page: Page; groupId: string; concertId: string } {
  if (owner === null || seededOwner === null || concertId === null) throw new Error("seeded owner is missing");
  return { page: owner.page, groupId: seededOwner.groupId, concertId };
}

function concertPath(groupId: string, concert: string): string {
  return `${voidServerInfo().origin}/groups/${groupId}/concerts/${concert}`;
}

test("MX-04: S-14を直接開き、空の入力画面を撮る", async () => {
  const { page, groupId, concertId: concert } = requireSession();

  await page.goto(`${concertPath(groupId, concert)}/merch-drafts/new`);
  await expect(page.getByRole("heading", { name: "品目を追加" })).toBeVisible();
  await expect(page.getByLabel("品名")).toBeVisible();
  await expect(page.getByRole("radio", { name: "ツアー" })).toBeVisible();
  await captureMobilePrScreen(page, "merch-routes-s14-empty");
});

test("MX-04: S-15を直接開き、空のグッズリストを撮る", async () => {
  const { page, groupId, concertId: concert } = requireSession();

  await page.goto(`${concertPath(groupId, concert)}/merch`);
  await expect(page.getByRole("heading", { name: "グッズ", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "ツアーグッズ" })).toBeVisible();
  await expect(page.getByText("ツアーグッズは、まだありません。")).toBeVisible();
  await captureMobilePrScreen(page, "merch-routes-s15-empty");
});

test("MX-04: S-16を直接開き、空の買う物を撮る", async () => {
  const { page, groupId, concertId: concert } = requireSession();

  await page.goto(`${concertPath(groupId, concert)}/merch/buy`);
  await expect(page.getByRole("heading", { name: "買う物は、まだありません" })).toBeVisible();
  await expect(page.getByText("購入を担当する品目がここに並びます。")).toBeVisible();
  await captureMobilePrScreen(page, "merch-routes-s16-empty");
});

test("MX-04: S-17を直接開き、空の頼んだ物を撮る", async () => {
  const { page, groupId, concertId: concert } = requireSession();

  await page.goto(`${concertPath(groupId, concert)}/merch/requested`);
  await expect(page.getByRole("heading", { name: "頼んだ物", exact: true })).toBeVisible();
  await expect(page.getByText("頼んだ物の合計")).toBeVisible();
  await expect(page.getByText("¥0")).toBeVisible();
  await expect(page.getByRole("heading", { name: "頼んだ物は、まだありません" })).toBeVisible();
  await expect(page.getByText("自分が頼んだ品目がここに並びます。")).toBeVisible();
  await captureMobilePrScreen(page, "merch-routes-s17-empty");
});
