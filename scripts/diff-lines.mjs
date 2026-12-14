import { execFileSync } from "node:child_process";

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

// 修復の「最初の2倍」と自動マージが使う、足した行と消した行の合計。
// ロックファイルとmigrationのsnapshotだけ外す。
export function changedLines({ numstat }) {
  return filesFromNumstat(numstat ?? "")
    .filter((file) => !isExcludedPath(file.path))
    .reduce((sum, file) => sum + file.added + file.deleted, 0);
}

// PRの差分の行数を、base branchの先頭とHEADで取る。
export function readPullRequestNumstat(baseRef) {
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
      "--numstat",
      "FETCH_HEAD",
      "HEAD",
    ],
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
}
