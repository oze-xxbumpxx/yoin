import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { isExcludedPath } from "./check-diff-size.mjs";

const ACTOR = "github-actions[bot]";
export const AUTO_MERGED_COMMENT = "このPRは自動マージした。";
export const AUTO_MERGE_FAILED_COMMENT =
  "自動マージはしなかった。GitHubがマージを拒否した。人がマージする。";

function run(args) {
  return execFileSync("gh", args, { encoding: "utf8" });
}

export function resolvePrNumber(given, pulls) {
  if (!Array.isArray(pulls) || pulls.length !== 1) return "";
  const number = Number(pulls[0]?.number);
  if (!Number.isInteger(number) || number <= 0) return "";
  const unique = String(number);
  if (given !== "" && given !== unique) return "";
  return unique;
}

function prNumber(repo) {
  const given = process.env.PR_NUMBER ?? "";
  const sha = process.env.HEAD_SHA ?? "";
  if (sha === "") return "";
  const pulls = JSON.parse(run(["api", `repos/${repo}/commits/${sha}/pulls`]));
  return resolvePrNumber(given, pulls);
}

function view(repo, number) {
  return JSON.parse(
    run([
      "pr",
      "view",
      number,
      "--repo",
      repo,
      "--json",
      "author,isDraft,labels,headRefName,headRefOid,state,headRepository,baseRefName",
    ]),
  );
}

const FILES_PER_PAGE = 100;
const MAX_FILE_PAGES = 30;

export function summarizePullFiles(files) {
  const paths = [];
  let lines = 0;
  for (const file of files) {
    if (!file || typeof file.filename !== "string") continue;
    paths.push(file.filename);
    if (
      (file.status === "renamed" || file.status === "copied") &&
      typeof file.previous_filename === "string"
    ) {
      paths.push(file.previous_filename);
    }
    if (!isExcludedPath(file.filename)) {
      lines += Number(file.additions ?? 0) + Number(file.deletions ?? 0);
    }
  }
  return { paths, lines, files };
}

function pullFiles(repo, number) {
  const files = [];
  for (let page = 1; page <= MAX_FILE_PAGES; page += 1) {
    const batch = JSON.parse(
      run([
        "api",
        `repos/${repo}/pulls/${number}/files?per_page=${FILES_PER_PAGE}&page=${page}`,
      ]),
    );
    files.push(...batch);
    if (batch.length < FILES_PER_PAGE) return files;
  }
  throw new Error("PRのファイル数がAPIの上限を超えている");
}

function openPullRequests(repo) {
  const pulls = [];
  for (let page = 1; page <= MAX_OPEN_PR_PAGES; page += 1) {
    const batch = JSON.parse(
      run([
        "api",
        `repos/${repo}/pulls?state=open&per_page=${LIST_LIMIT}&page=${page}`,
      ]),
    );
    pulls.push(...batch);
    if (batch.length < LIST_LIMIT) return pulls;
  }
  throw new Error("openのPR数がAPIの上限を超えている");
}

function conclusion(repo, sha, name) {
  try {
    const text = run([
      "api",
      `repos/${repo}/commits/${sha}/check-runs?per_page=100`,
      "--jq",
      `.check_runs[] | select(.name == ${JSON.stringify(name)}) | .conclusion`,
    ]);
    const lines = text
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    if (lines.length === 0) return "pending";
    if (lines.some((line) => line === "failure" || line === "cancelled"))
      return "failure";
    if (
      lines.every(
        (line) =>
          line === "success" || line === "skipped" || line === "neutral",
      )
    ) {
      return "success";
    }
    return "pending";
  } catch {
    return "pending";
  }
}

const HEAD_SHA = /^[0-9a-f]{40}$/;
const LIST_LIMIT = 100;
const MAX_OPEN_PR_PAGES = 3;

export function scanTargets(pulls) {
  const targets = [];
  for (const pull of pulls ?? []) {
    const number = Number(pull?.number);
    const sha = String(pull?.head?.sha ?? "");
    if (!Number.isInteger(number) || number <= 0) continue;
    if (!HEAD_SHA.test(sha)) continue;
    targets.push({ number: String(number), sha });
  }
  targets.sort((left, right) => Number(left.number) - Number(right.number));
  return targets;
}

export function claudeReviewSucceeded(comments, sha, baseSha) {
  if (!HEAD_SHA.test(sha) || !HEAD_SHA.test(baseSha ?? "")) return false;
  const marker = new RegExp(
    `^<!-- claude-review-done sha=${sha} base=${baseSha} source=actions result=success run=[0-9]+ -->$`,
  );
  return (comments ?? []).some((comment) => {
    if (comment?.user?.login !== "github-actions[bot]") return false;
    return String(comment.body)
      .split("\n")
      .some((line) => marker.test(line.trim()));
  });
}

