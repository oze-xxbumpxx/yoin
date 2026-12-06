import assert from "node:assert/strict";
import { test } from "node:test";
import { claudeDidNotRun } from "../scripts/claude-not-run.mjs";

const notRun = {
  type: "result",
  subtype: "success",
  is_error: true,
  duration_ms: 320,
  num_turns: 1,
  total_cost_usd: 0,
  modelUsage: {},
};

test("費用0で利用が空なら、動いていない", () => {
  assert.equal(claudeDidNotRun(notRun), true);
  assert.equal(claudeDidNotRun({ ...notRun, duration_ms: 99999 }), true);
  assert.equal(claudeDidNotRun({ ...notRun, modelUsage: null }), true);
});

test("費用か利用がある失敗は、動いていない扱いにしない", () => {
  assert.equal(
    claudeDidNotRun({ ...notRun, total_cost_usd: 0.01, duration_ms: 100 }),
    false,
  );
  assert.equal(
    claudeDidNotRun({
      ...notRun,
      modelUsage: { "claude-sonnet-5-5": { inputTokens: 1 } },
    }),
    false,
  );
  assert.equal(claudeDidNotRun({ ...notRun, num_turns: 2 }), false);
  assert.equal(claudeDidNotRun({ ...notRun, is_error: false }), false);
  const missingCost = { ...notRun };
  delete missingCost.total_cost_usd;
  assert.equal(claudeDidNotRun(missingCost), false);
});
