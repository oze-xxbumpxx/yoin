import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { buildComment, changedBox, collectMedia, fetchWithRetry, marker, merge, prepare, pushMedia, screenKeys, touchesScreens } from "../../scripts/pr-media.mjs";
import { failedJobIds } from "../../scripts/post-repair-note.mjs";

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
  assert.match(buildComment({ repo: "o/r", sha, folder: "f", screens, videos: [], summary }), /一部（39枚を掲載）/u);
});

test("大きすぎる画像は省き、そろえた結果は公開前の大きさの検査に収まる", () => {
  for (const withBase of [true, false]) {
    const raw = mkdtempSync(join(tmpdir(), "pr-media-raw-"));
    const base = mkdtempSync(join(tmpdir(), "pr-media-base-"));
    const out = mkdtempSync(join(tmpdir(), "pr-media-out-"));
    mkdirSync(join(raw, "screens"));
    mkdirSync(join(base, "screens"));
    if (withBase) writeFileSync(join(base, "captures.jsonl"), "");
    const sized = (bytes) => Buffer.concat([png, Buffer.alloc(bytes)]);
    const mib = 1024 * 1024;
    writeFileSync(join(raw, "screens", "01-huge.png"), sized(11 * mib));
    for (let index = 2; index <= 7; index += 1) writeFileSync(join(raw, "screens", `0${index}-s.png`), sized(9 * mib));
    prepare(raw, out, base);
    const { screens, summary } = collectMedia(out);
    assert.deepEqual(screens, ["02-s.png", "03-s.png", "04-s.png", "05-s.png"]);
    assert.equal(summary.truncated, true);
  }
});

test("大きいブランチに、過去の画像を取らずに積む", () => {
  const origin = mkdtempSync(join(tmpdir(), "pr-media-origin-"));
  const git = (...args) => execFileSync("git", ["-C", origin, ...args], { encoding: "utf8" }).trim();
  git("init", "--quiet", "--bare");
  git("config", "uploadpack.allowFilter", "true");
  const url = `file://${origin}`;
  // フォルダごとに中身を変え、過去の画像が手元に無い状態にする。
  const push = (folder, extra) =>
    pushMedia({ repo: "o/r", token: "t", folder, dir: mediaDir({ "01-a.png": Buffer.concat([png, Buffer.from(extra)]) }), names: ["01-a.png"], sha: "0".repeat(40), url });
  push("pr-1/a", "a"); // ブランチが無いときは作る
  push("pr-2/b", "b");
  push("pr-2/b", "b"); // 同じ中身なら積まない
  assert.deepEqual(git("ls-tree", "-r", "--name-only", "pr-media").split("\n"), ["pr-1/a/01-a.png", "pr-2/b/01-a.png"]);
  assert.equal(git("rev-list", "--count", "pr-media"), "2");
});

test("既存の木を読めないときは、過去の画像を消すコミットを積まない", (t) => {
  const origin = mkdtempSync(join(tmpdir(), "pr-media-origin-"));
  const git = (...args) => execFileSync("git", ["-C", origin, ...args], { encoding: "utf8" }).trim();
  git("init", "--quiet", "--bare");
  git("config", "uploadpack.allowFilter", "true");
  const url = `file://${origin}`;
  const push = (folder) =>
    pushMedia({ repo: "o/r", token: "t", folder, dir: mediaDir({ "01-a.png": png }), names: ["01-a.png"], sha: "0".repeat(40), url });
  push("pr-1/a");
  const head = git("rev-parse", "pr-media");
  // 既存の木の読み込みだけを失敗させるgitを、PATHの先頭に置く。
  const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  const bin = mkdtempSync(join(tmpdir(), "pr-media-bin-"));
  writeFileSync(join(bin, "git"), `#!/bin/sh\n[ "$1" = read-tree ] && [ "$2" != --empty ] && exit 1\nexec ${real} "$@"\n`);
  chmodSync(join(bin, "git"), 0o755);
  const path = process.env.PATH;
  t.after(() => {
    process.env.PATH = path;
  });
  process.env.PATH = `${bin}:${path}`;
  assert.throws(() => push("pr-2/b"));
  assert.equal(git("rev-parse", "pr-media"), head);
});

test("通信の失敗は、読み取りと上書きだけやり直す", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls += 1;
    if (calls === 1) throw new TypeError("fetch failed");
    return "ok";
  });
  assert.equal(await fetchWithRetry("http://x", {}, 0), "ok");
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(fetchWithRetry("http://x", { method: "POST" }, 0), TypeError);
  assert.equal(calls, 1);
});

