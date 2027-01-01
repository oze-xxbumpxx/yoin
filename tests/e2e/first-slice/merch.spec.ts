import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { newUuid7 } from "../../../src/contexts/group/index.ts";
import { japanDateInput } from "../../support/first-slice/dates.ts";
import {
  captureMobilePrScreen,
  createTourWithConcerts,
  createUserSession,
} from "../../support/first-slice/flows.ts";
import type { UserSession } from "../../support/first-slice/flows.ts";
import { createTestPushDevice } from "../../support/first-slice/push.ts";
import { savePrVideo } from "../../support/pr-media.ts";
import type { SeededMember, SeededOwner } from "../../support/first-slice/seeded-owner.ts";
import {
  cleanupFirstSliceMember,
  cleanupFirstSliceOwner,
  seedFirstSliceOwner,
} from "../../support/first-slice/seeded-owner.ts";
import { executeD1, sqlText, voidServerInfo } from "../../support/first-slice/void-runtime.ts";

const ownerUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";
const memberUserAgent = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";
const groupName = `E2Eグッズ2人グループ ${japanDateInput(0)}`;
const ownerName = "MX01オーナー";
const memberName = "MX01メンバー";
const tourName = "MX01ツアー";
const firstConcertTitle = "MX01大阪公演";
const secondConcertTitle = "MX01名古屋公演";
const shirtName = "MX01Tシャツ";
const towelName = "MX01タオル";
const penlightName = "MX01ペンライト";
const leftoverDraftName = "MX01残す下書き";

type MerchItemRow = {
  id: string;
  name: string;
  price: number | null;
  imageKey: string | null;
  position: number;
};

type GoodsLineupFile = {
  name: string;
  mimeType: "image/png";
  buffer: Buffer;
};

type SharedFlow = {
  owner: UserSession;
  member: UserSession;
  seededOwner: SeededOwner;
  joinedMember: SeededMember | null;
  groupId: string;
  concertId: string;
  concertUrl: string;
  items: MerchItemRow[];
  draftId: string;
};

test.describe.configure({ mode: "serial" });

let shared: SharedFlow | null = null;

test.beforeAll(async ({ browser }) => {
  const owner = await createUserSession(browser, ownerUserAgent, await createTestPushDevice("merch-mx01-owner"));
  const member = await createUserSession(browser, memberUserAgent, await createTestPushDevice("merch-mx01-member"));
  const seededOwner = await seedFirstSliceOwner(owner.context, { displayName: ownerName, groupName });
  shared = {
    owner,
    member,
    seededOwner,
    joinedMember: null,
    groupId: seededOwner.groupId,
    concertId: "",
    concertUrl: "",
    items: [],
    draftId: "",
  };
});

test.afterAll(async () => {
  const current = shared;
  shared = null;
  if (current !== null) {
    try {
      try {
        if (current.joinedMember !== null) cleanupFirstSliceMember(current.joinedMember);
      } finally {
        cleanupFirstSliceOwner(current.seededOwner);
      }
    } finally {
      await current.owner.context.close();
      await current.member.context.close();
      await savePrVideo(current.owner.page, "merch-mx01-owner");
      await savePrVideo(current.member.page, "merch-mx01-member");
    }
  }
});

function requireShared(): SharedFlow {
  if (shared === null) throw new Error("shared merch E2E flow is missing");
  return shared;
}

async function issueMerchInvite(page: Page): Promise<string> {
  await page.getByRole("link", { name: /メンバーと招待/u }).click();
  await expect(page.getByRole("heading", { name: "メンバーと招待" })).toBeVisible();
  await page.getByRole("button", { name: "招待リンクを発行" }).click();
  const input = page.getByRole("textbox", { name: "招待リンク" });
  await expect(input).toBeVisible();
  return await input.inputValue();
}

