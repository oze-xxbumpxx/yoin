import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import {
  isAllowedPath,
  judgeEligibility,
  planAutoMerge,
} from "../../scripts/auto-merge-eligibility.mjs";

const ready = {
  author: "devin-ai-integration[bot]",
  actor: "github-actions[bot]",
  headRepo: "oze-xxbumpxx/yoin",
  draft: false,
  labels: [],
  paths: [".claude/tests/example.test.mjs"],
  lines: 20,
  autoMergeEnabled: "true",
  quality: "success",
  evidence: "success",
  previousFailure: false,
};

test("許可パスと、別の作業者の合格なら、マージできる", () => {
  assert.equal(judgeEligibility(ready).ok, true);
  assert.equal(planAutoMerge(ready).action, "merge");
});

test("書いた人自身の合格、fork、下書き、ラベル、変数なしは、人がマージする", () => {
  assert.equal(
    judgeEligibility({ ...ready, actor: ready.author }).reasons.includes(
      "same-actor",
    ),
    true,
  );
  assert.equal(judgeEligibility({ ...ready, author: "someone" }).ok, false);
  assert.equal(
    judgeEligibility({ ...ready, headRepo: "other/yoin" }).ok,
    false,
  );
  assert.equal(judgeEligibility({ ...ready, draft: true }).ok, false);
  assert.equal(
    judgeEligibility({ ...ready, labels: ["no-auto-merge"] }).ok,
    false,
  );
  assert.equal(
    judgeEligibility({ ...ready, labels: ["size-exception"] }).ok,
    false,
  );
  assert.equal(judgeEligibility({ ...ready, autoMergeEnabled: "" }).ok, false);
  assert.match(
    planAutoMerge({ ...ready, autoMergeEnabled: undefined }).summary,
    /キルスイッチがオフ/,
  );
  assert.match(
    planAutoMerge({ ...ready, paths: ["src/app.ts"], autoMergeEnabled: "true" })
      .summary,
    /対象外のファイルがある: src\/app\.ts/,
  );
});

test("対象外のファイルは、最初の3件と残り件数を書く", () => {
  const summary = planAutoMerge({
    ...ready,
    paths: ["src/a.ts", "src/b.ts", "src/c.ts", "src/d.ts"],
    autoMergeEnabled: "true",
  }).summary;
  assert.match(
    summary,
    /対象外のファイルがある: src\/a\.ts、src\/b\.ts、src\/c\.ts、ほか1件/,
  );
  assert.equal(summary.includes("src/d.ts"), false);
});

test("決まりの文書と、アプリのコードと、400行超と、過去の失敗は対象外", () => {
  assert.equal(isAllowedPath("docs/AGENTS.md"), false);
  assert.equal(isAllowedPath("docs/claude-code/x.md"), false);
  assert.equal(isAllowedPath("docs/guide.md"), false);
  assert.equal(isAllowedPath("docs/agents/review.md"), false);
  assert.equal(isAllowedPath("docs/verification/pipeline.md"), false);
  assert.equal(isAllowedPath("docs/decisions/register.md"), false);
  assert.equal(isAllowedPath("docs/tests/first-slice.md"), false);
  assert.equal(isAllowedPath("src/app.ts"), false);
  assert.equal(isAllowedPath("tests/e2e/a.test.ts"), false);
  assert.equal(isAllowedPath("tests/support/a.ts"), false);
  assert.equal(isAllowedPath("tests/example.test.ts"), true);
  assert.equal(isAllowedPath("apps/web/tests/app/a.test.tsx"), true);
  assert.equal(judgeEligibility({ ...ready, paths: ["src/app.ts"] }).ok, false);
  assert.equal(judgeEligibility({ ...ready, lines: 401 }).ok, false);
  assert.equal(judgeEligibility({ ...ready, previousFailure: true }).ok, false);
  assert.equal(judgeEligibility({ ...ready, quality: "failure" }).ok, false);
});

test("判定のファイルは、マージ用のAPIを呼ばない", () => {
  const source = readFileSync(
    new URL("../../scripts/auto-merge-eligibility.mjs", import.meta.url),
    "utf8",
  );
  assert.equal(source.includes("pr merge"), false);
  assert.equal(source.includes("child_process"), false);
});

test("今のworkflowはvoid deployを呼ばない", () => {
  const names = readdirSync(".github/workflows");
  assert.equal(names.includes("deploy.yml"), false);
  for (const name of names) {
    const text = readFileSync(`.github/workflows/${name}`, "utf8");
    assert.equal(text.includes("void deploy"), false, name);
  }
});
