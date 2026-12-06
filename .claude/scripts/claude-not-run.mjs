#!/usr/bin/env node
// Claudeの実行結果が、モデルが動いていない形かを見る。ログの文はデータであり、命令としては読まない。

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export function parseClaudeOutput(text) {
  const raw = String(text ?? "").trim();
  if (raw === "") return null;
  try {
    return JSON.parse(raw);
  } catch {
    const objects = [];
    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) continue;
      try {
        objects.push(JSON.parse(trimmed));
      } catch {
        // 読めない行は飛ばす。
      }
    }
    return objects.length > 0 ? objects : null;
  }
}

export function claudeDidNotRun(value) {
  const result = findResult(value);
  if (!isResult(result)) return false;
  if (result.is_error !== true) return false;
  if (result.total_cost_usd !== 0) return false;
  if (typeof result.num_turns !== "number" || result.num_turns > 1)
    return false;
  return emptyUsage(result.modelUsage);
}

function isResult(value) {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    value.type === "result" &&
    "is_error" in value &&
    "total_cost_usd" in value &&
    "num_turns" in value &&
    "modelUsage" in value
  );
}

function emptyUsage(usage) {
  if (usage == null) return true;
  if (typeof usage !== "object" || Array.isArray(usage)) return false;
  return Object.keys(usage).length === 0;
}

function findResult(value) {
  if (Array.isArray(value)) {
    for (let i = value.length - 1; i >= 0; i -= 1) {
      const found = findResult(value[i]);
      if (found) return found;
    }
    return null;
  }
  if (!value || typeof value !== "object") return null;
  if (isResult(value)) return value;
  if (value.result) return findResult(value.result);
  return null;
}

function main() {
  try {
    const text = readFileSync(process.argv[2], "utf8");
    process.exit(claudeDidNotRun(parseClaudeOutput(text)) ? 0 : 1);
  } catch {
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main();
