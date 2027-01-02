import { expect, test } from "@playwright/test";
import type { Browser } from "@playwright/test";
import { disbandErasureJobId, leaveErasureJobId, withdrawErasureJobId } from "../../../src/erasure-types.ts";
import { japanDateInput } from "../../support/first-slice/dates.ts";
import { captureMobilePrScreen, createUserSession, issueInvite, joinInvite } from "../../support/first-slice/flows.ts";
import type { UserSession } from "../../support/first-slice/flows.ts";
import {
  deleteEmptySharedGroup,
  readFirstSliceUserIdentity,
  seedConcertAttendances,
  seedEmptySharedGroup,
} from "../../support/first-slice/group-management.ts";
import type { SeededConcertAttendances } from "../../support/first-slice/group-management.ts";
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
import { virtualCredentials } from "../../support/first-slice/webauthn.ts";
import { savePrVideo } from "../../support/pr-media.ts";

const desktopUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";
const mobileUserAgent = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";

type OwnerResources = { session: UserSession; seeded: SeededOwner };
type MemberResources = { session: UserSession; seeded: SeededMember };

type RemovalScenario = {
  owner: OwnerResources;
  member: MemberResources;
  pastConcert: SeededConcertAttendances;
  futureConcert: SeededConcertAttendances;
};

async function createOwnerResources(browser: Browser, label: string, displayName: string, groupName: string): Promise<OwnerResources> {
  const session = await createUserSession(browser, desktopUserAgent, await createTestPushDevice(label));
  const seeded = await seedFirstSliceOwner(session.context, { displayName, groupName });
  return { session, seeded };
}

async function createMemberResources(browser: Browser, label: string, displayName: string, groupId: string): Promise<MemberResources> {
  const session = await createUserSession(browser, mobileUserAgent, await createTestPushDevice(label));
  const seeded = await seedFirstSliceMember(session.context, { displayName, groupId });
  return { session, seeded };
}

async function closeResources(resources: OwnerResources | MemberResources | null, label: string): Promise<void> {
  if (resources === null) return;
  await resources.session.context.close();
  await savePrVideo(resources.session.page, label);
}