async function joinMerchInvite(page: Page, inviteUrl: string): Promise<void> {
  await page.goto(inviteUrl);
  await expect(page.getByRole("heading", { name: "招待に参加する" })).toBeVisible();
  await page.getByRole("button", { name: "パスキーを登録" }).click();
  await expect(page.getByRole("heading", { name: "招待が届いています" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(groupName, { exact: true })).toBeVisible();
  await page.getByLabel("表示名").fill(memberName);
  await page.getByRole("button", { name: "参加する" }).click();
  await expect(page).toHaveURL(/\/groups\/[0-9a-f-]+$/u, { timeout: 15_000 });
  await expect(page.getByRole("heading", { name: groupName })).toBeVisible();
}

function readJoinedMember(groupId: string): SeededMember {
  const userRows = executeD1(
    "DB",
    `SELECT id, auth_user_id AS authUserId FROM groups_users WHERE display_name = ${sqlText(memberName)};`,
  )[0]?.results ?? [];
  if (userRows.length !== 1) throw new Error("joined member user is missing");
  const user = recordOf(userRows[0]);
  if (typeof user?.id !== "string" || typeof user.authUserId !== "string") throw new Error("joined member user has an unexpected shape");
  const personalRows = executeD1(
    "DB",
    `SELECT id FROM groups_groups WHERE owner_user_id = ${sqlText(user.id)} AND kind = 'personal';`,
  )[0]?.results ?? [];
  if (personalRows.length !== 1 || typeof personalRows[0]?.id !== "string") throw new Error("joined member personal group is missing");
  const sessionRows = executeD1(
    "DB",
    `SELECT token FROM auth_session WHERE userId = ${sqlText(user.authUserId)};`,
  )[0]?.results ?? [];
  if (sessionRows.length !== 1 || typeof sessionRows[0]?.token !== "string") throw new Error("joined member auth session is missing");
  return {
    authUserId: user.authUserId,
    userId: user.id,
    personalGroupId: personalRows[0].id,
    groupId,
    sessionToken: sessionRows[0].token,
  };
}

async function blurAndScrollTop(page: Page): Promise<void> {
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    window.scrollTo(0, 0);
  });
}

async function createGoodsLineupFile(page: Page): Promise<GoodsLineupFile> {
  const dataUrl = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 800;
    canvas.height = 600;
    const context = canvas.getContext("2d");
    if (context === null) throw new Error("Canvas 2D is unavailable");
    context.fillStyle = "#f7f3ea";
    context.fillRect(0, 0, 800, 600);
    for (let y = 0; y < 12; y += 1) {
      for (let x = 0; x < 16; x += 1) {
        context.fillStyle = `hsl(${(x * 23 + y * 31) % 360} 58% 78%)`;
        context.fillRect(x * 50, y * 50, 48, 48);
      }
    }
    context.fillStyle = "#d93636";
    context.fillRect(82, 112, 150, 190);
    context.fillRect(28, 118, 76, 78);
    context.fillRect(210, 118, 76, 78);
    context.fillStyle = "#f4f4f4";
    context.fillRect(130, 104, 54, 42);
    context.fillStyle = "#2457c5";
    context.fillRect(452, 366, 286, 126);
    context.fillStyle = "#ffffff";
    for (let stripe = 0; stripe < 5; stripe += 1) context.fillRect(470 + stripe * 54, 366, 18, 126);
    context.fillStyle = "#e88922";
    context.fillRect(518, 90, 138, 166);
    context.fillRect(468, 96, 68, 70);
    context.fillRect(638, 96, 68, 70);
    context.fillStyle = "#2d9d65";
    context.fillRect(112, 390, 56, 150);
    context.fillStyle = "#d7f4ff";
    context.fillRect(100, 356, 80, 48);
    return canvas.toDataURL("image/png");
  });
  const prefix = "data:image/png;base64,";
  if (!dataUrl.startsWith(prefix)) throw new Error("lineup image generation failed");
  return {
    name: "goods-lineup.png",
    mimeType: "image/png",
    buffer: Buffer.from(dataUrl.slice(prefix.length), "base64"),
  };
}

async function shiftCropFrame(page: Page, dx: number, dy: number): Promise<void> {
  const frame = page.locator("[data-crop-frame]");
  const box = await frame.boundingBox();
  if (box === null) throw new Error("crop frame is missing");
  const startX = box.x + box.width / 2;
  const startY = box.y + box.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + dx, startY + dy, { steps: 8 });
  await page.mouse.up();
}

async function dragSouthEastCornerOutsideStage(page: Page): Promise<void> {
  const frame = page.locator("[data-crop-frame]");
  const stage = page.locator("[data-crop-stage]");
  const corner = page.getByLabel("右下を動かして大きさを変える");
  const stageBox = await stage.boundingBox();
  const cornerBox = await corner.boundingBox();
  if (stageBox === null || cornerBox === null) throw new Error("crop stage or corner is missing");
  const frameHeight = async () => Number.parseFloat(await frame.evaluate((node) => node.style.height));
  const before = await frameHeight();
  const startX = cornerBox.x + cornerBox.width / 2;
  const startY = cornerBox.y + cornerBox.height / 2;
  const outsideX = stageBox.x + stageBox.width + 60;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(outsideX, startY, { steps: 8 });
  await page.mouse.move(outsideX, startY + stageBox.height * 0.15, { steps: 8 });
  await page.mouse.up();
  await expect.poll(frameHeight).toBeGreaterThan(before + 5);
}

