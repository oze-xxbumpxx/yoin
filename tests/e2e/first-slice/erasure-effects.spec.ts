import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "@playwright/test";
import type { Browser } from "@playwright/test";
import { disbandErasureJobId, leaveErasureJobId, withdrawErasureJobId } from "../../../src/erasure-types.ts";
import { newUuid7 } from "../../../src/contexts/group/index.ts";
import { japanDateInput } from "../../support/first-slice/dates.ts";
import { captureMobilePrScreen, createUserSession } from "../../support/first-slice/flows.ts";
import type { UserSession } from "../../support/first-slice/flows.ts";
import { createTestPushDevice } from "../../support/first-slice/push.ts";
import {
  cleanupFirstSliceMember,
  cleanupFirstSliceOwner,
  seedFirstSliceMember,
  seedFirstSliceOwner,
} from "../../support/first-slice/seeded-owner.ts";
import type { SeededMember, SeededOwner } from "../../support/first-slice/seeded-owner.ts";
import { executeD1, rows, sqlText, voidServerInfo, waitForErasureJobs } from "../../support/first-slice/void-runtime.ts";
import { expectAbsentAfterLoaded } from "../../support/e2e-absence.ts";
import { savePrVideo } from "../../support/pr-media.ts";

const ownerUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";
const memberUserAgent = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";
const pngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAKAAAABkCAIAAACO1KzYAAABUUlEQVR42u3c2VECAABDwVSCggrigSLeN94KaspOWfbgZ+bNbB2rDIxiyoZRTNk0iilDo5gyMoopW0YxZdsopuwYxZSxUUyZGMWUXaOYMjWKKXtGMWXfKKYcGMWUQ6OYMjOKKUdGMeXYKKbMjWLKiVFMWRjFlFOjmHJmFFPOjWLKhVFMuTSKKVdGMeXaKKbcGMWUW6OYcmcUU+6NYsqDUUx5NIopS6OY8mQUU56NYsqLUUx5NYopb0Yx5d0opnwYxZRPo5jyZRRTVkYxZW0UU76NYsqPUUz5NYqJE53xHYzvYHwH4zsY38H4DsZ3xncwvoPxHYzvYHwH4zvjOxjfwfgOxncwvoPxHYzvjO+g/EdjO9gfAfjOxjfwfgOxnfGdzC+g/EdjO9gfMc//QEgVa8AMdq0bAAAAABJRU5ErkJggg==";

type ErasureScenario = {
  owner: UserSession;
  member: UserSession;
  seededOwner: SeededOwner;
  seededMember: SeededMember;
  groupId: string;
  groupName: string;
  ownerName: string;
  memberName: string;
  pastConcertId: string;
  futureConcertId: string;
  pastConcertTitle: string;
  futureConcertTitle: string;
  ownerPastAttendanceId: string;
  memberPastAttendanceId: string;
  ownerFutureAttendanceId: string;
  memberFutureAttendanceId: string;
  memberApplicationId: string;
  ownerApplicationId: string;
  memberSaleName: string;
  ownerSaleName: string;
  imageItemId: string;
  plainItemId: string;
  imageItemName: string;
  plainItemName: string;
  imageKey: string;
};

function insertStatements(statements: string[]): void {
  executeD1("DB", `${statements.join(";\n")};`);
}

function countRows(sql: string): number {
  const row = rows<{ count: number }>(executeD1("DB", sql))[0] ?? null;
  return Number(row?.count ?? 0);
}

function localR2ObjectKeys(): string[] {
  const { persistRoot } = voidServerInfo();
  const root = join(persistRoot, "v3", "r2", "miniflare-R2BucketObject");
  if (!existsSync(root)) return [];
  const keys: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".sqlite")) continue;
    const sqlite = new DatabaseSync(join(root, entry.name), { readOnly: true });
    try {
      const table = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = '_mf_objects'").get();
      if (table === undefined) continue;
      const rows = sqlite.prepare("SELECT key FROM _mf_objects").all() as { key: string }[];
      keys.push(...rows.map((row) => row.key));
    } finally {
      sqlite.close();
    }
  }
  return keys;
}

function attendanceStatements(input: {
  attendanceId: string;
  userId: string;
  groupId: string;
  concertId: string;
  createdAt: number;
}): string[] {
  return [
    `INSERT INTO attendance_attendances (id, user_id, group_id, concert_id, created_at)
    VALUES (${sqlText(input.attendanceId)}, ${sqlText(input.userId)}, ${sqlText(input.groupId)}, ${sqlText(input.concertId)}, ${input.createdAt})`,
    `INSERT INTO attendance_attendance_records (attendance_id, seat, comment, hidden_companion_count, recorded_at)
    VALUES (${sqlText(input.attendanceId)}, NULL, NULL, 0, ${input.createdAt})`,
  ];
}

