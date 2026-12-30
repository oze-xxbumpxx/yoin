import { expect, test } from "@playwright/test";
import { newUuid7 } from "../../../src/contexts/group/index.ts";
import { japanDateInput } from "../../support/first-slice/dates.ts";
import { captureMobilePrScreen, createUserSession } from "../../support/first-slice/flows.ts";
import type { UserSession } from "../../support/first-slice/flows.ts";
import { createTestPushDevice } from "../../support/first-slice/push.ts";
import { savePrVideo } from "../../support/pr-media.ts";
import type { SeededOwner } from "../../support/first-slice/seeded-owner.ts";
import { cleanupFirstSliceOwner, seedFirstSliceOwner } from "../../support/first-slice/seeded-owner.ts";
import { executeD1, sqlText, voidServerInfo } from "../../support/first-slice/void-runtime.ts";

const ownerUserAgent = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";

let owner: UserSession | null = null;
let seeded: SeededOwner | null = null;

test.beforeAll(async ({ browser }) => {
  owner = await createUserSession(browser, ownerUserAgent, await createTestPushDevice("snapshot-delete-owner"));
  seeded = await seedFirstSliceOwner(owner.context, {
    displayName: "E2E写し削除オーナー",
    groupName: `E2E写し削除グループ ${japanDateInput(0)}`,
  });
});

test.afterAll(async () => {
  const current = owner;
  const seededOwner = seeded;
  owner = null;
  seeded = null;
  if (seededOwner !== null) cleanupFirstSliceOwner(seededOwner);
  if (current !== null) {
    await current.context.close();
    await savePrVideo(current.page, "snapshot-delete-owner");
  }
});

function requireOwner(): UserSession {
  if (owner === null) throw new Error("owner session is missing");
  return owner;
}

function requireSeeded(): SeededOwner {
  if (seeded === null) throw new Error("seeded owner is missing");
  return seeded;
}

test("GX-10: 写しを消す確かめを撮る", async () => {
  const session = requireOwner();
  const seededOwner = requireSeeded();
  const page = session.page;
  const { origin } = voidServerInfo();
  const now = Date.now();
  const attendanceId = newUuid7(now);
  const companionId = newUuid7(now + 1);
  const title = "E2E解散前のライブ";
  const date = japanDateInput(-30);
  const venueName = "E2E旧ホール";
  const artistName = "E2E写しアーティスト";
  const artistNames = JSON.stringify([artistName]);
  const artistNameKeys = JSON.stringify([artistName.toLowerCase()]);
  const setlist = JSON.stringify([
    { title: "E2E写しの曲", position: 1, artistName, note: "short version" },
  ]);
  executeD1(
    "DB",
    `INSERT INTO attendance_attendances (id, user_id, group_id, concert_id, created_at)
    VALUES (${sqlText(attendanceId)}, ${sqlText(seededOwner.userId)}, NULL, NULL, ${now});
INSERT INTO attendance_concert_snapshots (attendance_id, title, date, venue_name, artist_names, artist_name_keys, setlist, taken_at)
    VALUES (${sqlText(attendanceId)}, ${sqlText(title)}, ${sqlText(date)}, ${sqlText(venueName)}, ${sqlText(artistNames)}, ${sqlText(artistNameKeys)}, ${sqlText(setlist)}, ${now});
INSERT INTO attendance_attendance_records (attendance_id, seat, comment, hidden_companion_count, recorded_at)
    VALUES (${sqlText(attendanceId)}, '2階B列', 'E2Eでもう一度行きたい', 1, ${now});
INSERT INTO attendance_companions (id, attendance_id, user_id, name)
    VALUES (${sqlText(companionId)}, ${sqlText(attendanceId)}, NULL, '母');`,
  );

  await page.goto(`${origin}/me/attendances?tab=past`);
  await expect(page.getByRole("heading", { name: "自分の参戦" })).toBeVisible();
  await page.getByRole("link", { name: new RegExp(title, "u") }).click();
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await expect(page.getByText("2階B列")).toBeVisible();
  await captureMobilePrScreen(page, "snapshot-delete-detail");

  await page.getByRole("button", { name: "この公演の記録を削除" }).click();
  const dialog = page.getByRole("alertdialog", { name: "この公演の記録を削除しますか" });
  await expect(dialog).toBeVisible();
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  await expect(dialog).toContainText(`${month}/${day} ${venueName}の公演、セトリ、あなたの記録が「自分」から消えます。元には戻せません。`);
  await captureMobilePrScreen(page, "snapshot-delete-confirm");

  await dialog.getByRole("button", { name: "削除する", exact: true }).click();
  await expect(page).toHaveURL(/\/me\/attendances\?tab=past$/u);
  await expect(page.getByRole("link", { name: new RegExp(title, "u") })).toHaveCount(0);
  await expect(page.getByText("行った公演は、まだありません。")).toBeVisible();
});
