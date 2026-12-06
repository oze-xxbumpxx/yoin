import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const DAY = 24 * 60 * 60 * 1000;
const REPORT_WORKFLOW_PATH = ".github/workflows/verification-report.yml";
const PIPELINE_PATH = "docs/verification/pipeline.md";

export function isFixOrRevertTitle(title) {
  return /^(?:fix(?:\([^)]*\))?:|revert\b)/i.test(String(title ?? "").trim());
}

function sharesFile(left, right) {
  const names = new Set(left ?? []);
  return (right ?? []).some((path) => names.has(path));
}

export function monthWindow(monthStart, now) {
  if (!monthStart) return { started: false, canJudgeEscapes: false };
  const start = new Date(monthStart).getTime();
  const end = start + 30 * DAY;
  const judgeAt = end + 14 * DAY;
  const canJudgeEscapes = new Date(now).getTime() >= judgeAt;
  return { started: true, start, end, judgeAt, canJudgeEscapes };
}

export function escapeReport(prs, now, subjects = prs, manualEscapePulls = []) {
  const manuallyReported = new Set(manualEscapePulls);
  const t = new Date(now).getTime();
  const escapes = [];
  const waiting = [];
  for (const pr of subjects) {
    if (!pr.mergedAt) continue;
    const merged = new Date(pr.mergedAt).getTime();
    const windowEnd = merged + 14 * DAY;
    const counted =
      manuallyReported.has(pr.number) ||
      prs.some((other) => {
        if (other.number === pr.number || !other.mergedAt) return false;
        const at = new Date(other.mergedAt).getTime();
        return (
          at > merged &&
          at <= windowEnd &&
          isFixOrRevertTitle(other.title) &&
          sharesFile(pr.files, other.files) &&
          !(other.labels ?? []).includes("not-escape")
        );
      });
    if (counted) escapes.push(pr.number);
    else if (t < windowEnd) waiting.push(pr.number);
  }
  return { escapes, waiting };
}

export function falsePositivePrs(prs) {
  const numbers = [];
  for (const pr of prs) {
    const labels = pr.labels ?? [];
    if (labels.includes("size-exception")) continue;
    const rerun = (pr.shas ?? []).some((sha) => failureThenSuccess(sha.runs));
    if (rerun || labels.includes("false-positive")) numbers.push(pr.number);
  }
  return numbers;
}

function failureThenSuccess(runs) {
  const ordered = [...(runs ?? [])].sort((a, b) =>
    String(a.at).localeCompare(String(b.at)),
  );
  let failed = false;
  for (const run of ordered) {
    if (run.conclusion === "failure") failed = true;
    if (failed && run.conclusion === "success") return true;
  }
  return false;
}

export function qualityFailedCount(prs) {
  const failed = (pr) =>
    (pr.shas ?? []).some((sha) =>
      (sha.runs ?? []).some((run) => run.conclusion === "failure"),
    );
  return prs.filter(failed).length;
}

export function falsePositiveRate(fpCount, failedCount) {
  if (failedCount === 0) return null;
  return fpCount / failedCount;
}

export function wideningReady(input) {
  const reasons = [];
  if (!input.canJudgeEscapes)
    reasons.push("見逃し0件は、測る月の14日後に決める");
  if ((input.escapes ?? []).length > 0) reasons.push("見逃しがある");
  if ((input.waiting ?? []).length > 0)
    reasons.push("14日の窓がまだ開いている");
  if (input.rate === null || input.rate > 0.2)
    reasons.push("誤検知率が20%を超えるか、まだ割れない");
  if (input.failedCount < 5) reasons.push("Qualityが失敗したPRが5件未満");
  if (input.goldMisses !== 0) reasons.push("見本の見逃しがある");
  return { ok: reasons.length === 0, reasons };
}

export function parseGoldMisses(text) {
  const match = String(text ?? "").match(/見逃し\s+(\d+)/);
  return match ? Number(match[1]) : null;
}

