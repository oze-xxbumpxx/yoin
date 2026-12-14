import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { buildComment, changedBox, collectMedia, marker, prepare, screenKeys, touchesScreens } from "../../scripts/pr-media.mjs";

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
const gif = Buffer.from("GIF89a....");

function mediaDir(files) {
  const dir = mkdtempSync(join(tmpdir(), "pr-media-test-"));
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
  return dir;
}

test("画面とE2Eを触るPRだけを対象にする", () => {
  assert.equal(touchesScreens(["apps/web/src/App.tsx"]), true);
  assert.equal(touchesScreens(["tests/e2e/first-slice/two-user.spec.ts"]), true);
  assert.equal(touchesScreens(["docs/api.md", "src/contexts/group/domain/group.ts"]), false);
});

test("名前と中身の形式が合うPNGとGIFだけを読む", () => {
  const dir = mediaDir({ "02-b.png": png, "01-a.png": png, "owner.gif": gif });
  assert.deepEqual(collectMedia(dir), { screens: ["01-a.png", "02-b.png"], videos: ["owner.gif"], summary: null });
});

test("形式の違うファイルや外れた名前があれば貼らない", () => {
  assert.throws(() => collectMedia(mediaDir({ "01-a.png": gif })), /unexpected/u);
  const nested = mediaDir({ "01-a.png": png });
  mkdirSync(join(nested, "sub"));
  assert.throws(() => collectMedia(nested), /unexpected PR media entry/u);
  assert.throws(() => collectMedia(mediaDir({ "a.html": Buffer.from("<html>") })), /unexpected/u);
  assert.throws(() => collectMedia(mediaDir({ "01-A.png": png })), /unexpected/u);
});

test("コメントは印で始まり、headのフォルダの画像を指す", () => {
  const sha = "0123456789abcdef0123456789abcdef01234567";
  const body = buildComment({
    repo: "o/r",
    sha,
    folder: `pr-7/${sha}`,
    screens: ["01-a.png", "02-b.png", "03-c.png"],
    videos: ["owner.gif"],
  });
  assert.ok(body.startsWith(`${marker} sha=${sha} -->`));
  assert.match(body, /raw\.githubusercontent\.com\/o\/r\/pr-media\/pr-7\/0123456789abcdef0123456789abcdef01234567\/owner\.gif/u);
  assert.match(body, /`03-c` \| +\|$/mu);
});

test("画面は名前と何回目かで突き合わせる", () => {
  assert.deepEqual(
    screenKeys(["01-settings.png", "02-home.png", "03-settings.png"]).map(({ key }) => key),
    ["settings#1", "home#1", "settings#2"],
  );
});

function rgb(width, height, paint = () => [0, 0, 0]) {
  const data = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) data.set(paint(x, y), (y * width + x) * 3);
  return { width, height, data };
}

test("違う所を囲む枠を返し、毎回変わる文字の所と小さな違いは数えない", () => {
  const before = rgb(40, 40);
  const after = rgb(40, 40, (x, y) => (x >= 10 && x < 20 && y >= 5 && y < 15 ? [255, 0, 0] : [0, 0, 0]));
  assert.deepEqual(changedBox(before, after), { x: 10, y: 5, width: 10, height: 10 });
  assert.equal(changedBox(before, after, [{ x: 10, y: 5, width: 10, height: 10 }]), null);
  const dot = rgb(40, 40, (x, y) => (x === 0 && y === 0 ? [255, 255, 255] : [0, 0, 0]));
  assert.equal(changedBox(before, dot), null);
});

test("変わった画面だけの記録は、一覧と合わない名前を受け付けない", () => {
  const dir = mediaDir({
    "08-detail.png": png,
    "08-detail.gif": gif,
    "summary.json": JSON.stringify({ baseline: true, screens: [{ file: "08-detail.png", status: "changed", gif: "08-detail.gif" }] }),
  });
  assert.equal(collectMedia(dir).summary.screens.length, 1);
  const bad = mediaDir({ "summary.json": JSON.stringify({ baseline: true, screens: [{ file: "../x.png", status: "changed", gif: null }] }) });
  assert.throws(() => collectMedia(bad), /summary/u);
});

test("mainと比べたコメントは、変わった画面と動きだけを載せる", () => {
  const sha = "0123456789abcdef0123456789abcdef01234567";
  const folder = `pr-7/${sha}`;
  const summary = { baseline: true, screens: [{ file: "08-detail.png", status: "changed", gif: "08-detail.gif" }] };
  const body = buildComment({ repo: "o/r", sha, folder, screens: ["08-detail.png"], videos: ["08-detail.gif"], summary });
  assert.match(body, /08-detail\.png.*`08-detail`（変わった画面） \| <img src=".*08-detail\.gif"/u);
  const none = buildComment({ repo: "o/r", sha, folder, screens: [], videos: [], summary: { baseline: true, screens: [] } });
  assert.match(none, /見た目が変わった画面はありません/u);
});

test("変わった画面が多くても、そろえた結果は公開前の検査のファイル数に収まる", () => {
  const raw = mkdtempSync(join(tmpdir(), "pr-media-raw-"));
  const base = mkdtempSync(join(tmpdir(), "pr-media-base-"));
  const out = mkdtempSync(join(tmpdir(), "pr-media-out-"));
  mkdirSync(join(raw, "screens"));
  mkdirSync(join(base, "screens"));
  writeFileSync(join(base, "captures.jsonl"), "");
  for (let index = 1; index <= 45; index += 1) writeFileSync(join(raw, "screens", `${String(index).padStart(2, "0")}-s${index}.png`), png);
  prepare(raw, out, base);
  const { screens, summary } = collectMedia(out);
  assert.equal(screens.length, 39);
  assert.equal(summary.screens.every((item) => item.status === "new"), true);
  assert.equal(summary.truncated, true);
  const sha = "0123456789abcdef0123456789abcdef01234567";
  assert.match(buildComment({ repo: "o/r", sha, folder: "f", screens, videos: [], summary }), /撮った順に39枚だけ/u);
});
