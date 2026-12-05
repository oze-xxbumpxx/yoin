import { execFileSync } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { changedLines } from "./check-diff-size.mjs";

const ACTOR = "github-actions[bot]";

function run(args) {
  return execFileSync("gh", args, { encoding: "utf8" });
}

function prNumber(repo) {
  const given = process.env.PR_NUMBER ?? "";
  if (given !== "") return given;
  const sha = process.env.HEAD_SHA ?? "";
  if (sha === "") return "";
  const text = run([
    "api",
    `repos/${repo}/commits/${sha}/pulls`,
    "--jq",
    ".[0].number",
  ]);
  const number = Number(text.trim());
  return Number.isInteger(number) && number > 0 ? String(number) : "";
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
      "author,isDraft,labels,headRefName,state,headRepository",
    ]),
  );
}

function diffAgainst(baseRef) {
  execFileSync("git", ["fetch", "--depth=1", "--no-tags", "origin", baseRef], {
    stdio: "ignore",
  });
  const numstat = execFileSync(
    "git",
    ["diff", "--numstat", "FETCH_HEAD", "HEAD"],
    { encoding: "utf8" },
  );
  const names = execFileSync(
    "git",
    ["diff", "--name-status", "FETCH_HEAD", "HEAD"],
    { encoding: "utf8" },
  );
  const paths = [];
  for (const line of names.split("\n")) {
    if (line.trim() === "") continue;
    const parts = line.split("\t");
    if (parts[0].startsWith("R") || parts[0].startsWith("C"))
      paths.push(parts[1], parts[2]);
    else paths.push(parts[1]);
  }
  return { paths, lines: changedLines(numstat) };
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
  const { paths, lines } = diffAgainst(process.env.BASE_REF || "main");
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
    execFileSync("gh", ["pr", "merge", number, "--repo", repo, "--merge"], {
      stdio: "inherit",
    });
  } catch {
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
