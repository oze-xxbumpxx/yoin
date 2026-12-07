#!/usr/bin/env node
// PRのマージ可否のうち、機械に決められる条件だけを確かめ、短い結果をPRに残す。

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

export const MARKER = "mergeability-precheck";
export const RECEIPT_PREFIX = "mergeability-precheck-receipt";
export const WORKFLOW_PATH = ".github/workflows/mergeability-precheck.yml";
export const REQUIRED_CHECKS = ["Quality", "マージに必要な証拠"];
export const CHECK_WORKFLOWS = Object.freeze({
  Quality: ".github/workflows/ci.yml",
  マージに必要な証拠: ".github/workflows/merge-evidence.yml",
});
export const EXEMPTION_GUARD = ".github/workflows/claude-review-exemption.yml";
const API = "https://api.github.com";

export function isNonMergeTrial(pull) {
  const labels = (pull.labels ?? []).map((label) =>
    String(typeof label === "string" ? label : label?.name ?? "").toLowerCase(),
  );
  const title = String(pull.title ?? "").toLowerCase();
  const text = `${title}\n${pull.body ?? ""}`.toLowerCase();
  const noMerge = /マージしない|マージ不可|\bdo not merge\b/.test(text);
  const trialTitle = /試行|試験|\btrial\b/.test(title);
  return labels.some((label) => ["do-not-merge", "no-merge", "merge-disabled"].includes(label))
    || /非マージ試行|マージしない試行|\bdo not merge\b/.test(title) || (trialTitle && noMerge);
}

export function skipReason(pull) {
  if (pull.merged_at) return "merged";
  if (pull.state !== "open") return "closed";
  if (pull.draft) return "draft";
  if (isNonMergeTrial(pull)) return "non-merge-trial";
  return null;
}

export function checkState(checkRuns, name) {
  const matches = (checkRuns ?? []).filter((run) => run.name === name);
  if (matches.length === 0) return "missing";
  const newest = [...matches].sort((a, b) => Number(b.id ?? 0) - Number(a.id ?? 0))[0];
  if (["failure", "cancelled", "timed_out", "action_required"].includes(newest.conclusion)) return "failure";
  if (["success", "skipped", "neutral"].includes(newest.conclusion)) return "success";
  return "pending";
}

function includesPull(pulls, number) {
  return (pulls ?? []).some((pull) => String(pull.number ?? pull) === String(number));
}

export function checkRunMatchesPull({ check, name, number, headSha, workflowRun }) {
  if (!workflowRun || workflowRun.event !== "pull_request") return false;
  if (workflowRun.path !== CHECK_WORKFLOWS[name] || workflowRun.head_sha !== headSha) return false;
  const direct = check.pull_requests ?? [];
  if (direct.length > 0) return includesPull(direct, number);
  return includesPull(workflowRun.pull_requests, number);
}

async function actionRunForCheck(token, repo, check, headSha, cache) {
  const suiteId = String(check.check_suite?.id ?? "");
  if (suiteId === "") return null;
  if (!cache.has(suiteId)) {
    const path = `repos/${repo}/actions/runs?check_suite_id=${suiteId}&head_sha=${headSha}&event=pull_request&per_page=10`;
    const result = await api(token, path).catch(() => null);
    cache.set(suiteId, (result?.workflow_runs ?? []).find((run) => String(run.check_suite_id) === suiteId) ?? null);
  }
  return cache.get(suiteId);
}

export async function checksForPull(token, repo, checkRuns, number, headSha) {
  const cache = new Map();
  const states = {};
  for (const name of REQUIRED_CHECKS) {
    const newest = [...(checkRuns ?? [])].filter((run) => run.name === name)
      .sort((a, b) => Number(b.id ?? 0) - Number(a.id ?? 0))[0];
    const workflowRun = newest ? await actionRunForCheck(token, repo, newest, headSha, cache) : null;
    const verified = newest && checkRunMatchesPull({ check: newest, name, number, headSha, workflowRun });
    states[name] = verified ? checkState([newest], name) : "missing";
  }
  return states;
}

export function evaluateSnapshot({ pull, checks = {}, claude = { ok: false, reason: "missing" }, unresolvedThreads = 0, headMatch = true }) {
  const skip = skipReason(pull);
  if (skip) return { result: "skip", skipReason: skip, failures: [], checks, claude, unresolvedThreads, headMatch };
  const failures = [];
  for (const name of REQUIRED_CHECKS) if (checks[name] !== "success") failures.push(`${name}=${checks[name]}`);
  if (!claude.ok) failures.push(`claude=${claude.reason}`);
  if (unresolvedThreads !== 0) failures.push(`unresolved_threads=${unresolvedThreads}`);
  if (!headMatch) failures.push("head=mismatch");
  return { result: failures.length === 0 ? "pass" : "fail", skipReason: null, failures, checks, claude, unresolvedThreads, headMatch };
}

