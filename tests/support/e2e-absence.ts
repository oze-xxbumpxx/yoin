import { expect, type Locator } from "@playwright/test";

export async function expectAbsentAfterLoaded(loaded: Locator, absent: Locator) {
  await expect(loaded).toBeVisible();
  await expect(absent).toHaveCount(0);
}
