import { setTimeout as delay } from "node:timers/promises";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { newUuid7 } from "../../../src/contexts/group/index.ts";
import { e2eDay, japanDateInput, japanDateTimeInput, japanMonthDayTime, japanTimestampFromInput } from "../../support/first-slice/dates.ts";
import {
  captureMobilePrScreen,
  createConcert,
  createTicketApplication,
  createTourWithConcerts,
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
  firstApplicationId: string;
  draftTitle: string;
  tourConcertTitle: string;
  tourConcertUrl: string;
  secondTourConcertTitle: string;
  secondTourConcertUrl: string;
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
    firstApplicationId: "",
    draftTitle: "",
    tourConcertTitle: "",
    tourConcertUrl: "",
    secondTourConcertTitle: "",
    secondTourConcertUrl: "",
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

async function createPastConcert(page: Page, groupId: string, title: string): Promise<string> {
  await page.getByRole("navigation", { name: "グループのナビゲーション" }).getByRole("link", { name: "公演" }).click();
  await expect(page.getByRole("heading", { name: "公演", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "公演を追加" }).click();
  await expect(page.getByRole("heading", { name: "公演を追加", level: 1 })).toBeVisible();
  const row = page.getByRole("region", { name: "公演1" });
  await row.getByLabel("公演名").fill(title);
  await row.getByLabel("公演日").fill(japanDateInput(-1));
  await row.getByLabel("開場").fill("17:30");
  await row.getByLabel("開演").fill("18:00");
  await row.getByLabel("公演の公式サイトのURL").fill("https://example.invalid/concert");
  await row.getByRole("combobox", { name: "会場" }).fill(`E2E参戦ホール ${title}`);
  if ((await row.getByLabel("最寄り駅").count()) === 0) {
    await row.getByRole("button", { name: "＋ 最寄り駅とメモを足す" }).click();
  }
  await row.getByLabel("最寄り駅").fill("E2E駅");
  await row.getByRole("combobox", { name: "アーティスト名" }).fill("E2E参戦アーティスト");
  await page.getByRole("button", { name: "公演を確定する" }).click();
  await expect(page).toHaveURL(new RegExp(`/groups/${groupId}/concerts/[0-9a-f-]+$`, "u"), { timeout: 15_000 });
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  return page.url();
}

async function createAttendance(page: Page, groupId: string, concertId: string): Promise<void> {
  const result = await page.evaluate(async ({ path, id }) => {
    const response = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    });
    return { status: response.status, body: await response.text() };
  }, { path: `/api/groups/${encodeURIComponent(groupId)}/concerts/${encodeURIComponent(concertId)}/attendances`, id: newUuid7(Date.now()) });
  expect(result.status, result.body).toBe(201);
}

async function createTicketApplicationThroughApi(page: Page, groupId: string, concertId: string, input: {
  saleName: string;
  status: "applied" | "won";
  paymentDeadline: number | null;
}): Promise<string> {
  const id = newUuid7(Date.now());
  const result = await page.evaluate(async ({ path, payload }) => {
    const response = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return { status: response.status, body: await response.text() };
  }, {
    path: `/api/groups/${encodeURIComponent(groupId)}/ticket-applications`,
    payload: {
      id,
      concertId,
      saleName: input.saleName,
      quantity: 1,
      pickupMethod: "smart",
      status: input.status,
      resultAnnouncedAt: null,
      paymentDeadline: input.paymentDeadline === null ? null : new Date(input.paymentDeadline).toISOString(),
      pickupStartsAt: null,
      seatOrEntryNumber: null,
    },
  });
  expect(result.status, result.body).toBe(201);
  return id;
}

async function expectTicketApplicationMobileLayout(page: Page, width: 375 | 390): Promise<void> {
  await page.setViewportSize({ width, height: 812 });
  await expect(page.getByRole("heading", { name: "チケット申込" })).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const layout = await page.evaluate(() => {
    const controls = Array.from(document.querySelectorAll<HTMLElement>("button, a"))
      .filter((element) => element.getClientRects().length > 0)
      .map((element) => ({
        text: element.textContent?.trim() ?? element.getAttribute("aria-label") ?? "",
        height: element.getBoundingClientRect().height,
      }))
      .filter((control) => control.height < 43.5);
    const deleteButton = Array.from(document.querySelectorAll<HTMLElement>("button"))
      .find((element) => element.textContent?.includes("申込を削除"));
    const navigation = document.querySelector<HTMLElement>("nav");
    if (deleteButton === undefined || navigation === null || navigation === undefined) throw new Error("ticket application layout is missing");
    return {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      controls,
      deleteBottom: deleteButton.getBoundingClientRect().bottom,
      navigationTop: navigation.getBoundingClientRect().top,
    };
  });
  expect(layout.scrollWidth).toBeLessThanOrEqual(layout.innerWidth + 1);
  expect(layout.controls).toEqual([]);
  expect(layout.deleteBottom).toBeLessThanOrEqual(layout.navigationTop + 1);
}

