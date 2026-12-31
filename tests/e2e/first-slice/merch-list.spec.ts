import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { newUuid7 } from "../../../src/contexts/group/index.ts";
import { japanDateInput } from "../../support/first-slice/dates.ts";
import { captureMobilePrScreen, createUserSession } from "../../support/first-slice/flows.ts";
import type { UserSession } from "../../support/first-slice/flows.ts";
import { createTestPushDevice } from "../../support/first-slice/push.ts";
import { cleanupFirstSliceMember, cleanupFirstSliceOwner, seedFirstSliceMember, seedFirstSliceOwner } from "../../support/first-slice/seeded-owner.ts";
import type { SeededMember, SeededOwner } from "../../support/first-slice/seeded-owner.ts";
import { executeD1, sqlText, voidServerInfo } from "../../support/first-slice/void-runtime.ts";
import { savePrVideo } from "../../support/pr-media.ts";

const userAgent = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";
const ownerName = "しろ";
const memberName = "ゆう";
const groupName = `E2Eグッズリストグループ ${japanDateInput(0)}`;
const concertTitle = "E2Eグッズリスト公演";
const tourName = "E2Eグッズリストツアー";
const venueName = "E2Eグッズリストホール";
const shirtName = "Tシャツ";
const bandName = "タオル";
const badgeName = "ペンライト";
const towelName = "E2E大阪限定タオル";

let owner: UserSession | null = null;
let seededOwner: SeededOwner | null = null;
let seededMember: SeededMember | null = null;
let ids: { concertId: string; tourId: string; listId: string; shirtId: string; bandId: string; badgeId: string; towelId: string } | null = null;

function seedTourConcert(groupId: string) {
  const now = Date.now();
  const venueId = newUuid7(now + 10);
  const tourId = newUuid7(now + 11);
  const concertId = newUuid7(now + 12);
  executeD1(
    "DB",
    `INSERT INTO catalog_venues (id, group_id, name, nearest_station)
    VALUES (${sqlText(venueId)}, ${sqlText(groupId)}, ${sqlText(venueName)}, ${sqlText("E2Eグッズ駅")});
INSERT INTO catalog_tours (id, group_id, name, merch_sales_info, official_url)
    VALUES (${sqlText(tourId)}, ${sqlText(groupId)}, ${sqlText(tourName)}, ${sqlText("開場後")}, NULL);
INSERT INTO catalog_concerts (id, group_id, tour_id, venue_id, title, date, doors_open_at, starts_at, official_url)
    VALUES (${sqlText(concertId)}, ${sqlText(groupId)}, ${sqlText(tourId)}, ${sqlText(venueId)}, ${sqlText(concertTitle)}, ${sqlText(japanDateInput(30))}, '17:30', '18:00', NULL);`,
  );
  return { tourId, concertId };
}

