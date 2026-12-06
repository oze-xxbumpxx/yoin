import { execFileSync } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { isExcludedPath } from "./check-diff-size.mjs";

const ACTOR = "github-actions[bot]";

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
      "author,isDraft,labels,headRefName,headRefOid,state,headRepository",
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
  return { paths, lines };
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

function commentOnce(repo, number) {
  const existing = run([
    "api",
    `repos/${repo}/issues/${number}/comments`,
    "--jq",
    '[.[] | select(.body | contains("自動マージはしなかった"))] | length',
  ]);
  if (Number(existing.trim()) > 0) return;
  const path = "/tmp/auto-merge-note.md";
  writeFileSync(
    path,
    "自動マージはしなかった。GitHubがマージを拒否した。人がマージする。\n",
  );
  execFileSync(
    "gh",
    ["pr", "comment", number, "--repo", repo, "--body-file", path],
    { stdio: "inherit" },
  );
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
  const number = prNumber(repo);
  if (repo === "" || number === "") {
    console.log("PRが無いので、何もしない");
    return;
  }
  const pull = view(repo, number);
  if (pull.state === "MERGED" || pull.state === "CLOSED") {
    console.log("すでに閉じている");
    return;
  }
  const expectedHead = process.env.HEAD_SHA ?? "";
  if (expectedHead === "" || pull.headRefOid !== expectedHead) {
    console.log("headが変わったので、何もしない");
    return;
  }
  const { paths, lines } = summarizePullFiles(pullFiles(repo, number));
  const plan = planAutoMerge({
    author: pull.author?.login ?? "",
    actor: ACTOR,
    headRepo: pull.headRepository?.nameWithOwner ?? "",
    draft: Boolean(pull.isDraft),
    labels: (pull.labels ?? []).map((label) => label.name),
    paths,
    lines,
    autoMergeEnabled: process.env.AUTO_MERGE_ENABLED ?? "",
    quality: conclusion(repo, process.env.HEAD_SHA ?? "", "Quality"),
    evidence: conclusion(
      repo,
      process.env.HEAD_SHA ?? "",
      "マージに必要な証拠",
    ),
    previousFailure: hadFailure(
      repo,
      pull.headRefName ?? "",
      pull.labels ?? [],
    ),
  });
  console.log(plan.summary);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- ${plan.summary}\n`);
  if (plan.action !== "merge") return;
  try {
    mergeAtHead(repo, number, expectedHead);
  } catch (error) {
    if (isExpectedHeadConflict(error)) {
      console.log("headが変わったので、コメントはしない");
      return;
    }
    commentOnce(repo, number);
  }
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