async function expectMvp1MobileLayout(page: Page, width: 375 | 390): Promise<void> {
  await page.setViewportSize({ width, height: 844 });
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const layout = await page.evaluate(() => {
    const shell = document.querySelector<HTMLElement>("[data-group-shell]");
    const navigation = document.querySelector<HTMLElement>("nav");
    if (shell === null || navigation === null || navigation.parentElement === null) throw new Error("group layout is missing");
    const navigationFrame = navigation.parentElement;
    const contentChildren = Array.from(shell.children)
      .filter((element): element is HTMLElement => element instanceof HTMLElement)
      .filter((element) => element !== navigationFrame && !element.contains(navigation) && element.getClientRects().length > 0);
    const lastContent = contentChildren.at(-1);
    if (lastContent === undefined) throw new Error("group content is missing");
    const smallControls = Array.from(document.querySelectorAll<HTMLElement>("button, a"))
      .filter((element) => element.getClientRects().length > 0)
      .map((element) => ({
        text: element.textContent?.trim() ?? element.getAttribute("aria-label") ?? "",
        height: element.getBoundingClientRect().height,
      }))
      .filter((control) => control.height < 43.5);
    return {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      smallControls,
      lastBottom: lastContent.getBoundingClientRect().bottom,
      navigationTop: navigation.getBoundingClientRect().top,
    };
  });
  expect(layout.scrollWidth).toBeLessThanOrEqual(layout.innerWidth + 1);
  expect(layout.smallControls).toEqual([]);
  expect(layout.lastBottom).toBeLessThanOrEqual(layout.navigationTop + 1);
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

  await flow.member.page.goto(`${origin}/groups/${flow.groupId}/first-run`);
  // ログイン確認が終わるまで見出しは出ない。確認が5秒を超えると既定の待ちでは足りない。
  await expect(flow.member.page.getByRole("heading", { name: "ホーム画面に追加する" })).toBeVisible({ timeout: 15_000 });
  await captureMobilePrScreen(flow.member.page, "first-run-home");
  const cdp = await flow.member.page.context().newCDPSession(flow.member.page);
  await cdp.send("Emulation.setUserAgentOverride", { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1" });
  try {
    await flow.member.page.reload();
    await expect(flow.member.page.getByText("Safariの共有から「ホーム画面に追加」を選びます。")).toBeVisible();
    await captureMobilePrScreen(flow.member.page, "first-run");
  } finally {
    await cdp.send("Emulation.setUserAgentOverride", { userAgent: memberUserAgent });
  }
  await flow.member.page.getByRole("link", { name: "あとで" }).click();
  await expect(flow.member.page.getByRole("heading", { name: flow.groupName })).toBeVisible();

  await flow.owner.page.reload();
  await expect(flow.owner.page.getByText(flow.memberName, { exact: true })).toBeVisible();
  await flow.owner.page.getByRole("button", { name: `${flow.memberName}の管理` }).click();
  const manageSheet = flow.owner.page.getByRole("dialog", { name: `${flow.memberName}の管理` });
  await expect(manageSheet).toBeVisible();
  await manageSheet.getByRole("button", { name: /再ログイン用のリンクを発行/u }).click();
  const recoveryInput = manageSheet.getByLabel("再ログイン用のリンク");
  await expect(recoveryInput).toBeVisible();
  const recoveryUrl = await recoveryInput.inputValue();
  await manageSheet.getByRole("button", { name: "閉じる" }).click();
  await expect(manageSheet).toHaveCount(0);
  await flow.member.page.goto(recoveryUrl);
  await expect(flow.member.page.getByRole("heading", { name: "もう一度ログインする" })).toBeVisible();
  await expect(flow.member.page.getByRole("button", { name: /パスキーを登録して戻る/u })).toBeVisible();
  await captureMobilePrScreen(flow.member.page, "recovery");
  await flow.member.page.goto(`${origin}/groups/${flow.groupId}`);
  await expect(flow.member.page.getByRole("heading", { name: flow.groupName })).toBeVisible();

  flow.concertUrl = await createConcert(flow.owner.page, flow.groupId, flow.concertTitle);

  await flow.owner.page.getByRole("link", { name: "編集" }).click();
  await expect(flow.owner.page).toHaveURL(`${flow.concertUrl}/edit`);
  await expect(flow.owner.page.getByRole("heading", { name: "公演の編集" })).toBeVisible();
  await capturePrScreen(flow.owner.page, "concert-edit");
  await flow.owner.page.getByRole("button", { name: "公演を削除" }).click();
  await expect(flow.owner.page.getByRole("button", { name: "やめる" })).toBeVisible();
  await capturePrScreen(flow.owner.page, "concert-edit-delete-confirm");
  await flow.owner.page.getByRole("button", { name: "やめる" }).click();
  await flow.owner.page.getByRole("link", { name: "戻る" }).click();
  await expect(flow.owner.page).toHaveURL(flow.concertUrl);
  await expect(flow.owner.page.getByRole("heading", { name: flow.concertTitle })).toBeVisible();

  await flow.owner.page.getByRole("link", { name: "セトリ" }).click();
  await expect(flow.owner.page).toHaveURL(`${flow.concertUrl}/setlist`);
  await expect(flow.owner.page.getByRole("heading", { name: "セトリ" })).toBeVisible();
  await capturePrScreen(flow.owner.page, "concert-setlist");
  await flow.owner.page.getByRole("button", { name: "戻る" }).click();
  await expect(flow.owner.page).toHaveURL(flow.concertUrl);
  await expect(flow.owner.page.getByRole("heading", { name: flow.concertTitle })).toBeVisible();

  await flow.owner.page.getByRole("link", { name: "セトリ" }).click();
  await flow.owner.page.getByRole("button", { name: "曲を追加" }).click();
  await flow.owner.page.getByLabel("1曲目の曲名").fill("E2Eの曲");
  const voidPageRequests: string[] = [];
  await flow.owner.page.route("**/groups/*/concerts/*", async (route) => {
    const request = route.request();
    if (request.headers()["x-voidpages"] === "true") voidPageRequests.push(request.url());
    await route.continue();
  });
  await flow.owner.page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
    window.scrollTo(0, 0);
  });
  const backButton = flow.owner.page.getByRole("button", { name: "戻る" });
  await backButton.focus();
  await backButton.click();
  const leaveDialog = flow.owner.page.getByRole("alertdialog");
  const stayButton = flow.owner.page.getByRole("button", { name: "この画面に残る" });
  await expect(leaveDialog).toBeVisible();
  await expect(leaveDialog).toBeInViewport();
  await expect(flow.owner.page.getByText("この画面を離れると、保存していない曲目は残りません。離れますか。")).toBeVisible();
  await expect(stayButton).toBeFocused();
  await capturePrScreen(flow.owner.page, "setlist-leave-confirm");
  const leaveButton = flow.owner.page.getByRole("button", { name: "離れる" });
  const originalViewport = flow.owner.page.viewportSize();
  if (originalViewport === null) throw new Error("owner viewport is missing");
  for (const width of [390, 375]) {
    for (const colorScheme of ["light", "dark"] as const) {
      await flow.owner.page.setViewportSize({ width, height: 720 });
      await flow.owner.page.emulateMedia({ colorScheme });
      for (const locator of [leaveDialog, stayButton, leaveButton]) {
        await expect(locator).toBeVisible();
        const box = await locator.boundingBox();
        if (box === null) throw new Error("leave confirmation is not laid out");
        expect(box.x).toBeGreaterThanOrEqual(-1);
        expect(box.y).toBeGreaterThanOrEqual(-1);
        expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
        expect(box.y + box.height).toBeLessThanOrEqual(721);
      }
    }
  }
  await flow.owner.page.emulateMedia({ colorScheme: "light" });
  await flow.owner.page.setViewportSize(originalViewport);
  await stayButton.click();
  await expect(flow.owner.page).toHaveURL(`${flow.concertUrl}/setlist`);
  await expect(flow.owner.page.getByLabel("1曲目の曲名")).toHaveValue("E2Eの曲");
  await expect(backButton).toBeFocused();
  await flow.owner.page.goBack();
  await expect(leaveDialog).toBeVisible();
  await expect(leaveDialog).toBeInViewport();
  await expect(stayButton).toBeFocused();
  expect(voidPageRequests).toEqual([]);
  await flow.owner.page.keyboard.press("Escape");
  await expect(leaveDialog).toHaveCount(0);
  await expect(flow.owner.page).toHaveURL(`${flow.concertUrl}/setlist`);
  await expect(flow.owner.page.getByLabel("1曲目の曲名")).toHaveValue("E2Eの曲");
  await expect(backButton).toBeFocused();
  expect(voidPageRequests).toEqual([]);
  await flow.owner.page.goBack();
  await expect(leaveDialog).toBeVisible();
  await expect(leaveDialog).toBeInViewport();
  await flow.owner.page.getByRole("button", { name: "離れる" }).click();
  await expect(flow.owner.page).toHaveURL(flow.concertUrl);
  await expect(flow.owner.page.getByRole("heading", { name: flow.concertTitle })).toBeVisible();

  await flow.owner.page.getByRole("link", { name: "セトリ" }).click();
  await expect(flow.owner.page).toHaveURL(`${flow.concertUrl}/setlist`);
  await expect(flow.owner.page.getByRole("heading", { name: "セトリ" })).toBeVisible();
  await flow.owner.page.getByRole("button", { name: "戻る" }).click();
  await expect(flow.owner.page).toHaveURL(flow.concertUrl);

  await flow.owner.page.getByRole("link", { name: "セトリ" }).click();
  await expect(flow.owner.page).toHaveURL(`${flow.concertUrl}/setlist`);
  await expect(flow.owner.page.getByRole("heading", { name: "セトリ" })).toBeVisible();
  await flow.owner.page.getByRole("navigation", { name: "グループのナビゲーション" }).getByRole("link", { name: "公演" }).click();
  await expect(flow.owner.page).toHaveURL(`${origin}/groups/${flow.groupId}/concerts`);
  await flow.owner.page.goBack();
  await expect(flow.owner.page).toHaveURL(`${flow.concertUrl}/setlist`);
  await flow.owner.page.getByRole("button", { name: "曲を追加" }).click();
  await flow.owner.page.getByLabel("1曲目の曲名").fill("E2Eの進む曲");
  voidPageRequests.length = 0;
  await flow.owner.page.goForward();
  await expect(flow.owner.page.getByRole("alertdialog")).toBeVisible();
  expect(voidPageRequests).toEqual([]);
  await flow.owner.page.getByRole("button", { name: "この画面に残る" }).click();
  await expect(flow.owner.page).toHaveURL(`${flow.concertUrl}/setlist`);
  await expect(flow.owner.page.getByLabel("1曲目の曲名")).toHaveValue("E2Eの進む曲");
  expect(voidPageRequests).toEqual([]);

  const memberViewport = flow.member.page.viewportSize();
  await flow.member.page.setViewportSize({ width: 375, height: 812 });
  const applicationUrl = await createTicketApplication(flow.member.page, flow.concertUrl, {
    saleName: flow.firstSaleName,
    quantity: "2",
    resultAnnouncedAt: japanDateTimeInput(2 * e2eDay),
    paymentDeadline: japanDateTimeInput(5 * e2eDay),
    pickupStartsAt: japanDateTimeInput(6 * e2eDay),
    seatOrEntryNumber: "E2E-1",
    invalidPaymentDeadline: japanDateTimeInput(-60_000),
  });
  flow.firstApplicationId = applicationUrl.split("/").at(-1) ?? "";
  if (flow.firstApplicationId === "") throw new Error("ticket application id is missing");
  await flow.member.page.goto(`${origin}/groups/${flow.groupId}`);
  await expect(flow.member.page.getByRole("heading", { name: flow.groupName })).toBeVisible();
  await expect(flow.member.page.getByText("NEXT LIVE")).toBeVisible();
  await expect(flow.member.page.getByRole("region", { name: "次にすること" }).getByText("結果発表")).toBeVisible();
  await captureMobilePrScreen(flow.member.page, "home-next");

  await flow.owner.page.goto(`${origin}/groups/${flow.groupId}`);
  await expect(flow.owner.page.getByRole("heading", { name: flow.groupName })).toBeVisible();
  const companionApplications = flow.owner.page.getByRole("region", { name: "仲間の申込" });
  await expect(companionApplications).toBeVisible();
  await expect(companionApplications.getByText(flow.firstSaleName)).toBeVisible();
  await expect(companionApplications.getByText(flow.memberName)).toBeVisible();
  await captureMobilePrScreen(flow.owner.page, "home-companion-applications");

  const concertId = flow.concertUrl.split("/concerts/")[1];
  if (concertId === undefined) throw new Error("concert id is missing");
  const expiredSaleName = `E2E期限切れ ${japanDateInput(7)}`;
  const expiredId = await createTicketApplicationThroughApi(flow.member.page, flow.groupId, concertId, {
    saleName: expiredSaleName,
    status: "won",
    paymentDeadline: Date.now() + 2_000,
  });
  await delay(2_100);

  await flow.member.page.goto(`${origin}/groups/${flow.groupId}`);
  const overdueActions = flow.member.page.getByRole("region", { name: "次にすること" });
  await expect(overdueActions.getByText(expiredSaleName)).toBeVisible();
  await expect(overdueActions.getByText("過ぎました")).toBeVisible();
  await captureMobilePrScreen(flow.member.page, "home-overdue-action");

  await flow.member.page.goto(applicationUrl);
  await expect(flow.member.page.getByRole("heading", { name: "チケット申込" })).toBeVisible();
  await progressTicketToPickedUp(flow.member.page);
  for (const width of [390, 375] as const) await expectTicketApplicationMobileLayout(flow.member.page, width);
  await flow.member.page.getByRole("button", { name: "申込を削除" }).click();
  await capturePrScreen(flow.member.page, "ticket-delete-confirm");
  await flow.member.page.getByRole("button", { name: "やめる" }).click();

  const lostSaleName = `E2E落選 ${japanDateInput(7)}`;
  const lostId = await createTicketApplicationThroughApi(flow.member.page, flow.groupId, concertId, {
    saleName: lostSaleName,
    status: "applied",
    paymentDeadline: null,
  });
  await flow.member.page.goto(`${origin}/groups/${flow.groupId}/ticket-applications/${lostId}`);
  await expect(flow.member.page.getByRole("heading", { name: "チケット申込" })).toBeVisible();
  await flow.member.page.getByRole("button", { name: "落選にする" }).click();
  await expect(flow.member.page.getByText("落選にするとあとから戻せません。")).toBeVisible();
  await capturePrScreen(flow.member.page, "ticket-lost-confirm");
  await flow.member.page.getByRole("button", { name: "確定" }).click();
  await expect(flow.member.page.getByRole("region", { name: "申込の内容" }).getByText("落選", { exact: true })).toBeVisible();
  await expect(flow.member.page.getByRole("list", { name: "申込の段階" })).toHaveCount(0);
  await capturePrScreen(flow.member.page, "ticket-state-lost");

  await flow.member.page.goto(`${origin}/groups/${flow.groupId}/ticket-applications/${expiredId}`);
  await expect(flow.member.page.getByRole("heading", { name: "チケット申込" })).toBeVisible();
  await expect(flow.member.page.getByRole("region", { name: "申込の内容" }).getByText("期限切れ", { exact: true })).toBeVisible();
  await expect(flow.member.page.getByRole("list", { name: "申込の段階" })).toHaveCount(0);
  await expect(flow.member.page.getByRole("region", { name: "次にすること" })).toHaveCount(0);
  await expect(flow.member.page.getByRole("alert")).toContainText("入金期限を過ぎています");
  await capturePrScreen(flow.member.page, "ticket-state-expired");
  if (memberViewport !== null) await flow.member.page.setViewportSize(memberViewport);

  await flow.owner.page.goto(flow.concertUrl);
  await flow.owner.page.getByRole("link", { name: flow.firstSaleName }).click();
  await expect(flow.owner.page).toHaveURL(applicationUrl);
  await expect(flow.owner.page.getByText(flow.memberName).first()).toBeVisible();
  await expect(flow.owner.page.getByText(flow.firstSaleName).first()).toBeVisible();
  await expect(flow.owner.page.getByRole("link", { name: "編集" })).toHaveCount(0);
  await expect(flow.owner.page.getByRole("button", { name: "当選にする" })).toHaveCount(0);
  await expect(flow.owner.page.getByRole("button", { name: "落選にする" })).toHaveCount(0);
  await expect(flow.owner.page.getByRole("button", { name: "入金済みにする" })).toHaveCount(0);
  await expect(flow.owner.page.getByRole("button", { name: "受取済みにする" })).toHaveCount(0);
  await expect(flow.owner.page.getByRole("button", { name: "申込を削除" })).toHaveCount(0);

  await flow.owner.page.goto(flow.concertUrl);
  await logout(flow.owner.page);
  await captureMobilePrScreen(flow.owner.page, "login");
  await loginWithPasskey(flow.owner.page, flow.groupName);
});

