import assert from "node:assert/strict";
import { test } from "node:test";
import { failureJson } from "../../scripts/format-failure.mjs";

const keys = ["layer", "check", "message", "path", "line"];

test("見本のログから、層と検査と理由と場所だけを出す", () => {
  const log = [
    "Quality\tHarness, lint, boundaries, types and Vitest\t2026-12-05T00:00:00.000Z ✗ FAIL: lint",
    "Quality\tHarness, lint, boundaries, types and Vitest\t##[error]src/example.ts:12:1 error extra",
  ].join("\n");
  const json = failureJson(log);
  assert.deepEqual(Object.keys(json), keys);
  assert.equal(json.layer, "static");
  assert.equal(json.check, "lint");
  assert.equal(json.path, "src/example.ts");
  assert.equal(json.line, 12);
  assert.match(json.message, /FAIL: lint/);
});

test("試験の失敗はdynamic、説明文の欄は無い", () => {
  const json = failureJson(
    "Quality\tVitest\tFAIL: test tests/example.test.ts:4",
  );
  assert.equal(json.layer, "dynamic");
  assert.equal(json.check, "test");
  assert.equal(json.path, "tests/example.test.ts");
  assert.equal(json.line, 4);
  assert.equal("detail" in json, false);
});

test("トークンの形は理由に残さない", () => {
  const token = "gh" + "p_" + "a".repeat(20);
  const json = failureJson(`error ${token} src/example.ts:1`);
  assert.equal(json.message.includes(token), false);
  assert.match(json.message, /\[redacted\]/);
});