async function previewFingerprint(image: Locator): Promise<string> {
  return await image.evaluate(async (node) => {
    if (!(node instanceof HTMLImageElement)) throw new Error("preview is not an image");
    const response = await fetch(node.src);
    const bytes = await response.arrayBuffer();
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  });
}

async function cropCurrentImage(page: Page, dx: number, dy: number): Promise<string> {
  const editor = page.getByRole("dialog", { name: "写真の切り抜き" });
  await expect(editor).toBeVisible();
  await shiftCropFrame(page, dx, dy);
  await page.getByRole("button", { name: "切り抜く", exact: true }).click();
  await expect(editor).toBeHidden();
  const preview = page.getByRole("img", { name: "品目の写真" });
  await expect(preview).toBeVisible();
  return await previewFingerprint(preview);
}

async function selectLineupAndCrop(page: Page, file: GoodsLineupFile, dx: number, dy: number): Promise<string> {
  await page.locator('input[type="file"]').setInputFiles(file);
  return await cropCurrentImage(page, dx, dy);
}

async function continueLineupCrop(page: Page, dx: number, dy: number): Promise<string> {
  await page.getByRole("button", { name: "同じスクショで次を切り抜く" }).click();
  return await cropCurrentImage(page, dx, dy);
}

async function actAndExpectResponse(
  page: Page,
  method: string,
  path: string,
  status: number,
  action: () => Promise<void> | void,
): Promise<void> {
  const responsePromise = page.waitForResponse((response) => {
    return response.request().method() === method && new URL(response.url()).pathname === path;
  });
  await action();
  const response = await responsePromise;
  expect(response.status()).toBe(status);
}

async function confirmMerchDraft(page: Page, groupId: string, imageAttached: boolean): Promise<void> {
  const draftsPath = `/api/groups/${groupId}/merch-drafts`;
  const createResponsePromise = page.waitForResponse((response) => {
    return response.request().method() === "POST" && new URL(response.url()).pathname === draftsPath;
  });
  const confirmResponsePromise = page.waitForResponse((response) => {
    const pathname = new URL(response.url()).pathname;
    return response.request().method() === "POST" && pathname.startsWith(`${draftsPath}/`) && pathname.endsWith("/confirm");
  });
  await page.getByRole("button", { name: "追加", exact: true }).click();
  const [createResponse, confirmResponse] = await Promise.all([createResponsePromise, confirmResponsePromise]);
  expect(createResponse.status()).toBe(201);
  expect(confirmResponse.status()).toBe(201);
  if (imageAttached) await expect(page.getByRole("dialog", { name: "次の品目を切り抜きますか。" })).toBeVisible();
}

function readMerchItems(groupId: string): MerchItemRow[] {
  const rows = executeD1(
    "DB",
    `SELECT id, name, price, image_key AS imageKey, position FROM merch_items
    WHERE group_id = ${sqlText(groupId)} ORDER BY position, id;`,
  )[0]?.results ?? [];
  return rows.map((row) => {
    if (typeof row.id !== "string" || typeof row.name !== "string" ||
      !(typeof row.price === "number" || row.price === null) ||
      !(typeof row.imageKey === "string" || row.imageKey === null) ||
      typeof row.position !== "number") {
      throw new Error("merch item row has an unexpected shape");
    }
    return { id: row.id, name: row.name, price: row.price, imageKey: row.imageKey, position: row.position };
  });
}

function requireItem(flow: SharedFlow, name: string, occurrence: number): MerchItemRow {
  const matches = flow.items.filter((item) => item.name === name);
  const item = matches[occurrence];
  if (item === undefined) throw new Error("expected merch item is missing");
  return item;
}

function merchItemRow(page: Page, name: string, occurrence: number): Locator {
  return page.locator('section[aria-labelledby="merch-items-heading"] li').filter({ hasText: name }).nth(occurrence);
}