test("S26: 止めたリマインドを開いて撮り、送らないに決める", async () => {
  const flow = requireShared();
  const { origin } = voidServerInfo();
  if (flow.firstApplicationId === "") throw new Error("X01 did not create the first ticket application");
  const applicationPath = `/groups/${flow.groupId}/ticket-applications/${flow.firstApplicationId}`;
  const rows = executeD1("DB", `SELECT id, status FROM notification_reminders WHERE url = ${sqlText(applicationPath)} AND status = 'canceled' ORDER BY send_at LIMIT 1`)[0]?.results ?? [];
  const row = rows[0];
  if (row === undefined || typeof row.id !== "string") throw new Error("canceled reminder fixture is missing");
  executeD1("DB", `UPDATE notification_reminders SET status = 'held' WHERE id = ${sqlText(row.id)}`);

  await flow.owner.page.goto(`${origin}/groups/${flow.groupId}/members`);
  await expect(flow.owner.page.getByRole("heading", { name: "メンバーと招待" })).toBeVisible();
  await captureMobilePrScreen(flow.owner.page, "members-held-reminders-link");
  await flow.owner.page.getByRole("link", { name: "止めたリマインドを決める" }).click();
  await expect(flow.owner.page.getByRole("heading", { name: "止めたリマインド" })).toBeVisible();
  await expect(flow.owner.page.getByText(flow.memberName, { exact: false })).toBeVisible();
  await captureMobilePrScreen(flow.owner.page, "held-reminders");
  await flow.owner.page.getByRole("button", { name: "送らない" }).click();
  await expect(flow.owner.page.getByText(/リマインドは送られず、あとから戻せません。/u)).toBeVisible();
  await captureMobilePrScreen(flow.owner.page, "held-reminder-cancel-confirm");
  await flow.owner.page.getByRole("button", { name: "確定" }).click();
  await expect(flow.owner.page.getByText(flow.memberName, { exact: false })).toHaveCount(0);
});

