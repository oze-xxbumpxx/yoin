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

// Qualityの行数だけが使う。自動マージと修復はisExcludedPathのまま。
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

function lineCount(added, deleted) {
  const addCount = added === "-" ? 0 : Number(added);
  const deleteCount = deleted === "-" ? 0 : Number(deleted);
  if (!Number.isFinite(addCount) || !Number.isFinite(deleteCount)) return null;
  return addCount + deleteCount;
}

function splitChangedLines(numstat, uncounted) {
  let lines = 0;
  let excluded = 0;
  for (const line of String(numstat).split("\n")) {
    if (line.trim() === "") continue;
    const [added, deleted, filePath] = line.split("\t");
    if (filePath === undefined) continue;
    const count = lineCount(added, deleted);
    if (count === null) continue;
    if (uncounted(filePath)) excluded += count;
    else lines += count;
  }
  return { lines, excluded };
}

export function changedLines(numstat) {
  return splitChangedLines(numstat, isExcludedPath).lines;
}

export function hasSizeException(labels) {
  return String(labels ?? "")
    .split(",")
    .map((label) => label.trim())
    .includes("size-exception");
}

export function judgeDiffSize({ numstat, labels, limit = LINE_LIMIT }) {
  const { lines, excluded } = splitChangedLines(
    numstat,
    isUncountedBySizeLimit,
  );
  if (hasSizeException(labels)) {
    return { ok: true, lines, excluded, excepted: true };
  }
  return { ok: lines <= limit, lines, excluded, excepted: false };
}

export function sizeLimitMessage(result, limit = LINE_LIMIT) {
  const skipped = `数えない行は${result.excluded}行`;
  if (result.excepted) return `size-exception: ${result.lines}行。${skipped}`;
  if (!result.ok) {
    return `差分は${result.lines}行で、上限${limit}行を超えている。${skipped}`;
  }
  return `差分は${result.lines}行。${skipped}`;
}

function main() {
  const baseRef = process.env.BASE_REF ?? "";
  if (baseRef === "") {
    console.log("BASE_REFが無いので、行数は見ない");
    return;
  }
  execFileSync("git", ["fetch", "--depth=1", "--no-tags", "origin", baseRef], {
    stdio: "inherit",
  });
  const numstat = execFileSync(
    "git",
    ["diff", "--numstat", "FETCH_HEAD", "HEAD"],
    { encoding: "utf8" },
  );
  const result = judgeDiffSize({
    numstat,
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
