import assert from "node:assert/strict";
import { test } from "node:test";
import { parseMachineLine, validPrecheckRun, WORKFLOW_PATH } from "../scripts/mergeability-precheck.mjs";

const HEAD = "0123456789abcdef0123456789abcdef01234567";
const BASE = "abcdef0123456789abcdef0123456789abcdef01";
const SCRIPT = "f".repeat(40);
const line = `<!-- mergeability-precheck sha=${HEAD} result=pass source=actions base=${BASE} pr=123 run=999 script_sha=${SCRIPT} workflow=${WORKFLOW_PATH} checks=pass claude=actions threads=0 head=match -->`;

test("機械行はPR head run scriptへ結び付く項目を読む", () => {
  const fields = parseMachineLine(line);
  assert.deepEqual([fields.sha, fields.pr, fields.run, fields.script_sha], [HEAD, "123", "999", SCRIPT]);
});
test("機械行はrun・scriptの欠けた自己申告を受け付けない", () => {
  assert.equal(parseMachineLine(`<!-- mergeability-precheck sha=${HEAD} result=pass source=actions -->`), null);
  assert.equal(parseMachineLine(line.replace(`run=999`, "run=abc")), null);
});
test("runはdefault branch上の成功したmergeability-precheckだけ有効", () => {
  const run = { event: "workflow_run", path: WORKFLOW_PATH, head_branch: "main", head_sha: SCRIPT, conclusion: "success" };
  assert.equal(validPrecheckRun(run, "main", SCRIPT), true);
  for (const bad of [{ event: "pull_request" }, { head_branch: "devin/x" }, { head_sha: "0".repeat(40) }, { conclusion: "failure" }]) {
    assert.equal(validPrecheckRun({ ...run, ...bad }, "main", SCRIPT), false);
  }
});
