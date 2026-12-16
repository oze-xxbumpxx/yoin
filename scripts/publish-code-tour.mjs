#!/usr/bin/env node
// コードツアーをPull request artifactsへ載せる。
// リクエストの形は、GitHub DocsのCreate or update a pull request artifactと、
// github/pr-artifacts-getting-startedのrecipes/github.mjsに合わせる。
// PUT /repos/{owner}/{repo}/pulls/{pull_number}/artifacts/code-tour
// JSONはtype=generic、bodyはMarkdown、commit_oidはheadの完全なSHA。
// プレビューが無効、またはAPIが使えないときは注記して終了コード0で終わる。

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const ARTIFACT_NAME = "code-tour";
export const API_VERSION = "2026-03-10";
const UNFILLED = "yoin-code-tour:unfilled";

/**
 * @param {string[]} argv
 * @returns {{ repo: string, number: string, file: string } | { error: string }}
 */
export function parseArgs(argv) {
  if (argv.length !== 3) {
    return {
      error:
        "使い方: node scripts/publish-code-tour.mjs <owner/repo> <PR番号> <markdownのファイル>",
    };
  }
  const [repo, number, file] = argv;
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
    return { error: "owner/repoの形で指定する。" };
  }
  if (!/^[1-9]\d*$/.test(number)) {
    return { error: "PR番号は1以上の整数。" };
  }
  return { repo, number, file };
}

/**
 * @param {string} text
 * @returns {string | null}
 */
export function tourProblem(text) {
  if (text.trim() === "") {
    return "案内のファイルが空。docs/agents/code-tour.mdの見出しを埋める。";
  }
  if (text.includes("<!--") || text.includes(UNFILLED)) {
    return "雛形の説明が残っている。見出しを埋め、HTMLコメントを消してから公開する。";
  }
  return null;
}

/**
 * @param {string} output
 * @param {number | null} exitCode
 * @returns {number | null}
 */
export function httpStatusFromGh(output, exitCode) {
  const text = String(output ?? "");
  const http = text.match(/HTTP\s+(\d{3})/);
  if (http) return Number(http[1]);
  const json = text.match(/"status"\s*:\s*"?(\d{3})"?/);
  if (json) return Number(json[1]);
  if (exitCode === 0) return 200;
  return null;
}

/**
 * @param {string} repo
 * @param {string} number
 * @param {string} sha
 * @param {string} file
 * @returns {string[]}
 */
export function artifactArgs(repo, number, sha, file) {
  const name = encodeURIComponent(ARTIFACT_NAME);
  return [
    "api",
    "--method",
    "PUT",
    "--silent",
    "-H",
    "Accept: application/vnd.github+json",
    "-H",
    `X-GitHub-Api-Version: ${API_VERSION}`,
    `repos/${repo}/pulls/${number}/artifacts/${name}`,
    "-f",
    "type=generic",
    "-f",
    `commit_oid=${sha}`,
    "-F",
    `body=@${file}`,
  ];
}

/**
 * @param {string} reason
 * @returns {string}
 */
function skipMessage(reason) {
  return `コードツアーは載せていない（${reason}）。PRの説明に同じ案内を書く。`;
}

/**
 * @param {{ status: number | null, stdout?: string, stderr?: string, error?: Error }} result
 * @returns {string}
 */
function remoteReason(result) {
  const output = `${result.stderr ?? ""}\n${result.stdout ?? ""}`;
  const status = httpStatusFromGh(output, result.status);
  if (status) return `HTTP ${status}`;
  return "APIが失敗した";
}

/**
 * @param {{ repo: string, number: string, file: string, run?: (args: string[]) => { status: number | null, stdout?: string, stderr?: string, error?: Error } }} options
 * @returns {{ code: number, message: string }}
 */
export function publishCodeTour({ repo, number, file, run = gh }) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return { code: 2, message: "案内のファイルを読めない。" };
  }
  const problem = tourProblem(text);
  if (problem) return { code: 2, message: problem };

  // --jq と --silent は同時に使えない。SHAは標準出力だけを見る。
  const head = run([
    "api",
    `repos/${repo}/pulls/${number}`,
    "--jq",
    ".head.sha",
  ]);
  if (head.error) return { code: 0, message: skipMessage("ghが無い") };
  const sha = String(head.stdout ?? "").trim();
  if (head.status !== 0 || !/^[0-9a-f]{40}$/.test(sha)) {
    return { code: 0, message: skipMessage(remoteReason(head)) };
  }

  const put = run(artifactArgs(repo, number, sha, file));
  if (put.error) return { code: 0, message: skipMessage("ghが無い") };
  if (put.status === 0) {
    return {
      code: 0,
      message: `コードツアーを載せた。名前は${ARTIFACT_NAME}。PRのArtifactsタブで見る。`,
    };
  }
  return { code: 0, message: skipMessage(remoteReason(put)) };
}

function gh(args) {
  const result = spawnSync("gh", args, { encoding: "utf8" });
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    error: result.error,
  };
}

function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if ("error" in parsed) {
    console.error(parsed.error);
    process.exitCode = 2;
    return;
  }
  const result = publishCodeTour(parsed);
  if (result.code === 2) console.error(result.message);
  else console.log(result.message);
  process.exitCode = result.code;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main();
}
