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

// git diff --numstat -zの行を、ファイルごとの足した行と消した行に分ける。
// renameは「数値2列、空のパス、旧パス、新パス」の並びなので、新パスで判定する。
function filesFromNumstatZ(numstatZ) {
  const files = [];
  const parts = String(numstatZ).split("\0");
  for (let index = 0; index < parts.length; index += 1) {
    const header = parts[index];
    if (header.trim() === "") continue;
    const [added, deleted, pathInHeader] = header.split("\t");
    let filePath = pathInHeader;
    if (pathInHeader === "") {
      filePath = parts[index + 2] ?? parts[index + 1];
      index += 2;
    }
    if (filePath === undefined || filePath === "") continue;
    const addCount = lineCount(added);
    const deleteCount = lineCount(deleted);
    if (addCount === null || deleteCount === null) continue;
    files.push({ path: filePath, added: addCount, deleted: deleteCount });
  }
  return files;
}

// 修復の「最初の2倍」と自動マージが使う、足した行と消した行の合計。
// ロックファイルとmigrationのsnapshotだけ外す。
export function changedLines({ numstatZ }) {
  return filesFromNumstatZ(numstatZ ?? "")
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
      "-z",
      "FETCH_HEAD",
      "HEAD",
    ],
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
}
