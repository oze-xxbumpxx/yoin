import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import type { Browser, Page } from "@playwright/test";
import { japanDateInput, japanDateTimeInput, japanMonthDayTime, japanTimestampFromInput } from "../../support/first-slice/dates.ts";
import { createUserSession, registerPushDevice } from "../../support/first-slice/flows.ts";
import type { UserSession } from "../../support/first-slice/flows.ts";
import { createTestPushDevice, decryptTestPush, startTestPushReceiver } from "../../support/first-slice/push.ts";
import type { TestPushReceiver } from "../../support/first-slice/push.ts";
import {
  cleanupFirstSliceMember,
  cleanupFirstSliceOwner,
  seedFirstSliceMember,
  seedFirstSliceOwner,
} from "../../support/first-slice/seeded-owner.ts";
import type { SeededMember, SeededOwner } from "../../support/first-slice/seeded-owner.ts";
import { executeD1, rows, sqlText, triggerFirstSliceCron, voidServerInfo } from "../../support/first-slice/void-runtime.ts";
import { savePrVideo } from "../../support/pr-media.ts";

const ownerUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";
const memberUserAgent = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";
const ownerPushLabel = "Mac Chrome";
const memberPushLabel = "Android Chrome";
const hour = 60 * 60_000;
const jstOffset = 9 * hour;

test.describe.configure({ mode: "serial" });

type NotificationFixture = {
  owner: UserSession;
  member: UserSession;
  seededOwner: SeededOwner;
  seededMember: SeededMember;
  groupId: string;
  groupName: string;
  ownerName: string;
  memberName: string;
};

type PushEndpointReceiver = {
  endpointFor: TestPushReceiver["endpointFor"];
};

type ReminderRow = {
  id: string;
  dedupeKey: string;
  sendAt: number;
  recoverUntil: number;
  title: string;
  body: string;
  status: string;
};

type DeliveryRow = {
  dedupeKey: string;
  status: string;
};

async function createNotificationFixture(browser: Browser, testName: string): Promise<NotificationFixture> {
  const owner = await createUserSession(browser, ownerUserAgent, await createTestPushDevice(`${testName}-owner`));
  const member = await createUserSession(browser, memberUserAgent, await createTestPushDevice(`${testName}-member`));
  const groupName = `E2E通知 ${testName}`;
  const ownerName = `E2E通知 owner ${testName}`;
  const memberName = `E2E通知 member ${testName}`;
  try {
    const seededOwner = await seedFirstSliceOwner(owner.context, {
      displayName: ownerName,
      groupName,
    });
    const seededMember = await seedFirstSliceMember(member.context, {
      displayName: memberName,
      groupId: seededOwner.groupId,
    });
    return {
      owner,
      member,
      seededOwner,
      seededMember,
      groupId: seededOwner.groupId,
      groupName,
      ownerName,
      memberName,
    };
  } catch (error) {
    await owner.context.close();
    await member.context.close();
    throw error;
  }
}

async function closeNotificationFixture(fixture: NotificationFixture, ownerVideo: string, memberVideo: string): Promise<void> {
  try {
    cleanupFirstSliceMember(fixture.seededMember);
    cleanupFirstSliceOwner(fixture.seededOwner);
  } finally {
    await fixture.owner.context.close();
    await fixture.member.context.close();
    await savePrVideo(fixture.owner.page, ownerVideo);
    await savePrVideo(fixture.member.page, memberVideo);
  }
}

async function registerAndReroutePushDevices(fixture: NotificationFixture, receiver: PushEndpointReceiver, includeOwner: boolean): Promise<void> {
  const { origin } = voidServerInfo();
  const targets = [
    ...(includeOwner ? [{ session: fixture.owner, label: ownerPushLabel }] : []),
    { session: fixture.member, label: memberPushLabel },
  ];
  for (const target of targets) {
    await target.session.page.goto(`${origin}/groups/${fixture.groupId}`);
    await expect(target.session.page.getByRole("heading", { name: fixture.groupName })).toBeVisible();
    await registerPushDevice(target.session.page, target.label);
    executeD1(
      "DB",
      `UPDATE notification_push_subscriptions SET endpoint = ${sqlText(receiver.endpointFor(target.session.pushDevice))}
       WHERE endpoint = ${sqlText(target.session.pushDevice.endpoint)}`,
    );
  }
}