function ticketApplicationStatement(input: {
  applicationId: string;
  groupId: string;
  concertId: string;
  applicantUserId: string;
  saleName: string;
  quantity: number;
  createdAt: number;
}): string {
  return `INSERT INTO ticket_ticket_applications (id, group_id, concert_id, applicant_user_id, sale_name, quantity, pickup_method, status, result_announced_at, payment_deadline, pickup_starts_at, seat_or_entry_number, created_at, updated_at)
  VALUES (${sqlText(input.applicationId)}, ${sqlText(input.groupId)}, ${sqlText(input.concertId)}, ${sqlText(input.applicantUserId)}, ${sqlText(input.saleName)}, ${input.quantity}, 'smart', 'won', NULL, NULL, NULL, NULL, ${input.createdAt}, ${input.createdAt})`;
}

async function attachImageToItem(scenario: {
  owner: UserSession;
  groupId: string;
  imageItemId: string;
}): Promise<string> {
  const { origin } = voidServerInfo();
  const uploadResponse = await scenario.owner.context.request.post(`${origin}/api/groups/${scenario.groupId}/image-uploads`, {
    data: Buffer.from(pngBase64, "base64"),
    headers: { "Content-Type": "image/png", Origin: origin },
  });
  expect(uploadResponse.status()).toBe(201);
  const uploadBody = await uploadResponse.json() as { uploadKey?: unknown };
  if (typeof uploadBody.uploadKey !== "string") throw new Error("image upload key is missing");
  const patchResponse = await scenario.owner.context.request.patch(`${origin}/api/groups/${scenario.groupId}/merch-items/${scenario.imageItemId}`, {
    data: { uploadKey: uploadBody.uploadKey },
    headers: { Origin: origin },
  });
  expect(patchResponse.status()).toBe(200);
  const imageRows = rows<{ image_key: string | null }>(executeD1(
    "DB",
    `SELECT image_key FROM merch_items WHERE id = ${sqlText(scenario.imageItemId)}`,
  ));
  const imageKey = imageRows[0]?.image_key ?? null;
  if (imageKey === null) throw new Error("confirmed merch image key is missing");
  return imageKey;
}