test("L01: グループ画面ではmainに縦paddingが残らない", async () => {
  const flow = requireShared();
  const { origin } = voidServerInfo();
  const page = flow.owner.page;
  const originalViewport = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  try {
    await page.goto(`${origin}/groups/${flow.groupId}/concerts`);
    await expect(page.getByRole("heading", { name: "公演", exact: true })).toBeVisible();

    const metrics = await page.evaluate(() => {
      const main = document.querySelector("main");
      const nav = document.querySelector("nav");
      const shell = document.querySelector("[data-group-shell]");
      if (main === null || nav === null || shell === null) throw new Error("group layout is missing");
      const navFrame = nav.parentElement;
      if (navFrame === null) throw new Error("group navigation frame is missing");
      const style = getComputedStyle(main);
      const navFrameStyle = getComputedStyle(navFrame);
      return {
        paddingTop: style.paddingTop,
        paddingBottom: style.paddingBottom,
        navFramePosition: navFrameStyle.position,
        navFrameBottom: navFrameStyle.bottom,
        navBottom: nav.getBoundingClientRect().bottom,
        shellPaddingBottom: getComputedStyle(shell).paddingBottom,
        viewportHeight: window.innerHeight,
      };
    });
    expect(metrics.paddingTop).toBe("0px");
    expect(metrics.paddingBottom).toBe("0px");
    expect(metrics.navFramePosition).toBe("fixed");
    expect(metrics.navFrameBottom).toBe("0px");
    expect(metrics.navBottom).toBeLessThanOrEqual(metrics.viewportHeight);
    expect(Number.parseFloat(metrics.shellPaddingBottom)).toBeGreaterThanOrEqual(100);
  } finally {
    if (originalViewport !== null) await page.setViewportSize(originalViewport);
  }
});

