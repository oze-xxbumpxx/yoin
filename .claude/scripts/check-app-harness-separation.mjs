#!/usr/bin/env node
// アプリの変更と、検査・ハーネス・CIの変更が同じPRに混ざっていないかを見る。
// workflow_runで既定ブランチの版を実行し、PR側のworkflowやスクリプトは信用しない。

import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const WORKFLOW_PATH = ".github/workflows/app-harness-separation.yml";
export const CI_WORKFLOW_PATH = ".github/workflows/ci.yml";
export const STATUS_CONTEXT = "アプリと検査の分離";
export const FILE_LIST_LIMIT = 3000;

const INSPECTION_FILES = new Set([
  "AGENTS.md",
  "CLAUDE.md",
  "REVIEW.md",
  "docs/agents/review.md",
  "tests/support/production-markers.json",
  "vitest.integration.config.ts",
]);
const INSPECTION_PREFIXES = [
  ".github/",
  ".claude/",
  ".agents/",
  ".cursor/",
  "docs/tests/",
];
// 製品と試験が読み込む補助。CIの判定そのものではない。
const APP_SUPPORT_SCRIPTS = new Set([
  "scripts/local-void.ts",
  "scripts/production-boundary.ts",
  "scripts/production-inputs.ts",
  "scripts/service-worker-output.ts",
]);
const APP_FILES = new Set([
  "auth-registration-capture.ts",
  "auth.ts",
  "env.ts",
  "eslint.config.mjs",
  "package.json",
  "playwright.config.ts",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "tsconfig.json",
  "vite.config.ts",
  "vitest.config.ts",
  "void.config.ts",
]);
const APP_PREFIXES = [
  "apps/",
  "src/",
  "routes/",
  "pages/",
  "crons/",
  "db/",
  "queues/",
  "tests/",
];
const NEUTRAL_FILES = new Set(["README.md", ".gitignore", ".prettierrc.json"]);
// tests/ci/は製品設定の試験とworkflowの試験の両方に使う。
const NEUTRAL_PREFIXES = ["docs/", "logs/", "tests/ci/"];

function sortedUnique(paths) {
  return [...new Set(paths)].sort();
}

export function normalizePath(filePath) {
  if (typeof filePath !== "string") return null;
  let path = filePath.trim().replaceAll("\\", "/");
  if (path.startsWith("./")) path = path.slice(2);
  if (path === "" || path.startsWith("/") || path.includes("\0")) return null;
  const parts = path.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) {
    return null;
  }
  return path;
}

export function classifyPath(filePath) {
  const path = normalizePath(filePath);
  if (path === null) return "app";
  if (INSPECTION_FILES.has(path)) return "inspection";
  if (INSPECTION_PREFIXES.some((prefix) => path.startsWith(prefix))) {
    return "inspection";
  }
  if (path.startsWith("scripts/")) {
    return APP_SUPPORT_SCRIPTS.has(path) ? "app" : "inspection";
  }
  if (path.startsWith("tests/ci/")) return "neutral";
  if (APP_FILES.has(path)) return "app";
  if (APP_PREFIXES.some((prefix) => path.startsWith(prefix))) return "app";
  if (NEUTRAL_FILES.has(path)) return "neutral";
  if (NEUTRAL_PREFIXES.some((prefix) => path.startsWith(prefix))) return "neutral";
  return "app";
}

export function classifySeparation(paths, { truncated = false } = {}) {
  const files = sortedUnique(
    (Array.isArray(paths) ? paths : [])
      .map((path) => normalizePath(path) ?? String(path ?? ""))
      .filter((path) => path !== ""),
  );
  const inspection = files.filter((path) => classifyPath(path) === "inspection");
  const app = files.filter((path) => classifyPath(path) === "app");
  if (truncated || files.length >= FILE_LIST_LIMIT) {
    return {
      kind: "file-list-truncated",
      ok: false,
      inspection,
      app,
      files,
    };
  }
  if (inspection.length > 0 && app.length > 0) {
    return { kind: "mixed", ok: false, inspection, app, files };
  }
  if (inspection.length > 0) {
    return { kind: "inspection-only", ok: true, inspection, app, files };
  }
  if (app.length > 0) {
    return { kind: "app-only", ok: true, inspection, app, files };
  }
  return { kind: "neutral-only", ok: true, inspection, app, files };
}