export function checksStillRunning(checkRuns, statuses) {
  const runs = checkRuns ?? [];
  if (runs.length >= LIST_LIMIT) return true;
  if (runs.some((run) => run?.status !== "completed")) return true;
  return (statuses ?? []).some((row) => row?.state === "pending");
}

export function devinReviewFinished(statuses) {
  const rows = (statuses ?? []).filter(
    (row) => row?.context === "Devin Review",
  );
  if (rows.length !== 1) return false;
  return ["success", "failure", "error"].includes(rows[0].state);
}

export function codexReviewFinished(comments, sha) {
  const body =
    (comments ?? [])
      .filter(
        (comment) => comment?.user?.login === "chatgpt-codex-connector[bot]",
      )
      .at(-1)?.body ?? "";
  const match = String(body).match(/<!-- codex-review-state:v1 ([\s\S]*?) -->/);
  if (!match || !HEAD_SHA.test(sha)) return false;
  let state;
  try {
    state = JSON.parse(match[1]);
  } catch {
    return false;
  }
  const code = state?.code_review;
  if (code?.commit_sha !== sha || code?.status !== "completed") return false;
  const security = state?.security_review?.status;
  return security !== "running" && security !== "pending";
}

export function reviewGate(input) {
  if (input.truncated) {
    return { ok: false, reason: "レビューの一覧がAPIの上限に達した" };
  }
  if (!claudeReviewSucceeded(input.comments, input.sha, input.baseSha)) {
    return { ok: false, reason: "Claudeの成功印が、このheadと今のbaseに無い" };
  }
  if (input.receiptOk !== true) {
    return { ok: false, reason: "Claudeの完了証明が、今のbaseと一致しない" };
  }
  if (checksStillRunning(input.checkRuns, input.statuses)) {
    return { ok: false, reason: "検査かレビューがまだ実行中" };
  }
  if (!devinReviewFinished(input.statuses)) {
    return { ok: false, reason: "Devin Reviewが、このheadで終わっていない" };
  }
  if (!codexReviewFinished(input.comments, input.sha)) {
    return { ok: false, reason: "Codexが、このheadで終わっていない" };
  }
  return { ok: true, reason: "" };
}

function hadFailure(repo, branch, labels) {
  if ((labels ?? []).some((label) => label.name === "repair-stop")) return true;
  if (branch === "") return true;
  try {
    const text = run([
      "api",
      `repos/${repo}/actions/runs?branch=${encodeURIComponent(branch)}&per_page=20`,
      "--jq",
      '[.workflow_runs[] | select(.event == "pull_request" and .conclusion == "failure")] | length',
    ]);
    return Number(text.trim()) > 0;
  } catch {
    return true;
  }
}

export function isExpectedHeadConflict(error) {
  const text = `${error?.stderr ?? ""}\n${error?.message ?? ""}`;
  return text.includes("HTTP 409") || text.includes("Head branch was modified");
}

function mergeAtHead(repo, number, sha) {
  run([
    "api",
    `repos/${repo}/pulls/${number}/merge`,
    "-X",
    "PUT",
    "-f",
    "merge_method=merge",
    "-f",
    `sha=${sha}`,
  ]);
}

function currentBaseRefName(repo, number) {
  return run([
    "api",
    `repos/${repo}/pulls/${number}`,
    "--jq",
    ".base.ref",
  ]).trim();
}

function currentBaseSha(repo, number) {
  const ref = currentBaseRefName(repo, number);
  return run([
    "api",
    `repos/${repo}/branches/${encodeURIComponent(ref)}`,
    "--jq",
    ".commit.sha",
  ]).trim();
}

export function summaryForCurrentBase(summary, baseRefName) {
  if (summary === "自動マージする" && baseRefName !== "main") {
    return "人がマージする。baseがmainではない";
  }
  return summary;
}

export function writeMergedOutput(outputPath) {
  if (outputPath) appendFileSync(outputPath, "merged=true\n");
}

function claudeReceiptOk(repo, number, sha) {
  try {
    execFileSync(
      process.execPath,
      [
        ".claude/scripts/verify-claude-review-receipt.mjs",
        repo,
        String(number),
        sha,
      ],
      { stdio: "ignore" },
    );
    return true;
  } catch {
    return false;
  }
}

function loadReviewGate(repo, number, sha) {
  const comments = JSON.parse(
    run([
      "api",
      `repos/${repo}/issues/${number}/comments?per_page=${LIST_LIMIT}`,
    ]),
  );
  const checks = JSON.parse(
    run([
      "api",
      `repos/${repo}/commits/${sha}/check-runs?per_page=${LIST_LIMIT}`,
    ]),
  );
  const status = JSON.parse(
    run(["api", `repos/${repo}/commits/${sha}/status`]),
  );
  return {
    sha,
    baseSha: currentBaseSha(repo, number),
    receiptOk: claudeReceiptOk(repo, number, sha),
    truncated: comments.length >= LIST_LIMIT,
    comments,
    checkRuns: checks.check_runs ?? [],
    statuses: status.statuses ?? [],
  };
}

