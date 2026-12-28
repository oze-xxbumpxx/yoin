#!/usr/bin/env node
// PRのマージ可否のうち、機械に決められる条件だけを確かめ、短い結果をPRに残す。

import { execFileSync } from "node:child_process";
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
  if (["failure", "cancelled", "timed_out", "action_required", "skipped", "neutral"].includes(newest.conclusion)) return "failure";
  if (newest.conclusion === "success") return "success";
  return "pending";
}

export function checkProvenanceLine({ number, headSha, baseSha }) {
  return `yoin-check-provenance pr=${number} head=${headSha} base=${baseSha}`;
}

function checkWorkflowRun({ name, headSha, workflowRun }) {
  return workflowRun?.event === "pull_request" && workflowRun.path === CHECK_WORKFLOWS[name] && workflowRun.head_sha === headSha;
}

export function checkRunMatchesPull({ name, number, headSha, baseSha, workflowRun, logText }) {
  return checkWorkflowRun({ name, headSha, workflowRun }) && String(logText ?? "").includes(checkProvenanceLine({ number, headSha, baseSha }));
}

export function checkRunBaseMismatch({ name, number, headSha, baseSha, workflowRun, logText }) {
  const proof = String(logText ?? "").match(new RegExp(`yoin-check-provenance pr=${number} head=${headSha} base=([0-9a-f]{40})`));
  return checkWorkflowRun({ name, headSha, workflowRun }) && proof?.[1] !== undefined && proof[1] !== baseSha;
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

export function actionJobId(check) {
  return `${check?.html_url ?? ""}\n${check?.details_url ?? ""}`.match(/\/job\/(\d+)(?:[/?#\s]|$)/)?.[1] ?? "";
}

// `gh run view --log`は、run全体が終わるまでログを返さない。
// Qualityのあとに画面の比較が続くあいだも読めるように、ジョブのログはAPIから取る。
export function actionLogArgs({ repo, runId, jobId = "" }) {
  return jobId === ""
    ? ["run", "view", String(runId), "--repo", repo, "--log"]
    : ["api", `repos/${repo}/actions/jobs/${jobId}/logs`];
}

function actionLogText(token, repo, runId, jobId = "", cache = new Map()) {
  const key = `${runId}:${jobId || "run"}`;
  if (cache.has(key)) return cache.get(key);
  const options = { env: { ...process.env, GH_TOKEN: token }, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] };
  let text = "";
  if (jobId !== "") {
    try { text = execFileSync("gh", actionLogArgs({ repo, runId, jobId }), options); } catch {}
  }
  if (text === "") {
    try { text = execFileSync("gh", actionLogArgs({ repo, runId }), options); } catch {}
  }
  cache.set(key, text);
  return text;
}

export async function checksForPull(token, repo, checkRuns, number, headSha, baseSha, logCache = new Map()) {
  const cache = new Map();
  const states = {};
  for (const name of REQUIRED_CHECKS) {
    const newest = [...(checkRuns ?? [])].filter((run) => run.name === name)
      .sort((a, b) => Number(b.id ?? 0) - Number(a.id ?? 0))[0];
    const state = newest ? checkState([newest], name) : "missing";
    const workflowRun = newest && state === "success" ? await actionRunForCheck(token, repo, newest, headSha, cache) : null;
    const logText = workflowRun ? actionLogText(token, repo, workflowRun.id, actionJobId(newest), logCache) : "";
    const input = { name, number, headSha, baseSha, workflowRun, logText };
    const verified = state === "success" && checkRunMatchesPull(input);
    states[name] = state === "success" && !verified ? (checkRunBaseMismatch(input) ? "base-mismatch" : "missing") : state;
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
  if (provenance.runId) fields.push(`workflow=${WORKFLOW_PATH}`);
  return fields.length === 0 ? "" : ` ${fields.join(" ")}`;
}

export function machineLine(evaluation, headSha, baseSha = "", provenance = {}) {
  const start = `<!-- ${MARKER} sha=${headSha} result=${evaluation.result} source=actions`;
  const proof = provenanceFields(provenance);
  if (evaluation.result === "skip") return `${start}${baseSha ? ` base=${baseSha}` : ""}${proof} reason=${evaluation.skipReason} -->`;
  const base = baseSha === "" ? "" : ` base=${baseSha}`;
  const checks = REQUIRED_CHECKS.every((name) => evaluation.checks[name] === "success") ? "pass" : "fail";
  const baseState = REQUIRED_CHECKS.some((name) => evaluation.checks[name] === "base-mismatch") ? " base_state=mismatch" : "";
  const claude = evaluation.claude.ok ? evaluation.claude.kind : "missing";
  return `${start}${base}${proof} checks=${checks}${baseState} claude=${claude} threads=${evaluation.unresolvedThreads} head=${evaluation.headMatch ? "match" : "mismatch"} -->`;
}

export function receiptLine(evaluation, headSha, baseSha, provenance) {
  return `${RECEIPT_PREFIX} sha=${headSha} pr=${provenance.prNumber} base=${baseSha} run=${provenance.runId} script_sha=${provenance.scriptSha} result=${evaluation.result}`;
}

export function commentBody(evaluation, headSha, baseSha = "", provenance = {}) {
  const first = machineLine(evaluation, headSha, baseSha, provenance);
  if (evaluation.result === "pass") return `${first}\n✅ 機械的なマージ条件は通過。yoin マージ可判定 Botは最終判定だけを行う。\n`;
  if (evaluation.result === "skip") return `${first}\n⏭️ 機械判定の対象外: ${evaluation.skipReason}\n`;
  const failures = evaluation.failures.map((failure) => failure.endsWith("=base-mismatch") ? `${failure}（base更新後はpush/reopenが必要）` : failure);
  return `${first}\n❌ 機械的なマージ条件は未通過: ${failures.join(", ")}\n`;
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
  const fixed = /^(GH_TOKENとREPOが必要です|RUN_IDとSCRIPT_SHAが必要です|GitHub GraphQL error|指定したshaは対象PRの現在headではない|事前判定のbaseが現在のbaseではない|事前判定はpassではない|同じshaのClaudeメインコメントが無い|run metadataとrunログの証明が一致しない|guardのrun metadataとrunログの証明が一致しない|免除対象ではない: [a-z0-9-]+|Claudeレビュー(完了|免除)証明の確認に失敗した)/;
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

function proofFor({ baseProvenance, number }) {
  return { ...baseProvenance, prNumber: String(number) };
}

async function writeResult({ token, repo, number, comments, evaluation, headSha, baseSha, proof }) {
  await upsertComment({ token, repo, number, comments, body: commentBody(evaluation, headSha, baseSha, proof) });
  console.log(receiptLine(evaluation, headSha, baseSha, proof));
}

export function currentSnapshotMatches({ pull, base, headSha, baseSha, baseRef }) {
  return pull?.state === "open" && pull.head?.sha === headSha && pull.base?.ref === baseRef && base?.commit?.sha === baseSha;
}

async function currentSnapshot(token, repo, number, baseRef, headSha, baseSha) {
  const [pull, base] = await Promise.all([
    api(token, `repos/${repo}/pulls/${number}`),
    api(token, `repos/${repo}/branches/${encodeURIComponent(baseRef)}`),
  ]);
  return { pull, current: currentSnapshotMatches({ pull, base, headSha, baseSha, baseRef }) };
}

async function evaluateOne(token, repo, number, baseProvenance, logCache = new Map()) {
  const pull = await api(token, `repos/${repo}/pulls/${number}`);
  const headSha = pull.head?.sha ?? "";
  if (skipReason(pull) && pull.state !== "open") return evaluateSnapshot({ pull });
  const baseRef = pull.base?.ref ?? "main";
  const base = await api(token, `repos/${repo}/branches/${encodeURIComponent(baseRef)}`);
  const baseSha = base.commit?.sha ?? "";
  if (skipReason(pull)) {
    const evaluation = evaluateSnapshot({ pull });
    const comments = await paginated(token, `repos/${repo}/issues/${number}/comments`);
    const fresh = await currentSnapshot(token, repo, number, baseRef, headSha, baseSha);
    if (fresh.current && skipReason(fresh.pull) === evaluation.skipReason) {
      const proof = proofFor({ baseProvenance, number });
      await writeResult({ token, repo, number, comments, evaluation, headSha, baseSha, proof });
    }
    return evaluation;
  }

  const [comments, checkRuns, unresolvedThreads] = await Promise.all([
    paginated(token, `repos/${repo}/issues/${number}/comments`),
    pullCheckRuns(token, repo, headSha),
    unresolvedThreadCount(token, repo, number),
  ]);
  const checks = await checksForPull(token, repo, checkRuns, number, headSha, baseSha, logCache);
  const claude = await claudeResult({ token, repo, number, headSha });
  const fresh = await currentSnapshot(token, repo, number, baseRef, headSha, baseSha);
  const evaluation = evaluateSnapshot({ pull: fresh.pull, checks, claude, unresolvedThreads, headMatch: fresh.current });
  if (fresh.current) {
    const proof = proofFor({ baseProvenance, number });
    await writeResult({ token, repo, number, comments, evaluation, headSha, baseSha, proof });
  }
  return evaluation;
}

async function targetNumbers(token, repo) {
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
    || !hex40.test(fields.script_sha ?? "")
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

function requireCurrentHeadBase(repo, number, headSha, expectedBase) {
  const pull = JSON.parse(ghText(["api", `repos/${repo}/pulls/${number}`]));
  if (pull.head?.sha !== headSha) throw new Error("指定したshaは対象PRの現在headではない");
  const baseRef = pull.base?.ref ?? "main";
  const currentBase = ghText(["api", `repos/${repo}/branches/${encodeURIComponent(baseRef)}`, "--jq", ".commit.sha"]).trim();
  if (expectedBase !== undefined && currentBase !== expectedBase) throw new Error("事前判定のbaseが現在のbaseではない");
  return currentBase;
}

async function verifyMain() {
  const [repo, number, headSha] = process.argv.slice(3);
  if (!repo || !/^\d+$/.test(number ?? "") || !/^[0-9a-f]{40}$/.test(headSha ?? "")) {
    throw new Error("使い方: node .claude/scripts/mergeability-precheck.mjs --verify <owner/repo> <PR番号> <完全なhead SHA>");
  }
  const currentBase = requireCurrentHeadBase(repo, number, headSha);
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
    if (fields.base !== currentBase) throw new Error("事前判定のbaseが現在のbaseではない");
    if (fields.result !== "pass") throw new Error("事前判定はpassではない");
    const logs = execFileSync("gh", ["run", "view", fields.run, "--repo", repo, "--log"], {
      encoding: "utf8", maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"],
    });
    const receipt = `${RECEIPT_PREFIX} sha=${fields.sha} pr=${fields.pr} base=${fields.base} run=${fields.run} script_sha=${fields.script_sha} result=${fields.result}`;
    if (logs.includes(receipt)) {
      requireCurrentHeadBase(repo, number, headSha, fields.base);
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
  const logCache = new Map();
  for (const number of await targetNumbers(token, repo)) {
    const evaluation = await evaluateOne(token, repo, number, { runId, scriptSha }, logCache);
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
