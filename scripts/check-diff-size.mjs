import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const LINE_LIMIT = 400;

const LOCKFILES = new Set([
  "pnpm-lock.yaml",
  "yarn.lock",
  "package-lock.json",
  "bun.lock",
  "bun.lockb",
]);

const LICENSE_BASENAME =
  /^(?:license|licence|notice|copying)(?:[-_][A-Za-z0-9][A-Za-z0-9._-]*)?(?:\.(?:md|markdown|txt|rst))?$/i;
const VENDORED_LICENSE = /\.(?:license|notice|copying)$/i;
const TEST_OR_SPEC = /(^|\/)[^/]+\.(?:test|spec)\.[^/]+$/;
const MARKDOWN = /\.(?:md|mdx)$/;
const GENERATED_FILE = /\.(?:generated|gen)\.[^/]+$/;
const SNAPSHOT_FILE = /\.snap$/;

function basename(filePath) {
  const slash = filePath.lastIndexOf("/");
  return slash === -1 ? filePath : filePath.slice(slash + 1);
}

function inDirName(filePath, name) {
  return filePath.startsWith(`${name}/`) || filePath.includes(`/${name}/`);
}

export function isExcludedPath(filePath) {
  if (LOCKFILES.has(filePath)) return true;
  return filePath.startsWith("db/migrations/meta/");
}

// 品質確認と修復の止めの行数が使う。自動マージはisExcludedPathのまま。
export function isUncountedBySizeLimit(filePath) {
  if (isExcludedPath(filePath)) return true;
  if (inDirName(filePath, "tests") || inDirName(filePath, "__tests__")) {
    return true;
  }
  if (TEST_OR_SPEC.test(filePath)) return true;
  if (inDirName(filePath, "docs") || MARKDOWN.test(filePath)) return true;
  const base = basename(filePath);
  if (LICENSE_BASENAME.test(base) || VENDORED_LICENSE.test(base)) return true;
  if (inDirName(filePath, "generated") || GENERATED_FILE.test(filePath)) {
    return true;
  }
  if (
    inDirName(filePath, "fixtures") ||
    inDirName(filePath, "__fixtures__") ||
    inDirName(filePath, "__snapshots__") ||
    inDirName(filePath, "snapshots") ||
    SNAPSHOT_FILE.test(filePath)
  ) {
    return true;
  }
  return false;
}

function lineCount(value) {
  if (value === "-") return 0;
  const count = Number(value);
  return Number.isFinite(count) ? count : null;
}

// git diff --numstatの行を、ファイルごとの足した行と消した行に分ける。
function filesFromNumstat(numstat) {
  const files = [];
  for (const line of String(numstat).split("\n")) {
    if (line.trim() === "") continue;
    const [added, deleted, filePath] = line.split("\t");
    if (filePath === undefined) continue;
    const addCount = lineCount(added);
    const deleteCount = lineCount(deleted);
    if (addCount === null || deleteCount === null) continue;
    files.push({ path: filePath, added: addCount, deleted: deleteCount });
  }
  return files;
}

function diffPath(line, prefix) {
  // パスに空白があると、gitは行末にタブを付ける。
  const rest = line.slice(4).replace(/\t$/, "");
  if (rest === "/dev/null") return null;
  return rest.startsWith(prefix) ? rest.slice(prefix.length) : rest;
}

// git diff（unified形式）を、ファイルごとの足した行と消した行の中身に分ける。
export function parseUnifiedDiff(text) {
  const files = [];
  let file = null;
  let inHunk = false;
  for (const line of String(text).split("\n")) {
    if (line.startsWith("diff --git ")) {
      file = { path: "", added: 0, deleted: 0, addedText: [], deletedText: [] };
      files.push(file);
      inHunk = false;
      continue;
    }
    if (file === null) continue;
    if (!inHunk) {
      if (line.startsWith("--- ")) {
        file.path = diffPath(line, "a/") ?? file.path;
      } else if (line.startsWith("+++ ")) {
        file.path = diffPath(line, "b/") ?? file.path;
      } else if (line.startsWith("@@")) {
        inHunk = true;
      }
      continue;
    }
    if (line.startsWith("@@")) continue;
    if (line.startsWith("+")) {
      file.added += 1;
      file.addedText.push(line.slice(1));
    } else if (line.startsWith("-")) {
      file.deleted += 1;
      file.deletedText.push(line.slice(1));
    }
  }
  return files.filter((entry) => entry.path !== "");
}

