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
  const numstat = [
    "10\t900\tsrc/a.ts",
    "300\t0\ttests/a.test.ts",
    "200\t0\tREADME.md",
    "50\t50\tpnpm-lock.yaml",
    "20\t20\tdb/migrations/meta/snapshot.json",
  ].join("\n");
  assert.equal(changedLines({ numstat }), 1410);
});

test("binaryは0行、読めない行は無視する", () => {
  const numstat = [
    "-\t-\tsrc/image.png",
    "bad\t2\tsrc/bad.ts",
    "3\t4\tsrc/a.ts",
  ].join("\n");
  assert.equal(changedLines({ numstat }), 7);
});

test("空白を含むパスもnumstatのタブで読む", () => {
  const numstat = "2\t3\tnotes/meeting notes.md";
  assert.equal(changedLines({ numstat }), 5);
});
