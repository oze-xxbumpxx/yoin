import assert from "node:assert/strict";
import { test } from "node:test";
import {
  changedLines,
  isExcludedPath,
  isUncountedBySizeLimit,
  judgeDiffSize,
  LINE_LIMIT,
  sizeLimitMessage,
} from "../../scripts/check-diff-size.mjs";
import { failureJson } from "../../scripts/format-failure.mjs";

test("400行は通り、コードだけの401行は落ちる", () => {
  const under = judgeDiffSize({ numstat: "200\t200\tsrc/a.ts\n", labels: "" });
  const over = judgeDiffSize({ numstat: "200\t201\tsrc/a.ts\n", labels: "" });
  assert.equal(under.ok, true);
  assert.equal(under.lines, 400);
  assert.equal(under.excluded, 0);
  assert.equal(over.ok, false);
  assert.equal(over.lines, 401);
  assert.equal(over.excluded, 0);
  assert.equal(over.excepted, false);
  assert.equal(LINE_LIMIT, 400);
  assert.equal(sizeLimitMessage(under), "差分は400行。数えない行は0行");
  assert.equal(
    sizeLimitMessage(over),
    "差分は401行で、上限400行を超えている。数えない行は0行",
  );
});

test("コードが401行なら、試験や文書を足しても落ちる", () => {
  const result = judgeDiffSize({
    numstat: "401\t0\tsrc/a.ts\n900\t0\tdocs/a.md\n",
    labels: "",
  });
  assert.equal(result.ok, false);
  assert.equal(result.lines, 401);
  assert.equal(result.excluded, 900);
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
  const judged = judgeDiffSize({ numstat, labels: "" });
  assert.equal(judged.lines, 10);
  assert.equal(judged.excluded, 3100);
  assert.equal(judged.ok, true);
});

test("試験と文書とLICENSEだけで400行を超えても通る", () => {
  const numstat = [
    "201\t0\t.claude/hooks/japanese-guard.LICENSE",
    "2\t0\t.claude/hooks/japanese-guard.NOTICE",
    "176\t0\t.claude/tests/test_japanese_guard.py",
    "1\t0\t.claude/AGENTS.md",
    "2\t0\tdocs/claude-code/agent-responsibilities.md",
    "500\t0\ttests/a.test.ts",
    "500\t0\tapps/web/tests/app/b.spec.tsx",
    "258\t0\t.claude/hooks/japanese-guard.py",
    "17\t0\t.claude/settings.json",
  ].join("\n");
  const result = judgeDiffSize({ numstat, labels: "" });
  assert.equal(result.lines, 275);
  assert.equal(result.excluded, 1382);
  assert.equal(result.ok, true);
  assert.equal(sizeLimitMessage(result), "差分は275行。数えない行は1382行");
});

test("生成物とfixtureとsnapshotも行数に入れない", () => {
  const numstat = [
    "40\t0\tapps/web/src/generated/client.ts",
    "15\t0\tsrc/client.generated.ts",
    "30\t0\tfixtures/sample.json",
    "20\t0\tsrc/__snapshots__/a.snap",
    "10\t0\tsrc/a.ts",
  ].join("\n");
  const result = judgeDiffSize({ numstat, labels: "" });
  assert.equal(result.lines, 10);
  assert.equal(result.excluded, 105);
  assert.equal(result.ok, true);
});

test("数えないパスと、数えるパス", () => {
  const skip = [
    "tests/a.ts",
    "apps/web/tests/app/a.test.tsx",
    ".claude/tests/test_japanese_guard.py",
    "src/__tests__/a.ts",
    "src/a.test.ts",
    "src/a.spec.tsx",
    "docs/verification/pipeline.md",
    "docs/images/tech-stack.svg",
    "README.md",
    ".claude/AGENTS.md",
    "LICENSE",
    "LICENSE-APACHE",
    "LICENSE.md",
    "NOTICE",
    "NOTICE.txt",
    "COPYING",
    ".claude/hooks/japanese-guard.LICENSE",
    ".claude/hooks/japanese-guard.NOTICE",
    "pnpm-lock.yaml",
    "yarn.lock",
    "db/migrations/meta/snapshot.json",
    "apps/web/src/generated/client.ts",
    "src/client.generated.ts",
    "src/client.gen.ts",
    "fixtures/sample.json",
    "tests/fixtures/c04/main/0001_main_fixture.sql",
    "src/__snapshots__/a.snap",
    "src/a.snap",
  ];
  const count = [
    "src/a.ts",
    "src/license.ts",
    "src/contest.ts",
    "src/spec.ts",
    "src/generated.ts",
    "src/snapshots.ts",
    "src/fixtures.ts",
    ".claude/hooks/japanese-guard.py",
    ".claude/settings.json",
    "scripts/check-diff-size.mjs",
    "db/migrations/0001.sql",
    ".github/workflows/ci.yml",
    "package.json",
  ];
  for (const path of skip) {
    assert.equal(isUncountedBySizeLimit(path), true, path);
  }
  for (const path of count) {
    assert.equal(isUncountedBySizeLimit(path), false, path);
  }
});

test("changedLinesは試験と文書を数えたまま", () => {
  const numstat = "300\t0\ttests/a.test.ts\n200\t0\tREADME.md\n10\t0\tsrc/a.ts\n";
  assert.equal(changedLines(numstat), 510);
  assert.equal(isExcludedPath("tests/a.test.ts"), false);
  assert.equal(isExcludedPath("README.md"), false);
  assert.equal(judgeDiffSize({ numstat, labels: "" }).lines, 10);
});

test("ログの文は、数えた行と数えない行の両方を書く", () => {
  const over = judgeDiffSize({ numstat: "401\t0\tsrc/a.ts\n", labels: "" });
  const pass = judgeDiffSize({
    numstat: "10\t0\tsrc/a.ts\n500\t0\tLICENSE\n",
    labels: "",
  });
  const failed = failureJson(
    `Quality\tCheck the pull request diff size\t${sizeLimitMessage(over)}`,
  );
  const passed = failureJson(
    `Quality\tCheck the pull request diff size\t${sizeLimitMessage(pass)}`,
  );
  assert.equal(failed.check, "diff-size");
  assert.match(failed.message, /401行/);
  assert.match(failed.message, /数えない行は0行/);
  assert.notEqual(passed.check, "diff-size");
});

test("ラベルsize-exceptionがあると、上限を超えても通る", () => {
  const result = judgeDiffSize({
    numstat: "500\t0\tsrc/a.ts\n200\t0\tLICENSE\n",
    labels: "docs, size-exception",
  });
  assert.equal(result.ok, true);
  assert.equal(result.excepted, true);
  assert.equal(result.lines, 500);
  assert.equal(result.excluded, 200);
  assert.equal(sizeLimitMessage(result), "size-exception: 500行。数えない行は200行");
});
