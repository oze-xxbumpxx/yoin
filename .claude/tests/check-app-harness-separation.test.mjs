import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  classifyPath,
  classifySeparation,
  FILE_LIST_LIMIT,
  STATUS_CONTEXT,
  workflowRunProblem,
  workflowRunTarget,
  CI_WORKFLOW_PATH,
} from "../scripts/check-app-harness-separation.mjs";

test("アプリの変更と検査の変更が混ざると失敗する", () => {
  const result = classifySeparation([
    "apps/web/src/App.tsx",
    "REVIEW.md",
  ]);
  assert.equal(result.kind, "mixed");
  assert.equal(result.ok, false);
  assert.deepEqual(result.app, ["apps/web/src/App.tsx"]);
  assert.deepEqual(result.inspection, ["REVIEW.md"]);
});

test("検査・ハーネス・CIだけの変更は通る", () => {
  const result = classifySeparation([
    ".github/workflows/ci.yml",
    ".claude/scripts/check-app-harness-separation.mjs",
    ".agents/skills/devin-workflow/SKILL.md",
    "REVIEW.md",
    "AGENTS.md",
    "CLAUDE.md",
    "scripts/check-secrets.mjs",
    "docs/tests/first-slice.md",
    "docs/agents/review.md",
  ]);
  assert.equal(result.kind, "inspection-only");
  assert.equal(result.ok, true);
});

test("アプリだけの変更は通る", () => {
  const result = classifySeparation([
    "apps/web/src/App.tsx",
    "routes/api/me/index.ts",
    "tests/contexts/group/group-management-api.test.ts",
    "src/contexts/group/group-management.ts",
  ]);
  assert.equal(result.kind, "app-only");
  assert.equal(result.ok, true);
});

test("文書だけの変更と、検査に文書が混ざる変更は通る", () => {
  assert.equal(classifySeparation(["docs/prfaq.md", "README.md"]).kind, "neutral-only");
  assert.equal(classifySeparation(["docs/prfaq.md", "README.md"]).ok, true);
  const harnessDocs = classifySeparation([
    ".claude/skills/review-devin-pr/SKILL.md",
    "docs/agents/review.md",
    "logs/2026-12-02.md",
  ]);
  assert.equal(harnessDocs.kind, "inspection-only");
  assert.equal(harnessDocs.ok, true);
});

test("アプリに文書が混ざっても、検査が無ければ通る", () => {
  const result = classifySeparation([
    "apps/web/src/App.tsx",
    "docs/designs/first-slice.md",
  ]);
  assert.equal(result.kind, "app-only");
  assert.equal(result.ok, true);
});

test("renameの旧パスも分類に入れる", () => {
  const result = classifySeparation([
    "apps/web/src/New.tsx",
    ".github/workflows/old.yml",
  ]);
  assert.equal(result.kind, "mixed");
  assert.equal(result.ok, false);
});

test("製品が読むscriptsはアプリ側、秘密の検査は検査側", () => {
  assert.equal(classifyPath("scripts/local-void.ts"), "app");
  assert.equal(classifyPath("scripts/check-secrets.mjs"), "inspection");
  assert.equal(classifyPath("scripts/check-merge-evidence.mjs"), "inspection");
  const mixed = classifySeparation([
    "apps/web/src/App.tsx",
    "scripts/check-secrets.mjs",
  ]);
  assert.equal(mixed.kind, "mixed");
  const appSupport = classifySeparation([
    "tests/integration/d1.test.ts",
    "scripts/local-void.ts",
  ]);
  assert.equal(appSupport.kind, "app-only");
  assert.equal(appSupport.ok, true);
});

test("試験の観点とtests/ciは検査側", () => {
  assert.equal(classifyPath("docs/tests/first-slice.md"), "inspection");
  assert.equal(classifyPath("tests/ci/production-boundary.test.ts"), "inspection");
  assert.equal(classifyPath("tests/e2e/first-slice.spec.ts"), "app");
  assert.equal(
    classifySeparation(["apps/web/src/App.tsx", "docs/tests/first-slice.md"]).ok,
    false,
  );
});

test("未知のパスはアプリ側として、検査との混在を止める", () => {
  assert.equal(classifyPath("new-product/index.ts"), "app");
  assert.equal(
    classifySeparation([".github/workflows/ci.yml", "new-product/index.ts"]).kind,
    "mixed",
  );
});

test("ファイル一覧が上限に達したら失敗する", () => {
  const paths = Array.from({ length: FILE_LIST_LIMIT }, (_, index) => `docs/n${index}.md`);
  const result = classifySeparation(paths);
  assert.equal(result.kind, "file-list-truncated");
  assert.equal(result.ok, false);
});

test("workflowは既定ブランチの判定だけを実行し、PRのコードは動かさない", () => {
  const workflow = readFileSync(
    new URL("../../.github/workflows/app-harness-separation.yml", import.meta.url),
    "utf8",
  );
  assert.match(workflow, /workflow_run:/);
  assert.equal(workflow.includes("pull_request_target:"), false);
  assert.equal(workflow.includes("\npull_request:"), false);
  assert.match(workflow, /workflows: \["CI"\]/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /pr_number:/);
  assert.match(workflow, /head_sha:/);
  assert.match(workflow, /github\.ref_name == github\.event\.repository\.default_branch/);
  assert.match(workflow, /BASE_SHA: \$\{\{ github\.sha \}\}/);
  assert.match(
    workflow,
    /contents\/\.claude\/scripts\/check-app-harness-separation\.mjs\?ref=\$\{BASE_SHA\}/,
  );
  assert.equal(/^\s+uses:/m.test(workflow), false);
  assert.equal(workflow.includes("actions/checkout"), false);
  assert.match(workflow, /statuses: write/);
  assert.equal(STATUS_CONTEXT, "アプリと検査の分離");
});

test("workflow_runのpayloadから対象PRとheadを取り出す", () => {
  const head = "0123456789abcdef0123456789abcdef01234567";
  const event = {
    workflow_run: {
      event: "pull_request",
      path: CI_WORKFLOW_PATH,
      pull_requests: [{ number: 374, head: { sha: head } }],
    },
  };
  assert.deepEqual(workflowRunTarget(event), { number: "374", headSha: head });
  for (const override of [
    { event: "push" },
    { path: ".github/workflows/other.yml" },
    { pull_requests: [] },
    {
      pull_requests: [
        { number: 374, head: { sha: head } },
        { number: 375, head: { sha: head } },
      ],
    },
    { pull_requests: [{ number: 374, head: { sha: "bad" } }] },
  ]) {
    assert.equal(
      workflowRunTarget({ workflow_run: { ...event.workflow_run, ...override } }),
      null,
      JSON.stringify(override),
    );
  }
});

test("workflow_run payloadの失敗理由を秘密を含まない固定文言で分ける", () => {
  const head = "0123456789abcdef0123456789abcdef01234567";
  const base = {
    event: "pull_request",
    path: CI_WORKFLOW_PATH,
    pull_requests: [{ number: 374, head: { sha: head } }],
  };
  assert.match(workflowRunProblem({ workflow_run: { ...base, pull_requests: [] } }), /PRがありません/);
  assert.equal(workflowRunProblem({ workflow_run: base }), null);
});