test("分けて撮った画面は、番号を振り直してまとめ、撮影の記録も同じ名前にそろえる", () => {
  const shard = (names, video) => {
    const dir = mkdtempSync(join(tmpdir(), "pr-media-shard-"));
    mkdirSync(join(dir, "screens"));
    mkdirSync(join(dir, "raw-videos"));
    for (const name of names) writeFileSync(join(dir, "screens", name), png);
    writeFileSync(join(dir, "raw-videos", video), "video");
    writeFileSync(join(dir, "captures.jsonl"), names.map((file) => `${JSON.stringify({ file, video })}\n`).join(""));
    writeFileSync(join(dir, "videos.jsonl"), `${JSON.stringify({ video, start: 1 })}\n`);
    return dir;
  };
  const many = Array.from({ length: 99 }, (_, index) => `${String(index + 1).padStart(2, "0")}-s${index + 1}.png`);
  const out = join(mkdtempSync(join(tmpdir(), "pr-media-merged-")), "raw");
  merge(out, [shard(many, "aa.webm"), shard(["01-home.png", "02-home.png"], "bb.webm")]);
  const captures = readFileSync(join(out, "captures.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(captures.at(0), { file: "001-s1.png", video: "aa.webm" });
  assert.deepEqual(captures.slice(-2), [{ file: "100-home.png", video: "bb.webm" }, { file: "101-home.png", video: "bb.webm" }]);
  assert.deepEqual(readdirSync(join(out, "screens")).sort(), captures.map(({ file }) => file).sort());
  assert.deepEqual(readdirSync(join(out, "raw-videos")).sort(), ["aa.webm", "bb.webm"]);
  assert.deepEqual(screenKeys(["100-home.png", "101-home.png"]).map(({ key }) => key), ["home#1", "home#2"]);
});

const ci = readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8");
const job = (id) => ci.split(/^ {2}(?=[a-z][a-z0-9-]*:\n)/mu).find((part) => part.startsWith(`${id}:\n`));

test("Qualityは、checksとe2eの両方が成功したときだけ成功にする", () => {
  const quality = job("quality");
  assert.match(quality, /^ {4}needs: \[checks, e2e\]$/mu);
  assert.match(quality, /^ {4}if: always\(\)$/mu);
  assert.match(quality, /yoin-check-provenance/u);
  const script = quality.match(/run: \|\n((?: {10}.*\n?)+)/u)[1];
  const status = (checks, e2e) => spawnSync("bash", ["-e", "-c", script], { env: { ...process.env, CHECKS: checks, E2E: e2e } }).status;
  assert.equal(status("success", "success"), 0);
  for (const bad of ["failure", "cancelled", "skipped", ""]) {
    assert.notEqual(status(bad, "success"), 0);
    assert.notEqual(status("success", bad), 0);
  }
  for (const id of ["checks", "e2e"]) assert.doesNotMatch(job(id), /^ {4}continue-on-error:/mu);
});

test("mainの画面を撮るジョブは、Qualityと並べて動き、失敗してもCIを落とさない", () => {
  assert.equal(/^ {4}needs:/mu.test(job("base-screens")), false);
  assert.match(job("pr-screens"), /^ {4}needs: \[e2e, base-screens\]$/mu);
  for (const id of ["base-screens", "pr-screens"]) assert.match(job(id), /^ {4}continue-on-error: true$/mu);
  assert.match(job("repair-note"), /^ {4}needs: quality$/mu);
});

test("新しいpushで、同じPRの古いCIだけを止める。止めたCIのQualityは成功にせず、修復のコメントも書かない", () => {
  assert.match(ci, /^concurrency:\n {2}group: ci-\$\{\{ github\.event\.pull_request\.number \|\| github\.run_id \}\}\n {2}cancel-in-progress: true$/mu);
  assert.match(job("quality"), /^ {4}if: always\(\)$/mu);
  assert.match(job("repair-note"), /^ {4}if: \$\{\{ !cancelled\(\) && needs\.quality\.result == 'failure' && /mu);
});

test("修復のコメントは、落ちたchecksとe2eのログを読む", () => {
  const name = (id) => job(id).match(/^ {4}name: (.+)$/mu)[1];
  const jobs = [
    { id: 1, name: name("checks"), conclusion: "success" },
    { id: 2, name: `${name("e2e")} (1/3)`, conclusion: "failure" },
    { id: 3, name: `${name("e2e")} (2/3)`, conclusion: "success" },
    { id: 4, name: "Quality", conclusion: "failure" },
    { id: 5, name: `${name("base-screens")} (1/3)`, conclusion: "failure" },
    { id: 6, name: name("repair-note"), conclusion: null },
  ];
  assert.deepEqual(failedJobIds(jobs), [2]);
  assert.deepEqual(failedJobIds(jobs.filter(({ id }) => id !== 2)), [4]);
  assert.deepEqual(failedJobIds([{ ...jobs[0], conclusion: "failure" }, jobs[3]]), [1]);
});
