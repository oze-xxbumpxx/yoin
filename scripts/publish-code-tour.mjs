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
 * インラインコードと、閉じたフェンスの中を除く。
 * 閉じていないフェンスは本文のままにする。本物のHTMLコメントを隠さないため。
 * @param {string} text
 * @returns {string}
 */
export function outsideMarkdownCode(text) {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const fenceEnd = closedFenceEnd(text, i);
    if (fenceEnd !== null) {
      i = fenceEnd;
      continue;
    }
    const inlineEnd = closedInlineEnd(text, i);
    if (inlineEnd !== null) {
      i = inlineEnd;
      continue;
    }
    out += text[i];
    i += 1;
  }
  return out;
}

/**
 * @param {string} text
 * @param {number} index
 * @returns {boolean}
 */
function atLineStart(text, index) {
  return index === 0 || text[index - 1] === "\n";
}

/**
 * @param {string} text
 * @param {number} index
 * @returns {boolean}
 */
function atLineEnd(text, index) {
  return (
    index === text.length ||
    text[index] === "\n" ||
    (text[index] === "\r" &&
      (index + 1 === text.length || text[index + 1] === "\n"))
  );
}

/**
 * @param {string} text
 * @param {number} index
 * @returns {number | null}
 */
function closedFenceEnd(text, index) {
  if (!atLineStart(text, index)) return null;
  let i = index;
  let spaces = 0;
  while (text[i] === " ") {
    spaces += 1;
    i += 1;
  }
  if (spaces > 3) return null;
  const marker = text[i];
  if (marker !== "`" && marker !== "~") return null;
  let length = 0;
  while (text[i + length] === marker) length += 1;
  if (length < 3) return null;
  const lineEnd = text.indexOf("\n", i + length);
  const info = text.slice(i + length, lineEnd === -1 ? text.length : lineEnd);
  if (marker === "`" && info.includes("`")) return null;
  const content = lineEnd === -1 ? text.length : lineEnd + 1;
  let line = content;
  while (line < text.length) {
    let j = line;
    let indent = 0;
    while (text[j] === " ") {
      indent += 1;
      j += 1;
    }
    if (indent <= 3 && text[j] === marker) {
      let close = 0;
      while (text[j + close] === marker) close += 1;
      let after = j + close;
      if (close >= length) {
        while (text[after] === " " || text[after] === "\t") after += 1;
        if (atLineEnd(text, after)) {
          if (text[after] === "\r") after += 1;
          if (text[after] === "\n") after += 1;
          return after;
        }
      }
    }
    const next = text.indexOf("\n", line);
    if (next === -1) return null;
    line = next + 1;
  }
  return null;
}

/**
 * @param {string} text
 * @param {number} index
 * @returns {number | null}
 */
function closedInlineEnd(text, index) {
  if (text[index] !== "`") return null;
  let length = 0;
  while (text[index + length] === "`") length += 1;
  let i = index + length;
  while (i < text.length) {
    if (text[i] !== "`") {
      i += 1;
      continue;
    }
    let run = 0;
    while (text[i + run] === "`") run += 1;
    if (run === length) return i + run;
    i += run;
  }
  return null;
}

/**
 * @param {string} text
 * @returns {string | null}
 */
export function tourProblem(text) {
  if (text.trim() === "") {
    return "案内のファイルが空。docs/agents/code-tour.mdの見出しを埋める。";
  }
  const prose = outsideMarkdownCode(text);
  if (prose.includes("<!--") || prose.includes(UNFILLED)) {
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