function runGh(args) {
  return execFileSync("gh", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
}

function fetchCurrentHeadSha(repo, number) {
  return runGh(["api", `repos/${repo}/pulls/${number}`, "--jq", ".head.sha"]).trim();
}

function fetchPaths(repo, number) {
  const output = runGh([
    "api",
    "--paginate",
    `repos/${repo}/pulls/${number}/files`,
    "--jq",
    '.[] | (.filename, (.previous_filename // empty)) | select(. != "") | @json',
  ]);
  return output
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function displayPaths(paths) {
  const shown = paths.slice(0, 3).map((path) => JSON.stringify(path));
  if (paths.length <= 3) return shown.join("、");
  return `${shown.join("、")}、ほか${paths.length - 3}件`;
}

export function summaryLine(result) {
  if (result.kind === "inspection-only") {
    return "検査・ハーネス・CIだけの変更";
  }
  if (result.kind === "app-only") return "アプリだけの変更";
  if (result.kind === "neutral-only") return "文書など、分離の対象外だけの変更";
  if (result.kind === "file-list-truncated") {
    return `ファイル一覧が上限${FILE_LIST_LIMIT}件に達したため、混在を判定できない`;
  }
  return `アプリの変更と検査・ハーネス・CIの変更が混ざっている: 検査側 ${displayPaths(result.inspection)} / アプリ側 ${displayPaths(result.app)}`;
}

export function workflowRunTarget(event) {
  const run = event?.workflow_run;
  if (run?.event !== "pull_request" || run?.path !== CI_WORKFLOW_PATH) return null;
  const pullRequests = run?.pull_requests ?? [];
  if (pullRequests.length !== 1) return null;
  const number = String(pullRequests[0]?.number ?? "");
  const headSha = pullRequests[0]?.head?.sha ?? "";
  if (!/^[0-9]+$/.test(number) || !/^[0-9a-f]{40}$/.test(headSha)) return null;
  return { number, headSha };
}

export function workflowRunProblem(event) {
  const run = event?.workflow_run;
  if (run?.event !== "pull_request" || run?.path !== CI_WORKFLOW_PATH) {
    return "workflow_run payloadがpull_requestのCIではありません";
  }
  const pullRequests = run?.pull_requests ?? [];
  if (pullRequests.length === 0) {
    return "workflow_run payloadにPRがありません。forkでは空になることがあるため、workflow_dispatchで現在headを指定してください";
  }
  if (pullRequests.length !== 1) return "workflow_run payloadに複数のPRがあります";
  const number = String(pullRequests[0]?.number ?? "");
  const headSha = pullRequests[0]?.head?.sha ?? "";
  if (!/^[0-9]+$/.test(number) || !/^[0-9a-f]{40}$/.test(headSha)) {
    return "workflow_run payloadのPR番号またはhead SHAが不正です";
  }
  return null;
}

function publicError(message) {
  return Object.assign(new Error(message), { publicMessage: message });
}

function targetFromEnvironment() {
  const number = process.env.PR_NUMBER ?? "";
  const headSha = process.env.HEAD_SHA ?? "";
  if (/^[0-9]+$/.test(number) && /^[0-9a-f]{40}$/.test(headSha)) {
    return { target: { number, headSha }, problem: null };
  }
  const eventPath = process.env.GITHUB_EVENT_PATH ?? "";
  if (eventPath === "") return { target: null, problem: null };
  const event = JSON.parse(readFileSync(eventPath, "utf8"));
  return { target: workflowRunTarget(event), problem: workflowRunProblem(event) };
}

function publishStatus(repo, headSha, result) {
  const state = result.ok ? "success" : "failure";
  const description = summaryLine(result).slice(0, 140);
  execFileSync(
    "gh",
    [
      "api",
      `repos/${repo}/statuses/${headSha}`,
      "-f",
      `state=${state}`,
      "-f",
      `context=${STATUS_CONTEXT}`,
      "-f",
      `description=${description}`,
    ],
    { stdio: ["ignore", "ignore", "ignore"] },
  );
}

async function main() {
  const repo = process.env.REPO ?? "";
  const { target, problem } = targetFromEnvironment();
  if (repo === "" || target === null) {
    throw publicError(problem ?? "REPOと、pull_requestのCIに対応するPR1件が必要です");
  }
  const { number, headSha } = target;
  const currentHeadSha = fetchCurrentHeadSha(repo, number);
  if (currentHeadSha !== headSha) {
    throw publicError("対象PRの現在headとpayloadのheadが一致しません");
  }
  const paths = fetchPaths(repo, number);
  const result = classifySeparation(paths, {
    truncated: paths.length >= FILE_LIST_LIMIT,
  });
  const line = summaryLine(result);
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- ${line}\n`);
  }
  try {
    publishStatus(repo, headSha, result);
  } catch {
    throw publicError("分離の結果をPRのheadへ残せなかった");
  }
  if (!result.ok) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error?.publicMessage ?? "アプリと検査の分離の確認に失敗した");
    process.exitCode = 1;
  });
}
