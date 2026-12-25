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
const ownerName = "E2Eグッズ編集オーナー";
const groupName = `E2Eグッズ編集グループ ${japanDateInput(0)}`;
const concertTitle = "E2Eグッズ編集公演";
const tourName = "E2Eグッズ編集ツアー";
const venueName = "E2Eグッズ編集ホール";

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
    VALUES (${sqlText(venueId)}, ${sqlText(groupId)}, ${sqlText(venueName)}, ${sqlText("E2Eグッズ編集駅")});
INSERT INTO catalog_tours (id, group_id, name, merch_sales_info, official_url)
    VALUES (${sqlText(tourId)}, ${sqlText(groupId)}, ${sqlText(tourName)}, ${sqlText("開場後")}, NULL);
INSERT INTO catalog_concerts (id, group_id, tour_id, venue_id, title, date, doors_open_at, starts_at, official_url)
    VALUES (${sqlText(seededConcertId)}, ${sqlText(groupId)}, ${sqlText(tourId)}, ${sqlText(venueId)}, ${sqlText(concertTitle)}, ${sqlText(japanDateInput(30))}, '17:30', '18:00', NULL);`,
  );
  return seededConcertId;
}

test.beforeAll(async ({ browser }) => {
  owner = await createUserSession(browser, userAgent, await createTestPushDevice("merch-edit-blocker-owner"));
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
      await savePrVideo(currentOwner.page, "merch-edit-blocker-owner");
    }
  }
});

function requireSession(): { page: Page; groupId: string; concertId: string } {
  if (owner === null || seededOwner === null || concertId === null) throw new Error("seeded owner is missing");
  return { page: owner.page, groupId: seededOwner.groupId, concertId };
}

test("MX-03: グッズのある公演の編集画面に消せない理由が出る", async () => {
  const { page, groupId, concertId: concert } = requireSession();
  const { origin } = voidServerInfo();
  const now = Date.now();
  const draftId = newUuid7(now + 20);
  const itemId = newUuid7(now + 21);
  const apiBase = `${origin}/api/groups/${groupId}`;
  const request = page.context().request;

  const createDraft = await request.post(`${apiBase}/merch-drafts`, {
    headers: { Origin: origin },
    data: {
      id: draftId,
      name: "E2E編集画面Tシャツ",
      price: 4500,
      owner: { kind: "concert", id: concert },
    },
  });
  expect(createDraft.status()).toBe(201);
  const confirmDraft = await request.post(`${apiBase}/merch-drafts/${draftId}/confirm`, {
    headers: { Origin: origin },
    data: { itemId },
  });
  expect(confirmDraft.status()).toBe(201);
  const putRequest = await request.put(`${apiBase}/concerts/${concert}/merch-list/requests/${itemId}`, {
    headers: { Origin: origin },
    data: { quantity: 2 },
  });
  expect(putRequest.status()).toBe(200);

  await page.goto(`${origin}/groups/${groupId}/concerts/${concert}/edit`);
  await expect(page.getByRole("heading", { name: "公演の編集" })).toBeVisible();
  const reason = page.getByText("この公演は削除できません。公演限定グッズが1件、品目や下書きのあるグッズリストが1件残っています。");
  await reason.scrollIntoViewIfNeeded();
  await expect(reason).toBeVisible();
  await expect(page.getByRole("button", { name: "公演を削除" })).toHaveCount(0);
  await captureMobilePrScreen(page, "concert-edit-merch-blocker");
});