async function openItemSheet(page: Page, name: string, occurrence: number): Promise<Locator> {
  await merchItemRow(page, name, occurrence).getByRole("button").first().click();
  const sheet = page.getByRole("dialog", { name });
  await expect(sheet).toBeVisible();
  return sheet;
}

async function closeItemSheet(page: Page, sheet: Locator): Promise<void> {
  await sheet.getByRole("button", { name: "閉じる" }).click();
  await expect(sheet).toBeHidden();
}

async function openItemEditor(page: Page, sheet: Locator): Promise<Locator> {
  await sheet.getByRole("button", { name: "品目を編集" }).click();
  const editor = page.getByRole("dialog", { name: "品目を編集" });
  await expect(editor.getByLabel("品名")).toBeVisible();
  return editor;
}

function requestPath(flow: SharedFlow, itemId: string): string {
  return `/api/groups/${flow.groupId}/concerts/${flow.concertId}/merch-list/requests/${itemId}`;
}

function buyerPath(flow: SharedFlow, itemId: string): string {
  return `/api/groups/${flow.groupId}/concerts/${flow.concertId}/merch-list/buyers/${itemId}`;
}

function purchaseStatusPath(flow: SharedFlow, itemId: string): string {
  return `${buyerPath(flow, itemId)}/purchase-status`;
}

async function assignOwnerAsBuyer(page: Page, flow: SharedFlow, sheet: Locator, item: MerchItemRow): Promise<void> {
  const buyerRadio = sheet.getByRole("radio").filter({ hasText: ownerName });
  await expect(buyerRadio).toBeEnabled();
  await actAndExpectResponse(page, "PUT", buyerPath(flow, item.id), 200, async () => {
    await buyerRadio.click();
  });
  await expect(buyerRadio).toHaveAttribute("aria-checked", "true");
}

async function saveQuantity(page: Page, flow: SharedFlow, sheet: Locator, item: MerchItemRow, quantity: number): Promise<void> {
  await sheet.getByLabel("自分の欲しい数").fill(String(quantity));
  await actAndExpectResponse(page, "PUT", requestPath(flow, item.id), 200, async () => {
    await sheet.getByRole("button", { name: "数を保存" }).click();
  });
}

async function setQuantityAndOwner(page: Page, flow: SharedFlow, item: MerchItemRow, quantity: number, occurrence: number): Promise<void> {
  const sheet = await openItemSheet(page, item.name, occurrence);
  await saveQuantity(page, flow, sheet, item, quantity);
  await assignOwnerAsBuyer(page, flow, sheet, item);
  await closeItemSheet(page, sheet);
}

function recordOf(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function imageUrlFromListBody(body: unknown, itemId: string): string {
  const record = recordOf(body);
  if (record === null) throw new Error("merch list response is not an object");
  const entries = [record.tourItems, record.concertItems].flatMap((value) => Array.isArray(value) ? value : []);
  for (const entry of entries) {
    const item = recordOf(entry);
    if (item?.id === itemId && typeof item.imageUrl === "string") return item.imageUrl;
  }
  throw new Error("confirmed item image URL is missing");
}

function imageUrlFromDraftsBody(body: unknown, draftId: string): string {
  if (!Array.isArray(body)) throw new Error("merch drafts response is not an array");
  for (const entry of body) {
    const draft = recordOf(entry);
    if (draft?.id === draftId && typeof draft.imageUrl === "string") return draft.imageUrl;
  }
  throw new Error("draft image URL is missing");
}

function filesUnder(root: string): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const path = join(root, entry.name);
    if (entry.isDirectory()) return filesUnder(path);
    return entry.isFile() ? [path] : [];
  });
}

function expectLocalR2Persistence(expectedBody: Buffer): void {
  const { persistRoot } = voidServerInfo();
  const r2Root = join(persistRoot, "v3", "r2");
  const files = filesUnder(r2Root);
  expect(files.length).toBeGreaterThan(0);
  expect(files.some((file) => readFileSync(file).equals(expectedBody))).toBe(true);
}