async function createConcertThroughScreen(page: Page, groupId: string, title: string): Promise<string> {
  const { origin } = voidServerInfo();
  await page.goto(`${origin}/groups/${groupId}`);
  await page.getByRole("navigation", { name: "グループのナビゲーション" }).getByRole("link", { name: "公演" }).click();
  await expect(page.getByRole("heading", { name: "公演", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "公演を追加" }).click();
  await expect(page.getByRole("heading", { name: "公演を追加", level: 1 })).toBeVisible();
  const row = page.getByRole("region", { name: "公演1" });
  await row.getByLabel("公演名").fill(title);
  await row.getByLabel("公演日").fill(japanDateInput(30));
  await row.getByLabel("開場").fill("17:30");
  await row.getByLabel("開演").fill("18:00");
  await row.getByLabel("公演の公式サイトのURL").fill("https://example.invalid/concert");
  if ((await row.getByLabel("会場名").count()) === 0) {
    await row.getByLabel("会場").selectOption("new");
  }
  await row.getByLabel("会場名").fill("E2E通知ホール");
  await row.getByLabel("最寄り駅").fill("E2E通知駅");
  if ((await row.getByLabel("アーティスト名").count()) === 0) {
    await row.getByRole("button", { name: "アーティストを追加" }).click();
  }
  const inputMethod = row.getByLabel("入力方法");
  if ((await inputMethod.count()) > 0) await inputMethod.selectOption("new");
  await row.getByLabel("アーティスト名").fill("E2E通知アーティスト");
  await page.getByRole("button", { name: "公演を確定する" }).click();
  await expect(page).toHaveURL(new RegExp(`/groups/${groupId}/concerts/[0-9a-f-]+$`, "u"), { timeout: 15_000 });
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  return page.url();
}

async function createTicketApplicationThroughScreen(page: Page, concertUrl: string, input: {
  saleName: string;
  resultAnnouncedAt: string;
  paymentDeadline: string;
  pickupStartsAt: string;
}): Promise<string> {
  await page.goto(concertUrl);
  await page.getByRole("link", { name: "申込を追加" }).click();
  await expect(page.getByRole("heading", { name: "申込を追加" })).toBeVisible();
  await page.getByLabel("受付名").fill(input.saleName);
  await page.getByLabel("枚数").fill("1");
  await page.getByRole("button", { name: "次へ" }).click();
  await page.getByLabel("結果発表日時").fill(input.resultAnnouncedAt);
  await page.getByLabel("入金期限").fill(input.paymentDeadline);
  await page.getByLabel("受取開始日時").fill(input.pickupStartsAt);
  await page.getByRole("button", { name: "次へ" }).click();
  await page.getByLabel("座席・整理番号").fill("");
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(/\/ticket-applications\/[0-9a-f-]+$/u, { timeout: 15_000 });
  await expect(page.getByText(input.saleName).first()).toBeVisible();
  return page.url();
}

function applicationIdFromUrl(url: string): string {
  const applicationId = /\/ticket-applications\/([0-9a-f-]+)$/u.exec(url)?.[1];
  if (applicationId === undefined) throw new Error("ticket application id is missing");
  return applicationId;
}

function applicationReminders(groupId: string, applicationId: string): ReminderRow[] {
  const path = `/groups/${groupId}/ticket-applications/${applicationId}`;
  return rows<ReminderRow>(executeD1(
    "DB",
    `SELECT id, dedupe_key AS dedupeKey, send_at AS sendAt, recover_until AS recoverUntil, title, body, status
     FROM notification_reminders WHERE url = ${sqlText(path)} ORDER BY send_at, id`,
  ));
}

function reminderOfKind(reminders: ReminderRow[], applicationId: string, kind: string): ReminderRow {
  const reminder = reminders.find((row) => row.dedupeKey === `ticket:${applicationId}:${kind}`);
  if (reminder === undefined) throw new Error(`reminder is missing: ${kind}`);
  return reminder;
}

function makeRemindersDue(applicationId: string, kinds: readonly string[]): void {
  const keys = kinds.map((kind) => sqlText(`ticket:${applicationId}:${kind}`)).join(", ");
  executeD1(
    "DB",
    `UPDATE notification_reminders SET send_at = ${Date.now() - 1_000}
     WHERE dedupe_key IN (${keys}) AND status = 'scheduled'`,
  );
}

function expectedPaymentEveSendAt(paymentDeadline: number): number {
  const shifted = new Date(paymentDeadline + jstOffset);
  return Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate() - 1, 11, 0, 0, 0);
}

