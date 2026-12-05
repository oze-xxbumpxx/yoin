import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const LINE_LIMIT = 400;

const LOCKFILES = new Set([
  "pnpm-lock.yaml",
  "yarn.lock",
  "package-lock.json",
  "bun.lock",
  "bun.lockb",
]);

export function isExcludedPath(filePath) {
  if (LOCKFILES.has(filePath)) return true;
  return filePath.startsWith("db/migrations/meta/");
}

export function changedLines(numstat) {
  let total = 0;
  for (const line of String(numstat).split("\n")) {
    if (line.trim() === "") continue;
    const [added, deleted, filePath] = line.split("\t");
    if (filePath === undefined || isExcludedPath(filePath)) continue;
    const addCount = added === "-" ? 0 : Number(added);
    const deleteCount = deleted === "-" ? 0 : Number(deleted);
    if (!Number.isFinite(addCount) || !Number.isFinite(deleteCount)) continue;
    total += addCount + deleteCount;
  }
  return total;
}

export function hasSizeException(labels) {
  return String(labels ?? "")
    .split(",")
    .map((label) => label.trim())
    .includes("size-exception");
}

export function judgeDiffSize({ numstat, labels, limit = LINE_LIMIT }) {
  const lines = changedLines(numstat);
  if (hasSizeException(labels)) return { ok: true, lines, excepted: true };
  return { ok: lines <= limit, lines, excepted: false };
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
  if (result.excepted) {
    console.log(`size-exception: ${result.lines}行`);
    return;
  }
  if (!result.ok) {
    console.error(`差分は${result.lines}行で、上限${LINE_LIMIT}行を超えている`);
    process.exitCode = 1;
    return;
  }
  console.log(`差分は${result.lines}行`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main();