test("L02: 絵の帯の画面ではmainの上paddingを残さない", async () => {
  const flow = requireShared();
  const { origin } = voidServerInfo();
  const page = flow.owner.page;
  await page.goto(`${origin}/setup`);
  await expect(page.getByRole("heading", { name: "はじめの登録" })).toBeVisible();

  const metrics = await page.evaluate(() => {
    const main = document.querySelector("main");
    const entry = document.querySelector("[data-entry-header]");
    if (main === null || entry === null) throw new Error("entry layout is missing");
    return {
      paddingTop: getComputedStyle(main).paddingTop,
      mainTop: main.getBoundingClientRect().top,
      entryTop: entry.getBoundingClientRect().top,
    };
  });
  expect(metrics.paddingTop).toBe("0px");
  expect(Math.abs(metrics.entryTop - metrics.mainTop)).toBeLessThan(1);
  await page.goto(`${origin}/groups/${flow.groupId}`);
  await expect(page.getByRole("heading", { name: flow.groupName })).toBeVisible();
});

test("CX-01: ツアーと2公演を確定し、会場の変更ありが開いたオーナーだけ消える", async () => {
  const flow = requireShared();
  const { origin } = voidServerInfo();
  flow.tourConcertTitle = `E2Eツアー初日 ${japanDateInput(10)}`;
  flow.secondTourConcertTitle = `E2Eツアー2日目 ${japanDateInput(11)}`;
  const [firstUrl, secondUrl] = await createTourWithConcerts(flow.owner.page, flow.groupId, {
    tourName: `E2Eツアー ${japanDateInput(10)}`,
    merchSalesInfo: "16:00から",
    firstConcert: {
      title: flow.tourConcertTitle,
      date: japanDateInput(10),
      venueName: "E2Eツアーホール初日",
      nearestStation: "E2E初日駅",
      artistName: "E2Eツアーアーティスト初日",
    },
    secondConcert: {
      title: flow.secondTourConcertTitle,
      date: japanDateInput(11),
      venueName: "E2Eツアーホール2日目",
      nearestStation: "E2E2日目駅",
      artistName: "E2Eツアーアーティスト2日目",
    },
  });
  flow.tourConcertUrl = firstUrl;
  flow.secondTourConcertUrl = secondUrl;
  expect(flow.tourConcertUrl).toMatch(/\/concerts\/[0-9a-f-]+$/u);
  expect(flow.secondTourConcertUrl).toMatch(/\/concerts\/[0-9a-f-]+$/u);
  expect(flow.secondTourConcertUrl).not.toBe(flow.tourConcertUrl);

  await flow.member.page.goto(flow.tourConcertUrl);
  await expect(flow.member.page.getByRole("heading", { name: flow.tourConcertTitle })).toBeVisible();
  await flow.member.page.getByRole("link", { name: "編集" }).click();
  await expect(flow.member.page.getByRole("heading", { name: "公演の編集" })).toBeVisible();
  const concertEditor = flow.member.page.getByRole("region", { name: "公演", exact: true });
  await concertEditor.getByRole("combobox", { name: "会場" }).fill(`E2E直した会場 ${japanDateInput(0)}`);
  await concertEditor.getByRole("button", { name: "＋ 最寄り駅とメモを足す" }).click();
  await concertEditor.getByLabel("最寄り駅").fill("E2E変更駅");
  const concertSaved = flow.member.page.waitForResponse((response) =>
    response.request().method() === "PATCH" && response.url().includes("/concerts/") && response.status() === 200
  );
  await concertEditor.getByRole("button", { name: "保存" }).click();
  await concertSaved;

  await flow.owner.page.goto(`${origin}/groups/${flow.groupId}`);
  const ownerHomeTicket = flow.owner.page.getByRole("link", { name: `次の公演 ${flow.tourConcertTitle}` });
  await expect(ownerHomeTicket).toContainText(flow.tourConcertTitle);
  await expect(ownerHomeTicket.getByText("変更あり")).toBeVisible();
  await capturePrScreen(flow.owner.page, "cx01-home-change-notice");

  await flow.member.page.goto(`${origin}/groups/${flow.groupId}`);
  const memberHomeTicket = flow.member.page.getByRole("link", { name: `次の公演 ${flow.tourConcertTitle}` });
  await expect(memberHomeTicket).toContainText(flow.tourConcertTitle);
  await expect(memberHomeTicket.getByText("変更あり")).toHaveCount(0);
  await flow.member.page.goto(`${origin}/groups/${flow.groupId}/concerts`);
  const memberConcertLink = flow.member.page.getByRole("link", { name: new RegExp(flow.tourConcertTitle, "u") });
  await expect(memberConcertLink.getByText("変更あり")).toHaveCount(0);

  await flow.owner.page.goto(`${origin}/groups/${flow.groupId}/concerts`);
  const concertLink = flow.owner.page.getByRole("link", { name: new RegExp(flow.tourConcertTitle, "u") });
  await expect(concertLink.getByText("変更あり")).toBeVisible();
  await capturePrScreen(flow.owner.page, "cx01-list-change-notice");

  const noticeCleared = flow.owner.page.waitForResponse((response) =>
    response.request().method() === "DELETE" && response.url().includes("/change-notice?seenAt=") && response.status() === 204
  );
  await concertLink.click();
  await expect(flow.owner.page.getByRole("heading", { name: flow.tourConcertTitle })).toBeVisible();
  await expect(flow.owner.page.getByLabel("変更あり")).toContainText("会場が変わりました");
  await noticeCleared;

  await flow.owner.page.goto(`${origin}/groups/${flow.groupId}`);
  const clearedHomeTicket = flow.owner.page.getByRole("link", { name: `次の公演 ${flow.tourConcertTitle}` });
  await expect(clearedHomeTicket).toContainText(flow.tourConcertTitle);
  await expect(clearedHomeTicket.getByText("変更あり")).toHaveCount(0);
  await flow.owner.page.goto(`${origin}/groups/${flow.groupId}/concerts`);
  const clearedConcertLink = flow.owner.page.getByRole("link", { name: new RegExp(flow.tourConcertTitle, "u") });
  await expect(clearedConcertLink.getByText("変更あり")).toHaveCount(0);
});