// 4文字未満の行（`}`など）は、別の中身と偶然同じになりやすいので、移した行に数えない。
const MOVED_MIN_LENGTH = 4;

function movedKey(text) {
  const trimmed = text.trim();
  return trimmed.length >= MOVED_MIN_LENGTH ? trimmed : null;
}

// 足した行のうち、同じ中身の行がこのPRのどこかで消されているものの数。
function countMoved(files) {
  const removed = new Map();
  for (const file of files) {
    for (const text of file.deletedText ?? []) {
      const key = movedKey(text);
      if (key !== null) removed.set(key, (removed.get(key) ?? 0) + 1);
    }
  }
  let moved = 0;
  for (const file of files) {
    for (const text of file.addedText ?? []) {
      const key = movedKey(text);
      const left = key === null ? 0 : (removed.get(key) ?? 0);
      if (left > 0) {
        removed.set(key, left - 1);
        moved += 1;
      }
    }
  }
  return moved;
}

// 品質確認と修復の止めが使う数え方。新しく書いた行だけを数える。
// 消した行と、別の場所から移した行は数えない。試験や文書などのファイルも数えない。
export function countNewLines(files) {
  const counted = files.filter((file) => !isUncountedBySizeLimit(file.path));
  const excluded = files
    .filter((file) => isUncountedBySizeLimit(file.path))
    .reduce((sum, file) => sum + file.added + file.deleted, 0);
  const added = counted.reduce((sum, file) => sum + file.added, 0);
  const deleted = counted.reduce((sum, file) => sum + file.deleted, 0);
  const moved = countMoved(counted);
  return { lines: added - moved, moved, deleted, excluded };
}

function filesFrom({ numstat, diff }) {
  if (diff !== undefined) return parseUnifiedDiff(diff);
  return filesFromNumstat(numstat ?? "");
}

// 修復の「最初の2倍」が使う、足した行と消した行の合計。ロックファイルなどだけ外す。
export function changedLines({ numstat, diff }) {
  return filesFrom({ numstat, diff })
    .filter((file) => !isExcludedPath(file.path))
    .reduce((sum, file) => sum + file.added + file.deleted, 0);
}

export function hasSizeException(labels) {
  return String(labels ?? "")
    .split(",")
    .map((label) => label.trim())
    .includes("size-exception");
}

// diffを渡すと移した行を見分ける。numstatだけのときは、足した行をすべて新しく書いた行とみなす。
export function judgeDiffSize({ numstat, diff, labels, limit = LINE_LIMIT }) {
  const count = countNewLines(filesFrom({ numstat, diff }));
  const excepted = hasSizeException(labels);
  return { ...count, ok: excepted || count.lines <= limit, excepted };
}

export function sizeLimitMessage(result, limit = LINE_LIMIT) {
  const skipped = `数えない行は、移した行${result.moved}行、消した行${result.deleted}行、試験や文書など${result.excluded}行`;
  if (result.excepted) return `size-exception: ${result.lines}行。${skipped}`;
  if (!result.ok) {
    return `差分は${result.lines}行で、上限${limit}行を超えている（新しく書いた行だけ数える）。${skipped}`;
  }
  return `差分は${result.lines}行（新しく書いた行だけ数える）。${skipped}`;
}

// PRの差分を、base branchの先頭とHEADで取る。
export function readPullRequestDiff(baseRef) {
  execFileSync("git", ["fetch", "--depth=1", "--no-tags", "origin", baseRef], {
    stdio: "ignore",
  });
  return execFileSync(
    "git",
    [
      "-c",
      "core.quotePath=false",
      "diff",
      "--no-color",
      "--no-ext-diff",
      "--unified=0",
      "FETCH_HEAD",
      "HEAD",
    ],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
}

function main() {
  const baseRef = process.env.BASE_REF ?? "";
  if (baseRef === "") {
    console.log("BASE_REFが無いので、行数は見ない");
    return;
  }
  const result = judgeDiffSize({
    diff: readPullRequestDiff(baseRef),
    labels: process.env.PR_LABELS ?? "",
  });
  const text = sizeLimitMessage(result);
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) appendFileSync(summary, `${text}\n`);
  if (result.excepted || result.ok) {
    console.log(text);
    return;
  }
  console.error(text);
  process.exitCode = 1;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main();
}