async function createErasureScenario(browser: Browser, label: string): Promise<ErasureScenario> {
  const ownerName = `${label}オーナー`;
  const memberName = `${label}メンバー`;
  const groupName = `${label}グループ`;
  const owner = await createUserSession(browser, ownerUserAgent, await createTestPushDevice(`${label}-owner`));
  let seededOwner: SeededOwner | null = null;
  let member: UserSession | null = null;
  let seededMember: SeededMember | null = null;
  try {
    seededOwner = await seedFirstSliceOwner(owner.context, { displayName: ownerName, groupName });
    member = await createUserSession(browser, memberUserAgent, await createTestPushDevice(`${label}-member`));
    seededMember = await seedFirstSliceMember(member.context, { displayName: memberName, groupId: seededOwner.groupId });

    const now = Date.now();
    const groupId = seededOwner.groupId;
    const ownerUserId = seededOwner.userId;
    const memberUserId = seededMember.userId;
    const venueId = newUuid7(now + 10);
    const artistId = newUuid7(now + 11);
    const pastConcertId = newUuid7(now + 12);
    const futureConcertId = newUuid7(now + 13);
    const ownerPastAttendanceId = newUuid7(now + 20);
    const memberPastAttendanceId = newUuid7(now + 21);
    const ownerFutureAttendanceId = newUuid7(now + 22);
    const memberFutureAttendanceId = newUuid7(now + 23);
    const memberApplicationId = newUuid7(now + 30);
    const ownerApplicationId = newUuid7(now + 31);
    const merchListId = newUuid7(now + 40);
    const imageItemId = newUuid7(now + 41);
    const plainItemId = newUuid7(now + 42);
    const memberSaleName = `${label}メンバー申込`;
    const ownerSaleName = `${label}オーナー申込`;
    const pastConcertTitle = `${label}行った公演`;
    const futureConcertTitle = `${label}これからの公演`;
    const imageItemName = `${label}写真つきTシャツ`;
    const plainItemName = `${label}タオル`;
    const ownerMerchDraftId = newUuid7(now + 50);
    const memberMerchDraftId = newUuid7(now + 51);
    const ownerCatalogDraftId = newUuid7(now + 52);
    const memberCatalogDraftId = newUuid7(now + 53);
    const merchDraftPayload = JSON.stringify({
      name: `${label}グッズの下書き`,
      price: null,
      owner: { kind: "concert", id: futureConcertId },
      imageKey: null,
    });
    const catalogDraftPayload = JSON.stringify({
      tour: null,
      concerts: [{
        title: null,
        date: null,
        doorsOpenAt: null,
        startsAt: null,
        officialUrl: null,
        venue: null,
        artists: [],
      }],
    });

    insertStatements([
      `INSERT INTO catalog_venues (id, group_id, name, nearest_station)
      VALUES (${sqlText(venueId)}, ${sqlText(groupId)}, '${label}ホール', '${label}駅')`,
      `INSERT INTO catalog_artists (id, group_id, name, name_key, color)
      VALUES (${sqlText(artistId)}, ${sqlText(groupId)}, '${label}アーティスト', '${label}アーティスト', '#C2185B')`,
      `INSERT INTO catalog_concerts (id, group_id, tour_id, venue_id, title, date, doors_open_at, starts_at, official_url)
      VALUES (${sqlText(pastConcertId)}, ${sqlText(groupId)}, NULL, ${sqlText(venueId)}, ${sqlText(pastConcertTitle)}, ${sqlText(japanDateInput(-7))}, '17:30', '18:00', NULL)`,
      `INSERT INTO catalog_concerts (id, group_id, tour_id, venue_id, title, date, doors_open_at, starts_at, official_url)
      VALUES (${sqlText(futureConcertId)}, ${sqlText(groupId)}, NULL, ${sqlText(venueId)}, ${sqlText(futureConcertTitle)}, ${sqlText(japanDateInput(30))}, '17:30', '18:00', NULL)`,
      `INSERT INTO catalog_concert_artists (concert_id, artist_id, position)
      VALUES (${sqlText(pastConcertId)}, ${sqlText(artistId)}, 1)`,
      `INSERT INTO catalog_concert_artists (concert_id, artist_id, position)
      VALUES (${sqlText(futureConcertId)}, ${sqlText(artistId)}, 1)`,
      ...attendanceStatements({ attendanceId: ownerPastAttendanceId, userId: ownerUserId, groupId, concertId: pastConcertId, createdAt: now + 60 }),
      ...attendanceStatements({ attendanceId: memberPastAttendanceId, userId: memberUserId, groupId, concertId: pastConcertId, createdAt: now + 61 }),
      ...attendanceStatements({ attendanceId: ownerFutureAttendanceId, userId: ownerUserId, groupId, concertId: futureConcertId, createdAt: now + 62 }),
      ...attendanceStatements({ attendanceId: memberFutureAttendanceId, userId: memberUserId, groupId, concertId: futureConcertId, createdAt: now + 63 }),
      `INSERT INTO attendance_companions (id, attendance_id, user_id, name)
      VALUES (${sqlText(newUuid7(now + 70))}, ${sqlText(ownerPastAttendanceId)}, ${sqlText(memberUserId)}, NULL)`,
      ticketApplicationStatement({ applicationId: memberApplicationId, groupId, concertId: futureConcertId, applicantUserId: memberUserId, saleName: memberSaleName, quantity: 1, createdAt: now + 80 }),
      ticketApplicationStatement({ applicationId: ownerApplicationId, groupId, concertId: futureConcertId, applicantUserId: ownerUserId, saleName: ownerSaleName, quantity: 2, createdAt: now + 81 }),
      `INSERT INTO ticket_distributions (ticket_application_id, seq, user_id, guest_name, distributed_at)
      VALUES (${sqlText(ownerApplicationId)}, 1, ${sqlText(memberUserId)}, NULL, ${now + 82})`,
      `INSERT INTO ticket_distributions (ticket_application_id, seq, user_id, guest_name, distributed_at)
      VALUES (${sqlText(ownerApplicationId)}, 2, ${sqlText(ownerUserId)}, NULL, ${now + 83})`,
      `INSERT INTO merch_lists (id, group_id, concert_id)
      VALUES (${sqlText(merchListId)}, ${sqlText(groupId)}, ${sqlText(futureConcertId)})`,
      `INSERT INTO merch_items (id, group_id, tour_id, concert_id, name, price, image_key, position)
      VALUES (${sqlText(imageItemId)}, ${sqlText(groupId)}, NULL, ${sqlText(futureConcertId)}, ${sqlText(imageItemName)}, 5000, NULL, 1)`,
      `INSERT INTO merch_items (id, group_id, tour_id, concert_id, name, price, image_key, position)
      VALUES (${sqlText(plainItemId)}, ${sqlText(groupId)}, NULL, ${sqlText(futureConcertId)}, ${sqlText(plainItemName)}, 2500, NULL, 2)`,
      `INSERT INTO merch_requests (id, merch_list_id, merch_item_id, requested_by, quantity)
      VALUES (${sqlText(newUuid7(now + 90))}, ${sqlText(merchListId)}, ${sqlText(imageItemId)}, ${sqlText(ownerUserId)}, 1)`,
      `INSERT INTO merch_requests (id, merch_list_id, merch_item_id, requested_by, quantity)
      VALUES (${sqlText(newUuid7(now + 91))}, ${sqlText(merchListId)}, ${sqlText(imageItemId)}, ${sqlText(memberUserId)}, 2)`,
      `INSERT INTO merch_requests (id, merch_list_id, merch_item_id, requested_by, quantity)
      VALUES (${sqlText(newUuid7(now + 92))}, ${sqlText(merchListId)}, ${sqlText(plainItemId)}, ${sqlText(ownerUserId)}, 1)`,
      `INSERT INTO merch_buyers (merch_list_id, merch_item_id, user_id, purchase_status)
      VALUES (${sqlText(merchListId)}, ${sqlText(imageItemId)}, ${sqlText(memberUserId)}, NULL)`,
      `INSERT INTO merch_buyers (merch_list_id, merch_item_id, user_id, purchase_status)
      VALUES (${sqlText(merchListId)}, ${sqlText(plainItemId)}, ${sqlText(ownerUserId)}, NULL)`,
      `INSERT INTO merch_drafts (id, group_id, created_by, source, payload, created_at)
      VALUES (${sqlText(ownerMerchDraftId)}, ${sqlText(groupId)}, ${sqlText(ownerUserId)}, 'manual', ${sqlText(merchDraftPayload)}, ${now + 100})`,
      `INSERT INTO merch_drafts (id, group_id, created_by, source, payload, created_at)
      VALUES (${sqlText(memberMerchDraftId)}, ${sqlText(groupId)}, ${sqlText(memberUserId)}, 'manual', ${sqlText(merchDraftPayload)}, ${now + 101})`,
      `INSERT INTO catalog_drafts (id, group_id, created_by, source, payload, created_at)
      VALUES (${sqlText(ownerCatalogDraftId)}, ${sqlText(groupId)}, ${sqlText(ownerUserId)}, 'manual', ${sqlText(catalogDraftPayload)}, ${now + 102})`,
      `INSERT INTO catalog_drafts (id, group_id, created_by, source, payload, created_at)
      VALUES (${sqlText(memberCatalogDraftId)}, ${sqlText(groupId)}, ${sqlText(memberUserId)}, 'manual', ${sqlText(catalogDraftPayload)}, ${now + 103})`,
    ]);

    const imageKey = await attachImageToItem({ owner, groupId, imageItemId });
    return {
      owner,
      member,
      seededOwner,
      seededMember,
      groupId,
      groupName,
      ownerName,
      memberName,
      pastConcertId,
      futureConcertId,
      pastConcertTitle,
      futureConcertTitle,
      ownerPastAttendanceId,
      memberPastAttendanceId,
      ownerFutureAttendanceId,
      memberFutureAttendanceId,
      memberApplicationId,
      ownerApplicationId,
      memberSaleName,
      ownerSaleName,
      imageItemId,
      plainItemId,
      imageItemName,
      plainItemName,
      imageKey,
    };
  } catch (error) {
    try {
      if (seededMember !== null) cleanupFirstSliceMember(seededMember);
    } finally {
      if (seededOwner !== null) cleanupFirstSliceOwner(seededOwner);
    }
    if (member !== null) await member.context.close();
    await owner.context.close();
    throw error;
  }
}

