import assert from "node:assert/strict";
import { test } from "node:test";
import {
  escapeReport,
  falsePositivePrs,
  falsePositiveRate,
  isFixOrRevertTitle,
  monthWindow,
  parseGoldMisses,
  qualityFailedCount,
  wideningReady,
} from "../../scripts/count-verification.mjs";

const DAY = 24 * 60 * 60 * 1000;
const start = Date.parse("2026-01-01T00:00:00.000Z");

test("14日以内の同じファイルだけを見逃しにする", () => {
  assert.equal(isFixOrRevertTitle("fix(web): 落ちる"), true);
  assert.equal(isFixOrRevertTitle("fixture: 落ちる"), false);
  const base = {
    number: 1,
    mergedAt: new Date(start + 29 * DAY).toISOString(),
    title: "feat: 足す",
    files: ["src/a.ts"],
    labels: [],
  };
  const fix = {
    number: 2,
    mergedAt: new Date(start + 40 * DAY).toISOString(),
    title: "fix: 直す",
    files: ["src/a.ts"],
    labels: [],
  };
  const early = escapeReport([base, fix], start + 40 * DAY, [base]);
  assert.deepEqual(early.escapes, [1]);
  const cleared = escapeReport(
    [{ ...fix, labels: ["not-escape"] }, base],
    start + 50 * DAY,
    [base],
  );
  assert.deepEqual(cleared.escapes, []);
});

test("見逃し0件は、測る月の14日後まで決めない", () => {
  const month = monthWindow(start, start);
  assert.equal(month.canJudgeEscapes, false);
  assert.equal(monthWindow(start, start + 44 * DAY).canJudgeEscapes, true);
  const early = wideningReady({
    canJudgeEscapes: false,
    escapes: [],
    waiting: [1],
    rate: 0,
    failedCount: 5,
    goldMisses: 0,
  });
  assert.equal(early.ok, false);
});

test("同じコミットの再実行だけを誤検知にし、size-exceptionは外す", () => {
  const rerun = {
    number: 3,
    labels: [],
    shas: [
      {
        runs: [
          { conclusion: "failure", at: "2026-01-02T00:00:00Z" },
          { conclusion: "success", at: "2026-01-02T01:00:00Z" },
        ],
      },
    ],
  };
  const sized = { ...rerun, number: 4, labels: ["size-exception"] };
  const labeled = { number: 5, labels: ["false-positive"], shas: [] };
  assert.deepEqual(falsePositivePrs([rerun, sized, labeled]), [3, 5]);
  assert.equal(qualityFailedCount([rerun, sized]), 2);
  assert.equal(falsePositiveRate(1, 5), 0.2);
  assert.equal(falsePositiveRate(0, 0), null);
});

test("見本の見逃しが0で、ほかの条件もそろえば広げてよい", () => {
  assert.equal(parseGoldMisses("見逃し 0\n誤検知 1\n"), 0);
  assert.equal(
    wideningReady({
      canJudgeEscapes: true,
      escapes: [],
      waiting: [],
      rate: 0.2,
      failedCount: 5,
      goldMisses: 0,
    }).ok,
    true,
  );
});
