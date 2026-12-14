import { PR_LABELS } from "./pr-labels.mjs";

export const ALLOWED_AUTHORS = ["oze-xxbumpxx", "devin-ai-integration[bot]"];

// 止めるラベルと必須ラベルの一覧は、scripts/pr-labels.mjsにある。ここに名前を直書きしない。
const BLOCKING_LABELS = PR_LABELS.filter(
  (label) => label.autoMerge === "block",
);
const REQUIRED_LABELS = PR_LABELS.filter(
  (label) => label.autoMerge === "require",
);

function labelReasons(labels, autoMergeRequireLabel) {
  const reasons = [];
  for (const label of BLOCKING_LABELS) {
    if (labels.includes(label.name)) reasons.push(label.name);
  }
  if (autoMergeRequireLabel !== "false") {
    for (const label of REQUIRED_LABELS) {
      if (!labels.includes(label.name)) reasons.push(`missing-${label.name}`);
    }
  }
  return reasons;
}

const TEST_FILE = /^[^/].*\.(ts|tsx|js|mjs)$/;

const GUARDED_TEST_PREFIXES = [
  "auto-merge-",
  "request-auto-merge",
  "check-claude-review-",
  "verify-claude-review-",
  "guard-dangerous",
  "validate-agent-config",
  "mergeability-",
  "claude-not-run",
  "claude-review-completion",
  "check-merge-evidence",
  "check-diff-size",
  "check-secrets",
  "repair-stop",
  "run-quality-gates",
  "review-new-dependencies",
  "suggest-pr-watch",
  "precompact-context",
  "record-activity",
  "record-subagent",
  "delegation-status",
];

export function isTestPath(filePath) {
  return (
    filePath.startsWith("tests/") ||
    filePath.startsWith("apps/web/tests/") ||
    filePath.startsWith(".claude/tests/")
  );
}

export function isGuardedTestPath(filePath) {
  if (filePath.startsWith("tests/ci/")) return true;
  const root = ".claude/tests/";
  if (!filePath.startsWith(root)) return false;
  const name = filePath.slice(root.length);
  if (name.includes("/")) return false;
  return GUARDED_TEST_PREFIXES.some((prefix) => name.startsWith(prefix));
}

export function isAllowedPath(filePath) {
  if (isGuardedTestPath(filePath)) return false;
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
  return false;
}

export function judgeEligibility(input) {
  const reasons = [];
  const labels = input.labels ?? [];
  if (!ALLOWED_AUTHORS.includes(input.author)) reasons.push("author");
  if (!input.actor || input.actor === input.author) reasons.push("same-actor");
  if (input.headRepo !== "oze-xxbumpxx/yoin") reasons.push("fork");
  if (input.baseRefName !== "main") reasons.push("base");
  if (input.draft) reasons.push("draft");
  reasons.push(...labelReasons(labels, input.autoMergeRequireLabel));
  const paths = input.paths ?? [];
  if (paths.length === 0 || paths.some((path) => !isAllowedPath(path)))
    reasons.push("path");
  const files = input.files ?? [];
  if (files.some((file) => file?.status === "removed")) reasons.push("removed");
  if (
    files.some(
      (file) =>
        isTestPath(file?.filename ?? "") &&
        Number(file?.deletions ?? 0) > Number(file?.additions ?? 0),
    )
  ) {
    reasons.push("shrinking");
  }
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
  base: "baseがmainではない",
  draft: "下書き",
  path: "対象外のファイルがある",
  removed: "ファイルを消している",
  shrinking: "試験の削除行が追加行より多い",
  lines: "400行を超える",
  "switch-off": "キルスイッチがオフ",
  checks: "必須の検査がまだ成功していない",
  "previous-failure": "過去に検査が落ちている",
};

for (const label of BLOCKING_LABELS) {
  REASON_TEXT[label.name] = `ラベル${label.name}`;
}
for (const label of REQUIRED_LABELS) {
  REASON_TEXT[`missing-${label.name}`] = `ラベル${label.name}が無い`;
}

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
