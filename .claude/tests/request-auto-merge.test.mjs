import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  AUTO_MERGED_COMMENT,
  AUTO_MERGE_FAILED_COMMENT,
  hasCommentWithText,
  isExpectedHeadConflict,
  resolvePrNumber,
  reviewGate,
  scanTargets,
  summarizePullFiles,
  summaryForCurrentBase,
  writeMergedOutput,
} from "../../scripts/request-auto-merge.mjs";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const OTHER = "abcdef0123456789abcdef0123456789abcdef01";

function done(sha = SHA) {
  return {
    user: { login: "github-actions[bot]" },
    body: `<!-- claude-review-done sha=${sha} base=${OTHER} source=actions result=success run=12345 -->`,
  };
}

function finished(result, reason) {
  return {
    user: { login: "github-actions[bot]" },
    body: `<!-- claude-review-finished sha=${SHA} source=actions result=${result} reason=${reason} run=12345 -->`,
  };
}

function codex(sha, status, security = null) {
  return {
    user: { login: "chatgpt-codex-connector[bot]" },
    body: `<!-- codex-review-state:v1 ${JSON.stringify({
      code_review: { commit_sha: sha, status },
      security_review: { status: security },
    })} -->`,
  };
}

function ready(overrides = {}) {
  return {
    sha: SHA,
    comments: [done(), codex(SHA, "completed")],
    checkRuns: [
      { name: "Quality", status: "completed", conclusion: "success" },
    ],
    statuses: [{ context: "Devin Review", state: "success" }],
    baseSha: OTHER,
    receiptOk: true,
    ...overrides,
  };
}

test("特権のauto-merge workflowは既定ブランチのコードだけを実行する", () => {
  const workflow = readFileSync(".github/workflows/auto-merge.yml", "utf8");
  assert.equal(/^  pull_request:/m.test(workflow), false);
  assert.match(workflow, /  contents: write/);
  assert.match(
    workflow,
    /ref: \$\{\{ github\.event\.repository\.default_branch \|\| 'main' \}\}/,
  );
  assert.equal(
    workflow.includes(
      "ref: ${{ github.event_name == 'workflow_run' && github.event.workflow_run.head_sha || github.sha }}",
    ),
    false,
  );
  assert.equal(workflow.includes('    - cron: "*/10 * * * *"'), true);
  assert.equal(workflow.includes("  group: auto-merge"), true);
  assert.equal(workflow.includes("  cancel-in-progress: false"), true);
  assert.equal(
    workflow.includes(
      "if: |\n      (github.event_name == 'schedule' && vars.AUTO_MERGE_ENABLED == 'true') ||\n      (github.event_name == 'workflow_run' && github.event.workflow_run.conclusion == 'success')",
    ),
    true,
  );
  assert.equal(
    workflow.includes(
      "PR_NUMBER: ${{ (github.event_name == 'workflow_run' && github.event.workflow_run.pull_requests[0].number) || '' }}",
    ),
    true,
  );
  assert.equal(
    workflow.includes(
      "HEAD_SHA: ${{ (github.event_name == 'workflow_run' && github.event.workflow_run.head_sha) || '' }}",
    ),
    true,
  );
  assert.equal(
    workflow.includes(
      "SCAN_OPEN_PRS: ${{ (github.event_name == 'schedule' && 'true') || '' }}",
    ),
    true,
  );
  assert.equal((workflow.match(/\bref:/g) ?? []).length, 1);

  const source = readFileSync("scripts/request-auto-merge.mjs", "utf8");
  assert.equal(source.includes('["diff"'), false);
  assert.equal(source.includes("pulls/${number}/files"), true);
  assert.equal(source.includes("headRefOid"), true);
  assert.equal(source.includes("sha=${sha}"), true);
});

