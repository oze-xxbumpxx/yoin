import assert from "node:assert/strict";
import { test } from "node:test";
import { changedLines, isExcludedPath } from "../../scripts/diff-lines.mjs";

test("lockfileとmigrationのmetaだけ数に入れない", () => {
  assert.equal(isExcludedPath("pnpm-lock.yaml"), true);
  assert.equal(isExcludedPath("yarn.lock"), true);
  assert.equal(isExcludedPath("db/migrations/meta/snapshot.json"), true);
  assert.equal(isExcludedPath("tests/a.test.ts"), false);
  assert.equal(isExcludedPath("README.md"), false);
  assert.equal(isExcludedPath("src/a.ts"), false);
});

test("修復の2倍と自動マージが使う合計は、移した行も消した行も数える", () => {
  const numstatZ = [
    "10\t900\tsrc/a.ts\0",
    "300\t0\ttests/a.test.ts\0",
    "200\t0\tREADME.md\0",
    "50\t50\tpnpm-lock.yaml\0",
    "20\t20\tdb/migrations/meta/snapshot.json\0",
  ].join("");
  assert.equal(changedLines({ numstatZ }), 1410);
});

test("binaryは0行、読めない行は無視する", () => {
  const numstatZ = [
    "-\t-\tsrc/image.png\0",
    "bad\t2\tsrc/bad.ts\0",
    "3\t4\tsrc/a.ts\0",
  ].join("");
  assert.equal(changedLines({ numstatZ }), 7);
});

test("空白を含むパスもnumstatのタブで読む", () => {
  const numstatZ = "2\t3\tnotes/meeting notes.md\0";
  assert.equal(changedLines({ numstatZ }), 5);
});

test("renameは新しいパスで除外するか決め、次のファイルも読む", () => {
  const movedIn = "100\t50\t\0src/a.ts\0db/migrations/meta/a.json\0";
  assert.equal(changedLines({ numstatZ: movedIn }), 0);
  const movedOut = "100\t50\t\0db/migrations/meta/a.json\0src/a.ts\0";
  assert.equal(changedLines({ numstatZ: movedOut }), 150);
  const movedLock = "100\t50\t\0src/a.ts\0pnpm-lock.yaml\0";
  assert.equal(changedLines({ numstatZ: movedLock }), 0);
  const withNext = `${movedIn}3\t4\tsrc/x.ts\0`;
  assert.equal(changedLines({ numstatZ: withNext }), 7);
});
