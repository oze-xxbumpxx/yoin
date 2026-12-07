import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  actionJobId, actionLogArgs, CHECK_WORKFLOWS, checkRunBaseMismatch, checkRunMatchesPull, checkState, commentBody,
  currentSnapshotMatches, evaluateSnapshot, machineLine, receiptLine, REQUIRED_CHECKS, skipReason,
} from "../scripts/mergeability-precheck.mjs";

const HEAD = "0123456789abcdef0123456789abcdef01234567";
const BASE = "abcdef0123456789abcdef0123456789abcdef01";
const SCRIPT = "f".repeat(40);
const PROOF = { prNumber: "123", runId: "999", scriptSha: SCRIPT };
const openPull = { state: "open", draft: false, merged_at: null, title: "feat: test", body: "", labels: [] };
const passingChecks = { Quality: "success", マージに必要な証拠: "success" };

test("通るPRはpassになり、Botが読む短い行とrunログのreceiptを出す", () => {
  const result = evaluateSnapshot({
    pull: openPull,
    checks: passingChecks,
    claude: { ok: true, kind: "actions", reason: "ok" },
    unresolvedThreads: 0,
    headMatch: true,
  });
  assert.equal(result.result, "pass");
  const line = machineLine(result, HEAD, BASE, PROOF);
  assert.match(line, new RegExp(`^<!-- mergeability-precheck sha=${HEAD} result=pass source=actions `));
  assert.match(line, /pr=123 run=999 script_sha=f{40} workflow=\.github\/workflows\/mergeability-precheck\.yml/);
  assert.match(line, /checks=pass claude=actions threads=0 head=match -->$/);
  assert.equal(
    receiptLine(result, HEAD, BASE, PROOF),
    `mergeability-precheck-receipt sha=${HEAD} pr=123 base=${BASE} run=999 script_sha=${SCRIPT} result=pass`,
  );
  assert.match(commentBody(result, HEAD, BASE, PROOF), /最終判定だけ/);
});

test("落ちるPRはfailになり、機械的な不足を列挙する", () => {
  const result = evaluateSnapshot({
    pull: openPull,
    checks: { Quality: "failure", マージに必要な証拠: "pending" },
    claude: { ok: false, kind: "none", reason: "claude-receipt-missing" },
    unresolvedThreads: 2,
    headMatch: false,
  });
  assert.equal(result.result, "fail");
  assert.deepEqual(result.failures, [
    "Quality=failure",
    "マージに必要な証拠=pending",
    "claude=claude-receipt-missing",
    "unresolved_threads=2",
    "head=mismatch",
  ]);
  assert.match(machineLine(result, HEAD, BASE, PROOF), /threads=2 head=mismatch/);
  const staleBase = evaluateSnapshot({ pull: openPull, checks: { Quality: "base-mismatch", マージに必要な証拠: "success" }, claude: { ok: true, kind: "actions" }, unresolvedThreads: 0, headMatch: true });
  assert.match(machineLine(staleBase, HEAD, BASE, PROOF), /base_state=mismatch/);
  assert.match(commentBody(staleBase, HEAD, BASE, PROOF), /base更新後はpush\/reopenが必要/);
});

test("merged closed draftとマージしない試行PRはskip", () => {
  assert.equal(skipReason({ ...openPull, merged_at: "2026-12-07" }), "merged");
  assert.equal(skipReason({ ...openPull, state: "closed" }), "closed");
  assert.equal(skipReason({ ...openPull, draft: true }), "draft");
  assert.equal(skipReason({ ...openPull, title: "[検証]非マージ試行" }), "non-merge-trial");
  assert.equal(skipReason({ ...openPull, labels: [{ name: "do-not-merge" }] }), "non-merge-trial");
  assert.equal(skipReason({ ...openPull, title: "test(ci): 自己修復の試験", body: "これは試験なのでマージしない" }), "non-merge-trial");
  assert.equal(skipReason({ ...openPull, body: "このPRはマージしない" }), null);
});

test("必須checkは同名の新しい結果だけを見て、無ければmissing、途中はpending", () => {
  assert.deepEqual(REQUIRED_CHECKS, ["Quality", "マージに必要な証拠"]);
  const run = (name, conclusion, id) => ({ name, conclusion, id });
  assert.equal(checkState([run("Quality", "failure", 1), run("Quality", "success", 2)], "Quality"), "success");
  assert.equal(checkState([run("Quality", "success", 1), run("Quality", "failure", 2)], "Quality"), "failure");
  assert.equal(checkState([run("Quality", null, 3)], "Quality"), "pending");
  assert.equal(checkState([], "Quality"), "missing");
  assert.equal(checkState([run("Quality", "skipped", 4)], "Quality"), "failure");
});

