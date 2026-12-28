import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { isRequiredCiJobName } from "./post-repair-note.mjs";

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

const DIRECT_QUALITY_CONCLUSIONS = new Set(["failure", "success", "timed_out"]);

const UNSUCCESSFUL_CONCLUSIONS = new Set(["failure", "timed_out"]);

function isUnsuccessful(conclusion) {
  return UNSUCCESSFUL_CONCLUSIONS.has(conclusion);
}

function failureThenSuccess(runs) {
  const ordered = [...(runs ?? [])].sort((a, b) =>
    String(a.at).localeCompare(String(b.at)),
  );
  let failed = false;
  for (const run of ordered) {
    if (isUnsuccessful(run.conclusion)) failed = true;
    if (failed && run.conclusion === "success") return true;
  }
  return false;
}

export function qualityFailedCount(prs) {
  const failed = (pr) =>
    (pr.shas ?? []).some((sha) =>
      (sha.runs ?? []).some((run) => isUnsuccessful(run.conclusion)),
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
  if ((input.forcePushMissingCount ?? 0) > 0)
    reasons.push("force-push履歴に欠損がある");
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
  const firstReference = (value) =>
    [
      value.match(/#\s*(\d{1,7})(?!\d)/),
      value.match(/\/pull\/(\d{1,7})(?!\d)/),
      value.match(/(?:^|\D)(\d{1,7})(?!\d)/),
    ]
      .filter(Boolean)
      .sort((a, b) => a.index - b.index)[0];
  const lines = target.split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
    const unmarked = line.trim().replace(/^\d{1,7}[.)][ \t]+/, "");
    const explicit = unmarked.replace(/^[*_`~]+/, "");
    if (!/^元(?:の?PR)?\s*[:：]?/.test(explicit)) continue;
    const value = explicit.replace(/^元(?:の?PR)?\s*[:：]?\s*/, "");
    const number = firstReference(value);
    if (number) return Number(number[1]);
    const continuation = lines
      .slice(index + 1)
      .find((next) => next.trim().length > 0);
    if (
      continuation &&
      !/^\d{1,7}[.)][ \t]+/.test(continuation.trim()) &&
      !/^[*_`~]*修正/.test(continuation.trim())
    ) {
      const continued = firstReference(continuation.trim());
      if (continued) return Number(continued[1]);
    }
  }
  const unmarked = target.replace(
    /(^|\r?\n)\s*\d{1,7}[.)][ \t]+(?=#|\/pull\/|\d)/g,
    "$1",
  );
  const firstNumber = unmarked.match(/(?:^|\D)(\d{1,7})(?!\d)/);
  return firstNumber ? Number(firstNumber[1]) : null;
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
    `force-push履歴の欠損: ${input.forcePushMissingCount ?? 0}件`,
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

function graphqlJson(query, variables = {}) {
  const args = ["api", "graphql", "-f", `query=${query}`];
  for (const [key, value] of Object.entries(variables)) {
    args.push(Number.isInteger(value) ? "-F" : "-f", `${key}=${value}`);
  }
  const payload = apiJson(args);
  if (payload.errors?.length) {
    throw new Error(
      `graphql failed: ${payload.errors[0]?.message ?? "unknown"}`,
    );
  }
  return payload;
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

function pagedJsonObject(path, key, firstPayload) {
  const items = [];
  for (let page = 1; ; page += 1) {
    const payload =
      page === 1 && firstPayload
        ? firstPayload
        : apiJson(["api", withPage(path, page)]);
    const batch = payload[key] ?? [];
    items.push(...batch);
    const total = payload.total_count ?? items.length;
    if (items.length >= total) return items;
    if (batch.length < 100)
      throw new Error(`paged response truncated: ${path}`);
  }
}

function isoSeconds(time) {
  return new Date(time).toISOString().replace(/\.\d{3}Z$/, "Z");
}

function gitLines(args, cwd) {
  return execFileSync("git", args, { cwd, encoding: "utf8" })
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function mergeCommitsByHead(cwd, ref, since, until) {
  const merges = new Map();
  for (const line of gitLines(
    [
      "log",
      "--first-parent",
      "--format=%H%x00%P",
      `--since=${isoSeconds(since)}`,
      `--until=${isoSeconds(until)}`,
      ref,
      "--",
    ],
    cwd,
  )) {
    const [mergeSha, parentText] = line.split("\0");
    const parents = (parentText ?? "").split(/\s+/).filter(Boolean);
    if (parents.length >= 2)
      merges.set(parents[1], { mergeSha, base: parents[0], head: parents[1] });
  }
  return merges;
}

function filesFromNameStatus(lines) {
  const files = [];
  for (const line of lines) {
    const [status, ...paths] = line.split("\t");
    files.push(
      ...(status.startsWith("R") || status.startsWith("C")
        ? paths
        : paths.slice(0, 1)),
    );
  }
  return [...new Set(files.filter(Boolean))];
}

function pullDetailsByPull(cwd, ref, pulls, since, until) {
  const merges = mergeCommitsByHead(cwd, ref, since, until);
  const details = new Map();
  for (const pull of pulls) {
    const merge = merges.get(pull.headSha);
    if (!merge) {
      details.set(pull.number, {
        files: null,
        shas: pull.headSha ? [pull.headSha] : [],
      });
      continue;
    }
    details.set(pull.number, {
      files: filesFromNameStatus(
        gitLines(["diff", "--name-status", merge.base, merge.mergeSha], cwd),
      ),
      shas: gitLines(["rev-list", `${merge.base}..${merge.head}`], cwd),
    });
  }
  return details;
}

function workflowRunsPath(repo, createdAfter, createdBefore) {
  const created = `${isoSeconds(createdAfter)}..${isoSeconds(createdBefore)}`;
  return `repos/${repo}/actions/workflows/ci.yml/runs?event=pull_request&created=${encodeURIComponent(created)}`;
}

function addQualityRun(bySha, sha, run) {
  const runs = bySha.get(sha) ?? [];
  runs.push(run);
  bySha.set(sha, runs);
}

function workflowRuns(repo, createdAfter, createdBefore) {
  const collect = (start, end) => {
    const path = workflowRunsPath(repo, start, end);
    const first = apiJson(["api", withPage(path, 1)]);
    const batch = first.workflow_runs ?? [];
    const total = first.total_count ?? batch.length;
    if (total <= 1000) return pagedJsonObject(path, "workflow_runs", first);
    if (end - start <= 1000)
      throw new Error(`too many workflow runs in one second: ${total}`);
    const middle = start + Math.floor((end - start) / 2);
    return [...collect(start, middle), ...collect(middle, end)];
  };
  const runs = new Map();
  for (const run of collect(createdAfter, createdBefore)) runs.set(run.id, run);
  return [...runs.values()];
}

function qualityRunsForPulls(repo, pulls, commitShasByNumber) {
  const histories = new Map(pulls.map((pull) => [pull.number, new Map()]));
  const candidates = new Map();
  for (const pull of pulls) {
    for (const sha of commitShasByNumber.get(pull.number) ?? []) {
      const owners = candidates.get(sha) ?? [];
      owners.push(pull);
      candidates.set(sha, owners);
    }
  }
  if (candidates.size === 0) return new Map();

  const createdAfter =
    Math.min(
      ...pulls.map((pull) => Date.parse(pull.createdAt ?? pull.mergedAt)),
    ) -
    60 * 1000;
  const createdBefore =
    Math.max(...pulls.map((pull) => Date.parse(pull.mergedAt))) + 60 * 1000;
  for (const run of workflowRuns(repo, createdAfter, createdBefore)) {
    const at = Date.parse(run.created_at ?? run.run_started_at ?? "");
    const matches = (candidates.get(run.head_sha) ?? []).filter(
      (pull) =>
        Date.parse(pull.createdAt ?? pull.mergedAt) <= at &&
        at <= Date.parse(pull.mergedAt) &&
        (!run.head_branch || !pull.headRef || pull.headRef === run.head_branch),
    );
    if (matches.length !== 1) continue;
    const owner = matches[0].number;
    const records = [];
    if (
      run.run_attempt === 1 &&
      DIRECT_QUALITY_CONCLUSIONS.has(run.conclusion)
    ) {
      records.push({
        conclusion: run.conclusion,
        at: run.run_started_at ?? run.created_at ?? null,
      });
    } else {
      const jobs = pagedJsonObject(
        `repos/${repo}/actions/runs/${run.id}/jobs?filter=all`,
        "jobs",
      );
      // 途中で止まったCI（新しいpushか、人が手で止めたもの）のQualityは、
      // 必須のchecksとe2eが落ちていなければ失敗に数えない。
      const countAsCancelled =
        run.conclusion === "cancelled" &&
        !jobs.some(
          (job) =>
            isRequiredCiJobName(job.name) && isUnsuccessful(job.conclusion),
        );
      for (const job of jobs) {
        if (job.name !== "Quality" || !job.started_at) continue;
        records.push({
          conclusion: countAsCancelled ? "cancelled" : (job.conclusion ?? null),
          at: job.started_at,
        });
      }
    }
    const bySha = histories.get(owner);
    for (const record of records) addQualityRun(bySha, run.head_sha, record);
  }
  return new Map(
    pulls.map((pull) => [
      pull.number,
      [...(histories.get(pull.number) ?? new Map()).entries()].map(
        ([sha, runs]) => ({ sha, runs }),
      ),
    ]),
  );
}

function forcePushCommitShas(repo, number, expectedEventCount) {
  const [owner, name] = repo.split("/");
  const query = `query($owner: String!, $name: String!, $number: Int!, $after: String) {
    repository(owner: $owner, name: $name) {
      pullRequest(number: $number) {
        timelineItems(first: 100, after: $after, itemTypes: [HEAD_REF_FORCE_PUSHED_EVENT]) {
          nodes {
            ... on HeadRefForcePushedEvent {
              beforeCommit { oid }
              afterCommit { oid }
            }
          }
          pageInfo { hasNextPage endCursor }
        }
      }
    }
  }`;
  const shas = [];
  let missingCount = 0;
  let eventCount = 0;
  let after = null;
  for (;;) {
    const variables = { owner, name, number };
    if (after) variables.after = after;
    const timeline = graphqlJson(query, variables).data?.repository?.pullRequest
      ?.timelineItems;
    if (!timeline)
      throw new Error(`missing force-push timeline: ${repo}#${number}`);
    for (const node of timeline.nodes ?? []) {
      eventCount += 1;
      const pair = [node?.beforeCommit?.oid, node?.afterCommit?.oid];
      missingCount += pair.filter((sha) => !sha).length;
      shas.push(...pair);
    }
    if (!timeline.pageInfo?.hasNextPage) {
      missingCount += Math.max(0, expectedEventCount - eventCount) * 2;
      return { missingCount, shas: [...new Set(shas.filter(Boolean))] };
    }
    after = timeline.pageInfo.endCursor;
  }
}

function timelineCommitShas(repo, number) {
  const events = pagedJsonArray(`repos/${repo}/issues/${number}/timeline`);
  const shas = events.flatMap((event) =>
    event.event === "committed" ? [event.sha] : [],
  );
  if (!events.some((event) => event.event === "head_ref_force_pushed")) {
    return { missingCount: 0, shas: shas.filter(Boolean) };
  }
  const expectedEventCount = events.filter(
    (event) => event.event === "head_ref_force_pushed",
  ).length;
  const forcePushed = forcePushCommitShas(repo, number, expectedEventCount);
  return {
    missingCount: forcePushed.missingCount,
    shas: [...shas, ...forcePushed.shas].filter(Boolean),
  };
}

export function pullsSince(
  repo,
  since,
  until,
  cwd = process.cwd(),
  ref = "origin/main",
) {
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
    prs.push({
      number,
      mergedAt,
      createdAt: pull.created_at,
      headSha: pull.head?.sha,
      headRef: pull.head?.ref,
      mergedTime,
      title: pull.title,
      labels: (pull.labels ?? []).map((label) => label.name),
    });
  }
  const qualityEnd = since + 30 * DAY;
  const qualityPulls = prs.filter(
    (pull) => pull.mergedTime >= since && pull.mergedTime < qualityEnd,
  );
  const details = pullDetailsByPull(
    cwd,
    ref,
    prs,
    since - DAY,
    until ?? Date.now(),
  );
  for (const pull of prs) {
    const detail = details.get(pull.number);
    if (detail?.files) continue;
    detail.files = [
      ...new Set(
        pagedJsonArray(`repos/${repo}/pulls/${pull.number}/files`).flatMap(
          (file) => [file.filename, file.previous_filename].filter(Boolean),
        ),
      ),
    ];
  }
  const commits = new Map();
  const forcePushMissingCounts = new Map();
  for (const pull of qualityPulls) {
    const timeline = timelineCommitShas(repo, pull.number);
    forcePushMissingCounts.set(pull.number, timeline.missingCount);
    commits.set(pull.number, [
      ...new Set([...(details.get(pull.number)?.shas ?? []), ...timeline.shas]),
    ]);
  }
  const qualityHistories = qualityRunsForPulls(repo, qualityPulls, commits);
  return prs.map(({ createdAt, headSha, headRef, mergedTime, ...pr }) => ({
    ...pr,
    files: details.get(pr.number)?.files ?? [],
    forcePushMissingCount: forcePushMissingCounts.get(pr.number) ?? 0,
    shas: qualityHistories.get(pr.number) ?? [],
  }));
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
  const forcePushMissingCount = subjects.reduce(
    (total, pr) => total + (pr.forcePushMissingCount ?? 0),
    0,
  );
  const verdict = wideningReady({
    canJudgeEscapes: month.canJudgeEscapes,
    escapes: escapes.escapes,
    waiting: escapes.waiting,
    rate,
    failedCount,
    goldMisses,
    forcePushMissingCount,
  });
  const path = join(tmpdir(), "verification-report.md");
  writeFileSync(
    path,
    `${reportBody({ canJudgeEscapes: month.canJudgeEscapes, escapes: escapes.escapes, waiting: escapes.waiting, falsePositives: fps, failedCount, rate, goldMisses, verdict, forcePushMissingCount })}\n`,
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
