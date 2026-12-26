import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import { newUuid7 } from "../../../src/contexts/group/index.ts";
import { japanDateInput } from "../../support/first-slice/dates.ts";
import { captureMobilePrScreen, createUserSession } from "../../support/first-slice/flows.ts";
import type { UserSession } from "../../support/first-slice/flows.ts";
import { createTestPushDevice } from "../../support/first-slice/push.ts";
import { cleanupFirstSliceMember, cleanupFirstSliceOwner, seedFirstSliceMember, seedFirstSliceOwner } from "../../support/first-slice/seeded-owner.ts";
import type { SeededMember, SeededOwner } from "../../support/first-slice/seeded-owner.ts";
import { executeD1, sqlText, voidServerInfo } from "../../support/first-slice/void-runtime.ts";
import { savePrVideo } from "../../support/pr-media.ts";

const ownerUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";
const ownerName = "しろ";
const memberName = "ゆう";
const groupName = "いつもの4人";
const activeConcertTitle = "横浜";

let owner: UserSession | null = null;
let memberContext: BrowserContext | null = null;
let seededOwner: SeededOwner | null = null;
let seededMember: SeededMember | null = null;

function insertStatements(statements: string[]): void {
  executeD1("DB", `${statements.join(";\n")};`);
}

function seedRemovalPreviewData(groupId: string, ownerUserId: string, memberUserId: string): void {
  const now = Date.now();
  const venueId = newUuid7(now + 10);
  const futureConcerts = Array.from({ length: 3 }, (_, index) => ({
    id: newUuid7(now + 20 + index),
    title: index === 0 ? activeConcertTitle : `E2E未来公演${index}`,
    date: japanDateInput(30 + index),
  }));
  const pastConcerts = Array.from({ length: 5 }, (_, index) => ({
    id: newUuid7(now + 40 + index),
    title: `E2E過去公演${index}`,
    date: japanDateInput(-1 - index),
  }));
  const concertInsert = (concert: { id: string; title: string; date: string }) =>
    `INSERT INTO catalog_concerts (id, group_id, tour_id, venue_id, title, date, doors_open_at, starts_at, official_url)
    VALUES (${sqlText(concert.id)}, ${sqlText(groupId)}, NULL, ${sqlText(venueId)}, ${sqlText(concert.title)}, ${sqlText(concert.date)}, '17:30', '18:00', NULL)`;
  const attendanceInsert = (index: number, concertId: string) =>
    `INSERT INTO attendance_attendances (id, user_id, group_id, concert_id, created_at)
    VALUES (${sqlText(newUuid7(now + 100 + index))}, ${sqlText(memberUserId)}, ${sqlText(groupId)}, ${sqlText(concertId)}, ${now})`;
  const firstApplicationId = newUuid7(now + 200);
  const secondApplicationId = newUuid7(now + 201);
  const merchItemId = newUuid7(now + 210);
  const merchListId = newUuid7(now + 211);

  insertStatements([
    `INSERT INTO catalog_venues (id, group_id, name, nearest_station)
    VALUES (${sqlText(venueId)}, ${sqlText(groupId)}, 'E2E外すホール', 'E2E駅')`,
    ...futureConcerts.map(concertInsert),
    ...pastConcerts.map(concertInsert),
    ...futureConcerts.map((concert, index) => attendanceInsert(index, concert.id)),
    ...pastConcerts.map((concert, index) => attendanceInsert(index + 10, concert.id)),
    `INSERT INTO ticket_ticket_applications (id, group_id, concert_id, applicant_user_id, sale_name, quantity, pickup_method, status, result_announced_at, payment_deadline, pickup_starts_at, seat_or_entry_number, created_at, updated_at)
    VALUES (${sqlText(firstApplicationId)}, ${sqlText(groupId)}, ${sqlText(futureConcerts[0]!.id)}, ${sqlText(memberUserId)}, '一般', 4, 'convenience', 'won', NULL, NULL, NULL, NULL, ${now}, ${now})`,
    `INSERT INTO ticket_ticket_applications (id, group_id, concert_id, applicant_user_id, sale_name, quantity, pickup_method, status, result_announced_at, payment_deadline, pickup_starts_at, seat_or_entry_number, created_at, updated_at)
    VALUES (${sqlText(secondApplicationId)}, ${sqlText(groupId)}, ${sqlText(futureConcerts[1]!.id)}, ${sqlText(memberUserId)}, '先行', 1, 'smart', 'applied', NULL, NULL, NULL, NULL, ${now}, ${now})`,
    `INSERT INTO ticket_distributions (ticket_application_id, seq, user_id, guest_name, distributed_at)
    VALUES (${sqlText(firstApplicationId)}, 1, ${sqlText(ownerUserId)}, NULL, ${now})`,
    `INSERT INTO ticket_distributions (ticket_application_id, seq, user_id, guest_name, distributed_at)
    VALUES (${sqlText(firstApplicationId)}, 2, NULL, 'まい', ${now})`,
    `INSERT INTO ticket_distributions (ticket_application_id, seq, user_id, guest_name, distributed_at)
    VALUES (${sqlText(firstApplicationId)}, 3, NULL, 'なお', ${now})`,
    `INSERT INTO merch_items (id, group_id, tour_id, concert_id, name, price, image_key, position)
    VALUES (${sqlText(merchItemId)}, ${sqlText(groupId)}, NULL, ${sqlText(futureConcerts[0]!.id)}, 'Tシャツ', 5000, NULL, 1)`,
    `INSERT INTO merch_lists (id, group_id, concert_id)
    VALUES (${sqlText(merchListId)}, ${sqlText(groupId)}, ${sqlText(futureConcerts[0]!.id)})`,
    `INSERT INTO merch_requests (id, merch_list_id, merch_item_id, requested_by, quantity)
    VALUES (${sqlText(newUuid7(now + 220))}, ${sqlText(merchListId)}, ${sqlText(merchItemId)}, ${sqlText(memberUserId)}, 1)`,
    `INSERT INTO merch_drafts (id, group_id, created_by, source, payload, created_at)
    VALUES (${sqlText(newUuid7(now + 230))}, ${sqlText(groupId)}, ${sqlText(memberUserId)}, 'manual', '{}', ${now})`,
    `INSERT INTO catalog_drafts (id, group_id, created_by, source, payload, created_at)
    VALUES (${sqlText(newUuid7(now + 240))}, ${sqlText(groupId)}, ${sqlText(memberUserId)}, 'manual', '{}', ${now})`,
    `INSERT INTO catalog_drafts (id, group_id, created_by, source, payload, created_at)
    VALUES (${sqlText(newUuid7(now + 241))}, ${sqlText(groupId)}, ${sqlText(memberUserId)}, 'manual', '{}', ${now})`,
  ]);
}