test("定期再判定はopen PRの今のheadだけを既定ブランチから読み直す", () => {
  assert.deepEqual(
    scanTargets([
      { number: 20, head: { sha: OTHER } },
      { number: 3, head: { sha: SHA } },
      { number: 0, head: { sha: SHA } },
      { number: -1, head: { sha: SHA } },
      { number: "bad", head: { sha: SHA } },
      { number: 4, head: { sha: "not-a-sha" } },
      { number: 5 },
    ]),
    [
      { number: "3", sha: SHA },
      { number: "20", sha: OTHER },
    ],
  );
  assert.deepEqual(scanTargets(null), []);

  const source = readFileSync("scripts/request-auto-merge.mjs", "utf8");
  assert.equal(source.includes("pulls?state=open&per_page="), true);
  assert.equal(
    source.includes('(process.env.SCAN_OPEN_PRS ?? "") === "true"'),
    true,
  );
  assert.equal(source.includes("scanOpenPullRequests(repo, planAutoMerge)"), true);
  assert.equal(
    source.includes('(process.env.AUTO_MERGE_ENABLED ?? "") !== "true"'),
    true,
  );
  assert.equal(
    source.includes('console.log("人がマージする。キルスイッチがオフ")'),
    true,
  );
  const scanMode = source.indexOf(
    '(process.env.SCAN_OPEN_PRS ?? "") === "true"',
  );
  const switchOff = source.indexOf(
    '(process.env.AUTO_MERGE_ENABLED ?? "") !== "true"',
    scanMode,
  );
  const scanCall = source.indexOf(
    "scanOpenPullRequests(repo, planAutoMerge)",
    scanMode,
  );
  assert.notEqual(scanMode, -1);
  assert.notEqual(switchOff, -1);
  assert.notEqual(scanCall, -1);
  assert.equal(scanMode < switchOff, true);
  assert.equal(switchOff < scanCall, true);
  assert.equal(
    source.includes(
      "considerPullRequest(repo, target.number, target.sha, planAutoMerge)",
    ),
    true,
  );
  assert.equal(
    source.includes('quality: conclusion(repo, expectedHead, "Quality")'),
    true,
  );
  assert.equal(
    source.includes('evidence: conclusion(repo, expectedHead, "マージに必要な証拠")'),
    true,
  );

  const check = source.indexOf("pull.headRefOid !== expectedHead");
  const headReturn = source.indexOf("return;", check);
  const merge = source.indexOf("mergeAtHead(repo, number, expectedHead)", check);
  assert.notEqual(check, -1);
  assert.notEqual(headReturn, -1);
  assert.notEqual(merge, -1);
  assert.equal(check < headReturn, true);
  assert.equal(headReturn < merge, true);
});

test("マージ成功のあとだけmain検査の起動印を出す", () => {
  const directory = mkdtempSync(join(tmpdir(), "auto-merge-output-"));
  try {
    const output = join(directory, "github-output");
    writeMergedOutput(output);
    writeMergedOutput(output);
    assert.equal(readFileSync(output, "utf8"), "merged=true\nmerged=true\n");
    assert.doesNotThrow(() => writeMergedOutput(""));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }

  const source = readFileSync("scripts/request-auto-merge.mjs", "utf8");
  const merge = source.indexOf("mergeAtHead(repo, number, expectedHead)");
  const complete = source.indexOf("completeSuccessfulMerge(repo, number);", merge);
  const helper = source.indexOf("function completeSuccessfulMerge");
  const write = source.indexOf(
    "writeMergedOutput(process.env.GITHUB_OUTPUT)",
    helper,
  );
  assert.notEqual(merge, -1);
  assert.notEqual(complete, -1);
  assert.notEqual(helper, -1);
  assert.notEqual(write, -1);
  assert.equal(merge < complete, true);
  assert.equal(helper < write, true);

  const autoMerge = readFileSync(".github/workflows/auto-merge.yml", "utf8");
  assert.match(autoMerge, /id: merge/);
  assert.match(
    autoMerge,
    /if: always\(\) && steps\.merge\.outputs\.merged == 'true'/,
  );
  assert.equal(
    autoMerge.includes(
      'gh api "repos/${REPO}/dispatches" -X POST -f event_type=auto-merge-main',
    ),
    true,
  );
  assert.equal(autoMerge.includes("secrets."), false);
  assert.equal(
    (autoMerge.match(/GH_TOKEN: \$\{\{ github\.token \}\}/g) ?? []).length,
    2,
  );
  assert.match(autoMerge, /  actions: read/);
  assert.equal(autoMerge.includes("actions: write"), false);
  assert.equal(autoMerge.includes("issues: write"), false);

  const ci = readFileSync(".github/workflows/ci.yml", "utf8");
  assert.match(ci, /  repository_dispatch:\n    types: \[auto-merge-main\]/);
  const jobNames = [...ci.matchAll(/^    name: (.+)$/gm)].map(
    (match) => match[1],
  );
  assert.deepEqual(jobNames, [
    "コードの検査（書式・型・単体テスト・DB・ビルド）",
    "画面の操作テスト",
    "Quality",
    "比べる元のmainの画面を撮る",
    "変わった画面をまとめる",
    "失敗の内容をPRに書く（失敗したときだけ）",
  ]);
});

