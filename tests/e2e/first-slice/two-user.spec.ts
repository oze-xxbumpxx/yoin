import { setTimeout as delay } from "node:timers/promises";
import { expect, test } from "@playwright/test";
import { e2eDay, e2eHour, japanDateInput, japanDateTimeInput, japanMonthDayTime, japanTimestampFromInput } from "../../support/first-slice/dates.ts";
import {
  createConcert,
  createTicketApplication,
  createUserSession,
  issueInvite,
  joinInvite,
  loginWithPasskey,
  logout,
  progressTicketToPickedUp,
  registerOwner,
  registerPushDevice,
  saveUnfinishedConcertDraft,
} from "../../support/first-slice/flows.ts";
import type { UserSession } from "../../support/first-slice/flows.ts";
import {
  createTestPushDevice,
  decryptTestPush,
  startTestPushReceiver,
} from "../../support/first-slice/push.ts";
import type { TestPushReceiver } from "../../support/first-slice/push.ts";
import { capturePrScreen, savePrVideo } from "../../support/pr-media.ts";
import { executeD1, sqlText, triggerFirstSliceCron, voidServerInfo } from "../../support/first-slice/void-runtime.ts";
import { addVirtualAuthenticator, addVirtualCredential, removeVirtualAuthenticator, virtualCredentials } from "../../support/first-slice/webauthn.ts";

const ownerUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";
const memberUserAgent = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";
const ownerPushLabel = "Mac Chrome";
const memberPushLabel = "Android Chrome";

type SharedFlow = {
  owner: UserSession;
  member: UserSession;
  receiver: TestPushReceiver;
  groupId: string;
  groupName: string;
  ownerName: string;
  memberName: string;
  concertTitle: string;
  concertUrl: string;
  firstSaleName: string;
  draftTitle: string;
};

test.describe.configure({ mode: "serial" });

let shared: SharedFlow | null = null;

test.beforeAll(async ({ browser }) => {
  const receiver = await startTestPushReceiver();
  const ownerDevice = await createTestPushDevice("owner");
  const memberDevice = await createTestPushDevice("member");
  const owner = await createUserSession(browser, ownerUserAgent, ownerDevice);
  const member = await createUserSession(browser, memberUserAgent, memberDevice);
  shared = {
    owner,
    member,
    receiver,
    groupId: "",
    groupName: "",
    ownerName: "E2Eオーナー",
    memberName: "E2Eメンバー",
    concertTitle: "",
    concertUrl: "",
    firstSaleName: "",
    draftTitle: "",
  };
});

test.afterAll(async () => {
  const current = shared;
  shared = null;
  if (current !== null) {
    await current.owner.context.close();
    await current.member.context.close();
    await savePrVideo(current.owner.page, "owner");
    await savePrVideo(current.member.page, "member");
    await current.receiver.close();
  }
});

function requireShared(): SharedFlow {
  if (shared === null) throw new Error("shared E2E flow is missing");
  return shared;
}