test.describe("外す結果と残った写し", () => {
  test.describe.configure({ mode: "serial" });

  let removalScenario: RemovalScenario | null = null;

  function requireRemovalScenario(): RemovalScenario {
    if (removalScenario === null) throw new Error("removal scenario is missing");
    return removalScenario;
  }

  async function createRemovalScenario(browser: Browser): Promise<RemovalScenario> {
    const owner = await createOwnerResources(browser, "gm02-owner", "しろ", "GM25外すグループ");
    try {
      const member = await createMemberResources(browser, "gm02-member", "ゆう", owner.seeded.groupId);
      try {
        const pastConcert = seedConcertAttendances({
          groupId: owner.seeded.groupId,
          title: "GM25外すの行った公演",
          dateOffsetDays: -7,
          userIds: [member.seeded.userId],
          artistName: "GM25外すアーティスト",
          venueName: "GM25外すホール",
        });
        const futureConcert = seedConcertAttendances({
          groupId: owner.seeded.groupId,
          title: "GM25外すのこれからの公演",
          dateOffsetDays: 30,
          userIds: [member.seeded.userId],
          artistName: "GM25未来アーティスト",
          venueName: "GM25未来ホール",
        });
        return { owner, member, pastConcert, futureConcert };
      } catch (error) {
        cleanupFirstSliceMember(member.seeded);
        await closeResources(member, "gm02-member");
        throw error;
      }
    } catch (error) {
      cleanupFirstSliceOwner(owner.seeded);
      await closeResources(owner, "gm02-owner");
      throw error;
    }
  }

  test.beforeAll(async ({ browser }) => {
    removalScenario = await createRemovalScenario(browser);
  });

  test.afterAll(async () => {
    const scenario = removalScenario;
    removalScenario = null;
    if (scenario === null) return;
    try {
      try {
        cleanupFirstSliceMember(scenario.member.seeded);
      } finally {
        cleanupFirstSliceOwner(scenario.owner.seeded);
      }
    } finally {
      await closeResources(scenario.member, "gm02-member");
      await closeResources(scenario.owner, "gm02-owner");
    }
  });

  test("GX-02: オーナーが外すと、外された人は案内と自分用グループへ進み、写しだけが残る", async () => {
    const scenario = requireRemovalScenario();
    const ownerPage = scenario.owner.session.page;
    const memberPage = scenario.member.session.page;
    const groupId = scenario.owner.seeded.groupId;
    const memberUserId = scenario.member.seeded.userId;
    const { origin } = voidServerInfo();

    await ownerPage.goto(`${origin}/groups/${groupId}/members`);
    await expect(ownerPage.getByRole("heading", { name: "メンバーと招待" })).toBeVisible();
    await ownerPage.getByRole("button", { name: "ゆうの管理" }).click();
    await ownerPage.getByRole("button", { name: "グループから外す" }).click();
    await expect(ownerPage.getByRole("heading", { name: "ゆうを外す" })).toBeVisible();
    await expect(ownerPage.getByText("行った公演の参戦（ゆうだけが見られます）")).toBeVisible();
    await expect(ownerPage.getByText("1件", { exact: true }).first()).toBeVisible();
    await captureMobilePrScreen(ownerPage, "gm02-remove-confirm");

    await ownerPage.getByRole("button", { name: "グループから外す" }).click();
    await expect(ownerPage.getByRole("heading", { name: "メンバーと招待" })).toBeVisible();
    await expect(ownerPage.getByText("しろ", { exact: true })).toBeVisible();
    await expect(ownerPage.getByText("ゆう", { exact: true })).toHaveCount(0);
    await waitForErasureJobs([leaveErasureJobId(groupId, memberUserId)]);

    await memberPage.goto(`${origin}/groups/${groupId}`);
    await expect(memberPage.getByRole("heading", { name: "このグループは表示できません" })).toBeVisible();
    await expect(memberPage.getByText("解散したか、メンバーから外れています。行った公演の記録は「自分」に残っています。")).toBeVisible();
    await captureMobilePrScreen(memberPage, "gm02-group-unavailable");

    await memberPage.goto(origin);
    await expect(memberPage).toHaveURL(new RegExp(`/groups/${scenario.member.seeded.personalGroupId}$`, "u"));
    await expect(memberPage.getByRole("heading", { name: "ゆう" })).toBeVisible();

    await memberPage.goto(`${origin}/me/attendances?tab=past`);
    await expect(memberPage.getByRole("link", { name: new RegExp(scenario.pastConcert.title, "u") })).toBeVisible();
    await expect(memberPage.getByText("以前のグループ")).toBeVisible();
    await memberPage.goto(`${origin}/me/attendances?tab=upcoming`);
    await expect(memberPage.getByRole("link", { name: new RegExp(scenario.futureConcert.title, "u") })).toHaveCount(0);
    await expect(memberPage.getByText("これからの参戦は、まだありません。")).toBeVisible();
  });

  test("GX-03: 残った写しを消すと、一覧とアーティストごとの回数から外れる", async () => {
    const scenario = requireRemovalScenario();
    const page = scenario.member.session.page;
    const { origin } = voidServerInfo();

    await page.goto(`${origin}/me/artist-summary`);
    await expect(page.getByText(scenario.pastConcert.artistName, { exact: true })).toBeVisible();
    await expect(page.getByText("1 回", { exact: true })).toBeVisible();

    await page.goto(`${origin}/me/attendances?tab=past`);
    await page.getByRole("link", { name: new RegExp(scenario.pastConcert.title, "u") }).click();
    await expect(page.getByRole("heading", { name: scenario.pastConcert.title })).toBeVisible();
    await page.getByRole("button", { name: "この公演の記録を消す" }).click();
    const dialog = page.getByRole("alertdialog", { name: "この公演の記録を消しますか" });
    await expect(dialog).toBeVisible();
    await captureMobilePrScreen(page, "gm03-snapshot-delete-confirm");
    await dialog.getByRole("button", { name: "消す", exact: true }).click();

    await expect(page).toHaveURL(/\/me\/attendances\?tab=past$/u);
    await expect(page.getByRole("link", { name: new RegExp(scenario.pastConcert.title, "u") })).toHaveCount(0);
    await expect(page.getByText("行った公演は、まだありません。")).toBeVisible();
    await page.goto(`${origin}/me/artist-summary`);
    await expect(page.getByText(scenario.pastConcert.artistName, { exact: true })).toHaveCount(0);
    await expect(page.getByText("行った公演はまだありません")).toBeVisible();
  });

});