test("必須checkは対象PRと現在baseのrun logだけに結び付く", () => {
  const workflowRun = { event: "pull_request", path: CHECK_WORKFLOWS.Quality, head_sha: HEAD };
  const logText = `yoin-check-provenance pr=123 head=${HEAD} base=${BASE} merge=${"d".repeat(40)}`;
  const input = (overrides = {}) => ({ name: "Quality", number: 123, headSha: HEAD, baseSha: BASE, workflowRun, logText, ...overrides });
  const match = (overrides = {}) => checkRunMatchesPull(input(overrides));
  assert.equal(match(), true);
  assert.equal(match({ number: 124 }), false);
  assert.equal(match({ baseSha: "f".repeat(40) }), false);
  assert.equal(match({ workflowRun: { ...workflowRun, path: CHECK_WORKFLOWS.マージに必要な証拠 } }), false);
  assert.equal(match({ logText: "" }), false);
  assert.equal(checkRunBaseMismatch(input({ baseSha: "f".repeat(40) })), true);
  assert.equal(checkRunBaseMismatch(input()), false);
});

test("必須checkのjob idからjobログ用のcommandを作る", () => {
  assert.equal(actionJobId({ html_url: "https://github.com/oze-xxbumpxx/yoin/actions/runs/99/job/12345" }), "12345");
  assert.equal(actionJobId({ html_url: "https://github.com/oze-xxbumpxx/yoin/runs/99" }), "");
  assert.deepEqual(actionLogArgs({ repo: "oze-xxbumpxx/yoin", runId: 99, jobId: "12345" }), ["run", "view", "--job", "12345", "--repo", "oze-xxbumpxx/yoin", "--log"]);
  assert.deepEqual(actionLogArgs({ repo: "oze-xxbumpxx/yoin", runId: 99 }), ["run", "view", "99", "--repo", "oze-xxbumpxx/yoin", "--log"]);
});

test("書き込み直前のsnapshotはopenな同じhead base refだけを現在と見る", () => {
  const pull = { ...openPull, head: { sha: HEAD }, base: { ref: "main" } };
  const base = { commit: { sha: BASE } };
  const input = { pull, base, headSha: HEAD, baseSha: BASE, baseRef: "main" };
  assert.equal(currentSnapshotMatches(input), true);
  assert.equal(currentSnapshotMatches({ ...input, pull: { ...pull, state: "closed" } }), false);
  assert.equal(currentSnapshotMatches({ ...input, pull: { ...pull, head: { sha: "0".repeat(40) } } }), false);
  assert.equal(currentSnapshotMatches({ ...input, pull: { ...pull, base: { ref: "release" } } }), false);
  assert.equal(currentSnapshotMatches({ ...input, base: { commit: { sha: "0".repeat(40) } } }), false);
});

test("workflowは同一commitの信頼したscriptだけを実行し、PRコメントだけ書ける", () => {
  const workflow = readFileSync(new URL("../../.github/workflows/mergeability-precheck.yml", import.meta.url), "utf8");
  const ci = readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8"), evidence = readFileSync(new URL("../../.github/workflows/merge-evidence.yml", import.meta.url), "utf8");
  assert.equal(workflow.includes("pull_request_target:"), false);
  assert.match(workflow, /workflow_run:/);
  assert.match(workflow, /schedule:/);
  assert.match(workflow, /group: mergeability-precheck\n/);
  assert.match(workflow, /SCRIPT_SHA: \$\{\{ github\.sha \}\}/);
  assert.match(workflow, /GITHUB_REF_NAME\}" != "\$\{BASE_REF\}/);
  assert.match(workflow, /contents\/\.claude\/scripts\/\$\{script\}\?ref=\$\{script_sha\}/);
  assert.match(workflow, /\$work\/\.claude\/scripts\/mergeability-precheck\.mjs/);
  assert.equal(workflow.includes("actions/checkout"), false);
  assert.equal(workflow.includes("pull_request_review:"), false);
  assert.equal(workflow.includes("contents: write"), false);
  assert.match(workflow, /pull-requests: write/);
  assert.match(workflow, /verify-claude-review-exemption\.mjs/);
  assert.match(workflow, /actions: read/);
  assert.match(ci, /yoin-check-provenance/);
  assert.match(evidence, /yoin-check-provenance/);
});