async function closeErasureScenario(scenario: ErasureScenario, label: string): Promise<void> {
  try {
    try {
      cleanupFirstSliceMember(scenario.seededMember);
    } finally {
      cleanupFirstSliceOwner(scenario.seededOwner);
    }
  } finally {
    await scenario.member.context.close();
    await scenario.owner.context.close();
    await savePrVideo(scenario.member.page, `${label}-member`);
    await savePrVideo(scenario.owner.page, `${label}-owner`);
  }
}

function expectOwnerDataRemains(scenario: ErasureScenario): void {
  const group = sqlText(scenario.groupId);
  const owner = sqlText(scenario.seededOwner.userId);
  expect(countRows(`SELECT count(*) AS count FROM ticket_ticket_applications WHERE id = ${sqlText(scenario.ownerApplicationId)}`)).toBe(1);
  expect(countRows(`SELECT count(*) AS count FROM merch_items WHERE group_id = ${group}`)).toBe(2);
  expect(countRows(`SELECT count(*) AS count FROM merch_items WHERE id = ${sqlText(scenario.imageItemId)} AND image_key = ${sqlText(scenario.imageKey)}`)).toBe(1);
  expect(countRows(`SELECT count(*) AS count FROM merch_requests r JOIN merch_lists l ON l.id = r.merch_list_id WHERE l.group_id = ${group} AND r.requested_by = ${owner}`)).toBe(2);
  expect(countRows(`SELECT count(*) AS count FROM merch_drafts WHERE group_id = ${group} AND created_by = ${owner}`)).toBe(1);
  expect(countRows(`SELECT count(*) AS count FROM catalog_drafts WHERE group_id = ${group} AND created_by = ${owner}`)).toBe(1);
  expect(countRows(`SELECT count(*) AS count FROM attendance_attendances WHERE group_id = ${group} AND user_id = ${owner}`)).toBe(2);
}