function seedMerchList(groupId: string, ownerUserId: string, memberUserId: string, concertId: string, tourId: string) {
  const now = Date.now();
  const seeded = {
    concertId,
    tourId,
    listId: newUuid7(now + 20),
    shirtId: newUuid7(now + 21),
    bandId: newUuid7(now + 22),
    badgeId: newUuid7(now + 23),
    towelId: newUuid7(now + 24),
  };
  executeD1(
    "DB",
    `INSERT INTO merch_lists (id, group_id, concert_id)
    VALUES (${sqlText(seeded.listId)}, ${sqlText(groupId)}, ${sqlText(concertId)});
INSERT INTO merch_items (id, group_id, tour_id, concert_id, name, price, image_key, position)
    VALUES
    (${sqlText(seeded.shirtId)}, ${sqlText(groupId)}, ${sqlText(tourId)}, NULL, ${sqlText(shirtName)}, 5000, NULL, 1),
    (${sqlText(seeded.bandId)}, ${sqlText(groupId)}, ${sqlText(tourId)}, NULL, ${sqlText(bandName)}, 2500, NULL, 2),
    (${sqlText(seeded.badgeId)}, ${sqlText(groupId)}, ${sqlText(tourId)}, NULL, ${sqlText(badgeName)}, 4000, NULL, 3),
    (${sqlText(seeded.towelId)}, ${sqlText(groupId)}, NULL, ${sqlText(concertId)}, ${sqlText(towelName)}, 1200, NULL, 1);
INSERT INTO merch_requests (id, merch_list_id, merch_item_id, requested_by, quantity)
    VALUES
    (${sqlText(newUuid7(now + 30))}, ${sqlText(seeded.listId)}, ${sqlText(seeded.shirtId)}, ${sqlText(ownerUserId)}, 1),
    (${sqlText(newUuid7(now + 31))}, ${sqlText(seeded.listId)}, ${sqlText(seeded.shirtId)}, ${sqlText(memberUserId)}, 2),
    (${sqlText(newUuid7(now + 32))}, ${sqlText(seeded.listId)}, ${sqlText(seeded.bandId)}, ${sqlText(memberUserId)}, 2),
    (${sqlText(newUuid7(now + 33))}, ${sqlText(seeded.listId)}, ${sqlText(seeded.badgeId)}, ${sqlText(memberUserId)}, 4);
INSERT INTO merch_buyers (merch_list_id, merch_item_id, user_id, purchase_status)
    VALUES
    (${sqlText(seeded.listId)}, ${sqlText(seeded.shirtId)}, ${sqlText(ownerUserId)}, NULL),
    (${sqlText(seeded.listId)}, ${sqlText(seeded.bandId)}, ${sqlText(memberUserId)}, NULL);`,
  );
  return seeded;
}

test.beforeAll(async ({ browser }) => {
  owner = await createUserSession(browser, userAgent, await createTestPushDevice("merch-list-owner"));
  seededOwner = await seedFirstSliceOwner(owner.context, { displayName: ownerName, groupName });
  const memberContext = await browser.newContext();
  try {
    seededMember = await seedFirstSliceMember(memberContext, { displayName: memberName, groupId: seededOwner.groupId });
  } finally {
    await memberContext.close();
  }
  const concert = seedTourConcert(seededOwner.groupId);
  ids = seedMerchList(seededOwner.groupId, seededOwner.userId, seededMember.userId, concert.concertId, concert.tourId);
});

test.afterAll(async () => {
  const currentOwner = owner;
  const currentSeededOwner = seededOwner;
  const currentSeededMember = seededMember;
  owner = null;
  seededOwner = null;
  seededMember = null;
  ids = null;
  try {
    if (currentSeededMember !== null) cleanupFirstSliceMember(currentSeededMember);
    if (currentSeededOwner !== null) cleanupFirstSliceOwner(currentSeededOwner);
  } finally {
    if (currentOwner !== null) {
      await currentOwner.context.close();
      await savePrVideo(currentOwner.page, "merch-list-owner");
    }
  }
});

