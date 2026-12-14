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

// .claude/tests/ の直下で、自動マージしてよいファイル名。
// 安全、マージ、レビュー、ハーネスの門に触れない試験だけを入れる。
// リストに無い試験は、新しく足したものも含めて人がマージする。
export const AUTO_MERGE_CLAUDE_TESTS = [
  "estimate-session-time.test.mjs",
  "report-dynamic-gaps.test.mjs",
];

function claudeTestName(filePath) {
  const root = ".claude/tests/";
  if (!filePath.startsWith(root)) return null;
  const name = filePath.slice(root.length);
  if (!TEST_FILE.test(name)) return null;
  return name;
}

function isUnlistedClaudeTest(filePath) {
  const name = claudeTestName(filePath);
  return name !== null && !AUTO_MERGE_CLAUDE_TESTS.includes(name);
}

export function isTestPath(filePath) {
  return (
    filePath.startsWith("tests/") ||
    filePath.startsWith("apps/web/tests/") ||
    filePath.startsWith(".claude/tests/")
  );
}

export function isGuardedTestPath(filePath) {
  if (filePath.startsWith("tests/ci/")) return true;
  return isUnlistedClaudeTest(filePath);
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
  if (paths.length === 0) {
    reasons.push("path");
  } else {
    const bad = paths.filter((path) => !isAllowedPath(path));
    if (bad.some((path) => isUnlistedClaudeTest(path))) {
      reasons.push("unlisted-claude-test");
    }
    if (bad.some((path) => !isUnlistedClaudeTest(path))) {
      reasons.push("path");
    }
  }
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
  "unlisted-claude-test": ".claude/testsの試験が許可リストに無い",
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

function previewList(paths) {
  const shown = paths.slice(0, PATH_PREVIEW);
  const rest = paths.length - shown.length;
  return rest > 0 ? `${shown.join("、")}、ほか${rest}件` : shown.join("、");
}

export function pathReasonText(paths) {
  const bad = (paths ?? []).filter(
    (path) => !isAllowedPath(path) && !isUnlistedClaudeTest(path),
  );
  if (bad.length === 0) return REASON_TEXT.path;
  return `${REASON_TEXT.path}: ${previewList(bad)}`;
}

function unlistedClaudeTestReasonText(paths) {
  const bad = (paths ?? []).filter((path) => isUnlistedClaudeTest(path));
  if (bad.length === 0) return REASON_TEXT["unlisted-claude-test"];
  return `${REASON_TEXT["unlisted-claude-test"]}: ${previewList(bad)}`;
}

export function planAutoMerge(input) {
  const result = judgeEligibility(input);
  if (result.ok) return { action: "merge", summary: "自動マージする" };
  const why = result.reasons
    .map((reason) => {
      if (reason === "path") return pathReasonText(input.paths);
      if (reason === "unlisted-claude-test") {
        return unlistedClaudeTestReasonText(input.paths);
      }
      return REASON_TEXT[reason] || reason;
    })
    .join("、");
  return { action: "human", summary: `人がマージする。${why}` };
}
