import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  checkState,
  commentBody,
  evaluateSnapshot,
  machineLine,
  REQUIRED_CHECKS,
  runIdFromCheck,
  skipReason,
} from "../scripts/mergeability-precheck.mjs";

const HEAD = "0123456789abcdef0123456789abcdef01234567";
const BASE = "abcdef0123456789abcdef0123456789abcdef01";
const openPull = {
  state: "open",
  draft: false,
  merged_at: null,
  title: "feat: test",
  body: "",
  labels: [],
};
const passingChecks = { Quality: "success", マージに必要な証拠: "success" };

test("通るPRはpassになり、Botが読む短い行を出す", () => {
  const result = evaluateSnapshot({
    pull: openPull,
    checks: passingChecks,
    claude: { ok: true, kind: "actions", reason: "ok" },
    unresolvedThreads: 0,
    headMatch: true,
  });
  assert.equal(result.result, "pass");
  assert.equal(
    machineLine(result, HEAD, BASE),
    `<!-- mergeability-precheck sha=${HEAD} result=pass source=actions base=abcdef0123456789abcdef0123456789abcdef01 checks=pass claude=actions threads=0 head=match -->`,
  );
  assert.match(commentBody(result, HEAD), /最終判定だけ/);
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
  assert.match(machineLine(result, HEAD, BASE), /result=fail/);
  assert.match(machineLine(result, HEAD, BASE), /threads=2 head=mismatch/);
});

test("merged closed draftとマージしない試行PRはskip", () => {
  assert.equal(skipReason({ ...openPull, merged_at: "2026-12-07" }), "merged");
  assert.equal(skipReason({ ...openPull, state: "closed" }), "closed");
  assert.equal(skipReason({ ...openPull, draft: true }), "draft");
  assert.equal(skipReason({ ...openPull, title: "do not merge: trial" }), "non-merge-trial");
  assert.equal(skipReason({ ...openPull, title: "[検証]非マージ試行" }), "non-merge-trial");
  assert.equal(skipReason({ ...openPull, labels: [{ name: "do-not-merge" }] }), "non-merge-trial");
  assert.equal(skipReason({ ...openPull, body: "このPRはマージしない" }), null);
});

test("必須checkは同名の新しい結果だけを見て、無ければmissing、途中はpending", () => {
  assert.deepEqual(REQUIRED_CHECKS, ["Quality", "マージに必要な証拠"]);
  const run = (name, conclusion, time, id) => ({ name, conclusion, completed_at: time, id });
  assert.equal(checkState([run("Quality", "failure", "2026-12-07T00:00:00Z", 1), run("Quality", "success", "2026-12-07T00:01:00Z", 2)], "Quality"), "success");
  assert.equal(checkState([run("Quality", "success", "2026-12-07T00:00:00Z", 1), run("Quality", "failure", "2026-12-07T00:01:00Z", 2)], "Quality"), "failure");
  assert.equal(checkState([run("Quality", null, null, 3)], "Quality"), "pending");
  assert.equal(checkState([], "Quality"), "missing");
});

test("Actionsのrun idはcheckのURLからだけ取る", () => {
  assert.equal(runIdFromCheck({ html_url: "https://github.com/o/r/actions/runs/123/job/456" }), "123");
  assert.equal(runIdFromCheck({ details_url: "https://github.com/o/r/actions/runs/999" }), "999");
  assert.equal(runIdFromCheck({ html_url: "https://example.test/actions/runs/123" }), "123");
  assert.equal(runIdFromCheck({ html_url: "https://github.com/o/r/actions/runs" }), null);
});

test("workflowはベースの信頼したscriptだけを実行し、マージ権限を持たない", () => {
  const workflow = readFileSync(new URL("../../.github/workflows/mergeability-precheck.yml", import.meta.url), "utf8");
  assert.match(workflow, /pull_request_target:/);
  assert.match(workflow, /workflow_run:/);
  assert.match(workflow, /schedule:/);
  assert.match(workflow, /contents\/\.claude\/scripts\/\$\{script\}\?ref=\$\{BASE_REF\}/);
  assert.match(workflow, /\$work\/\.claude\/scripts\/mergeability-precheck\.mjs/);
  assert.equal(workflow.includes("actions/checkout"), false);
  assert.equal(workflow.includes("pull_request_review:"), false);
  assert.equal(workflow.includes("contents: write"), false);
  assert.match(workflow, /issues: write/);
  assert.match(workflow, /actions: read/);
});
