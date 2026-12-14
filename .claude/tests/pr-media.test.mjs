import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { buildComment, collectMedia, marker, touchesScreens } from "../../scripts/pr-media.mjs";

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
  assert.deepEqual(collectMedia(dir), { screens: ["01-a.png", "02-b.png"], videos: ["owner.gif"] });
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