test("MX-01準備: オーナーとメンバーのグループにツアー公演を作る", async () => {
  const flow = requireShared();
  const { origin } = voidServerInfo();
  await flow.owner.page.goto(`${origin}/groups/${flow.groupId}`);
  await expect(flow.owner.page.getByRole("heading", { name: groupName })).toBeVisible();
  const inviteUrl = await issueMerchInvite(flow.owner.page);
  await joinMerchInvite(flow.member.page, inviteUrl);
  flow.joinedMember = readJoinedMember(flow.groupId);

  const [firstConcertUrl] = await createTourWithConcerts(flow.owner.page, flow.groupId, {
    tourName,
    merchSalesInfo: "開場後",
    firstConcert: {
      title: firstConcertTitle,
      date: japanDateInput(30),
      venueName: "MX01大阪ホール",
      nearestStation: "MX01大阪駅",
      artistName: "MX01アーティスト",
    },
    secondConcert: {
      title: secondConcertTitle,
      date: japanDateInput(31),
      venueName: "MX01名古屋ホール",
      nearestStation: "MX01名古屋駅",
      artistName: "MX01アーティスト",
    },
  });
  flow.concertUrl = firstConcertUrl;
  const match = /\/concerts\/([0-9a-f-]+)$/u.exec(firstConcertUrl);
  if (match === null) throw new Error("tour concert URL did not include a concert ID");
  flow.concertId = match[1] as string;
});

test("MX-01: 切り抜きの角を枠の外で引いても大きさを変えられる", async () => {
  const flow = requireShared();
  const { origin } = voidServerInfo();
  const page = flow.owner.page;
  const lineupFile = await createGoodsLineupFile(page);

  await page.goto(`${origin}/groups/${flow.groupId}/concerts/${flow.concertId}/merch-drafts/new`);
  await expect(page.getByRole("heading", { name: "品目を追加" })).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles(lineupFile);
  const editor = page.getByRole("dialog", { name: "写真の切り抜き" });
  await expect(editor).toBeVisible();
  await dragSouthEastCornerOutsideStage(page);
  await editor.getByRole("button", { name: "閉じる" }).click();
  await expect(editor).toBeHidden();
});

