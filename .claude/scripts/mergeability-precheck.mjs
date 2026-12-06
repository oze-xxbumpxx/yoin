#!/usr/bin/env node
// PRのマージ可否のうち、機械に決められる条件だけを確かめ、短い結果をPRに残す。

import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { classifyExemption } from "./check-claude-review-exemption.mjs";

export const MARKER = "mergeability-precheck";
export const REQUIRED_CHECKS = ["Quality", "マージに必要な証拠"];
export const EXEMPTION_WORKFLOW = ".github/workflows/claude-review-exemption.yml";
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
  const time = (run) => Date.parse(run.completed_at ?? run.started_at ?? "") || Number(run.id) || 0;
  const newest = [...matches].sort((a, b) => time(b) - time(a) || Number(b.id ?? 0) - Number(a.id ?? 0))[0];
  if (["failure", "cancelled", "timed_out", "action_required"].includes(newest.conclusion)) return "failure";
  if (["success", "skipped", "neutral"].includes(newest.conclusion)) return "success";
  return "pending";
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

export function machineLine(evaluation, headSha, baseSha = "") {
  const start = `<!-- ${MARKER} sha=${headSha} result=${evaluation.result} source=actions`;
  if (evaluation.result === "skip") return `${start} reason=${evaluation.skipReason} -->`;
  const base = baseSha === "" ? "" : ` base=${baseSha}`;
  const checks = REQUIRED_CHECKS.every((name) => evaluation.checks[name] === "success") ? "pass" : "fail";
  const claude = evaluation.claude.ok ? evaluation.claude.kind : "missing";
  return `${start}${base} checks=${checks} claude=${claude} threads=${evaluation.unresolvedThreads} head=${evaluation.headMatch ? "match" : "mismatch"} -->`;
}

export function commentBody(evaluation, headSha, baseSha = "") {
  const first = machineLine(evaluation, headSha, baseSha);
  if (evaluation.result === "pass") return `${first}\n✅ 機械的なマージ条件は通過。yoin マージ可判定 Botは最終判定だけを行う。\n`;
  if (evaluation.result === "skip") return `${first}\n⏭️ 機械判定の対象外: ${evaluation.skipReason}\n`;
  return `${first}\n❌ 機械的なマージ条件は未通過: ${evaluation.failures.join(", ")}\n`;
}

async function api(token, path, { method = "GET", body } = {}) {
  const response = await fetch(`${API}/${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "Content-Type": "application/json", "X-GitHub-Api-Version": "2022-11-28" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`GitHub API ${response.status}`);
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

function verifyActionsClaude({ token, repo, number, headSha }) {
  const script = fileURLToPath(new URL("./verify-claude-review-receipt.mjs", import.meta.url));
  try {
    execFileSync(process.execPath, [script, repo, String(number), headSha], {
      env: { ...process.env, GH_TOKEN: token },
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { ok: true, kind: "actions", reason: "ok" };
  } catch {
    return { ok: false, kind: "none", reason: "claude-receipt-missing" };
  }
}

export function runIdFromCheck(check) {
  for (const url of [check.html_url, check.details_url]) {
    const match = String(url ?? "").match(/\/actions\/runs\/(\d+)/);
    if (match) return match[1];
  }
  return null;
}

async function actionRunMatches({ token, repo, runId, headSha, number, path, event }) {
  try {
    const run = await api(token, `repos/${repo}/actions/runs/${runId}`);
    return run.event === event && run.path === path && run.head_sha === headSha && run.conclusion === "success"
      && (run.pull_requests ?? []).some((pull) => String(pull.number) === String(number));
  } catch {
    return false;
  }
}

async function pullPaths(token, repo, number) {
  const files = await paginated(token, `repos/${repo}/pulls/${number}/files`);
  return files.flatMap((file) => [file.filename, file.previous_filename].filter(Boolean));
}

async function verifyExemption({ token, repo, number, headSha, checkRuns }) {
  const scope = classifyExemption(await pullPaths(token, repo, number));
  if (!scope.eligible) return { ok: false, kind: "none", reason: `exemption-${scope.kind}` };
  for (const check of checkRuns.filter((run) => run.name === "claude-review-exemption" && run.conclusion === "success")) {
    const runId = runIdFromCheck(check);
    if (runId && await actionRunMatches({ token, repo, runId, headSha, number, path: EXEMPTION_WORKFLOW, event: "pull_request_target" })) {
      return { ok: true, kind: "exemption", reason: "ok" };
    }
  }
  return { ok: false, kind: "none", reason: "exemption-guard-missing" };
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

async function evaluateOne(token, repo, number) {
  const pull = await api(token, `repos/${repo}/pulls/${number}`);
  if (skipReason(pull)) {
    const evaluation = evaluateSnapshot({ pull });
    if (pull.state === "open") {
      const comments = await paginated(token, `repos/${repo}/issues/${number}/comments`);
      await upsertComment({ token, repo, number, comments, body: commentBody(evaluation, pull.head?.sha ?? "") });
    }
    return evaluation;
  }

  const headSha = pull.head?.sha ?? "";
  const baseRef = pull.base?.ref ?? "main";
  const base = await api(token, `repos/${repo}/branches/${encodeURIComponent(baseRef)}`);
  const [comments, checkRuns, unresolvedThreads] = await Promise.all([
    paginated(token, `repos/${repo}/issues/${number}/comments`),
    pullCheckRuns(token, repo, headSha),
    unresolvedThreadCount(token, repo, number),
  ]);
  const checks = Object.fromEntries(REQUIRED_CHECKS.map((name) => [name, checkState(checkRuns, name)]));
  const claude = await claudeResult({ token, repo, number, headSha, baseSha: base.commit?.sha ?? "", checkRuns });
  const fresh = await api(token, `repos/${repo}/pulls/${number}`);
  const headMatch = fresh.head?.sha === headSha && fresh.state === "open";
  const evaluation = evaluateSnapshot({ pull, checks, claude, unresolvedThreads, headMatch });
  if (headMatch) await upsertComment({ token, repo, number, comments, body: commentBody(evaluation, headSha, base.commit?.sha ?? "") });
  return evaluation;
}

async function targetNumbers(token, repo) {
  const given = process.env.PR_NUMBER ?? "";
  if (given !== "") return given.split(",").map((number) => number.trim()).filter(Boolean);
  const headSha = process.env.HEAD_SHA ?? "";
  if (headSha !== "") {
    const pulls = await api(token, `repos/${repo}/commits/${headSha}/pulls`);
    return pulls.filter((pull) => pull.state === "open").map((pull) => String(pull.number));
  }
  return (await paginated(token, `repos/${repo}/pulls?state=open`)).map((pull) => String(pull.number));
}

async function main() {
  const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN ?? "";
  const repo = process.env.REPO ?? "";
  if (token === "" || repo === "") throw new Error("GH_TOKENとREPOが必要です");
  for (const number of await targetNumbers(token, repo)) {
    const evaluation = await evaluateOne(token, repo, number);
    const line = `${MARKER} pr=${number} result=${evaluation.result}`;
    console.log(line);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- ${line}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    console.error("マージ可否の機械判定に失敗した");
    process.exitCode = 1;
  });
}