export function hasCommentWithText(comments, text) {
  return (comments ?? []).some((comment) =>
    String(comment?.body ?? "").includes(text),
  );
}

function commentOnce(repo, number, body, duplicateText) {
  const comments = JSON.parse(
    run([
      "api",
      `repos/${repo}/issues/${number}/comments?per_page=${LIST_LIMIT}`,
    ]),
  );
  if (hasCommentWithText(comments, duplicateText)) return;
  run([
    "api",
    `repos/${repo}/issues/${number}/comments`,
    "-X",
    "POST",
    "-f",
    `body=${body}`,
  ]);
}

function addAutoMergedLabel(repo, number) {
  run([
    "api",
    `repos/${repo}/issues/${number}/labels`,
    "-X",
    "POST",
    "-f",
    "labels[]=auto-merged",
  ]);
}

function completeSuccessfulMerge(repo, number) {
  writeMergedOutput(process.env.GITHUB_OUTPUT);
  commentOnce(repo, number, AUTO_MERGED_COMMENT, AUTO_MERGED_COMMENT);
  addAutoMergedLabel(repo, number);
}

async function considerPullRequest(repo, number, expectedHead, planAutoMerge) {
  const pull = view(repo, number);
  if (pull.state === "MERGED" || pull.state === "CLOSED") {
    console.log("すでに閉じている");
    return;
  }
  if (expectedHead === "" || pull.headRefOid !== expectedHead) {
    console.log("headが変わったので、何もしない");
    return;
  }
  const { paths, lines, files } = summarizePullFiles(pullFiles(repo, number));
  const plan = planAutoMerge({
    author: pull.author?.login ?? "",
    actor: ACTOR,
    headRepo: pull.headRepository?.nameWithOwner ?? "",
    baseRefName: pull.baseRefName ?? "",
    draft: Boolean(pull.isDraft),
    labels: (pull.labels ?? []).map((label) => label.name),
    paths,
    lines,
    files,
    autoMergeEnabled: process.env.AUTO_MERGE_ENABLED ?? "",
    autoMergeRequireLabel: process.env.AUTO_MERGE_REQUIRE_LABEL ?? "",
    quality: conclusion(repo, expectedHead, "Quality"),
    evidence: conclusion(repo, expectedHead, "マージに必要な証拠"),
    previousFailure: hadFailure(
      repo,
      pull.headRefName ?? "",
      pull.labels ?? [],
    ),
  });
  let summary = plan.summary;
  if (plan.action === "merge") {
    const gate = reviewGate(loadReviewGate(repo, number, expectedHead));
    if (!gate.ok) summary = `人がマージする。${gate.reason}`;
  }
  if (summary === "自動マージする") {
    summary = summaryForCurrentBase(summary, currentBaseRefName(repo, number));
  }
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- ${summary}\n`);
  if (summary !== "自動マージする") return;
  try {
    mergeAtHead(repo, number, expectedHead);
  } catch (error) {
    if (isExpectedHeadConflict(error)) {
      console.log("headが変わったので、コメントはしない");
      return;
    }
    commentOnce(
      repo,
      number,
      AUTO_MERGE_FAILED_COMMENT,
      "自動マージはしなかった",
    );
    return;
  }
  completeSuccessfulMerge(repo, number);
}

async function scanOpenPullRequests(repo, planAutoMerge) {
  const targets = scanTargets(openPullRequests(repo));
  if (targets.length === 0) {
    console.log("openのPRが無いので、何もしない");
    return;
  }
  let failed = 0;
  for (const target of targets) {
    try {
      await considerPullRequest(repo, target.number, target.sha, planAutoMerge);
    } catch {
      failed += 1;
      console.error(`PR #${target.number}の再判定に失敗した`);
    }
  }
  if (failed > 0) throw new Error("再判定に失敗したPRがある");
}

async function main() {
  let planAutoMerge;
  try {
    ({ planAutoMerge } = await import("./auto-merge-eligibility.mjs"));
  } catch {
    console.log("人がマージする");
    return;
  }
  const repo = process.env.REPO ?? "";
  if (repo === "") {
    console.log("PRが無いので、何もしない");
    return;
  }
  if ((process.env.SCAN_OPEN_PRS ?? "") === "true") {
    // jobの比較は大文字小文字を区別しないため、走査前にも厳密に見る。
    if ((process.env.AUTO_MERGE_ENABLED ?? "") !== "true") {
      console.log("人がマージする。キルスイッチがオフ");
      return;
    }
    await scanOpenPullRequests(repo, planAutoMerge);
    return;
  }
  const number = prNumber(repo);
  if (number === "") {
    console.log("PRが無いので、何もしない");
    return;
  }
  await considerPullRequest(
    repo,
    number,
    process.env.HEAD_SHA ?? "",
    planAutoMerge,
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().then(
    () => {},
    () => {
      console.error("自動マージの判定に失敗した");
      process.exitCode = 1;
    },
  );
}
