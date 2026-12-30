import { expect, test } from "@playwright/test";
import { captureMobilePrScreen, createUserSession } from "../../support/first-slice/flows.ts";
import type { UserSession } from "../../support/first-slice/flows.ts";
import { createTestPushDevice } from "../../support/first-slice/push.ts";
import { cleanupFirstSliceOwner, seedFirstSliceOwner } from "../../support/first-slice/seeded-owner.ts";
import type { SeededOwner } from "../../support/first-slice/seeded-owner.ts";
import { voidServerInfo } from "../../support/first-slice/void-runtime.ts";
import { savePrVideo } from "../../support/pr-media.ts";

const userAgent = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";

async function holdAccountCheck(page: UserSession["page"], origin: string) {
  const gate = Promise.withResolvers<void>();
  await page.route(`${origin}/api/me`, async (route) => {
    await gate.promise;
    await route.continue();
  });
  return gate;
}

test("LF-01: ログインを確かめている間はロゴだけを出し、登録済みならホームへ進む", async ({ browser }) => {
  let owner: UserSession | null = null;
  let seededOwner: SeededOwner | null = null;
  const groupName = "E2E待ち表示グループ";
  try {
    owner = await createUserSession(browser, userAgent, await createTestPushDevice("session-loading-owner"));
    seededOwner = await seedFirstSliceOwner(owner.context, { displayName: "E2E待ち表示オーナー", groupName });
    const { origin } = voidServerInfo();
    const gate = await holdAccountCheck(owner.page, origin);

    const opening = owner.page.goto(`${origin}/`);
    await expect(owner.page.locator("[data-session-loading]")).toBeVisible();
    await expect(owner.page.getByRole("link", { name: "ログインへ" })).toHaveCount(0);
    await expect(owner.page.getByRole("heading", { name: "ログイン" })).toHaveCount(0);
    await captureMobilePrScreen(owner.page, "session-loading");

    gate.resolve();
    await opening;
    await expect(owner.page.getByRole("heading", { name: groupName })).toBeVisible({ timeout: 15_000 });
    await expect(owner.page.getByRole("heading", { name: "ログイン" })).toHaveCount(0);
    await expect(owner.page.getByRole("link", { name: "ログインへ" })).toHaveCount(0);
  } finally {
    try {
      if (seededOwner !== null) cleanupFirstSliceOwner(seededOwner);
    } finally {
      if (owner !== null) {
        await owner.context.close();
        await savePrVideo(owner.page, "session-loading-owner");
      }
    }
  }
});

test("LF-02: ログインが無ければロゴのあと今までの入口を出す", async ({ browser }) => {
  let visitor: UserSession | null = null;
  try {
    visitor = await createUserSession(browser, userAgent, await createTestPushDevice("session-loading-visitor"));
    const { origin } = voidServerInfo();
    const gate = await holdAccountCheck(visitor.page, origin);

    const opening = visitor.page.goto(`${origin}/`);
    await expect(visitor.page.locator("[data-session-loading]")).toBeVisible();
    await expect(visitor.page.getByRole("link", { name: "ログインへ" })).toHaveCount(0);

    gate.resolve();
    await opening;
    await expect(visitor.page.getByRole("link", { name: "ログインへ" })).toBeVisible({ timeout: 15_000 });
    await expect(visitor.page.locator("[data-session-loading]")).toHaveCount(0);
  } finally {
    if (visitor !== null) {
      await visitor.context.close();
      await savePrVideo(visitor.page, "session-loading-visitor");
    }
  }
});
