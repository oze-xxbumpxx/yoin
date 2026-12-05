export const ALLOWED_AUTHORS = ["oze-xxbumpxx", "devin-ai-integration[bot]"];

const TEST_FILE = /^[^/].*\.(ts|tsx|js|mjs)$/;

export function isAllowedPath(filePath) {
  if (
    filePath.startsWith("tests/e2e/") ||
    filePath.startsWith("tests/support/")
  )
    return false;
  if (
    filePath.startsWith("tests/") &&
    TEST_FILE.test(filePath.slice("tests/".length))
  )
    return true;
  if (
    filePath.startsWith("apps/web/tests/") &&
    TEST_FILE.test(filePath.slice("apps/web/tests/".length))
  ) {
    return true;
  }
  if (
    filePath.startsWith(".claude/tests/") &&
    TEST_FILE.test(filePath.slice(".claude/tests/".length))
  ) {
    return true;
  }
  if (
    filePath.startsWith("docs/decisions/") ||
    filePath.startsWith("docs/agents/") ||
    filePath.startsWith("docs/verification/") ||
    filePath.startsWith("docs/tests/")
  ) {
    return false;
  }
  return filePath.startsWith("docs/") && filePath.endsWith(".md");
}

export function judgeEligibility(input) {
  const reasons = [];
  const labels = input.labels ?? [];
  if (!ALLOWED_AUTHORS.includes(input.author)) reasons.push("author");
  if (!input.actor || input.actor === input.author) reasons.push("same-actor");
  if (input.headRepo !== "oze-xxbumpxx/yoin") reasons.push("fork");
  if (input.draft) reasons.push("draft");
  if (labels.includes("no-auto-merge")) reasons.push("no-auto-merge");
  if (labels.includes("size-exception")) reasons.push("size-exception");
  const paths = input.paths ?? [];
  if (paths.length === 0 || paths.some((path) => !isAllowedPath(path)))
    reasons.push("path");
  if (input.lines > 400) reasons.push("lines");
  if (input.autoMergeEnabled !== "true") reasons.push("switch-off");
  if (input.quality !== "success" || input.evidence !== "success")
    reasons.push("checks");
  if (input.previousFailure) reasons.push("previous-failure");
  return { ok: reasons.length === 0, reasons };
}

export function planAutoMerge(input) {
  const result = judgeEligibility(input);
  if (result.ok) return { action: "merge", summary: "自動マージする" };
  if (result.reasons.length === 1 && result.reasons[0] === "switch-off") {
    return { action: "human", summary: "キルスイッチがオフ。人がマージする" };
  }
  return { action: "human", summary: "人がマージする" };
}