test("GX-04: オーナーが次のオーナーを選んで抜けると、選ばれた人が招待を出せる", async ({ browser }) => {
  let owner: OwnerResources | null = null;
  let nao: MemberResources | null = null;
  let yuu: MemberResources | null = null;
  try {
    owner = await createOwnerResources(browser, "gm04-owner", "しろ", "GM25抜けるグループ");
    nao = await createMemberResources(browser, "gm04-nao", "なお", owner.seeded.groupId);
    yuu = await createMemberResources(browser, "gm04-yuu", "ゆう", owner.seeded.groupId);
    const ownerPage = owner.session.page;
    const groupId = owner.seeded.groupId;
    const { origin } = voidServerInfo();

    await ownerPage.goto(`${origin}/groups/${groupId}/settings`);
    await ownerPage.getByRole("button", { name: "グループを抜ける" }).click();
    await expect(ownerPage.getByRole("heading", { name: "グループを抜ける" })).toBeVisible();
    await expect(ownerPage.getByText("次のオーナー")).toBeVisible();
    await ownerPage.locator("label").filter({ hasText: "なお" }).click();
    await captureMobilePrScreen(ownerPage, "gm04-leave-confirm");
    await ownerPage.getByRole("button", { name: "なおに引き継いで抜ける" }).click();
    await expect(ownerPage).toHaveURL(new RegExp(`/groups/${owner.seeded.personalGroupId}$`, "u"));
    await waitForErasureJobs([leaveErasureJobId(groupId, owner.seeded.userId)]);

    await ownerPage.goto(`${origin}/groups/${groupId}`);
    await expect(ownerPage.getByRole("heading", { name: "このグループは表示できません" })).toBeVisible();

    const naoPage = nao.session.page;
    await naoPage.goto(`${origin}/groups/${groupId}/members`);
    await expect(naoPage.getByRole("heading", { name: "メンバーと招待" })).toBeVisible();
    const naoRow = naoPage.locator("li").filter({ hasText: "なお" });
    await expect(naoRow.getByText("オーナー", { exact: true })).toBeVisible();
    await expect(naoPage.locator("li").filter({ hasText: "ゆう" })).toBeVisible();
    await naoPage.getByRole("button", { name: "招待リンクを発行" }).click();
    await expect(naoPage.getByRole("textbox", { name: "招待リンク" })).toBeVisible();
  } finally {
    try {
      try {
        if (owner !== null) cleanupFirstSliceOwner(owner.seeded);
      } finally {
        try {
          if (yuu !== null) cleanupFirstSliceMember(yuu.seeded);
        } finally {
          if (nao !== null) cleanupFirstSliceMember(nao.seeded);
        }
      }
    } finally {
      await closeResources(yuu, "gm04-yuu");
      await closeResources(nao, "gm04-nao");
      await closeResources(owner, "gm04-owner");
    }
  }
});

test("GX-05: 解散すると、全員の行った公演が写しで残り、切り替えの一覧から消える", async ({ browser }) => {
  let owner: OwnerResources | null = null;
  let member: MemberResources | null = null;
  const groupName = "GM25解散グループ";
  try {
    owner = await createOwnerResources(browser, "gm05-owner", "しろ", groupName);
    const ownerPage = owner.session.page;
    const groupId = owner.seeded.groupId;
    const { origin } = voidServerInfo();

    await ownerPage.goto(`${origin}/groups/${groupId}/settings`);
    await ownerPage.getByRole("button", { name: "グループを抜ける" }).click();
    await expect(ownerPage.getByRole("heading", { name: "あなたが最後のメンバーです" })).toBeVisible();
    await expect(ownerPage.getByRole("button", { name: "解散の内容を確かめる" })).toBeVisible();
    await captureMobilePrScreen(ownerPage, "gm05-last-member-leave-guidance");
    await ownerPage.getByRole("button", { name: "やめる" }).click();
    await expect(ownerPage.getByRole("heading", { name: "グループの設定" })).toBeVisible();

    member = await createMemberResources(browser, "gm05-member", "ゆう", owner.seeded.groupId);
    const concert = seedConcertAttendances({
      groupId: owner.seeded.groupId,
      title: "GM25解散の行った公演",
      dateOffsetDays: -10,
      userIds: [owner.seeded.userId, member.seeded.userId],
      artistName: "GM25解散アーティスト",
      venueName: "GM25解散ホール",
    });

    await ownerPage.goto(`${origin}/groups/${groupId}/settings`);
    await ownerPage.getByRole("button", { name: "グループを解散する" }).click();
    await expect(ownerPage.getByRole("heading", { name: "グループを解散する" })).toBeVisible();
    await expect(ownerPage.getByText("消えるもの")).toBeVisible();
    await ownerPage.getByLabel("グループ名").fill(groupName);
    await expect(ownerPage.getByRole("button", { name: "解散する" })).toBeEnabled();
    await captureMobilePrScreen(ownerPage, "gm05-disband-confirm");
    await ownerPage.getByRole("button", { name: "解散する" }).click();
    await expect(ownerPage).toHaveURL(new RegExp(`/groups/${groupId}/switch$`, "u"));
    await waitForErasureJobs([disbandErasureJobId(groupId)]);

    expect(rows(executeD1("DB", `SELECT id FROM groups_groups WHERE id = ${sqlText(groupId)}`))).toEqual([]);
    for (const page of [ownerPage, member.session.page]) {
      await page.goto(`${origin}/groups/${groupId}/switch`);
      await expectAbsentAfterLoaded(
        page.getByRole("button", { name: "グループを作る" }),
        page.getByRole("button", { name: new RegExp(groupName, "u") }),
      );
    }
    for (const page of [ownerPage, member.session.page]) {
      await page.goto(`${origin}/me/attendances?tab=past`);
      await expect(page.getByRole("link", { name: new RegExp(concert.title, "u") })).toBeVisible();
      await expect(page.getByText("以前のグループ")).toBeVisible();
    }
  } finally {
    try {
      try {
        if (member !== null) cleanupFirstSliceMember(member.seeded);
      } finally {
        if (owner !== null) cleanupFirstSliceOwner(owner.seeded);
      }
    } finally {
      await closeResources(member, "gm05-member");
      await closeResources(owner, "gm05-owner");
    }
  }
});