test("CX-02: 2人目が貼ったセトリをオーナーが同じ順序とメモで見る", async () => {
  const flow = requireShared();
  if (flow.tourConcertUrl === "") throw new Error("CX-01 did not create the tour concert");

  await flow.member.page.goto(flow.tourConcertUrl);
  await flow.member.page.getByRole("link", { name: /^セトリ/u }).click();
  await expect(flow.member.page.getByRole("heading", { name: "セトリ" })).toBeVisible();
  await expect(flow.member.page.getByRole("button", { name: "保存" })).toBeDisabled();
  await flow.member.page.getByText("まとめて貼り付ける").click();
  await flow.member.page.getByLabel("貼り付け文").fill([
    "1. E2E開幕の曲",
    "2. E2E中盤の曲",
    "EN1 E2E最後の曲",
  ].join("\n"));
  await flow.member.page.getByRole("button", { name: "分けて曲目に追加" }).click();
  await expect(flow.member.page.getByLabel("1曲目の曲名")).toHaveValue("E2E開幕の曲");
  await expect(flow.member.page.getByLabel("2曲目の曲名")).toHaveValue("E2E中盤の曲");
  await expect(flow.member.page.getByLabel("3曲目の曲名")).toHaveValue("E2E最後の曲");
  await expect(flow.member.page.getByLabel("3曲目のメモ")).toHaveValue("アンコール");
  const setlistSaveButton = flow.member.page.getByRole("button", { name: "保存" });
  await expect(setlistSaveButton).toBeEnabled();
  const setlistSaved = flow.member.page.waitForResponse((response) =>
    response.request().method() === "PUT" && response.url().endsWith("/setlist") && response.status() === 200
  );
  await setlistSaveButton.click();
  await setlistSaved;
  await expect(flow.member.page.getByText(new RegExp(`最後に保存: ${flow.memberName}`, "u"))).toBeVisible();
  await expect(flow.member.page.getByRole("status")).toHaveText("保存しました");
  await expect(flow.member.page.getByRole("button", { name: "編集" })).toBeVisible();
  await expect(flow.member.page.getByRole("button", { name: "保存" })).toHaveCount(0);
  await expect(flow.member.page.getByLabel("1曲目の曲名")).toHaveCount(0);
  await expect(flow.member.page.getByText("E2E開幕の曲")).toBeVisible();
  await expect(flow.member.page.getByText("E2E中盤の曲")).toBeVisible();
  await expect(flow.member.page.getByText("E2E最後の曲")).toBeVisible();
  await expect(flow.member.page.getByText("アンコール")).toBeVisible();
  const memberViewport = flow.member.page.viewportSize();
  await flow.member.page.setViewportSize({ width: 375, height: 812 });
  const setlistOverflow = await flow.member.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(setlistOverflow).toBeLessThanOrEqual(1);
  await capturePrScreen(flow.member.page, "cx02-member-setlist-saved");
  if (memberViewport !== null) await flow.member.page.setViewportSize(memberViewport);

  await flow.owner.page.goto(flow.tourConcertUrl);
  const setlistLink = flow.owner.page.getByRole("link", { name: /^セトリ/u });
  await expect(setlistLink).toContainText("3曲");
  await setlistLink.click();
  await expect(flow.owner.page.getByRole("heading", { name: "セトリ" })).toBeVisible();
  await expect(flow.owner.page.getByRole("button", { name: "編集" })).toBeVisible();
  await expect(flow.owner.page.getByLabel("1曲目の曲名")).toHaveCount(0);
  await expect(flow.owner.page.getByRole("region", { name: "曲目" }).getByRole("listitem")).toHaveText([
    /E2E開幕の曲/u,
    /E2E中盤の曲/u,
    /E2E最後の曲.*アンコール/u,
  ]);
  await capturePrScreen(flow.owner.page, "cx02-owner-setlist");
});

