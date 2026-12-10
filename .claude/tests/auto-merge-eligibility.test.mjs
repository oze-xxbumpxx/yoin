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
  baseRefName: "main",
  draft: false,
  labels: ["automerge-ok"],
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

test("baseがmainでなければ人がマージする", () => {
  assert.equal(planAutoMerge(ready).action, "merge");
  for (const baseRefName of ["dev", "", undefined]) {
    const input = { ...ready, baseRefName };
    const plan = planAutoMerge(input);
    assert.equal(judgeEligibility(input).ok, false, String(baseRefName));
    assert.equal(plan.action, "human", String(baseRefName));
    assert.match(plan.summary, /baseがmainではない/);
  }
});

test("依頼側はbaseRefNameを判定へ渡す", () => {
  const source = readFileSync(
    new URL("../../scripts/request-auto-merge.mjs", import.meta.url),
    "utf8",
  );
  assert.equal(source.includes("baseRefName"), true);
  assert.match(source, /baseRefName:\s*pull\.baseRefName \?\? ""/);
});

test("skip-claude-reviewとskip-merge-evidenceは人がマージする", () => {
  for (const label of ["skip-claude-review", "skip-merge-evidence"]) {
    const input = { ...ready, labels: ["automerge-ok", label] };
    assert.equal(judgeEligibility(input).ok, false, label);
    const plan = planAutoMerge(input);
    assert.equal(plan.action, "human", label);
    assert.equal(plan.summary.includes(label), true, label);
  }
});