function receiverPath(receiver: TestPushReceiver, session: UserSession): string {
  return new URL(receiver.endpointFor(session.pushDevice)).pathname;
}

function deliveryRows(groupId: string, applicationId: string, userId: string): DeliveryRow[] {
  const path = `/groups/${groupId}/ticket-applications/${applicationId}`;
  return rows<DeliveryRow>(executeD1(
    "DB",
    `SELECT r.dedupe_key AS dedupeKey, d.status AS status
     FROM notification_reminder_deliveries d
     JOIN notification_reminders r ON r.id = d.reminder_id
     JOIN notification_push_subscriptions s ON s.id = d.push_subscription_id
     WHERE r.url = ${sqlText(path)} AND s.user_id = ${sqlText(userId)}
     ORDER BY r.dedupe_key`,
  ));
}

async function decryptPayloads(receiverHits: TestPushReceiver["received"], device: UserSession["pushDevice"]) {
  const payloads: { title?: string; body?: string; navigate?: string }[] = [];
  for (const hit of receiverHits) {
    const plaintext = await decryptTestPush(hit.body, device);
    payloads.push((JSON.parse(plaintext) as { notification?: { title?: string; body?: string; navigate?: string } }).notification ?? {});
  }
  return payloads;
}

type FailingPushReceiver = PushEndpointReceiver & {
  received: { path: string }[];
  close: () => Promise<void>;
};

async function startFailingPushReceiver(): Promise<FailingPushReceiver> {
  const received: { path: string }[] = [];
  const server: Server = createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      received.push({ path: request.url ?? "/" });
      response.writeHead(500).end();
    });
  });
  await new Promise<void>((resolvePromise) => server.listen(0, "127.0.0.1", resolvePromise));
  const address = server.address() as AddressInfo;
  return {
    received,
    endpointFor: (device) => `http://127.0.0.1:${address.port}/${device.name}`,
    close: () => new Promise<void>((resolvePromise, reject) => {
      server.close((error) => error ? reject(error) : resolvePromise());
    }),
  };
}