function provenanceFields(provenance) {
  const fields = [];
  if (provenance.prNumber) fields.push(`pr=${provenance.prNumber}`);
  if (provenance.runId) fields.push(`run=${provenance.runId}`);
  if (provenance.scriptSha) fields.push(`script_sha=${provenance.scriptSha}`);
  if (provenance.digest) fields.push(`input_sha256=${provenance.digest}`);
  if (provenance.runId) fields.push(`workflow=${WORKFLOW_PATH}`);
  return fields.length === 0 ? "" : ` ${fields.join(" ")}`;
}

export function machineLine(evaluation, headSha, baseSha = "", provenance = {}) {
  const start = `<!-- ${MARKER} sha=${headSha} result=${evaluation.result} source=actions`;
  const proof = provenanceFields(provenance);
  if (evaluation.result === "skip") return `${start}${baseSha ? ` base=${baseSha}` : ""}${proof} reason=${evaluation.skipReason} -->`;
  const base = baseSha === "" ? "" : ` base=${baseSha}`;
  const checks = REQUIRED_CHECKS.every((name) => evaluation.checks[name] === "success") ? "pass" : "fail";
  const claude = evaluation.claude.ok ? evaluation.claude.kind : "missing";
  return `${start}${base}${proof} checks=${checks} claude=${claude} threads=${evaluation.unresolvedThreads} head=${evaluation.headMatch ? "match" : "mismatch"} -->`;
}

export function receiptLine(evaluation, headSha, baseSha, provenance) {
  return `${RECEIPT_PREFIX} sha=${headSha} pr=${provenance.prNumber} base=${baseSha} run=${provenance.runId} script_sha=${provenance.scriptSha} input_sha256=${provenance.digest} result=${evaluation.result}`;
}

export function commentBody(evaluation, headSha, baseSha = "", provenance = {}) {
  const first = machineLine(evaluation, headSha, baseSha, provenance);
  if (evaluation.result === "pass") return `${first}\n✅ 機械的なマージ条件は通過。yoin マージ可判定 Botは最終判定だけを行う。\n`;
  if (evaluation.result === "skip") return `${first}\n⏭️ 機械判定の対象外: ${evaluation.skipReason}\n`;
  return `${first}\n❌ 機械的なマージ条件は未通過: ${evaluation.failures.join(", ")}\n`;
}

export function stableStringify(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
}

export function inputDigest(input) {
  return createHash("sha256").update(stableStringify(input)).digest("hex");
}

