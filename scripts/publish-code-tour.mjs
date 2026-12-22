#!/usr/bin/env node
// コードツアーをPull request artifactsへ載せる。
// リクエストの形は、GitHub DocsのCreate or update a pull request artifactと、
// github/pr-artifacts-getting-startedのrecipes/github.mjsに合わせる。
// PUT /repos/{owner}/{repo}/pulls/{pull_number}/artifacts/code-tour
// JSONはtype=embedded_html、bodyはMarkdownから作ったHTML、commit_oidはheadの完全なSHA。
// HTMLはscripts/code-tour-page.mjsが、案内のMarkdownと変更ファイルの一覧から作る。
// 前の版がtype=genericで載っていると種類を変えられないので、消してから載せ直す。
// プレビューが無効、またはAPIが使えないときは注記して終了コード0で終わる。

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { renderCodeTourPage } from "./code-tour-page.mjs";

export const ARTIFACT_NAME = "code-tour";
export const API_VERSION = "2026-03-10";
export const ARTIFACT_TYPE = "embedded_html";
const MAX_FILE_PAGES = 30;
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
    `type=${ARTIFACT_TYPE}`,
    "-f",
    `commit_oid=${sha}`,
    "-F",
    `body=@${file}`,
  ];
}

/**
 * @param {string} repo
 * @param {string} number
 * @returns {string[]}
 */
export function deleteArgs(repo, number) {
  const name = encodeURIComponent(ARTIFACT_NAME);
  return [
    "api",
    "--method",
    "DELETE",
    "--silent",
    "-H",
    "Accept: application/vnd.github+json",
    "-H",
    `X-GitHub-Api-Version: ${API_VERSION}`,
    `repos/${repo}/pulls/${number}/artifacts/${name}`,
  ];
}

/**
 * 今載っているコードツアーの種類を読む。読めなければnull。
 * @param {string} repo
 * @param {string} number
 * @param {(args: string[]) => { status: number | null, stdout?: string, stderr?: string, error?: Error }} run
 * @returns {string | null}
 */
export function existingType(repo, number, run) {
  const result = run([
    "api",
    "-H",
    `X-GitHub-Api-Version: ${API_VERSION}`,
    // 名前で1件を読むGETは404を返すので、一覧から名前で選ぶ。
    `repos/${repo}/pulls/${number}/artifacts?per_page=100`,
    "--jq",
    `.[] | select(.name == "${ARTIFACT_NAME}") | .type`,
  ]);
  if (result.error || result.status !== 0) return null;
  const type = String(result.stdout ?? "").trim();
  return type === "" ? null : type;
}

/**
 * 変更ファイルの一覧を読む。読めなければnull。
 * @param {string} repo
 * @param {string} number
 * @param {(args: string[]) => { status: number | null, stdout?: string, stderr?: string, error?: Error }} run
 * @returns {{ filename: string, status?: string, additions?: number, deletions?: number, patch?: string }[] | null}
 */
export function readPrFiles(repo, number, run) {
  const files = [];
  for (let page = 1; page <= MAX_FILE_PAGES; page += 1) {
    const result = run([
      "api",
      `repos/${repo}/pulls/${number}/files?per_page=100&page=${page}`,
    ]);
    if (result.error || result.status !== 0) return null;
    let rows;
    try {
      rows = JSON.parse(String(result.stdout ?? ""));
    } catch {
      return null;
    }
    if (!Array.isArray(rows)) return null;
    for (const row of rows) {
      if (row && typeof row.filename === "string") {
        files.push({
          filename: row.filename,
          status: typeof row.status === "string" ? row.status : undefined,
          additions: Number(row.additions) || 0,
          deletions: Number(row.deletions) || 0,
          // 大きすぎる差分はGitHubがpatchを返さない。そのファイルは抜き出しを出さない。
          patch: typeof row.patch === "string" ? row.patch : undefined,
        });
      }
    }
    if (rows.length < 100) break;
  }
  return files;
}

