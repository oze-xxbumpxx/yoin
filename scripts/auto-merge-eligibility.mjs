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

const REASON_TEXT = {
  author: "作者が許可リストに無い",
  "same-actor": "書いた人と合格にした人が同じ",
  fork: "forkから",
  draft: "下書き",
  "no-auto-merge": "ラベルno-auto-merge",
  "size-exception": "ラベルsize-exception",
  path: "対象外のファイルがある",
  lines: "400行を超える",
  "switch-off": "キルスイッチがオフ",
  checks: "必須の検査がまだ成功していない",
  "previous-failure": "過去に検査が落ちている",
};

const PATH_PREVIEW = 3;

export function pathReasonText(paths) {
  const bad = (paths ?? []).filter((path) => !isAllowedPath(path));
  if (bad.length === 0) return REASON_TEXT.path;
  const shown = bad.slice(0, PATH_PREVIEW);
  const rest = bad.length - shown.length;
  const list =
    rest > 0 ? `${shown.join("、")}、ほか${rest}件` : shown.join("、");
  return `${REASON_TEXT.path}: ${list}`;
}

export function planAutoMerge(input) {
  const result = judgeEligibility(input);
  if (result.ok) return { action: "merge", summary: "自動マージする" };
  const why = result.reasons
    .map((reason) =>
      reason === "path"
        ? pathReasonText(input.paths)
        : REASON_TEXT[reason] || reason,
    )
    .join("、");
  return { action: "human", summary: `人がマージする。${why}` };
}