async function attachMerchPhotos(page: Page, groupId: string, items: { itemId: string; motif: "shirt" | "towel" | "penlight" }[]) {
  await page.goto(voidServerInfo().origin);
  for (const item of items) {
    await page.evaluate(async ({ groupId: targetGroupId, itemId, motif }) => {
      const canvas = document.createElement("canvas");
      canvas.width = 480;
      canvas.height = 480;
      const context = canvas.getContext("2d");
      if (context === null) throw new Error("canvas is unavailable");
      if (motif === "shirt") {
        context.fillStyle = "#F4E8B8";
        context.fillRect(0, 0, 480, 480);
        context.fillStyle = "#171A32";
        context.beginPath();
        context.moveTo(170, 105);
        context.lineTo(215, 82);
        context.quadraticCurveTo(240, 112, 265, 82);
        context.lineTo(310, 105);
        context.lineTo(390, 170);
        context.lineTo(350, 225);
        context.lineTo(315, 195);
        context.lineTo(315, 390);
        context.lineTo(165, 390);
        context.lineTo(165, 195);
        context.lineTo(130, 225);
        context.lineTo(90, 170);
        context.closePath();
        context.fill();
        context.fillStyle = "#F07167";
        context.beginPath();
        context.arc(240, 220, 48, Math.PI, 0);
        context.fill();
        context.fillStyle = "#F7C65F";
        context.fillRect(190, 220, 100, 48);
        context.fillStyle = "#FFFFFF";
        context.font = "bold 28px sans-serif";
        context.textAlign = "center";
        context.fillText("LIVE TOUR", 240, 320);
      } else if (motif === "towel") {
        context.fillStyle = "#F2B7D5";
        context.fillRect(0, 0, 480, 480);
        context.save();
        context.translate(240, 240);
        context.rotate(-0.38);
        context.fillStyle = "#D62863";
        context.fillRect(-190, -75, 380, 150);
        context.strokeStyle = "#FFFFFF";
        context.lineWidth = 10;
        context.strokeRect(-176, -61, 352, 122);
        context.fillStyle = "#FFFFFF";
        context.font = "bold 42px sans-serif";
        context.textAlign = "center";
        context.fillText("LIVE TOUR", 0, -5);
        context.font = "bold 28px sans-serif";
        context.fillText("2027", 0, 42);
        context.restore();
      } else {
        context.fillStyle = "#B9A7F4";
        context.fillRect(0, 0, 480, 480);
        context.strokeStyle = "#DDE4FF";
        context.lineCap = "round";
        context.lineWidth = 34;
        context.beginPath();
        context.moveTo(135, 105);
        context.lineTo(345, 315);
        context.stroke();
        context.strokeStyle = "#7487E8";
        context.lineWidth = 18;
        context.beginPath();
        context.moveTo(135, 105);
        context.lineTo(345, 315);
        context.stroke();
        context.fillStyle = "#25243E";
        context.save();
        context.translate(145, 330);
        context.rotate(-0.78);
        context.fillRect(-28, -20, 150, 40);
        context.restore();
        context.fillStyle = "#FFFFFF";
        context.font = "bold 42px sans-serif";
        context.fillText("+", 105, 105);
        context.fillText("+", 370, 180);
      }
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((result) => {
          if (result === null) reject(new Error("photo encoding failed"));
          else resolve(result);
        }, "image/jpeg", 0.85);
      });
      const uploadResponse = await fetch(`/api/groups/${targetGroupId}/image-uploads`, {
        method: "POST",
        headers: { "Content-Type": "image/jpeg" },
        body: blob,
      });
      if (uploadResponse.status !== 200 && uploadResponse.status !== 201) throw new Error(`image upload failed with HTTP ${uploadResponse.status}`);
      const upload = await uploadResponse.json() as { uploadKey?: string };
      if (typeof upload.uploadKey !== "string") throw new Error("image upload key is missing");
      const patchResponse = await fetch(`/api/groups/${targetGroupId}/merch-items/${itemId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uploadKey: upload.uploadKey }),
      });
      if (patchResponse.status !== 200) throw new Error(`merch item photo update failed with HTTP ${patchResponse.status}`);
    }, { groupId, itemId: item.itemId, motif: item.motif });
  }
}

function requirePage(): Page {
  if (owner === null) throw new Error("owner session is missing");
  return owner.page;
}

function requireSeed() {
  if (seededOwner === null || seededMember === null || ids === null) throw new Error("seeded merch list is missing");
  return { owner: seededOwner, member: seededMember, ids };
}

test("S-15: グッズリストと品目の詳細を撮り、欲しい数と担当を変えられる", async () => {
  const page = requirePage();
  const { owner: seedOwner, member, ids: seeded } = requireSeed();
  const { origin } = voidServerInfo();
  const merchUrl = `${origin}/groups/${seedOwner.groupId}/concerts/${seeded.concertId}/merch`;

  await attachMerchPhotos(page, seedOwner.groupId, [
    { itemId: seeded.shirtId, motif: "shirt" },
    { itemId: seeded.bandId, motif: "towel" },
    { itemId: seeded.badgeId, motif: "penlight" },
    { itemId: seeded.towelId, motif: "towel" },
  ]);
  await page.goto(merchUrl);
  await expect(page.getByRole("heading", { name: "グッズ", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "ツアーグッズ" })).toBeVisible();
  await expect(page.getByRole("link", { name: "品目を追加" })).toBeVisible();
  await expect(page.getByRole("link", { name: "買う物" })).toBeVisible();
  await expect(page.getByRole("link", { name: "頼んだ物" })).toBeVisible();
  await expect(page.getByText(shirtName)).toBeVisible();
  await expect(page.getByText("¥5,000・欲しい数 3")).toBeVisible();
  await expect(page.getByText("担当未定").first()).toBeVisible();
  await captureMobilePrScreen(page, "merch-list");

  await page.getByRole("radio", { name: "この公演" }).click();
  await expect(page.getByRole("heading", { name: "公演限定グッズ" })).toBeVisible();
  await expect(page.getByText(towelName)).toBeVisible();
  await expect(page.getByText(shirtName)).toBeHidden();
  await captureMobilePrScreen(page, "merch-list-concert");

  await page.getByRole("radio", { name: "ツアー" }).click();
  await page.getByRole("button", { name: new RegExp(shirtName, "u") }).click();
  const dialog = page.getByRole("dialog", { name: shirtName });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("自分の欲しい数")).toHaveValue("1");
  await expect(dialog.getByLabel("品名")).toBeHidden();
  await captureMobilePrScreen(page, "merch-list-item");
  await dialog.getByRole("button", { name: "品目を編集" }).click();
  const editDialog = page.getByRole("dialog", { name: "品目を編集" });
  await expect(editDialog.getByLabel("品名")).toHaveValue(shirtName);
  await expect(editDialog.getByRole("button", { name: "保存" })).toBeVisible();
  await expect(editDialog.getByRole("button", { name: "品目を削除" })).toBeVisible();
  await captureMobilePrScreen(page, "merch-list-item-edit");
  await editDialog.getByRole("button", { name: "数と担当へ戻る" }).click();
  await expect(dialog.getByLabel("自分の欲しい数")).toHaveValue("1");

  const requestPath = `/api/groups/${seedOwner.groupId}/concerts/${seeded.concertId}/merch-list/requests/${seeded.shirtId}`;
  const requestResponsePromise = page.waitForResponse((response) => (
    response.request().method() === "PUT" && new URL(response.url()).pathname === requestPath
  ));
  await dialog.getByLabel("自分の欲しい数").fill("2");
  await dialog.getByRole("button", { name: "数を保存" }).click();
  expect((await requestResponsePromise).status()).toBe(200);

  const buyerPath = `/api/groups/${seedOwner.groupId}/concerts/${seeded.concertId}/merch-list/buyers/${seeded.shirtId}`;
  const buyerResponsePromise = page.waitForResponse((response) => (
    response.request().method() === "PUT" && new URL(response.url()).pathname === buyerPath
  ));
  await dialog.getByRole("radio", { name: memberName }).click();
  expect((await buyerResponsePromise).status()).toBe(200);

  const rows = executeD1(
    "DB",
    `SELECT quantity FROM merch_requests WHERE merch_list_id = ${sqlText(seeded.listId)} AND merch_item_id = ${sqlText(seeded.shirtId)} AND requested_by = ${sqlText(seedOwner.userId)};
SELECT user_id AS userId FROM merch_buyers WHERE merch_list_id = ${sqlText(seeded.listId)} AND merch_item_id = ${sqlText(seeded.shirtId)};`,
  ).flatMap((result) => result.results);
  expect(rows[0]).toEqual(expect.objectContaining({ quantity: 2 }));
  expect(rows[1]).toEqual(expect.objectContaining({ userId: member.userId }));
});
