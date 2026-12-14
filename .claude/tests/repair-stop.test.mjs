import assert from "node:assert/strict";
import { test } from "node:test";
import {
  readRepairComments,
  repairStop,
  renderRepairComment,
} from "../../scripts/repair-stop.mjs";

const current = { check: "lint", message: "FAIL: lint" };

test("3回目で止まる", () => {
  const result = repairStop({
    attempts: 3,
    previous: null,
    current,
    lines: 10,
    originalLines: 10,
  });
  assert.equal(result.stop, true);
  assert.deepEqual(result.reasons, ["attempt-3"]);
  assert.equal(result.label, "repair-stop");
});

test("同じ失敗が2回続いたら、3回を待たず止まる", () => {
  const result = repairStop({
    attempts: 2,
    previous: current,
    current,
    lines: 10,
    originalLines: 10,
  });
  assert.deepEqual(result.reasons, ["same-failure"]);
});

test("400行を超えたら止まる。size-exceptionでは免除しない", () => {
  const result = repairStop({
    attempts: 1,
    previous: null,
    current,
    lines: 401,
    originalLines: 401,
  });
  assert.deepEqual(result.reasons, ["over-400"]);
});

test("最初の差分の2倍を超えたら止まる", () => {
  const result = repairStop({
    attempts: 1,
    previous: null,
    current,
    lines: 21,
    originalLines: 10,
  });
  assert.deepEqual(result.reasons, ["over-double"]);
});

test("同じ規則でも場所が違えば、同じ失敗にしない", () => {
  const message = "規則no-debuggerは--fixで直らない。手で直さず止まって持ち主に聞く。";
  const result = repairStop({
    attempts: 2,
    previous: { check: "lint", message, path: "src/a.ts", line: 1 },
    current: { check: "lint", message, path: "src/b.ts", line: 4 },
    lines: 10,
    originalLines: 10,
  });
  assert.equal(result.reasons.includes("same-failure"), false);
  assert.equal(result.stop, false);
});

test("同じファイルの同じ行が続いたら止まる", () => {
  const item = {
    check: "lint",
    message: "規則no-debuggerは--fixで直らない。",
    path: "src/a.ts",
    line: 1,
  };
  const result = repairStop({
    attempts: 2,
    previous: item,
    current: { ...item },
    lines: 10,
    originalLines: 10,
  });
  assert.deepEqual(result.reasons, ["same-failure"]);
});

test("どれにも当たらなければ直してよい", () => {
  const result = repairStop({
    attempts: 1,
    previous: null,
    current,
    lines: 20,
    originalLines: 10,
  });
  assert.equal(result.stop, false);
  assert.equal(result.label, null);
});

test("コメントはJSONと、止めた理由だけを書く", () => {
  const text = renderRepairComment({
    json: {
      layer: "static",
      check: "lint",
      message: "FAIL: lint",
      path: "src/example.ts",
      line: 3,
    },
    lines: 20,
    originalLines: 10,
    stop: true,
    reasons: ["same-failure"],
  });
  assert.match(text, /repair-failure-json lines=20 original=10/);
  assert.match(text, /"path":"src\/example.ts"/);
  assert.match(text, /stop: repair-stop/);
  assert.match(text, /reason: same-failure/);
  assert.equal(readRepairComments([text])[0].originalLines, 10);
});

test("400行は新しく書いた行で見て、2倍は足した行と消した行の合計で見る", () => {
  const moved = repairStop({
    attempts: 1,
    previous: null,
    current,
    lines: 1100,
    originalLines: 1100,
    newLines: 350,
  });
  assert.deepEqual(moved.reasons, []);
  const grown = repairStop({
    attempts: 2,
    previous: null,
    current,
    lines: 85,
    originalLines: 40,
    newLines: 35,
  });
  assert.deepEqual(grown.reasons, ["over-double"]);
  const over = repairStop({
    attempts: 1,
    previous: null,
    current,
    lines: 401,
    originalLines: 401,
    newLines: 401,
  });
  assert.deepEqual(over.reasons, ["over-400"]);
});
