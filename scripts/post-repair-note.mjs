import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { changedLines, readPullRequestNumstat } from "./diff-lines.mjs";

const fallback = {
  layer: "static",
  check: "Quality",
  message: "修復のスクリプトがまだmainに無い",
  path: null,
  line: null,
};

async function loadRepair() {
  try {
    const format = await import("./format-failure.mjs");
    const stop = await import("./repair-stop.mjs");
    return { failureJson: format.failureJson, ...stop };
  } catch {
    return null;
  }
}

function run(cmd, args, maxBuffer = 1024 * 1024) {
  return execFileSync(cmd, args, { encoding: "utf8", maxBuffer });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function diffLines(baseRef) {
  if (!baseRef) return 0;
  return changedLines({ numstatZ: readPullRequestNumstat(baseRef) });
}

// Qualityは結果をまとめるだけなので、落ちた中身はchecksとe2eのログにある。
// 表示名で探すので、ci.ymlのnameとそろえる。PR624より前の英語名も同じジョブとして見る。
const sourceJobs =
  /^(?:(?:checks|e2e)(?: \(|$)|コードの検査|画面の操作テスト)/u;

export function isRequiredCiJobName(name) {
  return sourceJobs.test(String(name ?? ""));
}

export function failedJobIds(jobs) {
  const failed = jobs.filter(
    (job) => job.conclusion !== null && job.conclusion !== "success",
  );
  const sources = failed.filter((job) => isRequiredCiJobName(job.name));
  const chosen =
    sources.length > 0
      ? sources
      : failed.filter((job) => job.name === "Quality");
  return chosen.map((job) => job.id);
}

async function failedLog() {
  const repo = process.env.REPO || process.env.GITHUB_REPOSITORY;
  const runId = process.env.GITHUB_RUN_ID;
  let ids = [];
  try {
    ids = failedJobIds(
      JSON.parse(
        run("gh", [
          "api",
          `repos/${repo}/actions/runs/${runId}/jobs?per_page=100`,
        ]),
      ).jobs,
    );
  } catch {
    return "";
  }
  const logs = [];
  for (const id of ids) logs.push(await jobLog(repo, id));
  return logs.join("\n");
}

async function jobLog(repo, jobId) {
  const endpoint = `repos/${repo}/actions/jobs/${jobId}/logs`;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const text = readJobLog(endpoint);
    if (text.trim() !== "") return text;
    if (attempt < 2) await sleep(2000);
  }
  return "";
}

function readJobLog(endpoint) {
  try {
    return run(
      "gh",
      ["api", "--allow-escape-sequences", endpoint],
      8 * 1024 * 1024,
    );
  } catch (error) {
    const detail = `${error.stderr || ""}${error.message || ""}`;
    if (!/unknown flag/.test(detail)) return "";
  }
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || "";
  if (!token) return "";
  try {
    return run(
      "curl",
      [
        "-fsSL",
        "-H",
        `Authorization: Bearer ${token}`,
        "-L",
        `https://api.github.com/${endpoint}`,
      ],
      8 * 1024 * 1024,
    );
  } catch {
    return "";
  }
}

function previousBodies() {
  const repo = process.env.REPO;
  const pr = process.env.PR_NUMBER;
  try {
    const text = run("gh", [
      "api",
      "--paginate",
      `repos/${repo}/issues/${pr}/comments`,
      "--jq",
      '.[] | select(.body | contains("repair-failure-json")) | .body | @json',
    ]);
    return text
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line));
  } catch {
    return [];
  }
}

async function main() {
  const repair = await loadRepair();
  const lines = diffLines(process.env.BASE_REF ?? "");
  if (!repair) {
    const comment = `<!-- repair-failure-json lines=${lines} original=${lines} -->\n\`\`\`json\n${JSON.stringify(fallback)}\n\`\`\`\n`;
    post(comment, false);
    return;
  }
  const json = repair.failureJson(await failedLog());
  const records = repair.readRepairComments(previousBodies());
  const originalLines = records[0]?.originalLines || lines;
  const previous = records.at(-1)?.json ?? null;
  const decision = repair.repairStop({
    attempts: records.length + 1,
    previous,
    current: json,
    lines,
    originalLines,
  });
  const comment = repair.renderRepairComment({
    json,
    lines,
    originalLines,
    stop: decision.stop,
    reasons: decision.reasons,
  });
  post(comment, decision.stop);
}

function post(comment, stop) {
  const path = "/tmp/repair-comment.md";
  writeFileSync(path, comment.endsWith("\n") ? comment : `${comment}\n`);
  const repo = process.env.REPO;
  const pr = process.env.PR_NUMBER;
  execFileSync(
    "gh",
    ["pr", "comment", pr, "--repo", repo, "--body-file", path],
    { stdio: "inherit" },
  );
  if (!stop) return;
  try {
    execFileSync(
      "gh",
      [
        "label",
        "create",
        "repair-stop",
        "--repo",
        repo,
        "--color",
        "B60205",
        "--description",
        "修復を止めて人に渡した",
      ],
      { stdio: "ignore" },
    );
  } catch {
    // ラベルが既にあるときは、作成の失敗を無視する。
  }
  execFileSync(
    "gh",
    ["pr", "edit", pr, "--repo", repo, "--add-label", "repair-stop"],
    { stdio: "inherit" },
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().then(
    () => {},
    () => {
      console.error("修復のコメントに失敗した");
      process.exitCode = 1;
    },
  );
}
