import { expect, test } from "@playwright/test";
import type { APIRequestContext, BrowserContext, Page } from "@playwright/test";
import { newUuid7 } from "../../../src/contexts/group/index.ts";
import { japanDateInput } from "../../support/first-slice/dates.ts";
import { captureMobilePrScreen, createUserSession } from "../../support/first-slice/flows.ts";
import type { UserSession } from "../../support/first-slice/flows.ts";
import { createTestPushDevice } from "../../support/first-slice/push.ts";
import { cleanupFirstSliceMember, cleanupFirstSliceOwner, seedFirstSliceMember, seedFirstSliceOwner } from "../../support/first-slice/seeded-owner.ts";
import type { SeededMember, SeededOwner } from "../../support/first-slice/seeded-owner.ts";
import { executeD1, sqlText, voidServerInfo } from "../../support/first-slice/void-runtime.ts";
import { capturePrScreen, savePrVideo } from "../../support/pr-media.ts";

const userAgent = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";
const ownerName = "しろ";
const memberName = "ゆう";
const groupName = `E2E頼んだ物グループ ${japanDateInput(0)}`;
const concertTitle = "E2E頼んだ物公演";
const venueName = "E2E頼んだ物ホール";
const pngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAKAAAABkCAIAAACO1KzYAAABUUlEQVR42u3c2VECAABDwVSCggrigSLeN94KaspOWfbgZ+bNbB2rDIxiyoZRTNk0iilDo5gyMoopW0YxZdsopuwYxZSxUUyZGMWUXaOYMjWKKXtGMWXfKKYcGMWUQ6OYMjOKKUdGMeXYKKbMjWLKiVFMWRjFlFOjmHJmFFPOjWLKhVFMuTSKKVdGMeXaKKbcGMWUW6OYcmcUU+6NYsqDUUx5NIopS6OY8mQUU56NYsqLUUx5NYopb0Yx5d0opnwYxZRPo5jyZRRTVkYxZW0UU76NYsqPUUz5NYqJE53xHYzvYHwH4zsY38H4DsZ3xncwvoPxHYzvYHwH4zsY3xnfwfgOxncwvoPxHYzvYHwH4zvjOxjfwfgOxncwvoPxHYzvjO+g/EdjO9gfAfjOxjfwfgOxnfGdzC+g/EdjO9gfMc//QEgVa8AMdq0bAAAAABJRU5ErkJggg==";

let owner: UserSession | null = null;
let seededOwner: SeededOwner | null = null;
let memberContext: BrowserContext | null = null;
let seededMember: SeededMember | null = null;
let concertId: string | null = null;
let shirtItemId: string | null = null;

function seedConcert(groupId: string): string {
  const now = Date.now();
  const venueId = newUuid7(now + 10);
  const seededConcertId = newUuid7(now + 11);
  executeD1(
    "DB",
    `INSERT INTO catalog_venues (id, group_id, name, nearest_station)
    VALUES (${sqlText(venueId)}, ${sqlText(groupId)}, ${sqlText(venueName)}, ${sqlText("E2E頼んだ物駅")});
INSERT INTO catalog_concerts (id, group_id, tour_id, venue_id, title, date, doors_open_at, starts_at, official_url)
    VALUES (${sqlText(seededConcertId)}, ${sqlText(groupId)}, NULL, ${sqlText(venueId)}, ${sqlText(concertTitle)}, ${sqlText(japanDateInput(30))}, '17:30', '18:00', NULL);`,
  );
  return seededConcertId;
}

async function expectStatus(response: Awaited<ReturnType<APIRequestContext["post"]>>, status: number): Promise<string> {
  const body = await response.text();
  expect(response.status(), body).toBe(status);
  return body;
}

async function postJson(request: APIRequestContext, url: string, data: unknown, status: number): Promise<unknown> {
  const body = await expectStatus(await request.post(url, { data, headers: { Origin: voidServerInfo().origin } }), status);
  return JSON.parse(body) as unknown;
}

async function putJson(request: APIRequestContext, url: string, data: unknown): Promise<void> {
  await expectStatus(await request.put(url, { data, headers: { Origin: voidServerInfo().origin } }), 200);
}

async function patchJson(request: APIRequestContext, url: string, data: unknown): Promise<void> {
  await expectStatus(await request.patch(url, { data, headers: { Origin: voidServerInfo().origin } }), 200);
}

async function createItemWithImage(
  request: APIRequestContext,
  groupId: string,
  concert: string,
  input: { name: string; price: number; idOffset: number },
): Promise<string> {
  const { origin } = voidServerInfo();
  const uploadBody = await expectStatus(await request.post(`${origin}/api/groups/${groupId}/image-uploads`, {
    data: Buffer.from(pngBase64, "base64"),
    headers: { "Content-Type": "image/png", Origin: voidServerInfo().origin },
  }), 201);
  const upload = JSON.parse(uploadBody) as { uploadKey?: unknown };
  if (typeof upload.uploadKey !== "string") throw new Error("image upload key is missing");
  const now = Date.now() + input.idOffset;
  const draftId = newUuid7(now);
  const itemId = newUuid7(now + 1);
  await postJson(request, `${origin}/api/groups/${groupId}/merch-drafts`, {
    id: draftId,
    name: input.name,
    price: input.price,
    owner: { kind: "concert", id: concert },
    uploadKey: upload.uploadKey,
  }, 201);
  await postJson(request, `${origin}/api/groups/${groupId}/merch-drafts/${draftId}/confirm`, { itemId }, 201);
  return itemId;
}