test("GX-06: 退会を受け付けると、同じパスキーでログインできず、オーナーのグループは引き継がれる", async ({ browser }) => {
  let owner: OwnerResources | null = null;
  let member: UserSession | null = null;
  let memberOwnedGroupId: string | null = null;
  let memberIdentity: { authUserId: string; userId: string; personalGroupId: string } | null = null;
  const ownerName = "GM25退会しろ";
  const memberName = "GM25退会ゆう";
  const groupName = "GM25退会の最初のグループ";
  const memberOwnedGroupName = "GM25退会ゆうのグループ";
  try {
    owner = await createOwnerResources(browser, "gm06-owner", ownerName, groupName);
    member = await createUserSession(browser, mobileUserAgent, await createTestPushDevice("gm06-member"));
    const ownerPage = owner.session.page;
    const memberPage = member.page;
    const groupId = owner.seeded.groupId;
    const { origin } = voidServerInfo();

    await ownerPage.goto(`${origin}/groups/${groupId}`);
    const inviteUrl = await issueInvite(ownerPage);
    expect(await joinInvite(memberPage, inviteUrl, memberName, groupName)).toBe(groupId);
    memberIdentity = readFirstSliceUserIdentity(memberName);
    memberOwnedGroupId = seedEmptySharedGroup({
      name: memberOwnedGroupName,
      ownerUserId: memberIdentity.userId,
      memberUserIds: [owner.seeded.userId],
    });

    await memberPage.goto(`${origin}/groups/${groupId}/account`);
    await expect(memberPage.getByRole("heading", { name: "自分の設定" })).toBeVisible();
    await memberPage.getByRole("button", { name: "退会する" }).click();
    await expect(memberPage.getByRole("heading", { name: "退会する" })).toBeVisible();
    await expect(memberPage.getByText(memberOwnedGroupName)).toBeVisible();
    await expect(memberPage.getByText(`${ownerName}に引き継ぎます`)).toBeVisible();
    await memberPage.getByLabel("退会する").fill("退会する");
    await expect(memberPage.getByRole("button", { name: "退会する" })).toBeEnabled();
    await captureMobilePrScreen(memberPage, "gm06-withdraw-confirm");
    await memberPage.getByRole("button", { name: "退会する" }).click();
    await expect(memberPage.getByRole("heading", { name: "退会を受け付けました" })).toBeVisible({ timeout: 15_000 });
    await captureMobilePrScreen(memberPage, "gm06-withdraw-accepted");

    await waitForErasureJobs([
      withdrawErasureJobId(memberIdentity.userId),
      disbandErasureJobId(memberIdentity.personalGroupId),
    ]);

    const ownedGroup = rows<{ owner_user_id: string; status: string }>(executeD1(
      "DB",
      `SELECT owner_user_id, status FROM groups_groups WHERE id = ${sqlText(memberOwnedGroupId)}`,
    ))[0] ?? null;
    expect(ownedGroup).toMatchObject({ owner_user_id: owner.seeded.userId, status: "active" });
    expect(rows(executeD1("DB", `SELECT id FROM groups_groups WHERE id = ${sqlText(memberIdentity.personalGroupId)}`))).toEqual([]);
    expect(rows(executeD1("DB", `SELECT id FROM auth_user WHERE id = ${sqlText(memberIdentity.authUserId)}`))).toEqual([]);
    expect(rows(executeD1("DB", `SELECT id FROM auth_passkey WHERE userId = ${sqlText(memberIdentity.authUserId)}`))).toEqual([]);
    expect(rows(executeD1("DB", `SELECT id FROM groups_users WHERE id = ${sqlText(memberIdentity.userId)}`))).toEqual([]);

    await ownerPage.goto(`${origin}/groups/${memberOwnedGroupId}/members`);
    await expect(ownerPage.getByRole("heading", { name: "メンバーと招待" })).toBeVisible();
    const handedOwnerRow = ownerPage.locator("li").filter({ hasText: ownerName });
    await expect(handedOwnerRow.getByText("オーナー", { exact: true })).toBeVisible();
    await expect(ownerPage.getByRole("button", { name: "招待リンクを発行" })).toBeVisible();

    expect((await virtualCredentials(member.authenticator)).length).toBeGreaterThan(0);
    await memberPage.goto(origin);
    await expect(memberPage.getByRole("heading", { name: "ライブの予定を、仲間と。" })).toBeVisible();
    await memberPage.getByRole("link", { name: "ログインへ" }).click();
    await expect(memberPage.getByRole("heading", { name: "ログイン" })).toBeVisible();
    const loginButton = memberPage.getByRole("button", { name: "パスキーでログイン" });
    await expect(loginButton).toBeEnabled();
    await loginButton.click();
    await expect(memberPage.getByRole("alert")).toBeVisible({ timeout: 15_000 });
    await expect(memberPage).toHaveURL(/\/login$/u);
    await expect(memberPage.getByRole("heading", { name: "ログイン" })).toBeVisible();
  } finally {
    try {
      try {
        if (memberOwnedGroupId !== null) deleteEmptySharedGroup(memberOwnedGroupId);
      } finally {
        try {
          if (memberIdentity !== null) {
            cleanupFirstSliceMember({
              authUserId: memberIdentity.authUserId,
              userId: memberIdentity.userId,
              personalGroupId: memberIdentity.personalGroupId,
              groupId: owner?.seeded.groupId ?? "",
              sessionToken: "",
            });
          }
        } finally {
          if (owner !== null) cleanupFirstSliceOwner(owner.seeded);
        }
      }
    } finally {
      if (member !== null) {
        await member.context.close();
        await savePrVideo(member.page, "gm06-member");
      }
      await closeResources(owner, "gm06-owner");
    }
  }
});

