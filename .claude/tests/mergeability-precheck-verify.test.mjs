import assert from "node:assert/strict";
import { test } from "node:test";
import { parseMachineLine, validPrecheckRun, WORKFLOW_PATH } from "../scripts/mergeability-precheck.mjs";

const HEAD = "0123456789abcdef0123456789abcdef01234567";
const BASE = "abcdef0123456789abcdef0123456789abcdef01";
const SCRIPT = "f".repeat(40);
const DIGEST = "e".repeat(64);
const line = `<!-- mergeability-precheck sha=${HEAD} result=pass source=actions base=${BASE} pr=123 run=999 script_sha=${SCRIPT} input_sha256=${DIGEST} workflow=${WORKFLOW_PATH} checks=pass claude=actions threads=0 head=match -->`;

test("機械行はPR head run script inputへ結び付く項目を読む", () => {
  const fields = parseMachineLine(line);
  assert.equal(fields.sha, HEAD);
  assert.equal(fields.pr, "123");
  assert.equal(fields.run, "999");
  assert.equal(fields.script_sha, SCRIPT);
  assert.equal(fields.input_sha256, DIGEST);
});

test("機械行はrun・script・入力の欠けた自己申告を受け付けない", () => {
  assert.equal(parseMachineLine(`<!-- mergeability-precheck sha=${HEAD} result=pass source=actions -->`), null);
  assert.equal(parseMachineLine(line.replace(`run=999`, "run=abc")), null);
  assert.equal(parseMachineLine(line.replace(`script_sha=${SCRIPT}`, `script_sha=${"0".repeat(40)}`))?.script_sha, "0".repeat(40));
});

test("runはdefault branch上の成功したmergeability-precheckだけ有効", () => {
  const run = { event: "workflow_run", path: WORKFLOW_PATH, head_branch: "main", head_sha: SCRIPT, conclusion: "success" };
  assert.equal(validPrecheckRun(run, "main", SCRIPT), true);
  assert.equal(validPrecheckRun({ ...run, event: "pull_request" }, "main", SCRIPT), false);
  assert.equal(validPrecheckRun({ ...run, head_branch: "devin/x" }, "main", SCRIPT), false);
  assert.equal(validPrecheckRun({ ...run, head_sha: "0".repeat(40) }, "main", SCRIPT), false);
  assert.equal(validPrecheckRun({ ...run, conclusion: "failure" }, "main", SCRIPT), false);
});