test("size-exceptionは行数にかかわらず人がマージする", () => {
  const small = planAutoMerge({
    ...ready,
    labels: ["automerge-ok", "size-exception"],
    lines: 400,
  });
  assert.equal(small.action, "human");
  assert.match(small.summary, /ラベルsize-exception/);

  const largeInput = {
    ...ready,
    labels: ["automerge-ok", "size-exception"],
    lines: 401,
  };
  const large = planAutoMerge(largeInput);
  assert.equal(judgeEligibility(largeInput).ok, false);
  assert.equal(large.action, "human");
  assert.match(large.summary, /ラベルsize-exception/);
  assert.match(large.summary, /400行を超える/);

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
    judgeEligibility({ ...ready, labels: ["automerge-ok", "no-auto-merge"] }).ok,
    false,
  );
  assert.equal(
    judgeEligibility({ ...ready, labels: ["automerge-ok", "size-exception"] })
      .ok,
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

test("安全を守る試験と、tests/ci は人がマージする", () => {
  const guarded = [
    ".claude/tests/auto-merge-eligibility.test.mjs",
    ".claude/tests/request-auto-merge.test.mjs",
    ".claude/tests/check-claude-review-exemption.test.mjs",
    ".claude/tests/verify-claude-review-receipt.test.mjs",
    ".claude/tests/guard-dangerous.test.mjs",
    ".claude/tests/validate-agent-config.test.mjs",
    ".claude/tests/mergeability-precheck.test.mjs",
    ".claude/tests/claude-not-run.test.mjs",
    ".claude/tests/claude-review-completion.test.mjs",
    ".claude/tests/check-merge-evidence.test.mjs",
    ".claude/tests/check-diff-size.test.mjs",
    ".claude/tests/check-secrets.test.mjs",
    ".claude/tests/repair-stop.test.mjs",
    ".claude/tests/run-quality-gates.test.mjs",
    ".claude/tests/review-new-dependencies.test.mjs",
    ".claude/tests/suggest-pr-watch.test.mjs",
    ".claude/tests/precompact-context.test.mjs",
    ".claude/tests/record-activity.test.mjs",
    ".claude/tests/record-subagent.test.mjs",
    ".claude/tests/delegation-status.test.mjs",
    "tests/ci/quality-scripts.test.ts",
  ];
  for (const path of guarded) assert.equal(isAllowedPath(path), false, path);
  assert.equal(isAllowedPath(".claude/tests/example.test.mjs"), true);
  assert.equal(isAllowedPath("tests/example.test.ts"), true);
});

test("ファイルの削除と、行を減らす試験は人がマージする", () => {
  const removed = planAutoMerge({
    ...ready,
    files: [
      {
        filename: "tests/example.test.ts",
        status: "removed",
        additions: 0,
        deletions: 4,
      },
    ],
  });
  assert.equal(removed.action, "human");
  assert.match(removed.summary, /ファイルを消している/);
  const shrinking = planAutoMerge({
    ...ready,
    files: [
      {
        filename: "tests/example.test.ts",
        status: "modified",
        additions: 1,
        deletions: 3,
      },
    ],
  });
  assert.equal(shrinking.action, "human");
  assert.match(shrinking.summary, /試験の削除行が追加行より多い/);
  const growing = planAutoMerge({
    ...ready,
    paths: ["tests/example.test.ts"],
    files: [
      {
        filename: "tests/example.test.ts",
        status: "modified",
        additions: 4,
        deletions: 1,
      },
    ],
  });
  assert.equal(growing.action, "merge");
});

test("ラベルautomerge-okがある試験だけのPRは自動マージできる", () => {
  for (const autoMergeRequireLabel of [undefined, "", "false", "FALSE"]) {
    const input = { ...ready, autoMergeRequireLabel };
    assert.equal(judgeEligibility(input).ok, true, String(autoMergeRequireLabel));
    assert.equal(planAutoMerge(input).action, "merge", String(autoMergeRequireLabel));
  }
});

test("ラベルautomerge-okが無い試験だけのPRは人がマージする", () => {
  for (const autoMergeRequireLabel of [undefined, "", "FALSE", "False", "true"]) {
    const input = { ...ready, labels: [], autoMergeRequireLabel };
    const plan = planAutoMerge(input);
    assert.equal(judgeEligibility(input).ok, false, String(autoMergeRequireLabel));
    assert.equal(plan.action, "human", String(autoMergeRequireLabel));
    assert.match(plan.summary, /ラベルautomerge-okが無い/, String(autoMergeRequireLabel));
  }
});

test("試験ではないPRはラベルautomerge-okがあっても人がマージする", () => {
  const input = {
    ...ready,
    labels: ["automerge-ok"],
    paths: ["src/app.ts"],
  };
  const plan = planAutoMerge(input);
  assert.equal(judgeEligibility(input).ok, false);
  assert.equal(plan.action, "human");
  assert.match(plan.summary, /対象外のファイルがある: src\/app\.ts/);
  assert.equal(plan.summary.includes("ラベルautomerge-okが無い"), false);
});

test("変数が小文字のfalseのときだけラベル無しでもマージできる", () => {
  const input = { ...ready, labels: [], autoMergeRequireLabel: "false" };
  assert.equal(judgeEligibility(input).ok, true);
  assert.equal(planAutoMerge(input).action, "merge");
  const blocked = planAutoMerge({ ...input, paths: ["src/app.ts"] });
  assert.equal(blocked.action, "human");
  assert.match(blocked.summary, /対象外のファイルがある/);
});

test("キルスイッチがオフならラベルがあっても人がマージする", () => {
  for (const autoMergeEnabled of ["", "TRUE", "False", undefined]) {
    const input = { ...ready, autoMergeEnabled };
    assert.equal(judgeEligibility(input).ok, false, String(autoMergeEnabled));
    assert.match(
      planAutoMerge(input).summary,
      /キルスイッチがオフ/,
      String(autoMergeEnabled),
    );
  }
});

test("判定のファイルは、マージ用のAPIを呼ばない", () => {
  const source = readFileSync(
    new URL("../../scripts/auto-merge-eligibility.mjs", import.meta.url),
    "utf8",
  );
  assert.equal(source.includes("pr merge"), false);
  assert.equal(source.includes("child_process"), false);
});

test("配置のworkflowだけがgateの内側でvoid deployを呼ぶ", () => {
  const names = readdirSync(".github/workflows");
  assert.equal(names.includes("deploy.yml"), true);
  for (const name of names) {
    const text = readFileSync(`.github/workflows/${name}`, "utf8");
    if (name !== "deploy.yml") {
      assert.equal(text.includes("void deploy"), false, name);
    }
  }
  const deploy = readFileSync(".github/workflows/deploy.yml", "utf8");
  assert.match(deploy, /workflow_run:/);
  assert.match(deploy, /DEPLOY_PRODUCTION/);
  assert.match(deploy, /needs: \[gate, credentials\]/);
  assert.match(deploy, /run: pnpm exec void deploy/);
});