export function parseEscapePullNumber(text) {
  const cleaned = String(text ?? "").replace(/<!--[\s\S]*?-->/g, "");
  const section = cleaned.match(
    /##[ \t]*対象のPR[ \t]*\r?\n([\s\S]*?)(?=\r?\n##[ \t]|$)/,
  );
  const target = section?.[1] ?? cleaned;
  const original = target.match(
    /元\s*[:：]?\s*(?:#\s*(\d{1,7})|\/pull\/(\d{1,7})|(\d{1,7}))/,
  );
  if (original) return Number(original[1] ?? original[2] ?? original[3]);
  const leadingPlain = target.match(/^\s*(\d{1,7})(?=\s|$)/);
  if (leadingPlain) return Number(leadingPlain[1]);
  const reference = target.match(/#(\d+)|\/pull\/(\d+)/);
  return reference ? Number(reference[1] ?? reference[2]) : null;
}

export function escapePullNumbersFromIssues(issues) {
  const numbers = (issues ?? [])
    .map((issue) => parseEscapePullNumber(issue.body))
    .filter((number) => number !== null);
  return [...new Set(numbers)];
}

export function reportBody(input) {
  const rate =
    input.rate === null ? "まだ割れない" : `${Math.round(input.rate * 100)}%`;
  const judge = input.canJudgeEscapes ? "できる" : "まだできない";
  const decision = input.verdict.ok
    ? "条件はそろっている。広げるかは持ち主が決める。"
    : `いまは広げない。${input.verdict.reasons.join("。")}。`;
  return [
    "機械が書いた週次の報告である。この本文はリポジトリに残さない。",
    `見逃し0件の判定は、${judge}。`,
    `見逃し: ${(input.escapes ?? []).length}件`,
    `窓が開いているPR: ${(input.waiting ?? []).length}件`,
    `誤検知: ${(input.falsePositives ?? []).length}件`,
    `Qualityが失敗したPR: ${input.failedCount}件`,
    `誤検知率: ${rate}`,
    `見本の見逃し: ${input.goldMisses ?? "不明"}件`,
    decision,
  ].join("\n");
}

function gh(args) {
  return execFileSync("gh", args, {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
}

function linesOf(args) {
  return gh(args)
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function apiJson(args) {
  return JSON.parse(gh(args));
}

function withPage(path, page) {
  const separator = path.includes("?") ? "&" : "?";
  return `${path}${separator}per_page=100&page=${page}`;
}

function pagedJsonArray(path) {
  const items = [];
  for (let page = 1; ; page += 1) {
    const batch = apiJson(["api", withPage(path, page)]);
    if (!Array.isArray(batch)) throw new Error(`expected array: ${path}`);
    items.push(...batch);
    if (batch.length < 100) return items;
  }
}

function addedAt(cwd, ref, path) {
  const text = execFileSync(
    "git",
    [
      "log",
      "--first-parent",
      "--diff-filter=A",
      "--format=%cI",
      "-1",
      ref,
      "--",
      path,
    ],
    { cwd, encoding: "utf8" },
  ).trim();
  return text || null;
}

export function monthStart(cwd = process.cwd(), ref = "origin/main") {
  const pipelineAt = addedAt(cwd, ref, PIPELINE_PATH);
  const reportAt = addedAt(cwd, ref, REPORT_WORKFLOW_PATH);
  if (!pipelineAt || !reportAt) return null;
  return new Date(pipelineAt).getTime() >= new Date(reportAt).getTime()
    ? pipelineAt
    : reportAt;
}

function pagedJsonObject(path, key) {
  const items = [];
  for (let page = 1; ; page += 1) {
    const payload = apiJson(["api", withPage(path, page)]);
    const batch = payload[key] ?? [];
    items.push(...batch);
    if (
      items.length >= (payload.total_count ?? items.length) ||
      batch.length < 100
    )
      return items;
  }
}

function workflowRunsPath(repo, branch) {
  return `repos/${repo}/actions/workflows/ci.yml/runs?event=pull_request&branch=${encodeURIComponent(branch)}`;
}

function qualityRunsForBranch(repo, branch) {
  const bySha = new Map();
  for (const run of pagedJsonObject(
    workflowRunsPath(repo, branch),
    "workflow_runs",
  )) {
    const jobs = pagedJsonObject(
      `repos/${repo}/actions/runs/${run.id}/jobs?filter=all`,
      "jobs",
    );
    for (const job of jobs) {
      if (job.name !== "Quality") continue;
      const sha = job.head_sha ?? run.head_sha;
      if (!sha) continue;
      const runs = bySha.get(sha) ?? [];
      runs.push({
        conclusion: job.conclusion ?? null,
        at: job.started_at ?? null,
      });
      bySha.set(sha, runs);
    }
  }
  return [...bySha.entries()].map(([sha, runs]) => ({ sha, runs }));
}

export function pullsSince(repo, since, until) {
  const prs = [];
  for (const pull of pagedJsonArray(`repos/${repo}/pulls?state=closed`)) {
    const mergedAt = pull.merged_at;
    const mergedTime = mergedAt ? new Date(mergedAt).getTime() : null;
    if (
      mergedTime === null ||
      mergedTime < since - DAY ||
      (until !== undefined && mergedTime >= until)
    )
      continue;
    const number = pull.number;
    const files = pagedJsonArray(`repos/${repo}/pulls/${number}/files`).map(
      (file) => file.filename,
    );
    const shas = pull.head?.ref
      ? qualityRunsForBranch(repo, pull.head.ref)
      : [];
    prs.push({
      number,
      mergedAt,
      title: pull.title,
      labels: (pull.labels ?? []).map((label) => label.name),
      files,
      shas,
    });
  }
  return prs;
}

function manualEscapeIssues(repo) {
  return pagedJsonArray(
    `repos/${repo}/issues?state=all&labels=verification-escape`,
  ).filter((issue) => !issue.pull_request);
}

function main() {
  const repo = process.env.REPO || process.env.GITHUB_REPOSITORY;
  const now = new Date();
  const month = monthWindow(monthStart(), now);
  const prs = month.started ? pullsSince(repo, month.start, month.judgeAt) : [];
  const subjects = prs.filter((pr) => {
    const at = new Date(pr.mergedAt).getTime();
    return at >= month.start && at < month.end;
  });
  const manualEscapes = month.started
    ? escapePullNumbersFromIssues(manualEscapeIssues(repo))
    : [];
  const escapes = month.started
    ? escapeReport(prs, now, subjects, manualEscapes)
    : { escapes: [], waiting: [] };
  const fps = falsePositivePrs(subjects);
  const failedCount = qualityFailedCount(subjects);
  const goldMisses = parseGoldMisses(
    execFileSync("node", ["scripts/score-golden.mjs"], { encoding: "utf8" }),
  );
  const rate = falsePositiveRate(fps.length, failedCount);
  const verdict = wideningReady({
    canJudgeEscapes: month.canJudgeEscapes,
    escapes: escapes.escapes,
    waiting: escapes.waiting,
    rate,
    failedCount,
    goldMisses,
  });
  const path = join(tmpdir(), "verification-report.md");
  writeFileSync(
    path,
    `${reportBody({ canJudgeEscapes: month.canJudgeEscapes, escapes: escapes.escapes, waiting: escapes.waiting, falsePositives: fps, failedCount, rate, goldMisses, verdict })}\n`,
  );
  const existing = gh([
    "issue",
    "list",
    "--repo",
    repo,
    "--label",
    "verification-report",
    "--state",
    "open",
    "--limit",
    "1",
    "--json",
    "number",
    "--jq",
    ".[0].number",
  ]).trim();
  if (existing) {
    gh(["issue", "edit", existing, "--repo", repo, "--body-file", path]);
    console.log(`updated ${existing}`);
    return;
  }
  gh([
    "issue",
    "create",
    "--repo",
    repo,
    "--title",
    "検証の週次",
    "--label",
    "verification-report",
    "--body-file",
    path,
  ]);
  console.log("created");
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main();
}
