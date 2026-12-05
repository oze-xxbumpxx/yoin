import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { secretKinds } from "../../scripts/check-secrets.mjs";
import { loadCases, scoreCases } from "../../scripts/score-golden.mjs";

const FILES = [
  "scripts/score-golden.mjs",
  "docs/verification/golden/cases.json",
  "docs/verification/golden/README.md",
  "docs/verification/golden/bad-node-check.mjs",
  ".claude/tests/score-golden.test.mjs",
];

test("見本の採点は、見逃しと誤検知が0件", () => {
  const result = scoreCases(loadCases());
  assert.deepEqual(result.misses, []);
  assert.deepEqual(result.falsePositives, []);
});

test("採点スクリプトは終了0で件数を書く", () => {
  const out = execFileSync("node", ["scripts/score-golden.mjs"], {
    encoding: "utf8",
  });
  assert.match(out, /見逃し 0/);
  assert.match(out, /誤検知 0/);
});

test("見本のファイルに、完成した鍵の文字列は無い", () => {
  for (const path of FILES) {
    assert.deepEqual(secretKinds(readFileSync(path, "utf8")), [], path);
  }
});
