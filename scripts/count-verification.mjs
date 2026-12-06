import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const DAY = 24 * 60 * 60 * 1000;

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

export function escapeReport(prs, now, subjects = prs) {
  const t = new Date(now).getTime();
  const escapes = [];
  const waiting = [];
  for (const pr of subjects) {
    if (!pr.mergedAt) continue;
    const merged = new Date(pr.mergedAt).getTime();
    const windowEnd = merged + 14 * DAY;
    const counted = prs.some((other) => {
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

export function reportBody(input) {
  const rate =
    input.rate === null ? "まだ割れない" : `${Math.round(input.rate * 100)}%`;
  const judge = input.canJudgeEscapes ? "できる" : "まだできない";
  const decision = input.verdict.ok
    ? "条件はそろっている。広げるかは持ち主が決める。"
    : `いまは広げない。${input.verdict.reasons.join("。")}。`;
  return [
    "機械が書いた週次の報告である。この本文はリポジトリに残さない。",
    "",
    `見逃し0件の判定は、${judge}。`,
    `見逃し: ${(input.escapes ?? []).length}件`,
    `窓が開いているPR: ${(input.waiting ?? []).length}件`,
    `誤検知: ${(input.falsePositives ?? []).length}件`,
    `Qualityが失敗したPR: ${input.failedCount}件`,
    `誤検知率: ${rate}`,
    `見本の見逃し: ${input.goldMisses ?? "不明"}件`,
    "",
    decision,
  ].join("\n");
}

function gh(args) {
  return execFileSync("gh", args, { encoding: "utf8" });
}

function linesOf(args) {
  return gh(args)
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function monthStart() {
  const text = execFileSync(
    "git",
    [
      "log",
      "--diff-filter=A",
      "--format=%cI",
      "-1",
      "--",
      ".github/workflows/verification-report.yml",
    ],
    { encoding: "utf8" },
  ).trim();
  return text || null;
}

function pullsSince(repo, since) {
  const prs = [];
  const query =
    '.[] | [.number, .merged_at, .title, .head.sha, ([.labels[].name] | join(","))] | @tsv';
  for (const line of linesOf([
    "api",
    "--paginate",
    `repos/${repo}/pulls?state=closed&per_page=50`,
    "--jq",
    query,
  ])) {
    const [number, mergedAt, title, sha, labels] = line.split("\t");
    if (
      !mergedAt ||
      mergedAt === "null" ||
      new Date(mergedAt).getTime() < since - DAY
    )
      continue;
    const files = linesOf([
      "api",
      `repos/${repo}/pulls/${number}/files`,
      "--jq",
      ".[].filename",
    ]);
    const runs = linesOf([
      "api",
      `repos/${repo}/commits/${sha}/check-runs?per_page=100`,
      "--jq",
      '.check_runs[] | select(.name == "Quality") | [.conclusion, .started_at] | @tsv',
    ]).map((row) => {
      const [conclusion, at] = row.split("\t");
      return { conclusion, at };
    });
    prs.push({
      number: Number(number),
      mergedAt,
      title,
      labels: labels ? labels.split(",") : [],
      files,
      shas: [{ sha, runs }],
    });
  }
  return prs;
}

function main() {
  const repo = process.env.REPO || process.env.GITHUB_REPOSITORY;
  const now = new Date();
  const month = monthWindow(monthStart(), now);
  const prs = month.started ? pullsSince(repo, month.start) : [];
  const subjects = prs.filter((pr) => {
    const at = new Date(pr.mergedAt).getTime();
    return at >= month.start && at < month.end;
  });
  const escapes = month.started
    ? escapeReport(prs, now, subjects)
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