test("成功のコメントは失敗の文と混ざらず同じ文を増やさない", () => {
  assert.equal(AUTO_MERGED_COMMENT, "このPRは自動マージした。");
  assert.notEqual(AUTO_MERGED_COMMENT, AUTO_MERGE_FAILED_COMMENT);
  assert.equal(AUTO_MERGE_FAILED_COMMENT.includes(AUTO_MERGED_COMMENT), false);
  assert.equal(AUTO_MERGED_COMMENT.includes("自動マージはしなかった"), false);
  assert.equal(
    hasCommentWithText([{ body: AUTO_MERGED_COMMENT }], AUTO_MERGED_COMMENT),
    true,
  );
  assert.equal(
    hasCommentWithText(
      [{ body: `前の文\n${AUTO_MERGED_COMMENT}` }],
      AUTO_MERGED_COMMENT,
    ),
    true,
  );
  assert.equal(
    hasCommentWithText(
      [{ body: AUTO_MERGE_FAILED_COMMENT }],
      AUTO_MERGED_COMMENT,
    ),
    false,
  );
  assert.equal(hasCommentWithText([], AUTO_MERGED_COMMENT), false);

  const source = readFileSync("scripts/request-auto-merge.mjs", "utf8");
  const helperStart = source.indexOf("function completeSuccessfulMerge");
  const helperEnd = source.indexOf(
    "\nasync function considerPullRequest",
    helperStart,
  );
  assert.notEqual(helperStart, -1);
  assert.notEqual(helperEnd, -1);
  const helper = source.slice(helperStart, helperEnd);
  assert.equal(helper.includes("AUTO_MERGE_FAILED_COMMENT"), false);
  assert.equal(
    helper.includes(
      "commentOnce(repo, number, AUTO_MERGED_COMMENT, AUTO_MERGED_COMMENT);",
    ),
    true,
  );
  assert.equal(helper.includes("addAutoMergedLabel(repo, number);"), true);
  assert.equal(source.includes('`body=${body}`'), true);
  assert.equal(
    source.includes("repos/${repo}/issues/${number}/labels"),
    true,
  );
  assert.equal(source.includes('"labels[]=auto-merged"'), true);

  const merge = source.indexOf("mergeAtHead(repo, number, expectedHead)");
  const failureComment = source.indexOf("AUTO_MERGE_FAILED_COMMENT", merge);
  const failureReturn = source.indexOf("return;", failureComment);
  const success = source.indexOf(
    "completeSuccessfulMerge(repo, number);",
    merge,
  );
  assert.notEqual(failureComment, -1);
  assert.notEqual(failureReturn, -1);
  assert.notEqual(success, -1);
  assert.equal(failureComment < failureReturn, true);
  assert.equal(failureReturn < success, true);
});

test("マージ直前にbaseがmainでなければ人がマージする", () => {
  assert.equal(
    summaryForCurrentBase("自動マージする", "main"),
    "自動マージする",
  );
  for (const baseRefName of ["dev", "", undefined]) {
    assert.equal(
      summaryForCurrentBase("自動マージする", baseRefName),
      "人がマージする。baseがmainではない",
    );
  }
  assert.equal(
    summaryForCurrentBase("人がマージする。checks", "dev"),
    "人がマージする。checks",
  );

  const source = readFileSync("scripts/request-auto-merge.mjs", "utf8");
  const check = source.indexOf("summary = summaryForCurrentBase(summary");
  const merge = source.indexOf("mergeAtHead(repo, number, expectedHead)");
  assert.notEqual(check, -1);
  assert.notEqual(merge, -1);
  assert.equal(check < merge, true);
});

test("PRファイルAPIの差分で、renameの新旧パスと行数を作る", () => {
  const result = summarizePullFiles([
    {
      filename: "docs/guide.md",
      status: "modified",
      additions: 3,
      deletions: 2,
    },
    {
      filename: "tests/new.test.ts",
      status: "renamed",
      previous_filename: "tests/old.test.ts",
      additions: 1,
      deletions: 1,
    },
    {
      filename: "pnpm-lock.yaml",
      status: "modified",
      additions: 100,
      deletions: 100,
    },
    {
      filename: "db/migrations/meta/0001_snapshot.json",
      status: "modified",
      additions: 50,
      deletions: 0,
    },
  ]);

  assert.deepEqual(result.paths, [
    "docs/guide.md",
    "tests/new.test.ts",
    "tests/old.test.ts",
    "pnpm-lock.yaml",
    "db/migrations/meta/0001_snapshot.json",
  ]);
  assert.equal(result.lines, 7);
});