async function seedRequestedMerch(): Promise<void> {
  if (owner === null || seededOwner === null || seededMember === null || concertId === null) {
    throw new Error("seeded requested merch prerequisites are missing");
  }
  const { origin } = voidServerInfo();
  const groupId = seededOwner.groupId;
  const concert = concertId;
  const ownerRequest = owner.context.request;
  const shirtId = await createItemWithImage(ownerRequest, groupId, concert, { name: "Tシャツ", price: 5000, idOffset: 100 });
  const towelId = await createItemWithImage(ownerRequest, groupId, concert, { name: "タオル", price: 2500, idOffset: 200 });
  await putJson(ownerRequest, `${origin}/api/groups/${groupId}/concerts/${concert}/merch-list/requests/${shirtId}`, { quantity: 2 });
  await putJson(ownerRequest, `${origin}/api/groups/${groupId}/concerts/${concert}/merch-list/requests/${towelId}`, { quantity: 1 });
  await putJson(ownerRequest, `${origin}/api/groups/${groupId}/concerts/${concert}/merch-list/buyers/${shirtId}`, { userId: seededOwner.userId });
  await putJson(ownerRequest, `${origin}/api/groups/${groupId}/concerts/${concert}/merch-list/buyers/${towelId}`, { userId: seededMember.userId });
  await putJson(ownerRequest, `${origin}/api/groups/${groupId}/concerts/${concert}/merch-list/buyers/${shirtId}/purchase-status`, { purchaseStatus: "bought" });
  shirtItemId = shirtId;
}

test.beforeAll(async ({ browser }) => {
  owner = await createUserSession(browser, userAgent, await createTestPushDevice("merch-requested-owner"));
  seededOwner = await seedFirstSliceOwner(owner.context, { displayName: ownerName, groupName });
  memberContext = await browser.newContext();
  seededMember = await seedFirstSliceMember(memberContext, { displayName: memberName, groupId: seededOwner.groupId });
  concertId = seedConcert(seededOwner.groupId);
  await seedRequestedMerch();
});

test.afterAll(async () => {
  const currentOwner = owner;
  const currentSeededOwner = seededOwner;
  const currentMemberContext = memberContext;
  const currentSeededMember = seededMember;
  owner = null;
  seededOwner = null;
  memberContext = null;
  seededMember = null;
  concertId = null;
  shirtItemId = null;
  if (currentSeededMember !== null) cleanupFirstSliceMember(currentSeededMember);
  if (currentMemberContext !== null) await currentMemberContext.close();
  try {
    if (currentSeededOwner !== null) cleanupFirstSliceOwner(currentSeededOwner);
  } finally {
    if (currentOwner !== null) {
      await currentOwner.context.close();
      await savePrVideo(currentOwner.page, "merch-requested-owner");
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

test("S-17: 頼んだ物の一覧と合計を撮る", async () => {
  const page = requirePage();
  const { groupId, concertId: concert } = requireIds();
  const { origin } = voidServerInfo();

  await page.goto(`${origin}/groups/${groupId}/concerts/${concert}/merch/requested`);
  await expect(page.getByRole("heading", { name: "頼んだ物", exact: true })).toBeVisible();
  await expect(page.getByText("頼んだ物の合計")).toBeVisible();
  await expect(page.getByText("¥12,500")).toBeVisible();
  await expect(page.getByText("Tシャツ", { exact: true })).toBeVisible();
  await expect(page.locator("li", { hasText: "Tシャツ" }).getByText("× 2", { exact: true })).toBeVisible();
  await expect(page.getByText("タオル", { exact: true })).toBeVisible();
  await expect(page.locator("li", { hasText: "タオル" }).getByText("× 1", { exact: true })).toBeVisible();
  await expect(page.getByText(ownerName, { exact: true })).toBeVisible();
  await expect(page.getByText(memberName, { exact: true })).toBeVisible();
  await expect(page.getByText("買えた")).toBeVisible();
  await expect(page.getByText("未購入")).toBeVisible();
  await expect(page.getByRole("img", { name: "Tシャツの写真" })).toBeVisible();
  await expect(page.getByRole("img", { name: "タオルの写真" })).toBeVisible();
  await capturePrScreen(page, "merch-requested-list");
  await captureMobilePrScreen(page, "merch-requested-list-mobile");

  if (owner === null || shirtItemId === null) throw new Error("seeded shirt item is missing");
  await patchJson(owner.context.request, `${origin}/api/groups/${groupId}/merch-items/${shirtItemId}`, { name: "長".repeat(200) });
  await page.setViewportSize({ width: 375, height: 844 });
  await page.reload();
  const shirtRow = page.locator("li", { hasText: "× 2" });
  const quantity = shirtRow.getByText("× 2", { exact: true });
  const amount = shirtRow.getByText("¥10,000", { exact: true });
  await expect(quantity).toBeVisible();
  await expect(amount).toBeVisible();
  const quantityBox = await quantity.boundingBox();
  const amountBox = await amount.boundingBox();
  if (quantityBox === null || amountBox === null) throw new Error("long-name layout boxes are missing");
  expect(quantityBox.x + quantityBox.width).toBeLessThan(amountBox.x);
});