function expectMemberDataPresent(scenario: ErasureScenario): void {
  const group = sqlText(scenario.groupId);
  const member = sqlText(scenario.seededMember.userId);
  expect(countRows(`SELECT count(*) AS count FROM ticket_ticket_applications WHERE group_id = ${group} AND applicant_user_id = ${member}`)).toBe(1);
  expect(countRows(`SELECT count(*) AS count FROM merch_requests r JOIN merch_lists l ON l.id = r.merch_list_id WHERE l.group_id = ${group} AND r.requested_by = ${member}`)).toBe(1);
  expect(countRows(`SELECT count(*) AS count FROM merch_drafts WHERE group_id = ${group} AND created_by = ${member}`)).toBe(1);
  expect(countRows(`SELECT count(*) AS count FROM catalog_drafts WHERE group_id = ${group} AND created_by = ${member}`)).toBe(1);
  expect(countRows(`SELECT count(*) AS count FROM merch_buyers b JOIN merch_lists l ON l.id = b.merch_list_id WHERE l.group_id = ${group} AND b.user_id = ${member}`)).toBe(1);
  expect(countRows(`SELECT count(*) AS count FROM attendance_companions WHERE user_id = ${member}`)).toBe(1);
  expect(countRows(`SELECT count(*) AS count FROM attendance_attendances WHERE id = ${sqlText(scenario.memberFutureAttendanceId)}`)).toBe(1);
  expect(countRows(`SELECT count(*) AS count FROM ticket_distributions WHERE ticket_application_id = ${sqlText(scenario.ownerApplicationId)} AND seq = 1 AND user_id = ${member}`)).toBe(1);
}

function expectMemberDataErased(scenario: ErasureScenario): void {
  const group = sqlText(scenario.groupId);
  const member = sqlText(scenario.seededMember.userId);
  expect(countRows(`SELECT count(*) AS count FROM ticket_ticket_applications WHERE group_id = ${group} AND applicant_user_id = ${member}`)).toBe(0);
  expect(countRows(`SELECT count(*) AS count FROM merch_requests r JOIN merch_lists l ON l.id = r.merch_list_id WHERE l.group_id = ${group} AND r.requested_by = ${member}`)).toBe(0);
  expect(countRows(`SELECT count(*) AS count FROM merch_drafts WHERE group_id = ${group} AND created_by = ${member}`)).toBe(0);
  expect(countRows(`SELECT count(*) AS count FROM catalog_drafts WHERE group_id = ${group} AND created_by = ${member}`)).toBe(0);
  expect(countRows(`SELECT count(*) AS count FROM merch_buyers b JOIN merch_lists l ON l.id = b.merch_list_id WHERE l.group_id = ${group} AND b.user_id = ${member}`)).toBe(0);
  expect(countRows(`SELECT count(*) AS count FROM attendance_companions WHERE user_id = ${member}`)).toBe(0);
  expect(countRows(`SELECT count(*) AS count FROM attendance_attendances WHERE id = ${sqlText(scenario.memberFutureAttendanceId)}`)).toBe(0);

  const distributions = rows<{ seq: number; user_id: string | null; guest_name: string | null; distributed_at: number | null }>(executeD1(
    "DB",
    `SELECT seq, user_id, guest_name, distributed_at FROM ticket_distributions
    WHERE ticket_application_id = ${sqlText(scenario.ownerApplicationId)} ORDER BY seq`,
  ));
  expect(distributions.map((row) => ({ seq: row.seq, user_id: row.user_id, guest_name: row.guest_name }))).toEqual([
    { seq: 1, user_id: null, guest_name: null },
    { seq: 2, user_id: scenario.seededOwner.userId, guest_name: null },
  ]);
  expect(typeof distributions[0]?.distributed_at).toBe("number");

  const ownerRecord = rows<{ hidden_companion_count: number }>(executeD1(
    "DB",
    `SELECT hidden_companion_count FROM attendance_attendance_records WHERE attendance_id = ${sqlText(scenario.ownerPastAttendanceId)}`,
  ))[0] ?? null;
  expect(Number(ownerRecord?.hidden_companion_count ?? 0)).toBe(1);
}

