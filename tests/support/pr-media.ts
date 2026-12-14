import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { BrowserContextOptions, Page } from "@playwright/test";

// CIだけがYOIN_PR_MEDIA_DIRを渡す。PRに貼る画面の画像と動画をここに書く。
const rawDir = process.env.YOIN_PR_MEDIA_DIR;
const mediaDir: string | null = rawDir === undefined || rawDir === "" ? null : resolve(rawDir);
const namePattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const videoSize = { width: 1280, height: 720 };
// 日付、時刻、曜日、券の番号、招待リンクは、撮るたびに変わる。mainの画面と比べるとき、この文字の所は比べない。
const dynamicText = String.raw`\d{4}[-./]\d{1,2}[-./]\d{1,2}|\d{1,2}/\d{1,2}|\d{1,2}:\d{2}|\d{4}-\d{4}|\b(?:MON|TUE|WED|THU|FRI|SAT|SUN)\b|\d{1,2}月\d{1,2}日|[月火水木金土日]曜|[?&]token=`;
let screenCount = 0;

function checkedName(name: string): string {
  if (!namePattern.test(name)) throw new Error(`PR media name must be kebab-case ASCII: ${name}`);
  return name;
}

type MaskRect = { x: number; y: number; width: number; height: number };

// 毎回変わる文字の位置を返す。画面は書き換えない（書き換えると動画に映るため）。
function dynamicTextRects(pattern: string): MaskRect[] {
  const matcher = new RegExp(pattern, "u");
  const scale = window.devicePixelRatio;
  const rects: MaskRect[] = [];
  const add = (rect: DOMRect) => {
    if (rect.width === 0 || rect.height === 0) return;
    rects.push({ x: Math.floor(rect.x * scale), y: Math.floor(rect.y * scale), width: Math.ceil(rect.width * scale), height: Math.ceil(rect.height * scale) });
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (!matcher.test(node.textContent ?? "")) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    add(range.getBoundingClientRect());
  }
  for (const input of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")) {
    if (matcher.test(input.value)) add(input.getBoundingClientRect());
  }
  return rects;
}

/** 動画を撮るときだけ`recordVideo`を返す。撮らないときは空のオブジェクト。 */
export function prMediaContextOptions(): BrowserContextOptions {
  if (mediaDir === null) return {};
  return { recordVideo: { dir: join(mediaDir, "raw-videos"), size: videoSize } };
}

/** contextの最初のページを開いた直後に呼ぶ。動画の始まりの時刻を残し、変わった画面までの動きを切り出すのに使う。 */
export async function startPrVideo(page: Page): Promise<void> {
  const video = page.video();
  if (mediaDir === null || video === null) return;
  mkdirSync(mediaDir, { recursive: true });
  appendFileSync(join(mediaDir, "videos.jsonl"), `${JSON.stringify({ video: basename(await video.path()), start: Date.now() })}\n`);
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
  const file = `${String(screenCount).padStart(2, "0")}-${fileName}.png`;
  // 動いている途中の画面を撮らないよう、2回続けて同じになるまで撮り直す。
  let shot = await page.screenshot();
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await page.waitForTimeout(200);
    const next = await page.screenshot();
    if (next.equals(shot)) break;
    shot = next;
  }
  const at = Date.now();
  writeFileSync(join(dir, file), shot);
  // mainの画面と比べるとき、日付や時刻など撮るたびに変わる文字の所は比べない。
  const mask = await page.evaluate(dynamicTextRects, dynamicText);
  // 変わった画面までの動きを動画から切り出すため、撮った時刻と動画も残す。
  const video = page.video();
  const videoFile = video === null ? null : basename(await video.path());
  appendFileSync(join(mediaDir, "captures.jsonl"), `${JSON.stringify({ file, video: videoFile, at, mask })}\n`);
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