test("MVP1-01: 当日の公演にTODAYと本日が出て、公演画面が375pxと390pxで崩れない", async () => {
  const flow = requireShared();
  const { origin } = voidServerInfo();
  const page = flow.owner.page;
  const title = `E2E本日の公演 ${japanDateInput(0)}`;
  const todayConcertUrl = await createConcert(page, flow.groupId, title, { date: japanDateInput(0), detailCapture: "concert-detail-today", draftCapture: "concert-draft-today" });
  await expect(page.getByText("TODAY", { exact: true })).toBeVisible();
  await expect(page.getByText("本日", { exact: true })).toBeVisible();

  const screens = [
    { url: todayConcertUrl, heading: title },
    { url: `${todayConcertUrl}/edit`, heading: "公演の編集" },
    { url: `${todayConcertUrl}/setlist`, heading: "セトリ" },
    { url: `${origin}/groups/${flow.groupId}/concerts`, heading: "公演" },
    { url: `${origin}/groups/${flow.groupId}/concert-drafts/new`, heading: "公演を追加" },
  ] as const;
  for (const width of [390, 375] as const) {
    for (const screen of screens) {
      await page.goto(screen.url);
      await expect(page.getByRole("heading", { name: screen.heading, exact: screen.heading === "公演" })).toBeVisible();
      // 見出しは読み込み中にも出る画面がある。中身が載る前に測ると、あとから伸びた本文がナビに隠れる。
      await expect(page.getByText("読み込んでいます。")).toHaveCount(0, { timeout: 15_000 });
      if (screen.heading === "公演") {
        await expect(
          page.getByRole("link", { name: new RegExp(title, "u") }).or(page.getByText("これからの公演は、まだありません。")),
        ).toBeVisible({ timeout: 15_000 });
      }
      await expectMvp1MobileLayout(page, width);
    }
  }

  await page.goto(todayConcertUrl);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await captureMobilePrScreen(page, "concert-detail-today-375");
});