test("MX-01: オーナーが同じ画像から品目を切り抜き、写真なし品目と残す下書きを作る", async () => {
  const flow = requireShared();
  const { origin } = voidServerInfo();
  const page = flow.owner.page;
  const lineupFile = await createGoodsLineupFile(page);
  const draftUrl = `${origin}/groups/${flow.groupId}/concerts/${flow.concertId}/merch-drafts/new`;

  await page.goto(draftUrl);
  await expect(page.getByRole("heading", { name: "品目を追加" })).toBeVisible();
  const firstCrop = await selectLineupAndCrop(page, lineupFile, 10, 5);
  await page.getByLabel("品名").fill(shirtName);
  await page.getByLabel("価格（円）").fill("4500");
  await blurAndScrollTop(page);
  await captureMobilePrScreen(page, "mx01-s14-merch-draft");
  await confirmMerchDraft(page, flow.groupId, true);

  const secondCrop = await continueLineupCrop(page, 50, 20);
  expect(secondCrop).not.toBe(firstCrop);
  await page.getByLabel("品名").fill(towelName);
  await page.getByLabel("価格（円）").fill("2500");
  await confirmMerchDraft(page, flow.groupId, true);

  const duplicateCrop = await continueLineupCrop(page, -10, -5);
  expect(duplicateCrop).not.toBe(firstCrop);
  expect(duplicateCrop).not.toBe(secondCrop);
  await page.getByLabel("品名").fill(shirtName);
  await page.getByLabel("価格（円）").fill("4500");
  await confirmMerchDraft(page, flow.groupId, true);

  await page.getByRole("button", { name: "同じスクショで次を切り抜く" }).click();
  const editor = page.getByRole("dialog", { name: "写真の切り抜き" });
  await expect(editor).toBeVisible();
  await editor.getByRole("button", { name: "閉じる" }).click();
  await expect(editor).toBeHidden();
  await expect(page.getByRole("img", { name: "品目の写真" })).toHaveCount(0);
  await page.getByLabel("品名").fill(penlightName);
  await page.getByLabel("価格（円）").fill("3000");
  await confirmMerchDraft(page, flow.groupId, false);
  await expect(page).toHaveURL(new RegExp(`/groups/${flow.groupId}/concerts/${flow.concertId}/merch$`, "u"));

  flow.items = readMerchItems(flow.groupId);
  expect(flow.items.map((item) => item.name)).toEqual([shirtName, towelName, shirtName, penlightName]);
  expect(flow.items.map((item) => item.imageKey !== null)).toEqual([true, true, true, false]);

  const uploadResponse = await flow.owner.context.request.post(`${origin}/api/groups/${flow.groupId}/image-uploads`, {
    headers: { Origin: origin, "Content-Type": "image/png" },
    data: lineupFile.buffer,
  });
  expect(uploadResponse.status()).toBe(201);
  const uploadBody: unknown = await uploadResponse.json();
  const uploadRecord = recordOf(uploadBody);
  if (typeof uploadRecord?.uploadKey !== "string") throw new Error("image upload key is missing");

  flow.draftId = newUuid7(Date.now());
  const draftResponse = await flow.owner.context.request.post(`${origin}/api/groups/${flow.groupId}/merch-drafts`, {
    headers: { Origin: origin },
    data: {
      id: flow.draftId,
      name: leftoverDraftName,
      price: 1200,
      owner: { kind: "concert", id: flow.concertId },
      uploadKey: uploadRecord.uploadKey,
    },
  });
  expect(draftResponse.status()).toBe(201);

  const draftsResponse = await flow.owner.context.request.get(`${origin}/api/groups/${flow.groupId}/merch-drafts`);
  expect(draftsResponse.status()).toBe(200);
  const draftImageUrl = imageUrlFromDraftsBody(await draftsResponse.json(), flow.draftId);
  const ownerDraftImage = await flow.owner.context.request.get(new URL(draftImageUrl, origin).toString());
  expect(ownerDraftImage.status()).toBe(200);
  const memberDraftImagePage = await flow.member.page.goto(new URL(draftImageUrl, origin).toString());
  expect(memberDraftImagePage?.status()).toBe(404);

  const listResponse = await flow.member.context.request.get(`${origin}/api/groups/${flow.groupId}/concerts/${flow.concertId}/merch-list`);
  expect(listResponse.status()).toBe(200);
  const firstShirt = requireItem(flow, shirtName, 0);
  const confirmedImageUrl = imageUrlFromListBody(await listResponse.json(), firstShirt.id);
  const confirmedImage = await flow.member.context.request.get(new URL(confirmedImageUrl, origin).toString());
  expect(confirmedImage.status()).toBe(200);
  const imageHeaders = confirmedImage.headers();
  expect(imageHeaders["content-type"]).toBe("image/jpeg");
  expect(imageHeaders["x-content-type-options"]).toBe("nosniff");
  expect(imageHeaders["content-disposition"]).toBe("attachment");
  expect(imageHeaders["cache-control"]).toBe("no-store");
  const imageBody = await confirmedImage.body();
  expect(imageBody.byteLength).toBeGreaterThan(0);
  expect(Array.from(imageBody.subarray(0, 3))).toEqual([0xff, 0xd8, 0xff]);
  expectLocalR2Persistence(imageBody);

  await page.goto(flow.concertUrl);
  await expect(page.getByRole("link", { name: "グッズ、品目4件" })).toBeVisible();
  await blurAndScrollTop(page);
  await captureMobilePrScreen(page, "mx01-s07-merch-entry");
});