test("X01: オーナーと2人目が公演と申込を受取済みまで進める", async () => {
  const flow = requireShared();
  const { origin, setupPassphrase } = voidServerInfo();
  flow.groupName = `E2Eグループ ${japanDateInput(0)}`;
  flow.concertTitle = `E2E公演 ${japanDateInput(30)}`;
  flow.firstSaleName = `E2E先行 ${japanDateInput(7)}`;

  flow.groupId = await registerOwner(flow.owner.page, origin, setupPassphrase, flow.groupName, flow.ownerName);
  const inviteUrl = await issueInvite(flow.owner.page);
  expect(await joinInvite(flow.member.page, inviteUrl, flow.memberName, flow.groupName)).toBe(flow.groupId);

  flow.concertUrl = await createConcert(flow.owner.page, flow.groupId, flow.concertTitle);

  await flow.owner.page.getByRole("link", { name: "編集" }).click();
  await expect(flow.owner.page).toHaveURL(`${flow.concertUrl}/edit`);
  await expect(flow.owner.page.getByRole("heading", { name: `${flow.concertTitle}の編集` })).toBeVisible();
  await capturePrScreen(flow.owner.page, "concert-edit");
  await flow.owner.page.getByRole("link", { name: "戻る" }).click();
  await expect(flow.owner.page).toHaveURL(flow.concertUrl);
  await expect(flow.owner.page.getByRole("heading", { name: flow.concertTitle })).toBeVisible();

  await flow.owner.page.getByRole("link", { name: "セトリ" }).click();
  await expect(flow.owner.page).toHaveURL(`${flow.concertUrl}/setlist`);
  await expect(flow.owner.page.getByRole("heading", { name: `${flow.concertTitle}のセトリ` })).toBeVisible();
  await capturePrScreen(flow.owner.page, "concert-setlist");
  await flow.owner.page.getByRole("link", { name: "戻る" }).click();
  await expect(flow.owner.page).toHaveURL(flow.concertUrl);
  await expect(flow.owner.page.getByRole("heading", { name: flow.concertTitle })).toBeVisible();

  await flow.owner.page.getByRole("link", { name: "セトリ" }).click();
  await flow.owner.page.getByRole("button", { name: "曲を足す" }).click();
  await flow.owner.page.getByLabel("1曲目の曲名").fill("E2Eの曲");
  const voidPageRequests: string[] = [];
  await flow.owner.page.route("**/groups/*/concerts/*", async (route) => {
    const request = route.request();
    if (request.headers()["x-voidpages"] === "true") voidPageRequests.push(request.url());
    await route.continue();
  });
  await flow.owner.page.getByRole("link", { name: "戻る" }).click();
  await expect(flow.owner.page.getByRole("alertdialog")).toBeVisible();
  await expect(flow.owner.page.getByText("この画面を離れると、保存していない曲目は残りません。離れますか。")).toBeVisible();
  await flow.owner.page.getByRole("button", { name: "この画面に残る" }).click();
  await expect(flow.owner.page).toHaveURL(`${flow.concertUrl}/setlist`);
  await expect(flow.owner.page.getByLabel("1曲目の曲名")).toHaveValue("E2Eの曲");
  await flow.owner.page.goBack();
  await expect(flow.owner.page.getByRole("alertdialog")).toBeVisible();
  expect(voidPageRequests).toEqual([]);
  await flow.owner.page.getByRole("button", { name: "この画面に残る" }).click();
  await expect(flow.owner.page).toHaveURL(`${flow.concertUrl}/setlist`);
  await expect(flow.owner.page.getByLabel("1曲目の曲名")).toHaveValue("E2Eの曲");
  expect(voidPageRequests).toEqual([]);
  await flow.owner.page.goBack();
  await expect(flow.owner.page.getByRole("alertdialog")).toBeVisible();
  await flow.owner.page.getByRole("button", { name: "離れる" }).click();
  await expect(flow.owner.page).toHaveURL(flow.concertUrl);
  await expect(flow.owner.page.getByRole("heading", { name: flow.concertTitle })).toBeVisible();

  await flow.owner.page.getByRole("link", { name: "セトリ" }).click();
  await flow.owner.page.getByRole("link", { name: "戻る" }).click();
  await expect(flow.owner.page).toHaveURL(flow.concertUrl);
  await flow.owner.page.goBack();
  await expect(flow.owner.page).toHaveURL(`${flow.concertUrl}/setlist`);
  await flow.owner.page.getByRole("button", { name: "曲を足す" }).click();
  await flow.owner.page.getByLabel("1曲目の曲名").fill("E2Eの進む曲");
  voidPageRequests.length = 0;
  await flow.owner.page.goForward();
  await expect(flow.owner.page.getByRole("alertdialog")).toBeVisible();
  expect(voidPageRequests).toEqual([]);
  await flow.owner.page.getByRole("button", { name: "この画面に残る" }).click();
  await expect(flow.owner.page).toHaveURL(`${flow.concertUrl}/setlist`);
  await expect(flow.owner.page.getByLabel("1曲目の曲名")).toHaveValue("E2Eの進む曲");
  expect(voidPageRequests).toEqual([]);

  const applicationUrl = await createTicketApplication(flow.member.page, flow.concertUrl, {
    saleName: flow.firstSaleName,
    quantity: "2",
    resultAnnouncedAt: japanDateTimeInput(2 * e2eDay),
    paymentDeadline: japanDateTimeInput(5 * e2eDay),
    pickupStartsAt: japanDateTimeInput(-e2eHour),
    seatOrEntryNumber: "E2E-1",
  });
  await progressTicketToPickedUp(flow.member.page);

  await flow.owner.page.goto(flow.concertUrl);
  await flow.owner.page.getByRole("link", { name: flow.firstSaleName }).click();
  await expect(flow.owner.page).toHaveURL(applicationUrl);
  await expect(flow.owner.page.getByText(flow.memberName).first()).toBeVisible();
  await expect(flow.owner.page.getByText(flow.firstSaleName).first()).toBeVisible();
  await expect(flow.owner.page.getByRole("link", { name: "直す" })).toHaveCount(0);
  await expect(flow.owner.page.getByRole("button", { name: "当選にする" })).toHaveCount(0);
  await expect(flow.owner.page.getByRole("button", { name: "落選にする" })).toHaveCount(0);
  await expect(flow.owner.page.getByRole("button", { name: "入金済みにする" })).toHaveCount(0);
  await expect(flow.owner.page.getByRole("button", { name: "受取済みにする" })).toHaveCount(0);
  await expect(flow.owner.page.getByRole("button", { name: "申込を消す" })).toHaveCount(0);

  await flow.owner.page.goto(flow.concertUrl);
  await logout(flow.owner.page);
  await loginWithPasskey(flow.owner.page, flow.groupName);

  const concertId = flow.concertUrl.split("/").at(-1);
  if (concertId === undefined) throw new Error("concert id is missing");
  const noticeVenueId = "01936a5c-7c00-7000-8000-000000000999";
  await flow.member.page.evaluate(async ({ groupId, concertId: id, venueId }) => {
    const created = await fetch(`/api/groups/${groupId}/venues`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: venueId, name: "E2E変更ホール", nearestStation: null, memo: null }),
    });
    if (!created.ok) throw new Error(`venue create failed: ${created.status}`);
    const patched = await fetch(`/api/groups/${groupId}/concerts/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ venueId }),
    });
    if (!patched.ok) throw new Error(`concert patch failed: ${patched.status}`);
  }, { groupId: flow.groupId, concertId, venueId: noticeVenueId });

  await flow.member.page.goto(`${origin}/groups/${flow.groupId}`);
  await expect(flow.member.page.getByLabel("公演の券").getByText("変更あり")).toHaveCount(0);

  await flow.owner.page.goto(`${origin}/groups/${flow.groupId}`);
  const homeTicket = flow.owner.page.getByLabel("公演の券");
  await expect(homeTicket.getByText("変更あり")).toBeVisible();
  await capturePrScreen(flow.owner.page, "home-change-notice");

  await flow.owner.page.goto(`${origin}/groups/${flow.groupId}/concerts`);
  const concertLink = flow.owner.page.getByRole("link", { name: new RegExp(flow.concertTitle, "u") });
  await expect(concertLink.getByText("変更あり")).toBeVisible();
  await capturePrScreen(flow.owner.page, "concert-list-change-notice");
});

test("X02: 同じブラウザで人を替え、Bの端末にだけ結果発表を送る", async () => {
  const flow = requireShared();
  flow.draftTitle = `E2E下書き ${japanDateInput(31)}`;
  await saveUnfinishedConcertDraft(flow.owner.page, flow.groupId, flow.draftTitle);
  await registerPushDevice(flow.owner.page, ownerPushLabel);
  await registerPushDevice(flow.member.page, memberPushLabel);

  executeD1(
    "DB",
    `UPDATE notification_push_subscriptions SET endpoint = ${sqlText(flow.receiver.endpointFor(flow.owner.pushDevice))} WHERE endpoint = ${sqlText(flow.owner.pushDevice.endpoint)}`,
  );
  executeD1(
    "DB",
    `UPDATE notification_push_subscriptions SET endpoint = ${sqlText(flow.receiver.endpointFor(flow.member.pushDevice))} WHERE endpoint = ${sqlText(flow.member.pushDevice.endpoint)}`,
  );

  await flow.owner.page.route("**/api/groups/*/concerts?*", async (route) => {
    await delay(2_000);
    await route.continue();
  });
  const pendingConcertRequest = flow.owner.page.waitForRequest("**/api/groups/*/concerts?*");
  await flow.owner.page.getByRole("navigation", { name: "グループのナビゲーション" }).getByRole("link", { name: "公演" }).click();
  await pendingConcertRequest;
  await logout(flow.owner.page);
  const memberCredentials = await virtualCredentials(flow.member.authenticator);
  if (memberCredentials.length !== 1) throw new Error(`expected one member passkey, got ${memberCredentials.length}`);
  const memberCredential = memberCredentials[0];
  if (memberCredential === undefined) throw new Error("member passkey is missing");
  await removeVirtualAuthenticator(flow.owner.authenticator);
  const switchedAuthenticator = await addVirtualAuthenticator(flow.owner.page);
  await addVirtualCredential(switchedAuthenticator, memberCredential);
  await loginWithPasskey(flow.owner.page, flow.groupName);

  await flow.owner.page.getByRole("navigation", { name: "グループのナビゲーション" }).getByRole("link", { name: "自分" }).click();
  await expect(flow.owner.page.getByText(flow.memberName, { exact: true })).toBeVisible();
  await expect(flow.owner.page.getByText(flow.ownerName, { exact: true })).toHaveCount(0);
  await flow.owner.page.getByRole("navigation", { name: "グループのナビゲーション" }).getByRole("link", { name: "公演" }).click();
  await expect(flow.owner.page.getByText(flow.draftTitle)).toHaveCount(0);
  await expect(flow.owner.page.getByText(flow.concertTitle).first()).toBeVisible();
  await flow.owner.page.getByRole("navigation", { name: "グループのナビゲーション" }).getByRole("link", { name: "自分" }).click();
  await flow.owner.page.getByRole("link", { name: "通知先を確かめる" }).click();
  await expect(flow.owner.page.getByText(memberPushLabel)).toBeVisible();
  await expect(flow.owner.page.getByText(ownerPushLabel)).toHaveCount(0);

  const resultInput = japanDateTimeInput(-60_000);
  const resultTimestamp = japanTimestampFromInput(resultInput);
  const resultSaleName = `E2E結果 ${japanDateInput(0)}`;
  const resultApplicationUrl = await createTicketApplication(flow.owner.page, flow.concertUrl, {
    saleName: resultSaleName,
    quantity: "1",
    resultAnnouncedAt: resultInput,
    paymentDeadline: "",
    pickupStartsAt: "",
    seatOrEntryNumber: "",
  });
  await triggerFirstSliceCron();

  const ownerPath = new URL(flow.receiver.endpointFor(flow.owner.pushDevice)).pathname;
  const memberPath = new URL(flow.receiver.endpointFor(flow.member.pushDevice)).pathname;
  const ownerHits = flow.receiver.received.filter((request) => request.path === ownerPath);
  const memberHits = flow.receiver.received.filter((request) => request.path === memberPath);
  expect(ownerHits).toHaveLength(0);
  expect(memberHits).toHaveLength(1);
  expect(flow.receiver.received).toHaveLength(1);
  const hit = memberHits[0];
  if (hit === undefined) throw new Error("member push is missing");
  expect(hit.encoding).toBe("aes128gcm");
  expect(hit.authorization.startsWith("vapid ")).toBe(true);
  const plaintext = await decryptTestPush(hit.body, flow.member.pushDevice);
  const payload = JSON.parse(plaintext) as { notification?: { title?: string; body?: string; navigate?: string } };
  const applicationId = /\/ticket-applications\/([0-9a-f-]+)$/u.exec(resultApplicationUrl)?.[1];
  expect(payload.notification).toEqual({
    title: `結果発表は${japanMonthDayTime(resultTimestamp)}です`,
    body: `${flow.concertTitle} / ${resultSaleName}`,
    navigate: `/groups/${flow.groupId}/ticket-applications/${applicationId}`,
  });
});