/**
 * headのコミットのCIの結果を読む。読めなければnull（ページには「読めなかった」と出す）。
 * @param {string} repo
 * @param {string} sha
 * @param {(args: string[]) => { status: number | null, stdout?: string, stderr?: string, error?: Error }} run
 * @returns {{ name: string, status: string, conclusion: string | null }[] | null}
 */
export function readCheckRuns(repo, sha, run) {
  const result = run([
    "api",
    `repos/${repo}/commits/${sha}/check-runs?per_page=100`,
  ]);
  if (result.error || result.status !== 0) return null;
  let body;
  try {
    body = JSON.parse(String(result.stdout ?? ""));
  } catch {
    return null;
  }
  if (!body || !Array.isArray(body.check_runs)) return null;
  // 同じ名前は新しい実行だけを残す（再実行で古い失敗が残らないように）。
  /** @type {Map<string, { name: string, status: string, conclusion: string | null, id: number }>} */
  const latest = new Map();
  for (const row of body.check_runs) {
    if (!row || typeof row.name !== "string") continue;
    const id = Number(row.id) || 0;
    const prev = latest.get(row.name);
    if (prev && prev.id > id) continue;
    latest.set(row.name, {
      name: row.name,
      status: typeof row.status === "string" ? row.status : "",
      conclusion: typeof row.conclusion === "string" ? row.conclusion : null,
      id,
    });
  }
  return [...latest.values()].map(({ name, status, conclusion }) => ({
    name,
    status,
    conclusion,
  }));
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

  // --jq と --silent は同時に使えない。SHAとタイトルは標準出力だけを見る。
  const head = run([
    "api",
    `repos/${repo}/pulls/${number}`,
    "--jq",
    '.head.sha + "\\n" + .title',
  ]);
  if (head.error) return { code: 0, message: skipMessage("ghが無い") };
  const [shaLine = "", ...titleLines] = String(head.stdout ?? "").split("\n");
  const sha = shaLine.trim();
  const title = titleLines.join(" ").trim();
  if (head.status !== 0 || !/^[0-9a-f]{40}$/.test(sha)) {
    return { code: 0, message: skipMessage(remoteReason(head)) };
  }

  const files = readPrFiles(repo, number, run);
  if (files === null) {
    return { code: 0, message: skipMessage("変更ファイルの一覧を読めない") };
  }
  const html = renderCodeTourPage({
    markdown: text,
    repo,
    pr: { number, title, headSha: sha },
    files,
    checkRuns: readCheckRuns(repo, sha, run),
  });
  const dir = mkdtempSync(join(tmpdir(), "code-tour-page-"));
  const page = join(dir, "code-tour.html");
  try {
    writeFileSync(page, html);
    let put = run(artifactArgs(repo, number, sha, page));
    let removedOld = false;
    if (put.error) return { code: 0, message: skipMessage("ghが無い") };
    if (put.status !== 0) {
      const status = httpStatusFromGh(
        `${put.stderr ?? ""}\n${put.stdout ?? ""}`,
        put.status,
      );
      // 前の版がMarkdown（generic）だと、種類を変えるPUTは断られる。
      // 消すのは、今載っている版がMarkdown（generic）だと確かめたときだけ。
      // 別の理由で断られたときに、読めていた版まで消さないため。
      if (
        (status === 409 || status === 422) &&
        existingType(repo, number, run) === "generic"
      ) {
        const removed = run(deleteArgs(repo, number));
        if (!removed.error && removed.status === 0) {
          removedOld = true;
          put = run(artifactArgs(repo, number, sha, page));
        }
      }
    }
    if (put.error) return { code: 0, message: skipMessage("ghが無い") };
    if (put.status === 0) {
      return {
        code: 0,
        message: `コードツアーを載せた。名前は${ARTIFACT_NAME}。PRのArtifactsタブで見る。`,
      };
    }
    const reason = remoteReason(put);
    return {
      code: 0,
      message: skipMessage(removedOld ? `${reason}。前の版は消した` : reason),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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