async function api(token, path, { method = "GET", body } = {}) {
  const response = await fetch(`${API}/${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "Content-Type": "application/json", "X-GitHub-Api-Version": "2022-11-28" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`GitHub API ${response.status} ${path}`);
  return response.status === 204 ? null : response.json();
}

async function paginated(token, path, maxPages = 30) {
  const items = [];
  const join = path.includes("?") ? "&" : "?";
  for (let page = 1; page <= maxPages; page += 1) {
    const batch = await api(token, `${path}${join}per_page=100&page=${page}`);
    items.push(...batch);
    if (batch.length < 100) return items;
  }
  return items;
}

async function pullCheckRuns(token, repo, sha) {
  const runs = [];
  for (let page = 1; page <= 10; page += 1) {
    const batch = await api(token, `repos/${repo}/commits/${sha}/check-runs?per_page=100&page=${page}`);
    runs.push(...(batch.check_runs ?? []));
    if ((batch.check_runs ?? []).length < 100) return runs;
  }
  return runs;
}

async function unresolvedThreadCount(token, repo, number) {
  const [owner, name] = repo.split("/");
  const query = "query($owner:String!,$name:String!,$number:Int!,$after:String){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:100,after:$after){nodes{isResolved} pageInfo{hasNextPage endCursor}}}}}";
  let after = null;
  let count = 0;
  do {
    const result = await api(token, "graphql", { method: "POST", body: { query, variables: { owner, name, number: Number(number), after } } });
    if (result.errors) throw new Error("GitHub GraphQL error");
    const threads = result.data.repository?.pullRequest?.reviewThreads;
    count += (threads?.nodes ?? []).filter((thread) => !thread.isResolved).length;
    after = threads?.pageInfo?.hasNextPage ? threads.pageInfo.endCursor : null;
  } while (after);
  return count;
}

function firstErrorLine(error) {
  const text = `${error?.stderr ?? ""}\n${error?.stdout ?? ""}\n${error?.message ?? error ?? ""}`;
  const line = text.split("\n").map((item) => item.trim()).find(Boolean) ?? "unknown";
  const api = line.match(/^GitHub API (\d{3})/);
  if (api) return `GitHub API ${api[1]}`;
  const fixed = /^(GH_TOKENとREPOが必要です|RUN_IDとSCRIPT_SHAが必要です|GitHub GraphQL error|指定したshaは対象PRの現在headではない|同じshaのClaudeメインコメントが無い|run metadataとrunログの証明が一致しない|guardのrun metadataとrunログの証明が一致しない|免除対象ではない: [a-z0-9-]+|Claudeレビュー(完了|免除)証明の確認に失敗した)/;
  return fixed.test(line) ? line.slice(0, 160) : "検証失敗";
}

function runVerifier(script, token, repo, number, headSha) {
  return execFileSync(process.execPath, [script, repo, String(number), headSha], {
    env: { ...process.env, GH_TOKEN: token },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function verifyActionsClaude({ token, repo, number, headSha }) {
  const script = fileURLToPath(new URL("./verify-claude-review-receipt.mjs", import.meta.url));
  try {
    runVerifier(script, token, repo, number, headSha);
    return { ok: true, kind: "actions", reason: "ok" };
  } catch (error) {
    console.error(`Claudeレビュー証明なし: ${firstErrorLine(error)}`);
    return { ok: false, kind: "none", reason: "claude-receipt-missing" };
  }
}

function verifyExemption({ token, repo, number, headSha }) {
  const script = fileURLToPath(new URL("./verify-claude-review-exemption.mjs", import.meta.url));
  try {
    runVerifier(script, token, repo, number, headSha);
    return { ok: true, kind: "exemption", reason: "ok" };
  } catch (error) {
    console.error(`Claude免除証明なし: ${firstErrorLine(error)}`);
    return { ok: false, kind: "none", reason: "exemption-receipt-missing" };
  }
}

async function claudeResult(input) {
  const actions = verifyActionsClaude(input);
  return actions.ok ? actions : verifyExemption(input);
}

async function upsertComment({ token, repo, number, comments, body }) {
  const existing = (comments ?? [])
    .filter((comment) => comment.user?.login === "github-actions[bot]" && String(comment.body ?? "").split("\n")[0].startsWith(`<!-- ${MARKER} `))
    .sort((a, b) => Number(b.id) - Number(a.id))[0];
  if (existing?.body === body) return;
  if (existing) {
    await api(token, `repos/${repo}/issues/comments/${existing.id}`, { method: "PATCH", body: { body } });
    return;
  }
  await api(token, `repos/${repo}/issues/${number}/comments`, { method: "POST", body: { body } });
}

function proofFor({ baseProvenance, number, input }) {
  return { ...baseProvenance, prNumber: String(number), digest: inputDigest(input) };
}

async function writeResult({ token, repo, number, comments, evaluation, headSha, baseSha, proof }) {
  await upsertComment({ token, repo, number, comments, body: commentBody(evaluation, headSha, baseSha, proof) });
  console.log(receiptLine(evaluation, headSha, baseSha, proof));
}

async function evaluateOne(token, repo, number, baseProvenance) {
  const pull = await api(token, `repos/${repo}/pulls/${number}`);
  const headSha = pull.head?.sha ?? "";
  if (skipReason(pull) && pull.state !== "open") return evaluateSnapshot({ pull });
  const baseRef = pull.base?.ref ?? "main";
  const base = await api(token, `repos/${repo}/branches/${encodeURIComponent(baseRef)}`);
  const baseSha = base.commit?.sha ?? "";
  if (skipReason(pull)) {
    const evaluation = evaluateSnapshot({ pull });
    const comments = await paginated(token, `repos/${repo}/issues/${number}/comments`);
    const proof = proofFor({ baseProvenance, number, input: { pull, skip: evaluation.skipReason, baseSha } });
    await writeResult({ token, repo, number, comments, evaluation, headSha, baseSha, proof });
    return evaluation;
  }

  const [comments, checkRuns, unresolvedThreads] = await Promise.all([
    paginated(token, `repos/${repo}/issues/${number}/comments`),
    pullCheckRuns(token, repo, headSha),
    unresolvedThreadCount(token, repo, number),
  ]);
  const checks = await checksForPull(token, repo, checkRuns, number, headSha);
  const claude = await claudeResult({ token, repo, number, headSha });
  const fresh = await api(token, `repos/${repo}/pulls/${number}`);
  const headMatch = fresh.head?.sha === headSha && fresh.state === "open";
  const evaluation = evaluateSnapshot({ pull, checks, claude, unresolvedThreads, headMatch });
  if (headMatch) {
    const proof = proofFor({ baseProvenance, number, input: { pull, checks, claude, unresolvedThreads, headMatch, baseSha } });
    await writeResult({ token, repo, number, comments, evaluation, headSha, baseSha, proof });
  }
  return evaluation;
}

async function targetNumbers(token, repo) {
  const given = process.env.PR_NUMBER ?? "";
  if (given !== "") return given.split(",").map((number) => number.trim()).filter(Boolean);
  const headSha = process.env.HEAD_SHA ?? "";
  if (headSha !== "") {
    const pulls = await api(token, `repos/${repo}/commits/${headSha}/pulls`);
    const numbers = pulls.filter((pull) => pull.state === "open").map((pull) => String(pull.number));
    if (numbers.length > 0 || process.env.WORKFLOW_RUN_PATH !== EXEMPTION_GUARD) return numbers;
  }
  return (await paginated(token, `repos/${repo}/pulls?state=open`)).map((pull) => String(pull.number));
}

export function parseMachineLine(line) {
  const match = String(line ?? "").trim().match(new RegExp(`^<!-- ${MARKER} (.+) -->$`));
  if (!match) return null;
  const fields = {};
  for (const token of match[1].split(/\s+/)) {
    const index = token.indexOf("=");
    if (index < 1) return null;
    fields[token.slice(0, index)] = token.slice(index + 1);
  }
  const hex40 = /^[0-9a-f]{40}$/;
  if (!hex40.test(fields.sha ?? "") || !/^\d+$/.test(fields.pr ?? "") || !/^\d+$/.test(fields.run ?? "")
    || !hex40.test(fields.script_sha ?? "") || !/^[0-9a-f]{64}$/.test(fields.input_sha256 ?? "")
    || !hex40.test(fields.base ?? "") || !["pass", "fail", "skip"].includes(fields.result)
    || fields.source !== "actions" || fields.workflow !== WORKFLOW_PATH) return null;
  return fields;
}

export function validPrecheckRun(run, defaultBranch, scriptSha) {
  return ["workflow_run", "schedule", "workflow_dispatch"].includes(run?.event)
    && run?.path === WORKFLOW_PATH && run?.head_branch === defaultBranch
    && run?.head_sha === scriptSha && run?.conclusion === "success";
}

function ghText(args) {
  return execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
}

async function verifyMain() {
  const [repo, number, headSha] = process.argv.slice(3);
  if (!repo || !/^\d+$/.test(number ?? "") || !/^[0-9a-f]{40}$/.test(headSha ?? "")) {
    throw new Error("使い方: node .claude/scripts/mergeability-precheck.mjs --verify <owner/repo> <PR番号> <完全なhead SHA>");
  }
  const current = ghText(["api", `repos/${repo}/pulls/${number}`, "--jq", ".head.sha"]).trim();
  if (current !== headSha) throw new Error("指定したshaは対象PRの現在headではない");
  const branch = ghText(["api", `repos/${repo}`, "--jq", ".default_branch"]).trim();
  const lines = ghText([
    "api", "--paginate", `repos/${repo}/issues/${number}/comments`, "--jq",
    ".[] | select(.user.login == \"github-actions[bot]\") | .body | split(\"\\n\")[0]",
  ]).split("\n").reverse();
  for (const fields of lines.map((line) => parseMachineLine(line)).filter(Boolean)) {
    if (fields.sha !== headSha || fields.pr !== String(number)) continue;
    let run;
    try {
      run = JSON.parse(ghText(["api", `repos/${repo}/actions/runs/${fields.run}`]));
    } catch { continue; }
    if (!validPrecheckRun(run, branch, fields.script_sha)) continue;
    const logs = execFileSync("gh", ["run", "view", fields.run, "--repo", repo, "--log"], {
      encoding: "utf8", maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"],
    });
    const receipt = `${RECEIPT_PREFIX} sha=${fields.sha} pr=${fields.pr} base=${fields.base} run=${fields.run} script_sha=${fields.script_sha} input_sha256=${fields.input_sha256} result=${fields.result}`;
    if (logs.includes(receipt)) {
      console.log(`mergeability-precheckを確認: run ${fields.run} result=${fields.result}`);
      return;
    }
  }
  throw new Error("run metadataとrunログの証明が一致しない");
}

async function main() {
  const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN ?? "";
  const repo = process.env.REPO ?? "";
  const runId = process.env.RUN_ID ?? process.env.GITHUB_RUN_ID ?? "";
  const scriptSha = process.env.SCRIPT_SHA ?? "";
  if (token === "" || repo === "") throw new Error("GH_TOKENとREPOが必要です");
  if (!/^\d+$/.test(runId) || !/^[0-9a-f]{40}$/.test(scriptSha)) throw new Error("RUN_IDとSCRIPT_SHAが必要です");
  for (const number of await targetNumbers(token, repo)) {
    const evaluation = await evaluateOne(token, repo, number, { runId, scriptSha });
    const line = `${MARKER} pr=${number} result=${evaluation.result}`;
    console.log(line);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- ${line}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const action = process.argv[2] === "--verify" ? verifyMain : main;
  action().catch((error) => {
    console.error(`マージ可否の機械判定に失敗した: ${firstErrorLine(error)}`);
    process.exitCode = 1;
  });
}