test("MX-01: メンバーが数と担当を入れ、オーナーの印が頼んだ物に見える", async () => {
  const flow = requireShared();
  const memberPage = flow.member.page;
  const ownerPage = flow.owner.page;
  const { origin } = voidServerInfo();
  const merchUrl = `${origin}/groups/${flow.groupId}/concerts/${flow.concertId}/merch`;
  const firstShirt = requireItem(flow, shirtName, 0);
  const duplicateShirt = requireItem(flow, shirtName, 1);
  const towel = requireItem(flow, towelName, 0);

  await memberPage.goto(merchUrl);
  await expect(memberPage.getByRole("heading", { name: "グッズ", exact: true })).toBeVisible();
  await expect(merchItemRow(memberPage, shirtName, 0)).toBeVisible();
  await expect(merchItemRow(memberPage, shirtName, 1)).toBeVisible();
  await expect(merchItemRow(memberPage, towelName, 0)).toBeVisible();
  await expect(merchItemRow(memberPage, penlightName, 0)).toBeVisible();
  await blurAndScrollTop(memberPage);
  await captureMobilePrScreen(memberPage, "mx01-s15-merch-list");

  await setQuantityAndOwner(memberPage, flow, firstShirt, 2, 0);
  await setQuantityAndOwner(memberPage, flow, duplicateShirt, 1, 1);
  const towelSheet = await openItemSheet(memberPage, towelName, 0);
  await assignOwnerAsBuyer(memberPage, flow, towelSheet, towel);
  await closeItemSheet(memberPage, towelSheet);

  await ownerPage.goto(`${merchUrl}/buy`);
  await expect(ownerPage.getByRole("heading", { name: "買う物", exact: true })).toBeVisible();
  const firstShirtBought = ownerPage.getByRole("button", { name: `${shirtName}の買えた` }).nth(0);
  const towelSoldOut = ownerPage.getByRole("button", { name: `${towelName}の売り切れ` });
  await expect(firstShirtBought).toBeVisible();
  await expect(towelSoldOut).toBeVisible();
  await actAndExpectResponse(ownerPage, "PUT", purchaseStatusPath(flow, firstShirt.id), 200, async () => {
    await firstShirtBought.click();
  });
  await expect(firstShirtBought).toHaveAttribute("aria-pressed", "true");
  await actAndExpectResponse(ownerPage, "PUT", purchaseStatusPath(flow, towel.id), 200, async () => {
    await towelSoldOut.click();
  });
  await expect(towelSoldOut).toHaveAttribute("aria-pressed", "true");
  await blurAndScrollTop(ownerPage);
  await captureMobilePrScreen(ownerPage, "mx01-s16-buy-list");

  await memberPage.goto(`${merchUrl}/requested`);
  await expect(memberPage.getByRole("heading", { name: "頼んだ物", exact: true })).toBeVisible();
  const requestedRows = memberPage.locator('section[aria-labelledby="requested-merch-heading"] li');
  await expect(requestedRows).toHaveCount(2);
  await expect(requestedRows.nth(0)).toContainText(shirtName);
  await expect(requestedRows.nth(0)).toContainText("買えた");
  await expect(requestedRows.nth(0)).toContainText(ownerName);
  await expect(requestedRows.nth(1)).toContainText(shirtName);
  await expect(requestedRows.nth(1)).toContainText("まだ");
  await blurAndScrollTop(memberPage);
  await captureMobilePrScreen(memberPage, "mx01-s17-requested-list");
});

test("MX-01: 重複品目の削除影響を確かめ、公演編集に消せない理由が出る", async () => {
  const flow = requireShared();
  const page = flow.owner.page;
  const { origin } = voidServerInfo();
  const duplicateShirt = requireItem(flow, shirtName, 1);
  const merchUrl = `${origin}/groups/${flow.groupId}/concerts/${flow.concertId}/merch`;

  await page.goto(merchUrl);
  await expect(page.getByRole("heading", { name: "グッズ", exact: true })).toBeVisible();
  await page.getByRole("button", { name: `${leftoverDraftName}の下書きを削除` }).click();
  await captureMobilePrScreen(page, "mx01-s15-draft-delete-confirm");
  await page.getByRole("button", { name: "やめる" }).click();
  const sheet = await openItemSheet(page, shirtName, 1);
  const editor = await openItemEditor(page, sheet);
  await editor.getByRole("button", { name: "品目を削除" }).click();
  const confirmation = page.getByRole("alertdialog", { name: "この品目を削除しますか。" });
  await expect(confirmation).toBeVisible();
  await expect(confirmation).toContainText(`${memberName}さん（1点）の欲しい数`);
  await expect(confirmation).toContainText(`購入担当（${ownerName}さん）`);
  await captureMobilePrScreen(page, "mx01-s14-deletion-impact");
  await actAndExpectResponse(page, "DELETE", `/api/groups/${flow.groupId}/merch-items/${duplicateShirt.id}`, 204, async () => {
    await confirmation.getByRole("button", { name: "削除する" }).click();
  });
  await expect(page.getByRole("dialog", { name: shirtName })).toBeHidden();
  await expect(merchItemRow(page, shirtName, 1)).toHaveCount(0);
  await expect(merchItemRow(page, shirtName, 0)).toBeVisible();
  await expect(merchItemRow(page, towelName, 0)).toBeVisible();
  await expect(merchItemRow(page, penlightName, 0)).toBeVisible();

  await page.goto(`${origin}/groups/${flow.groupId}/concerts/${flow.concertId}/edit`);
  await expect(page.getByRole("heading", { name: "公演の編集" })).toBeVisible();
  const reason = page.getByText(/この公演は削除できません。公演限定グッズが0件、品目や下書きのあるグッズリストが1件残っています。/u);
  await reason.scrollIntoViewIfNeeded();
  await expect(reason).toBeVisible();
  await expect(page.getByRole("button", { name: "公演を削除" })).toHaveCount(0);
  await captureMobilePrScreen(page, "mx01-s09-merch-blocker");
});