test("GX-07: グループを作って選ぶと、アプリを開き直しても最後に選んだグループが開く", async ({ browser }) => {
  let owner: OwnerResources | null = null;
  let createdGroupId: string | null = null;
  const createdGroupName = `GM25追加グループ ${japanDateInput(0)}`;
  try {
    owner = await createOwnerResources(browser, "gm07-owner", "しろ", "GM25切り替えグループ");
    const page = owner.session.page;
    const { origin } = voidServerInfo();

    await page.goto(`${origin}/groups/${owner.seeded.groupId}/switch`);
    await expect(page.getByRole("heading", { name: "グループの切り替え" })).toBeVisible();
    await page.getByRole("button", { name: "グループを作る" }).click();
    const sheet = page.getByRole("dialog", { name: "グループを作る" });
    await sheet.getByLabel("グループの名前").fill(createdGroupName);
    await sheet.getByRole("button", { name: "作る" }).click();
    await expect(page).toHaveURL(/\/groups\/[0-9a-f-]+$/u);
    await expect(page.getByRole("heading", { name: createdGroupName })).toBeVisible();
    createdGroupId = /\/groups\/([0-9a-f-]+)$/u.exec(page.url())?.[1] ?? null;
    expect(createdGroupId).not.toBeNull();
    expect(createdGroupId).not.toBe(owner.seeded.groupId);

    await page.goto(origin);
    await expect(page).toHaveURL(new RegExp(`/groups/${createdGroupId}$`, "u"));
    await expect(page.getByRole("heading", { name: createdGroupName })).toBeVisible();
  } finally {
    try {
      try {
        if (createdGroupId === null) {
          const row = rows<{ id: string }>(executeD1(
            "DB",
            `SELECT id FROM groups_groups WHERE name = ${sqlText(createdGroupName)} ORDER BY created_at DESC LIMIT 1`,
          ))[0] ?? null;
          createdGroupId = row?.id ?? null;
        }
        if (createdGroupId !== null) deleteEmptySharedGroup(createdGroupId);
      } finally {
        if (owner !== null) cleanupFirstSliceOwner(owner.seeded);
      }
    } finally {
      await closeResources(owner, "gm07-owner");
    }
  }
});
