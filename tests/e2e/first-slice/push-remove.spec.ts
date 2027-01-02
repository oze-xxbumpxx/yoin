import { expect, test } from "@playwright/test";
import { newUuid7 } from "../../../src/contexts/group/index.ts";
import { japanDateInput } from "../../support/first-slice/dates.ts";
import {
  captureMobilePrScreen,
  createUserSession,
} from "../../support/first-slice/flows.ts";
import type { UserSession } from "../../support/first-slice/flows.ts";
import { createTestPushDevice } from "../../support/first-slice/push.ts";
import {
  cleanupFirstSliceMember,
  cleanupFirstSliceOwner,
  seedFirstSliceMember,
  seedFirstSliceOwner,
} from "../../support/first-slice/seeded-owner.ts";
import type {
  SeededMember,
  SeededOwner,
} from "../../support/first-slice/seeded-owner.ts";
import {
  executeD1,
  sqlText,
  voidServerInfo,
} from "../../support/first-slice/void-runtime.ts";
import { savePrVideo } from "../../support/pr-media.ts";

const ownerUserAgent =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";
const memberUserAgent =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";
const memberPushLabel = "Android Chrome";

let owner: UserSession | null = null;
let member: UserSession | null = null;
let seededOwner: SeededOwner | null = null;
let seededMember: SeededMember | null = null;

test.beforeAll(async ({ browser }) => {
  owner = await createUserSession(
    browser,
    ownerUserAgent,
    await createTestPushDevice("push-remove-owner"),
  );
  member = await createUserSession(
    browser,
    memberUserAgent,
    await createTestPushDevice("push-remove-member"),
  );
  seededOwner = await seedFirstSliceOwner(owner.context, {
    displayName: "E2E通知削除オーナー",
    groupName: "E2E通知削除グループ",
  });
  seededMember = await seedFirstSliceMember(member.context, {
    displayName: "E2E通知削除メンバー",
    groupId: seededOwner.groupId,
  });
  const now = Date.now();
  const venueId = newUuid7(now + 10);
  const concertId = newUuid7(now + 11);
  executeD1(
    "DB",
    `INSERT INTO catalog_venues (id, group_id, name, nearest_station)
    VALUES (${sqlText(venueId)}, ${sqlText(seededOwner.groupId)}, ${sqlText("E2E通知削除ホール")}, ${sqlText("E2E通知削除駅")});
INSERT INTO catalog_concerts (id, group_id, tour_id, venue_id, title, date, doors_open_at, starts_at, official_url)
    VALUES (${sqlText(concertId)}, ${sqlText(seededOwner.groupId)}, NULL, ${sqlText(venueId)}, ${sqlText("E2E通知削除公演")}, ${sqlText(japanDateInput(30))}, '17:30', '18:00', NULL);`,
  );
  executeD1(
    "DB",
    `INSERT INTO notification_push_subscriptions (id, user_id, endpoint, p256dh, auth, label, created_at, last_failed_at, expires_at)
    VALUES (${sqlText(newUuid7(now))}, ${sqlText(seededMember.userId)}, ${sqlText(member.pushDevice.endpoint)}, ${sqlText(member.pushDevice.p256dh)},
      ${sqlText(member.pushDevice.auth)}, ${sqlText(memberPushLabel)}, ${now}, NULL, NULL);`,
  );
});

test.afterAll(async () => {
  const currentOwner = owner;
  const currentMember = member;
  const currentSeededOwner = seededOwner;
  const currentSeededMember = seededMember;
  owner = null;
  member = null;
  seededOwner = null;
  seededMember = null;
  try {
    if (currentSeededMember !== null)
      cleanupFirstSliceMember(currentSeededMember);
    if (currentSeededOwner !== null) cleanupFirstSliceOwner(currentSeededOwner);
  } finally {
    if (currentOwner !== null) {
      await currentOwner.context.close();
      await savePrVideo(currentOwner.page, "push-remove-owner");
    }
    if (currentMember !== null) {
      await currentMember.context.close();
      await savePrVideo(currentMember.page, "push-remove-member");
    }
  }
});

test("TX-02: S-23で最後の端末を外し、空の状態とホームの通知導線を確かめる", async () => {
  if (member === null || seededOwner === null || seededMember === null)
    throw new Error("seeded push removal users are missing");
  const { origin } = voidServerInfo();
  const page = member.page;

  await page.goto(`${origin}/groups/${seededOwner.groupId}/push`);
  await expect(
    page.getByRole("heading", { name: "通知先", exact: true }),
  ).toBeVisible();
  await expect(page.getByText(memberPushLabel)).toBeVisible();
  await expect(page.getByText("この端末", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: `${memberPushLabel}を外す` }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByText(`${memberPushLabel}を外しますか`),
  ).toBeVisible();
  await expect(
    dialog.getByText(
      "最後の1台です。外すとリマインドが届かなくなります。あとで「この端末を登録する」から登録し直せます。",
    ),
  ).toBeVisible();
  await captureMobilePrScreen(page, "push-remove-confirm");

  await dialog.getByRole("button", { name: "外す" }).click();
  await expect(page.getByText("通知先は、まだありません")).toBeVisible();
  await expect(page.getByText(memberPushLabel)).toBeHidden();
  await captureMobilePrScreen(page, "push-devices-after-remove");

  const rows = executeD1(
    "DB",
    `SELECT COUNT(*) AS count FROM notification_push_subscriptions WHERE user_id = ${sqlText(seededMember.userId)};`,
  );
  expect(rows[0]?.results[0]?.count).toBe(0);

  await page.goto(`${origin}/groups/${seededOwner.groupId}`);
  // グループ名は案内の確認が終わる前にも出る。通知の導線は読み込みが終わってから出る。
  await expect(
    page.getByRole("heading", { name: "E2E通知削除グループ" }),
  ).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("読み込んでいます。")).toHaveCount(0, { timeout: 15_000 });
  await expect(
    page.getByRole("link", { name: /通知先が未登録です/u }),
  ).toBeVisible({ timeout: 15_000 });
});

test("通知を拒否したAndroidに、通知先と参加直後の案内を端末に合わせて出す", async () => {
  if (member === null || seededOwner === null) throw new Error("seeded push removal users are missing");
  const { origin } = voidServerInfo();
  const page = member.page;
  await member.context.addInitScript(() => {
    class DeniedNotification {
      static readonly permission = "denied";
      static async requestPermission() {
        return "denied";
      }
    }
    Object.defineProperty(window, "Notification", { configurable: true, value: DeniedNotification });
  });

  await page.goto(`${origin}/groups/${seededOwner.groupId}/push`);
  await expect(page.getByRole("heading", { name: "通知先", exact: true })).toBeVisible();
  await expect(page.getByText("通知が拒否されています。端末の設定で、yoinかChromeの通知を許可してから登録してください。")).toBeVisible();
  await captureMobilePrScreen(page, "push-denied-android");

  await page.goto(`${origin}/groups/${seededOwner.groupId}/first-run`);
  await expect(page.getByRole("heading", { name: "ホーム画面に追加する" })).toBeVisible();
  await expect(page.getByText("通知が拒否されています。端末の設定で、yoinかChromeの通知を許可してください。")).toBeVisible();
  await captureMobilePrScreen(page, "first-run-denied-android");
});