test("sha不一致の409だけをhead変更とみなす", () => {
  assert.equal(
    isExpectedHeadConflict({
      stderr:
        "gh: Head branch was modified. Review and try the merge again. (HTTP 409)",
      message: "Command failed",
    }),
    true,
  );
  assert.equal(
    isExpectedHeadConflict({
      stderr: "gh: Pull Request is not mergeable (HTTP 405)",
      message: "Command failed",
    }),
    false,
  );
});

test("Claudeの成功印が無いheadは、自動マージしない", () => {
  for (const comments of [
    [],
    [finished("failure", "step-failed")],
    [finished("failure", "claude-not-run")],
    [finished("skipped", "workflow-harness-only")],
    [done(OTHER)],
    [{ user: { login: "oze-xxbumpxx" }, body: done().body }],
  ]) {
    const gate = reviewGate(
      ready({ comments: [comments, codex(SHA, "completed")].flat() }),
    );
    assert.equal(gate.ok, false);
    assert.equal(gate.reason, "Claudeの成功印が、このheadと今のbaseに無い");
  }
});

test("古いbaseの成功印と、証明の無い成功印は拒否する", () => {
  const oldBase = reviewGate(ready({ baseSha: SHA }));
  const noReceipt = reviewGate(ready({ receiptOk: false }));
  assert.equal(oldBase.ok, false);
  assert.equal(oldBase.reason, "Claudeの成功印が、このheadと今のbaseに無い");
  assert.equal(noReceipt.ok, false);
  assert.equal(noReceipt.reason, "Claudeの完了証明が、今のbaseと一致しない");
});

test("実行中のcheckかstatusがあると、自動マージしない", () => {
  const queued = reviewGate(
    ready({ checkRuns: [{ name: "Quality", status: "queued" }] }),
  );
  const pending = reviewGate(
    ready({ statuses: [{ context: "Devin Review", state: "pending" }] }),
  );
  assert.equal(queued.ok, false);
  assert.equal(queued.reason, "検査かレビューがまだ実行中");
  assert.equal(pending.ok, false);
  assert.equal(pending.reason, "検査かレビューがまだ実行中");
});

test("Devin ReviewかCodexが終わっていなければ、自動マージしない", () => {
  const noDevin = reviewGate(ready({ statuses: [] }));
  const codexRunning = reviewGate(
    ready({ comments: [done(), codex(SHA, "running")] }),
  );
  const codexOther = reviewGate(
    ready({ comments: [done(), codex(OTHER, "completed")] }),
  );
  const codexMissing = reviewGate(ready({ comments: [done()] }));
  const securityRunning = reviewGate(
    ready({ comments: [done(), codex(SHA, "completed", "running")] }),
  );
  for (const gate of [
    noDevin,
    codexRunning,
    codexOther,
    codexMissing,
    securityRunning,
  ]) {
    assert.equal(gate.ok, false);
  }
  assert.equal(noDevin.reason, "Devin Reviewが、このheadで終わっていない");
  assert.equal(codexRunning.reason, "Codexが、このheadで終わっていない");
});

test("成功印と、終わった検査と、DevinとCodexがそろえば、レビュー待ちでは止めない", () => {
  assert.deepEqual(reviewGate(ready()), { ok: true, reason: "" });
  const failedDevin = reviewGate(
    ready({ statuses: [{ context: "Devin Review", state: "failure" }] }),
  );
  assert.equal(failedDevin.ok, true);
});

test("依頼側はAUTO_MERGE_REQUIRE_LABELを判定へ渡す", () => {
  const source = readFileSync("scripts/request-auto-merge.mjs", "utf8");
  assert.match(
    source,
    /autoMergeRequireLabel:\s*process\.env\.AUTO_MERGE_REQUIRE_LABEL \?\? ""/,
  );
  const workflow = readFileSync(".github/workflows/auto-merge.yml", "utf8");
  assert.match(
    workflow,
    /AUTO_MERGE_REQUIRE_LABEL: \$\{\{ vars\.AUTO_MERGE_REQUIRE_LABEL \}\}/,
  );
});

test("PR番号はcommitに1件だけあるときだけ使う", () => {
  assert.equal(resolvePrNumber("123", [{ number: 123 }]), "123");
  assert.equal(resolvePrNumber("", [{ number: 123 }]), "123");
  assert.equal(resolvePrNumber("123", [{ number: 123 }, { number: 124 }]), "");
  assert.equal(resolvePrNumber("123", [{ number: 124 }]), "");
  assert.equal(resolvePrNumber("123", []), "");
});
