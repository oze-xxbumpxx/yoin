import assert from "node:assert/strict";
import { test } from "node:test";
import { dynamicGapLines } from "../../scripts/report-dynamic-gaps.mjs";

test("未接続と接続済みを、4つの名前で出す", () => {
  const text = dynamicGapLines({
    fastCheck: false,
    contract: false,
    mutation: false,
    playwright: true,
  });
  assert.match(text, /性質（fast-check）: 未接続/);
  assert.match(text, /APIの形（契約）: 未接続/);
  assert.match(text, /変異試験: 未接続/);
  assert.match(text, /E2E（Playwright）: 接続済み/);
});
