import assert from "node:assert/strict";
import { test } from "node:test";
import { changedLines, isExcludedPath, judgeDiffSize, LINE_LIMIT } from "../../scripts/check-diff-size.mjs";

test("400行は通り、401行は落ちる", () => {
  const under = `200\t200\tsrc/a.ts\n`;
  const over = `200\t201\tsrc/a.ts\n`;
  assert.equal(judgeDiffSize({ numstat: under, labels: "" }).ok, true);
  assert.equal(judgeDiffSize({ numstat: over, labels: "" }).ok, false);
  assert.equal(LINE_LIMIT, 400);
});

test("lockfileとmigrationのmetaは数に入れない", () => {
  const numstat = [
    "1000\t1000\tpnpm-lock.yaml",
    "1000\t0\tyarn.lock",
    "50\t50\tdb/migrations/meta/snapshot.json",
    "10\t0\tsrc/a.ts",
  ].join("\n");
  assert.equal(isExcludedPath("pnpm-lock.yaml"), true);
  assert.equal(isExcludedPath("db/migrations/meta/snapshot.json"), true);
  assert.equal(changedLines(numstat), 10);
});

test("ラベルsize-exceptionがあると、上限を超えても通る", () => {
  const result = judgeDiffSize({ numstat: "500\t0\tsrc/a.ts\n", labels: "docs, size-exception" });
  assert.equal(result.ok, true);
  assert.equal(result.excepted, true);
  assert.equal(result.lines, 500);
});