function expectPastAttendanceSnapshot(scenario: ErasureScenario): void {
  const attendance = rows<{ group_id: string | null; concert_id: string | null }>(executeD1(
    "DB",
    `SELECT group_id, concert_id FROM attendance_attendances WHERE id = ${sqlText(scenario.memberPastAttendanceId)}`,
  ))[0] ?? null;
  expect(attendance).toMatchObject({ group_id: null, concert_id: null });
  const snapshot = rows<{ title: string }>(executeD1(
    "DB",
    `SELECT title FROM attendance_concert_snapshots WHERE attendance_id = ${sqlText(scenario.memberPastAttendanceId)}`,
  ))[0] ?? null;
  expect(snapshot?.title).toBe(scenario.pastConcertTitle);
}

async function expectRemainingMemberScreens(scenario: ErasureScenario): Promise<void> {
  const { origin } = voidServerInfo();
  const ownerPage = scenario.owner.page;

  await ownerPage.goto(`${origin}/groups/${scenario.groupId}/concerts/${scenario.futureConcertId}`);
  // ログイン確認と公演の読み込みが終わるまで見出しは出ない。確認が5秒を超えると既定の待ちでは足りない。
  await expect(ownerPage.getByRole("heading", { name: scenario.futureConcertTitle })).toBeVisible({ timeout: 15_000 });
  await expect(ownerPage.getByText(scenario.ownerSaleName, { exact: true })).toBeVisible();
  await expect(ownerPage.getByText(scenario.memberSaleName, { exact: true })).toHaveCount(0);

  await ownerPage.goto(`${origin}/groups/${scenario.groupId}/ticket-applications/${scenario.ownerApplicationId}`);
  await expect(ownerPage.getByRole("heading", { name: "チケット申込" })).toBeVisible({ timeout: 15_000 });
  await expect(ownerPage.getByText("2枚・自分")).toBeVisible();
  await expect(ownerPage.getByText(scenario.memberName, { exact: true })).toHaveCount(0);

  await ownerPage.goto(`${origin}/groups/${scenario.groupId}/concerts/${scenario.futureConcertId}/merch`);
  await expect(ownerPage.getByRole("heading", { name: "グッズ", exact: true })).toBeVisible({ timeout: 15_000 });
  // 見出しは読み込み中にも出る。品目は読み込みが終わってから出る。
  await expect(ownerPage.getByText("読み込んでいます。")).toHaveCount(0, { timeout: 15_000 });
  const imageRow = ownerPage.getByRole("listitem").filter({ hasText: scenario.imageItemName });
  await expect(imageRow).toContainText("欲しい数 1");
  await expect(imageRow).toContainText("担当未定");
  const plainRow = ownerPage.getByRole("listitem").filter({ hasText: scenario.plainItemName });
  await expect(plainRow).toContainText("欲しい数 1");
  await expect(plainRow).toContainText(`担当 ${scenario.ownerName}`);

  await ownerPage.goto(`${origin}/groups/${scenario.groupId}/concerts/${scenario.futureConcertId}/merch/requested`);
  await expect(ownerPage.getByRole("heading", { name: "頼んだ物", exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(ownerPage.getByText("読み込んでいます。")).toHaveCount(0, { timeout: 15_000 });
  await expect(ownerPage.getByText(scenario.imageItemName, { exact: true })).toBeVisible();
  await expect(ownerPage.getByText(scenario.plainItemName, { exact: true })).toBeVisible();

  await ownerPage.goto(`${origin}/groups/${scenario.groupId}/concerts/${scenario.pastConcertId}`);
  await expect(ownerPage.getByRole("heading", { name: scenario.pastConcertTitle })).toBeVisible({ timeout: 15_000 });
  const ownerRecord = ownerPage.getByRole("listitem").filter({ hasText: scenario.ownerName });
  await expect(ownerRecord).toContainText("同行者");
  await expect(ownerRecord).toContainText("ほか1人");
  await expect(ownerRecord).not.toContainText(scenario.memberName);
}

async function expectMemberSnapshotScreen(scenario: ErasureScenario): Promise<void> {
  const { origin } = voidServerInfo();
  const memberPage = scenario.member.page;
  await memberPage.goto(`${origin}/me/attendances?tab=past`);
  await expect(memberPage.getByRole("link", { name: new RegExp(scenario.pastConcertTitle, "u") })).toBeVisible();
  await expect(memberPage.getByText("以前のグループ")).toBeVisible();
  await memberPage.goto(`${origin}/me/attendances?tab=upcoming`);
  await expectAbsentAfterLoaded(
    memberPage.getByText("これからの参戦は、まだありません。"),
    memberPage.getByRole("link", { name: new RegExp(scenario.futureConcertTitle, "u") }),
  );
}

test("G-07: 外すと、残ったメンバーの画面で対象のデータだけが消える", async ({ browser }) => {
  const scenario = await createErasureScenario(browser, "EE外す");
  try {
    const { origin } = voidServerInfo();
    const ownerPage = scenario.owner.page;
    expectMemberDataPresent(scenario);
    expectOwnerDataRemains(scenario);
    await ownerPage.goto(`${origin}/groups/${scenario.groupId}/members`);
    await expect(ownerPage.getByRole("heading", { name: "メンバーと招待" })).toBeVisible();
    await ownerPage.getByRole("button", { name: `${scenario.memberName}の管理` }).click();
    await ownerPage.getByRole("button", { name: "グループから外す" }).click();
    await expect(ownerPage.getByRole("heading", { name: `${scenario.memberName}を外す` })).toBeVisible();
    await captureMobilePrScreen(ownerPage, "ee-remove-confirm");
    await ownerPage.getByRole("button", { name: "グループから外す" }).click();
    await expect(ownerPage.getByRole("heading", { name: "メンバーと招待" })).toBeVisible();
    await expect(ownerPage.getByText(scenario.memberName, { exact: true })).toHaveCount(0);
    await waitForErasureJobs([leaveErasureJobId(scenario.groupId, scenario.seededMember.userId)]);

    expectMemberDataErased(scenario);
    expectPastAttendanceSnapshot(scenario);
    expectOwnerDataRemains(scenario);
    await expectRemainingMemberScreens(scenario);
    await expectMemberSnapshotScreen(scenario);
  } finally {
    await closeErasureScenario(scenario, "ee-remove");
  }
});

test("G-08: 抜けると、残ったメンバーの画面で対象のデータだけが消える", async ({ browser }) => {
  const scenario = await createErasureScenario(browser, "EE抜ける");
  try {
    const { origin } = voidServerInfo();
    const memberPage = scenario.member.page;
    expectMemberDataPresent(scenario);
    expectOwnerDataRemains(scenario);
    await memberPage.goto(`${origin}/groups/${scenario.groupId}/settings`);
    await expect(memberPage.getByRole("heading", { name: "グループの設定" })).toBeVisible();
    await memberPage.getByRole("button", { name: "グループを抜ける" }).click();
    await expect(memberPage.getByRole("heading", { name: "グループを抜ける" })).toBeVisible();
    await captureMobilePrScreen(memberPage, "ee-leave-confirm");
    await memberPage.getByRole("button", { name: "グループを抜ける" }).click();
    await expect(memberPage).toHaveURL(new RegExp(`/groups/${scenario.seededMember.personalGroupId}$`, "u"));
    await waitForErasureJobs([leaveErasureJobId(scenario.groupId, scenario.seededMember.userId)]);

    expectMemberDataErased(scenario);
    expectPastAttendanceSnapshot(scenario);
    expectOwnerDataRemains(scenario);
    await expectRemainingMemberScreens(scenario);
    await expectMemberSnapshotScreen(scenario);
  } finally {
    await closeErasureScenario(scenario, "ee-leave");
  }
});

test("G-06: 解散すると、写しだけが残り、品目と画像と申込が消える", async ({ browser }) => {
  const scenario = await createErasureScenario(browser, "EE解散");
  try {
    const { origin } = voidServerInfo();
    const ownerPage = scenario.owner.page;
    const group = sqlText(scenario.groupId);
    expectMemberDataPresent(scenario);
    expectOwnerDataRemains(scenario);
    expect(localR2ObjectKeys()).toContain(scenario.imageKey);
    await ownerPage.goto(`${origin}/groups/${scenario.groupId}/settings`);
    await expect(ownerPage.getByRole("heading", { name: "グループの設定" })).toBeVisible();
    await ownerPage.getByRole("button", { name: "グループを解散する" }).click();
    await expect(ownerPage.getByRole("heading", { name: "グループを解散する" })).toBeVisible();
    await ownerPage.getByLabel("グループ名").fill(scenario.groupName);
    await captureMobilePrScreen(ownerPage, "ee-disband-confirm");
    await ownerPage.getByRole("button", { name: "解散する" }).click();
    await expect(ownerPage).toHaveURL(new RegExp(`/groups/${scenario.groupId}/switch$`, "u"));
    await waitForErasureJobs([disbandErasureJobId(scenario.groupId)]);

    expect(countRows(`SELECT count(*) AS count FROM groups_groups WHERE id = ${group}`)).toBe(0);
    expect(countRows(`SELECT count(*) AS count FROM catalog_concerts WHERE group_id = ${group}`)).toBe(0);
    expect(countRows(`SELECT count(*) AS count FROM merch_items WHERE group_id = ${group}`)).toBe(0);
    expect(countRows(`SELECT count(*) AS count FROM ticket_ticket_applications WHERE group_id = ${group}`)).toBe(0);
    expect(countRows(`SELECT count(*) AS count FROM merch_lists WHERE group_id = ${group}`)).toBe(0);
    expect(countRows(`SELECT count(*) AS count FROM catalog_drafts WHERE group_id = ${group}`)).toBe(0);
    expect(countRows(`SELECT count(*) AS count FROM merch_drafts WHERE group_id = ${group}`)).toBe(0);
    expect(countRows(`SELECT count(*) AS count FROM attendance_attendances WHERE group_id = ${group} AND concert_id IS NOT NULL`)).toBe(0);
    expect(countRows(`SELECT count(*) AS count FROM attendance_attendances WHERE id = ${sqlText(scenario.ownerFutureAttendanceId)}`)).toBe(0);
    expect(countRows(`SELECT count(*) AS count FROM attendance_attendances WHERE id = ${sqlText(scenario.memberFutureAttendanceId)}`)).toBe(0);
    expect(countRows(`SELECT count(*) AS count FROM merch_object_deletions WHERE object_key = ${sqlText(scenario.imageKey)}`)).toBe(1);
    expect(localR2ObjectKeys()).not.toContain(scenario.imageKey);

    for (const [userId, attendanceId, page] of [
      [scenario.seededOwner.userId, scenario.ownerPastAttendanceId, scenario.owner.page],
      [scenario.seededMember.userId, scenario.memberPastAttendanceId, scenario.member.page],
    ] as const) {
      const attendance = rows<{ group_id: string | null; concert_id: string | null }>(executeD1(
        "DB",
        `SELECT group_id, concert_id FROM attendance_attendances WHERE id = ${sqlText(attendanceId)} AND user_id = ${sqlText(userId)}`,
      ))[0] ?? null;
      expect(attendance).toMatchObject({ group_id: null, concert_id: null });
      expect(countRows(`SELECT count(*) AS count FROM attendance_concert_snapshots WHERE attendance_id = ${sqlText(attendanceId)}`)).toBe(1);
      await page.goto(`${origin}/me/attendances?tab=past`);
      await expect(page.getByRole("link", { name: new RegExp(scenario.pastConcertTitle, "u") })).toBeVisible();
      await expect(page.getByText("以前のグループ")).toBeVisible();
      await page.goto(`${origin}/me/attendances?tab=upcoming`);
      await expectAbsentAfterLoaded(
        page.getByText("これからの参戦は、まだありません。"),
        page.getByRole("link", { name: new RegExp(scenario.futureConcertTitle, "u") }),
      );
    }
  } finally {
    await closeErasureScenario(scenario, "ee-disband");
  }
});

test("G-05: 退会すると、残ったメンバーの画面で対象のデータだけが消える", async ({ browser }) => {
  const scenario = await createErasureScenario(browser, "EE退会");
  try {
    const { origin } = voidServerInfo();
    const memberPage = scenario.member.page;
    expectMemberDataPresent(scenario);
    expectOwnerDataRemains(scenario);
    await memberPage.goto(`${origin}/groups/${scenario.groupId}/account`);
    await expect(memberPage.getByRole("heading", { name: "自分の設定" })).toBeVisible();
    await memberPage.getByRole("button", { name: "退会する" }).click();
    await expect(memberPage.getByRole("heading", { name: "退会する" })).toBeVisible();
    await memberPage.getByLabel("退会する").fill("退会する");
    await captureMobilePrScreen(memberPage, "ee-withdraw-confirm");
    await memberPage.getByRole("button", { name: "退会する" }).click();
    await expect(memberPage.getByRole("heading", { name: "退会を受け付けました" })).toBeVisible({ timeout: 15_000 });
    await waitForErasureJobs([
      withdrawErasureJobId(scenario.seededMember.userId),
      disbandErasureJobId(scenario.seededMember.personalGroupId),
    ], 20_000);

    expectMemberDataErased(scenario);
    expectOwnerDataRemains(scenario);
    expect(countRows(`SELECT count(*) AS count FROM attendance_attendances WHERE user_id = ${sqlText(scenario.seededMember.userId)}`)).toBe(0);
    expect(countRows(`SELECT count(*) AS count FROM groups_users WHERE id = ${sqlText(scenario.seededMember.userId)}`)).toBe(0);
    expect(countRows(`SELECT count(*) AS count FROM auth_user WHERE id = ${sqlText(scenario.seededMember.authUserId)}`)).toBe(0);
    await expectRemainingMemberScreens(scenario);
  } finally {
    await closeErasureScenario(scenario, "ee-withdraw");
  }
});