test("T-03: 入金期限と受取開始の通知が申込者の端末だけに届く", async ({ browser }) => {
  const receiver = await startTestPushReceiver();
  const fixture = await createNotificationFixture(browser, "t03");
  try {
    await registerAndReroutePushDevices(fixture, receiver, true);
    const concertTitle = "E2E通知公演 T03";
    const concertUrl = await createConcertThroughScreen(fixture.member.page, fixture.groupId, concertTitle);
    const saleName = "E2E通知受付 T03";
    const paymentDeadlineInput = japanDateTimeInput(50 * hour);
    const pickupStartsAtInput = japanDateTimeInput(54 * hour);
    const paymentDeadline = japanTimestampFromInput(paymentDeadlineInput);
    const pickupStartsAt = japanTimestampFromInput(pickupStartsAtInput);
    const applicationUrl = await createTicketApplicationThroughScreen(fixture.member.page, concertUrl, {
      saleName,
      resultAnnouncedAt: "",
      paymentDeadline: paymentDeadlineInput,
      pickupStartsAt: pickupStartsAtInput,
    });
    const applicationId = applicationIdFromUrl(applicationUrl);

    await fixture.member.page.getByRole("button", { name: "当選にする" }).click();
    await expect(fixture.member.page.getByRole("button", { name: "入金済みにする" })).toBeVisible();

    const scheduledReminders = applicationReminders(fixture.groupId, applicationId);
    const paymentEve = reminderOfKind(scheduledReminders, applicationId, "payment:eve");
    const paymentThreeHours = reminderOfKind(scheduledReminders, applicationId, "payment:3h");
    expect(Number(paymentEve.sendAt)).toBe(expectedPaymentEveSendAt(paymentDeadline));
    expect(Number(paymentThreeHours.sendAt)).toBe(paymentDeadline - 3 * hour);

    makeRemindersDue(applicationId, ["payment:eve", "payment:3h"]);
    await triggerFirstSliceCron();

    const ownerPath = receiverPath(receiver, fixture.owner);
    const memberPath = receiverPath(receiver, fixture.member);
    const memberPaymentHits = receiver.received.filter((request) => request.path === memberPath);
    expect(receiver.received.filter((request) => request.path === ownerPath)).toHaveLength(0);
    expect(memberPaymentHits).toHaveLength(2);
    expect(receiver.received).toHaveLength(2);

    const paymentPayloads = await decryptPayloads(memberPaymentHits, fixture.member.pushDevice);
    const applicationPath = `/groups/${fixture.groupId}/ticket-applications/${applicationId}`;
    for (const payload of paymentPayloads) {
      expect(payload).toEqual({
        title: `入金期限は${japanMonthDayTime(paymentDeadline)}です`,
        body: `${concertTitle} / ${saleName}`,
        navigate: `https://yoin.yoin-live.workers.dev${applicationPath}`,
      });
    }
    expect(deliveryRows(fixture.groupId, applicationId, fixture.seededMember.userId).map((row) => [row.dedupeKey, row.status])).toEqual([
      [`ticket:${applicationId}:payment:3h`, "sent"],
      [`ticket:${applicationId}:payment:eve`, "sent"],
    ]);

    await fixture.member.page.getByRole("button", { name: "入金済みにする" }).click();
    await expect(fixture.member.page.getByRole("button", { name: "受取済みにする" })).toBeVisible();
    const paidReminders = applicationReminders(fixture.groupId, applicationId);
    const pickup = reminderOfKind(paidReminders, applicationId, "pickup");
    expect(Number(pickup.sendAt)).toBe(pickupStartsAt);

    makeRemindersDue(applicationId, ["pickup"]);
    await triggerFirstSliceCron();

    const memberHits = receiver.received.filter((request) => request.path === memberPath);
    expect(receiver.received.filter((request) => request.path === ownerPath)).toHaveLength(0);
    expect(memberHits).toHaveLength(3);
    expect(receiver.received).toHaveLength(3);
    const pickupHit = memberHits[2];
    if (pickupHit === undefined) throw new Error("pickup push is missing");
    const pickupPayloads = await decryptPayloads([pickupHit], fixture.member.pushDevice);
    expect(pickupPayloads).toEqual([{
      title: "受取が始まりました",
      body: `${concertTitle} / ${saleName}`,
      navigate: `https://yoin.yoin-live.workers.dev${applicationPath}`,
    }]);
    expect(deliveryRows(fixture.groupId, applicationId, fixture.seededMember.userId).some((row) =>
      row.dedupeKey === `ticket:${applicationId}:pickup` && row.status === "sent"
    )).toBe(true);
  } finally {
    await closeNotificationFixture(fixture, "reminder-t03-owner", "reminder-t03-member");
    await receiver.close();
  }
});

test("N-02: 送れなかった端末に通知先とホームで印が出る", async ({ browser }) => {
  const receiver = await startFailingPushReceiver();
  const fixture = await createNotificationFixture(browser, "n02");
  try {
    await registerAndReroutePushDevices(fixture, receiver, false);
    const concertUrl = await createConcertThroughScreen(fixture.member.page, fixture.groupId, "E2E通知公演 N02");
    const resultInput = japanDateTimeInput(-56 * 60_000);
    const applicationUrl = await createTicketApplicationThroughScreen(fixture.member.page, concertUrl, {
      saleName: "E2E通知受付 N02",
      resultAnnouncedAt: resultInput,
      paymentDeadline: "",
      pickupStartsAt: "",
    });
    const applicationId = applicationIdFromUrl(applicationUrl);
    expect(reminderOfKind(applicationReminders(fixture.groupId, applicationId), applicationId, "result").status).toBe("scheduled");

    await triggerFirstSliceCron();
    expect(receiver.received).toHaveLength(1);
    const subscription = rows<{ lastFailedAt: number | null }>(executeD1(
      "DB",
      `SELECT last_failed_at AS lastFailedAt FROM notification_push_subscriptions
       WHERE user_id = ${sqlText(fixture.seededMember.userId)}`,
    ))[0];
    expect(typeof subscription?.lastFailedAt).toBe("number");

    const { origin } = voidServerInfo();
    await fixture.member.page.goto(`${origin}/groups/${fixture.groupId}/push`);
    await expect(fixture.member.page.getByRole("heading", { name: "通知先", exact: true })).toBeVisible();
    await expect(fixture.member.page.getByText(/通知を送れませんでした/u)).toBeVisible();
    await expect(fixture.member.page.getByText(/その端末で登録し直してください/u)).toBeVisible();

    await fixture.member.page.goto(`${origin}/groups/${fixture.groupId}`);
    await expect(fixture.member.page.getByRole("heading", { name: fixture.groupName })).toBeVisible();
    await expect(fixture.member.page.getByRole("link", { name: /送れなかった端末があります/u })).toBeVisible();
  } finally {
    await closeNotificationFixture(fixture, "reminder-n02-owner", "reminder-n02-member");
    await receiver.close();
  }
});

