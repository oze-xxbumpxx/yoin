import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  AUTO_MERGE_CLAUDE_TESTS,
  isAllowedPath,
  judgeEligibility,
  planAutoMerge,
} from "../../scripts/auto-merge-eligibility.mjs";
import {
  PR_LABELS,
  collectLabelMentions,
  formatLabelDrift,
  labelDrift,
} from "../../scripts/pr-labels.mjs";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../..");
const LABEL_EFFECTS = new Set(["block", "require", "stamp", "none"]);

const ready = {
  author: "devin-ai-integration[bot]",
  actor: "github-actions[bot]",
  headRepo: "oze-xxbumpxx/yoin",
  baseRefName: "main",
  draft: false,
  labels: ["automerge-ok"],
  paths: ["tests/example.test.ts"],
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

const guardedClaudeTests = [
  ".claude/tests/auto-merge-eligibility.test.mjs",
  ".claude/tests/request-auto-merge.test.mjs",
  ".claude/tests/check-claude-review-exemption.test.mjs",
  ".claude/tests/check-claude-review-exemption-cli.test.mjs",
  ".claude/tests/verify-claude-review-receipt.test.mjs",
  ".claude/tests/verify-claude-review-exemption.test.mjs",
  ".claude/tests/guard-dangerous.test.mjs",
  ".claude/tests/validate-agent-config.test.mjs",
  ".claude/tests/mergeability-precheck.test.mjs",
  ".claude/tests/mergeability-precheck-verify.test.mjs",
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
];

test("安全を守る試験と、tests/ci は人がマージする", () => {
  for (const path of guardedClaudeTests) {
    assert.equal(isAllowedPath(path), false, path);
  }
  assert.equal(isAllowedPath("tests/ci/quality-scripts.test.ts"), false);
  assert.equal(isAllowedPath(".claude/tests/example.test.mjs"), false);
  assert.equal(isAllowedPath("tests/example.test.ts"), true);
});

test(".claude/testsは許可リストのファイルだけを自動マージする", () => {
  assert.deepEqual(
    [...AUTO_MERGE_CLAUDE_TESTS].sort(),
    ["estimate-session-time.test.mjs", "report-dynamic-gaps.test.mjs"].sort(),
  );
  const cases = [
    {
      path: ".claude/tests/new-safety-thing.test.mjs",
      allowed: false,
      reason: "unlisted-claude-test",
    },
    ...AUTO_MERGE_CLAUDE_TESTS.map((name) => ({
      path: `.claude/tests/${name}`,
      allowed: true,
    })),
    ...guardedClaudeTests.map((path) => ({
      path,
      allowed: false,
      reason: "unlisted-claude-test",
    })),
  ];
  for (const item of cases) {
    const input = { ...ready, paths: [item.path] };
    const result = judgeEligibility(input);
    const plan = planAutoMerge(input);
    assert.equal(isAllowedPath(item.path), item.allowed, item.path);
    assert.equal(result.ok, item.allowed, item.path);
    assert.equal(plan.action, item.allowed ? "merge" : "human", item.path);
    if (!item.reason) continue;
    assert.deepEqual(result.reasons, [item.reason], item.path);
    assert.match(plan.summary, /人がマージする/, item.path);
    assert.match(
      plan.summary,
      /\.claude\/testsの試験が許可リストに無い/,
      item.path,
    );
    assert.equal(plan.summary.includes(item.path), true, item.path);
    assert.equal(plan.summary.includes(item.reason), false, item.path);
  }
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

test("登録したラベルは、台帳の効き方どおりに判定する", () => {
  const names = PR_LABELS.map((label) => label.name);
  assert.equal(new Set(names).size, names.length);
  for (const label of PR_LABELS) {
    assert.match(label.name, /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, label.name);
    assert.equal(LABEL_EFFECTS.has(label.autoMerge), true, label.name);
    if (label.autoMerge === "block") {
      const input = { ...ready, labels: ["automerge-ok", label.name] };
      const result = judgeEligibility(input);
      const plan = planAutoMerge(input);
      assert.equal(result.ok, false, label.name);
      assert.equal(result.reasons.includes(label.name), true, label.name);
      assert.equal(plan.action, "human", label.name);
      assert.equal(plan.summary.includes(`ラベル${label.name}`), true, label.name);
    } else if (label.autoMerge === "require") {
      const present = { ...ready, labels: [label.name] };
      assert.equal(judgeEligibility(present).ok, true, label.name);
      assert.equal(planAutoMerge(present).action, "merge", label.name);
      const missing = { ...ready, labels: [] };
      const missed = judgeEligibility(missing);
      assert.equal(missed.ok, false, label.name);
      assert.equal(missed.reasons.includes(`missing-${label.name}`), true, label.name);
      assert.equal(
        planAutoMerge(missing).summary.includes(`ラベル${label.name}が無い`),
        true,
        label.name,
      );
      const waived = judgeEligibility({
        ...missing,
        autoMergeRequireLabel: "false",
      });
      assert.equal(waived.reasons.includes(`missing-${label.name}`), false, label.name);
      assert.equal(waived.ok, true, label.name);
    } else {
      const input = { ...ready, labels: ["automerge-ok", label.name] };
      const result = judgeEligibility(input);
      assert.equal(result.ok, true, label.name);
      assert.equal(result.reasons.includes(label.name), false, label.name);
      assert.equal(planAutoMerge(input).action, "merge", label.name);
    }
  }
});

test("ラベル台帳と、文書・workflow・スクリプトの名前が一致する", () => {
  const drift = labelDrift(repoRoot);
  assert.deepEqual(drift, { unregistered: [], unused: [] }, formatLabelDrift(drift));
});

test("台帳に無いラベルと、台帳だけのラベルは、直し方つきで落ちる", () => {
  const dir = mkdtempSync(join(tmpdir(), "pr-labels-"));
  const fromDoc = ["skip", "from-doc"].join("-");
  const fromWorkflow = ["skip", "from-workflow"].join("-");
  const fromCode = ["skip", "from-code"].join("-");
  try {
    mkdirSync(join(dir, "docs"), { recursive: true });
    mkdirSync(join(dir, ".github/workflows"), { recursive: true });
    mkdirSync(join(dir, "scripts"), { recursive: true });
    writeFileSync(join(dir, "docs/note.md"), `ラベル\`${fromDoc}\`\n`);
    const notALabel = ["workflow", "dispatch"].join("-");
    writeFileSync(
      join(dir, ".github/workflows/demo.yml"),
      [
        `if: contains(github.event.pull_request.labels.*.name, '${fromWorkflow}') || contains(github.event.pull_request.labels.*.name, 'skip-claude-review')`,
        `# PRの対象外: ${notALabel}で起動した実行`,
        "",
      ].join("\n"),
    );
    writeFileSync(
      join(dir, "scripts/sample.mjs"),
      `export function f(labels) {\n  return labels.includes("${fromCode}");\n}\n`,
    );
    const drift = labelDrift(dir);
    const found = new Set(drift.unregistered.map((item) => item.name));
    assert.equal(found.has(fromDoc), true, formatLabelDrift(drift));
    assert.equal(found.has(fromWorkflow), true, formatLabelDrift(drift));
    assert.equal(found.has(fromCode), true, formatLabelDrift(drift));
    assert.equal(found.has(notALabel), false, formatLabelDrift(drift));
    const workflowNames = collectLabelMentions(dir)
      .filter((item) => item.file.endsWith("demo.yml"))
      .map((item) => item.name);
    assert.equal(workflowNames.includes(fromWorkflow), true);
    assert.equal(workflowNames.includes("skip-claude-review"), true);
    assert.equal(drift.unused.includes("no-auto-merge"), true);
    const text = formatLabelDrift(drift);
    assert.match(text, /直し方/);
    assert.match(text, /PR_LABELS/);
    assert.match(text, /autoMerge/);
    assert.match(text, /blockは付いていたら自動マージを止める/);
    assert.equal(text.includes(fromDoc), true);
    assert.equal(text.includes("no-auto-merge"), true);
    assert.match(text, /PR_LABELSからその行を消す/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