test.beforeAll(async ({ browser }) => {
  owner = await createUserSession(browser, ownerUserAgent, await createTestPushDevice("member-manage-owner"));
  seededOwner = await seedFirstSliceOwner(owner.context, { displayName: ownerName, groupName });
  memberContext = await browser.newContext();
  seededMember = await seedFirstSliceMember(memberContext, { displayName: memberName, groupId: seededOwner.groupId });
  executeD1(
    "DB",
    `INSERT INTO groups_setup_state (id, failed_count, locked_until, owner_user_id, recovery_attempts, completed_recovery_id)
    VALUES (1, 0, NULL, ${sqlText(seededOwner.userId)}, '{}', NULL)
    ON CONFLICT(id) DO UPDATE SET owner_user_id = excluded.owner_user_id`,
  );
  seedRemovalPreviewData(seededOwner.groupId, seededOwner.userId, seededMember.userId);
});

test.afterAll(async () => {
  const currentOwner = owner;
  const currentMemberContext = memberContext;
  const currentSeededOwner = seededOwner;
  const currentSeededMember = seededMember;
  owner = null;
  memberContext = null;
  seededOwner = null;
  seededMember = null;
  try {
    executeD1("DB", "UPDATE groups_setup_state SET owner_user_id = NULL WHERE id = 1");
    try {
      if (currentSeededMember !== null) cleanupFirstSliceMember(currentSeededMember);
    } finally {
      if (currentSeededOwner !== null) cleanupFirstSliceOwner(currentSeededOwner);
    }
  } finally {
    if (currentMemberContext !== null) await currentMemberContext.close();
    if (currentOwner !== null) {
      await currentOwner.context.close();
      await savePrVideo(currentOwner.page, "member-manage-owner");
    }
  }
});

function requireOwnerPage(): Page {
  if (owner === null) throw new Error("owner session is missing");
  return owner.page;
}

function requireSeeded(): { owner: SeededOwner; member: SeededMember } {
  if (seededOwner === null || seededMember === null) throw new Error("seeded users are missing");
  return { owner: seededOwner, member: seededMember };
}

test("GX-08: メンバーの管理と外す確かめを開いて撮る", async () => {
  const page = requireOwnerPage();
  const seeded = requireSeeded();
  const { origin } = voidServerInfo();

  await page.goto(`${origin}/groups/${seeded.owner.groupId}/members`);
  await expect(page.getByRole("heading", { name: "メンバーと招待" })).toBeVisible();
  await expect(page.getByRole("button", { name: `${ownerName}の管理` })).toHaveCount(0);
  const manage = page.getByRole("button", { name: `${memberName}の管理` });
  await expect(manage).toBeVisible();
  await captureMobilePrScreen(page, "member-manage-list");

  await manage.click();
  const sheet = page.getByRole("dialog", { name: `${memberName}の管理` });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("button", { name: /再ログイン用のリンクを発行/u })).toBeVisible();
  await expect(sheet.getByRole("button", { name: "グループから外す" })).toBeVisible();
  await captureMobilePrScreen(page, "member-manage-sheet");

  await sheet.getByRole("button", { name: "グループから外す" }).click();
  await expect(page.getByRole("heading", { name: `${memberName}を外す` })).toBeVisible();
  await expect(page.getByText("みんなのチケットの記録も消えます")).toBeVisible();
  await expect(page.getByText(new RegExp(`${activeConcertTitle}の4枚は、${memberName}の申込です。`, "u"))).toBeVisible();
  await expect(page.getByText(/しろ、まい、なおに渡す分を含みます。/u)).toBeVisible();
  await expect(page.getByText(`${memberName}のチケットの申込`)).toBeVisible();
  await expect(page.getByText("2件", { exact: true })).toBeVisible();
  await expect(page.getByText(`${memberName}のこれからの参戦`)).toBeVisible();
  await expect(page.getByText("3件", { exact: true })).toBeVisible();
  await expect(page.getByText(`${memberName}が頼んだグッズと下書き`)).toBeVisible();
  await expect(page.getByText("4件", { exact: true })).toBeVisible();
  await expect(page.getByText(/行った公演の参戦（ゆうだけが見られます）/u)).toBeVisible();
  await expect(page.getByText("5件", { exact: true })).toBeVisible();
  await expect(page.getByText(/出してある招待リンクは、すべて使えなくなります。/u)).toBeVisible();
  await captureMobilePrScreen(page, "member-remove-confirm");

  await page.getByRole("button", { name: "やめる" }).click();
  await expect(page.getByRole("dialog", { name: `${memberName}の管理` })).toBeVisible();
});