test("S-26: 止めたリマインドを送ると次の定期実行で1回だけ届く", async ({ browser }) => {
  const receiver = await startTestPushReceiver();
  const fixture = await createNotificationFixture(browser, "s26");
  try {
    await registerAndReroutePushDevices(fixture, receiver, true);
    const concertTitle = "E2E通知公演 S26";
    const concertUrl = await createConcertThroughScreen(fixture.member.page, fixture.groupId, concertTitle);
    const saleName = "E2E通知受付 S26";
    const resultInput = japanDateTimeInput(-30 * 60_000);
    const resultTimestamp = japanTimestampFromInput(resultInput);
    const applicationUrl = await createTicketApplicationThroughScreen(fixture.member.page, concertUrl, {
      saleName,
      resultAnnouncedAt: resultInput,
      paymentDeadline: "",
      pickupStartsAt: "",
    });
    const applicationId = applicationIdFromUrl(applicationUrl);
    const reminder = reminderOfKind(applicationReminders(fixture.groupId, applicationId), applicationId, "result");
    executeD1("DB", `UPDATE notification_reminders SET status = 'held' WHERE id = ${sqlText(reminder.id)}`);

    const { origin } = voidServerInfo();
    await fixture.owner.page.goto(`${origin}/groups/${fixture.groupId}/members`);
    await expect(fixture.owner.page.getByRole("heading", { name: "メンバーと招待" })).toBeVisible();
    await fixture.owner.page.getByRole("link", { name: "止めたリマインドを決める" }).click();
    await expect(fixture.owner.page.getByRole("heading", { name: "止めたリマインド" })).toBeVisible();
    await expect(fixture.owner.page.getByText(fixture.memberName, { exact: false })).toBeVisible();
    await fixture.owner.page.getByRole("button", { name: "送る" }).click();
    await expect(fixture.owner.page.getByText(fixture.memberName, { exact: false })).toHaveCount(0);
    expect(reminderOfKind(applicationReminders(fixture.groupId, applicationId), applicationId, "result").status).toBe("scheduled");

    await triggerFirstSliceCron();
    await triggerFirstSliceCron();

    const ownerPath = receiverPath(receiver, fixture.owner);
    const memberPath = receiverPath(receiver, fixture.member);
    const memberHits = receiver.received.filter((request) => request.path === memberPath);
    expect(receiver.received.filter((request) => request.path === ownerPath)).toHaveLength(0);
    expect(memberHits).toHaveLength(1);
    expect(receiver.received).toHaveLength(1);
    const payloads = await decryptPayloads(memberHits, fixture.member.pushDevice);
    expect(payloads).toEqual([{
      title: `結果発表は${japanMonthDayTime(resultTimestamp)}です`,
      body: `${concertTitle} / ${saleName}`,
      navigate: `https://yoin.yoin-live.workers.dev/groups/${fixture.groupId}/ticket-applications/${applicationId}`,
    }]);
    expect(deliveryRows(fixture.groupId, applicationId, fixture.seededMember.userId)).toEqual([{
      dedupeKey: `ticket:${applicationId}:result`,
      status: "sent",
    }]);
  } finally {
    await closeNotificationFixture(fixture, "reminder-s26-owner", "reminder-s26-member");
    await receiver.close();
  }
});