test("AT13: 参戦した昨日の公演がホームの棚に出て、編集では参戦数で消せない", async () => {
  const flow = requireShared();
  const { origin } = voidServerInfo();
  const concertTitle = `E2E昨日の公演 ${japanDateInput(-1)}`;

  const concertUrl = await createPastConcert(flow.owner.page, flow.groupId, concertTitle);
  const concertId = concertUrl.split("/").at(-1) ?? null;
  if (concertId === null) throw new Error("concert id is missing");
  await createAttendance(flow.owner.page, flow.groupId, concertId);
  await createAttendance(flow.member.page, flow.groupId, concertId);

  await flow.owner.page.goto(`${origin}/groups/${flow.groupId}`);
  await expect(flow.owner.page.getByRole("heading", { name: flow.groupName })).toBeVisible();
  const shelf = flow.owner.page.getByRole("region", { name: "行った公演" });
  await expect(shelf.getByText(concertTitle)).toBeVisible();
  await expect(shelf.getByText("記録を書く")).toBeVisible();
  await expect(shelf.getByRole("link", { name: "すべて見る（1）" })).toHaveAttribute("href", "/me/attendances?tab=past");

  const originalViewport = flow.owner.page.viewportSize();
  if (originalViewport === null) throw new Error("owner viewport is missing");
  for (const width of [390, 375]) {
    for (const colorScheme of ["light", "dark"] as const) {
      await flow.owner.page.setViewportSize({ width, height: 720 });
      await flow.owner.page.emulateMedia({ colorScheme });
      await expect(shelf).toBeVisible();
      await expect(shelf.getByText("記録を書く")).toBeVisible();
      const overflow = await flow.owner.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(1);
    }
  }
  await flow.owner.page.emulateMedia({ colorScheme: "light" });
  await flow.owner.page.setViewportSize(originalViewport);
  await capturePrScreen(flow.owner.page, "attendance-home-shelf");

  await shelf.getByRole("link", { name: new RegExp(concertTitle, "u") }).click();
  await expect(flow.owner.page).toHaveURL(new RegExp(`/groups/${flow.groupId}/attendances/[^/]+/record$`, "u"));
  await expect(flow.owner.page.getByRole("heading", { name: concertTitle })).toBeVisible();

  await flow.owner.page.goto(`${concertUrl}/edit`);
  await expect(flow.owner.page.getByRole("heading", { name: "公演の編集" })).toBeVisible();
  const blocker = flow.owner.page.getByText("この公演は削除できません。参戦が2人あります。");
  await expect(blocker).toBeVisible();
  await expect(flow.owner.page.getByRole("button", { name: "公演を削除" })).toHaveCount(0);
  await blocker.scrollIntoViewIfNeeded();
  await expect(blocker).toBeInViewport();
  await capturePrScreen(flow.owner.page, "attendance-edit-delete-blocker");
});

test("X02: 同じブラウザで人を替え、Bの端末にだけ結果発表を送る", async () => {
  const flow = requireShared();
  flow.draftTitle = `E2E下書き ${japanDateInput(31)}`;
  await saveUnfinishedConcertDraft(flow.owner.page, flow.groupId, flow.draftTitle);
  await registerPushDevice(flow.owner.page, ownerPushLabel, true);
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
    navigate: `https://yoin.yoin-live.workers.dev/groups/${flow.groupId}/ticket-applications/${applicationId}`,
  });
});
