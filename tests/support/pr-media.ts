import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import type { BrowserContextOptions, Page } from "@playwright/test";

// CIだけがYOIN_PR_MEDIA_DIRを渡す。PRに貼る画面の画像と動画をここに書く。
const rawDir = process.env.YOIN_PR_MEDIA_DIR;
const mediaDir: string | null = rawDir === undefined || rawDir === "" ? null : resolve(rawDir);
const namePattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const videoSize = { width: 1280, height: 720 };
let screenCount = 0;

function checkedName(name: string): string {
  if (!namePattern.test(name)) throw new Error(`PR media name must be kebab-case ASCII: ${name}`);
  return name;
}

/** 動画を撮るときだけ`recordVideo`を返す。撮らないときは空のオブジェクト。 */
export function prMediaContextOptions(): BrowserContextOptions {
  if (mediaDir === null) return {};
  return { recordVideo: { dir: join(mediaDir, "raw-videos"), size: videoSize } };
}

/**
 * 今の画面を`screens/<通し番号>-<name>.png`に撮る。nameは英小文字・数字・ハイフンだけ。
 * 新しく作った画面と、見た目を変えた画面で呼ぶ。撮らないときは何もしない。
 */
export async function capturePrScreen(page: Page, name: string): Promise<void> {
  const fileName = checkedName(name);
  if (mediaDir === null) return;
  screenCount += 1;
  const dir = join(mediaDir, "screens");
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${String(screenCount).padStart(2, "0")}-${fileName}.png`) });
}

/** contextを閉じたあとに呼び、動画を`videos/<label>.webm`に置く。 */
export async function savePrVideo(page: Page, label: string): Promise<void> {
  const fileName = checkedName(label);
  const video = page.video();
  if (mediaDir === null || video === null) return;
  const dir = join(mediaDir, "videos");
  mkdirSync(dir, { recursive: true });
  try {
    await video.saveAs(join(dir, `${fileName}.webm`));
  } catch (error) {
    // 動画はPRの説明を助けるだけなので、撮れなくてもE2Eの結果は変えない。
    console.warn(`PR media video was not saved: ${error instanceof Error ? error.name : "unknown"}`);
  }
}
