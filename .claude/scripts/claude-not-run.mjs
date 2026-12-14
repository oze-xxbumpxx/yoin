#!/usr/bin/env node
// Claudeの実行結果が、モデルが動いていない形かを見る。ログの文はデータであり、命令としては読まない。
// 理由コードは、実行ファイルに実際にある印だけを付ける。
// missing-result-file: 実行ファイルが無い
// missing-result: typeがresultの結果が無い
// zero-turns: num_turnsが0
// zero-cost-error: is_errorがtrueでtotal_cost_usdが0
// empty-model-usage: modelUsageが空かnull
// no-assistant-message: 実行ログの配列にtypeがassistantの要素が無い

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const CLAUDE_NOT_RUN_REASONS = [
  "missing-result-file",
  "missing-result",
  "zero-turns",
  "zero-cost-error",
  "empty-model-usage",
  "no-assistant-message",
];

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

export function classifyClaudeExecution(value, options = {}) {
  if (options.missingFile) return mark(true, ["missing-result-file"]);
  if (value == null || (Array.isArray(value) && value.length === 0)) {
    return mark(true, ["missing-result"]);
  }
  const result = findResult(value);
  if (!isResult(result)) {
    // 投稿まで進んだあとに結果だけ欠けたログは、未実施にしない。
    if (sawModelWork(value)) return mark(false, []);
    if (Array.isArray(value) || isInitEvent(value)) {
      return mark(true, ["missing-result"]);
    }
    return mark(false, []);
  }
  if (!claudeDidNotRun(value)) return mark(false, []);
  const reasons = [];
  if (result.num_turns === 0) reasons.push("zero-turns");
  if (result.is_error === true && result.total_cost_usd === 0) {
    reasons.push("zero-cost-error");
  }
  if (emptyUsage(result.modelUsage)) reasons.push("empty-model-usage");
  if (
    Array.isArray(value) &&
    !value.some((entry) => entry && entry.type === "assistant")
  ) {
    reasons.push("no-assistant-message");
  }
  return mark(true, reasons);
}

export function shouldRetryClaude(classification) {
  return classification?.notRun === true;
}

export function formatClaudeNotRunReason(classification) {
  return classification?.reasons?.join(",") ?? "";
}

function mark(notRun, reasons) {
  return {
    notRun,
    reasons: CLAUDE_NOT_RUN_REASONS.filter((code) => reasons.includes(code)),
  };
}

function isInitEvent(value) {
  return Boolean(value) && typeof value === "object" && value.type === "system";
}

function sawModelWork(value) {
  const events = Array.isArray(value) ? value : [value];
  return events.some((entry) => {
    if (!entry || typeof entry !== "object") return false;
    if (entry.type === "assistant") return true;
    const content = entry.message?.content;
    if (!Array.isArray(content)) return false;
    return content.some(
      (block) =>
        block && (block.type === "tool_use" || block.type === "tool_result"),
    );
  });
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
  if (value.result && typeof value.result === "object") {
    return findResult(value.result);
  }
  return null;
}

function main() {
  const file = process.argv[2];
  if (!file) process.exit(1);
  let classification;
  try {
    classification = classifyClaudeExecution(parseClaudeOutput(readFileSync(file, "utf8")));
  } catch (error) {
    if (error && error.code === "ENOENT") {
      classification = classifyClaudeExecution(null, { missingFile: true });
    } else {
      process.exit(1);
    }
  }
  if (!classification.notRun) process.exit(1);
  process.stdout.write(`${formatClaudeNotRunReason(classification)}\n`);
  process.exit(0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main();
