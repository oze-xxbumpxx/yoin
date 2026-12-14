#!/usr/bin/env node
// ラベル skip-claude-review を、文書だけの変更に限る。
// 実行するのはベースブランチのこのファイルである。PRの版は使わない。

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// この下の .md は文書に数えない。アプリ、検査、CI、実行ファイルの置き場。
export const CODE_PREFIXES = [
  "apps/",
  "src/",
  "routes/",
  "pages/",
  "crons/",
  "db/",
  "scripts/",
  "tests/",
  ".github/workflows/",
  ".claude/scripts/",
  ".claude/hooks/",
  ".claude/lib/",
  ".claude/tests/",
];

export function isDocsOnlyPath(filePath) {
  const path = normalizePath(filePath);
  if (path === null) return false;
  if (path.startsWith("docs/")) return true;
  if (!path.endsWith(".md")) return false;
  return !CODE_PREFIXES.some((prefix) => path.startsWith(prefix));
}

export function docsOnlySkip(paths, { truncated = false } = {}) {
  if (truncated) return { allow: false, reason: "file-list-truncated" };
  const list = Array.isArray(paths) ? paths : [];
  if (list.length === 0) return { allow: false, reason: "no-files" };
  if (list.every((path) => isDocsOnlyPath(path))) {
    return { allow: true, reason: "docs-only" };
  }
  return { allow: false, reason: "non-docs" };
}

function normalizePath(filePath) {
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

function readPaths(file) {
  return readFileSync(file, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

function main() {
  const args = process.argv.slice(2);
  const truncated = args.includes("--truncated");
  const file = args.find((arg) => arg !== "--truncated");
  if (!file) {
    process.stdout.write("no-files\n");
    process.exit(1);
  }
  let decision;
  try {
    decision = docsOnlySkip(readPaths(file), { truncated });
  } catch {
    process.stdout.write("no-files\n");
    process.exit(1);
  }
  process.stdout.write(`${decision.reason}\n`);
  process.exit(decision.allow ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main();
