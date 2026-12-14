import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// PRとIssueのラベル、および自動マージの判定での効き方。
// block: 付いていれば止める。
// require: 無ければ止める。AUTO_MERGE_REQUIRE_LABELが小文字のfalseのときは除く。
// stamp: 自動マージのあとに付ける。判定は変えない。
// none: この判定では見ない。
export const PR_LABELS = [
  { name: "no-auto-merge", autoMerge: "block" },
  { name: "size-exception", autoMerge: "block" },
  { name: "skip-claude-review", autoMerge: "block" },
  { name: "skip-merge-evidence", autoMerge: "block" },
  { name: "automerge-ok", autoMerge: "require" },
  { name: "auto-merged", autoMerge: "stamp" },
  // 依頼側がpreviousFailureにする。判定関数はラベル名を見ない。
  { name: "repair-stop", autoMerge: "none" },
  // マージ可否の事前確認が、試行として飛ばす。
  { name: "do-not-merge", autoMerge: "none" },
  { name: "no-merge", autoMerge: "none" },
  { name: "merge-disabled", autoMerge: "none" },
  // 見逃しと誤検知の集計だけが使う。
  { name: "not-escape", autoMerge: "none" },
  { name: "false-positive", autoMerge: "none" },
  { name: "verification-escape", autoMerge: "none" },
  { name: "verification-report", autoMerge: "none" },
  // Issueのラベル。いまは使っていない。判定は見ない。
  { name: "devin", autoMerge: "none" },
];

const HYPHENATED = "[a-z][a-z0-9]*(?:-[a-z0-9]+)+";
const WORD = "[a-z][a-z0-9]*(?:-[a-z0-9]+)*";
const SCAN_DIRS = [".github", "docs", "scripts", ".claude", ".agents"];
const SCAN_FILES = ["AGENTS.md", "CLAUDE.md"];
const REGISTRY_FILE = "scripts/pr-labels.mjs";
const TEXT_FILE = /\.(?:md|mjs|yml|yaml)$/;

export function repoRoot() {
  return join(dirname(fileURLToPath(import.meta.url)), "..");
}

function namesIn(text, pattern) {
  return [...text.matchAll(new RegExp(pattern, "g"))].map((match) => match[1]);
}

function namesAfterLabel(line) {
  const span = new RegExp(
    `ラベル(?:は|が|の|を)?\\s*((?:\`?${HYPHENATED}\`?\\s*[、,]\\s*)*\`?${HYPHENATED}\`?)`,
    "g",
  );
  const names = [];
  for (const match of line.matchAll(span)) {
    const end = match.index + match[0].length;
    if (/^[./]/.test(line.slice(end))) continue;
    names.push(...(match[1].match(new RegExp(HYPHENATED, "g")) ?? []));
  }
  return names;
}

function namesInLabelSection(line) {
  return namesIn(line, `\`(${HYPHENATED})\``);
}

function namesBeforeLabelWord(line) {
  return namesIn(line, `\`(${WORD})\`ラベル`);
}

function namesInExcludedComment(line) {
  if (!line.trimStart().startsWith("#") || !line.includes("対象外")) return [];
  const names = [];
  for (const part of line.split("、")) {
    const found = part.match(new RegExp(HYPHENATED));
    if (!found) continue;
    const rest = part.slice(found.index + found[0].length);
    if (/^[a-z0-9./-]/.test(rest)) continue;
    names.push(found[0]);
  }
  return names;
}

function nearLabel(lines, index) {
  for (let back = 0; back <= 6 && index - back >= 0; back += 1) {
    if (/\blabels?\b|ラベル|LABEL/.test(lines[index - back])) return true;
    if (
      back > 0 &&
      /^(?:export |async |function |test\()/.test(lines[index - back])
    ) {
      return false;
    }
  }
  return false;
}

function mentionsOnLine(line, lines, index, file) {
  const names = [
    ...namesAfterLabel(line),
    ...namesBeforeLabelWord(line),
    ...namesIn(
      line,
      `contains\\([^\\n]*labels[^\\n]*,\\s*['"](${HYPHENATED})['"]`,
    ),
    ...namesIn(line, `--add-label['"]?\\s*,\\s*['"](${HYPHENATED})['"]`),
    ...namesIn(line, `labels\\[\\]=(${HYPHENATED})`),
    ...namesIn(
      line,
      `\\b[A-Z0-9_]*LABEL[A-Z0-9_]*\\s*=\\s*['"](${HYPHENATED})['"]`,
    ),
  ];
  if (/label/i.test(line)) {
    names.push(...namesIn(line, `name:\\s*['"](${HYPHENATED})['"]`));
    const listed = line.match(/labels\s*:\s*\[[^\]]*\]/);
    if (listed) names.push(...namesIn(listed[0], `['"](${HYPHENATED})['"]`));
  }
  if (nearLabel(lines, index)) {
    names.push(...namesIn(line, `\\.includes\\(\\s*['"](${HYPHENATED})['"]`));
    const list = line.match(/\[[^\]]*\]\s*\.includes\(\s*label\b/);
    if (list) names.push(...namesIn(list[0], `['"](${HYPHENATED})['"]`));
    if (/label/i.test(line)) {
      names.push(...namesIn(line, `===?\\s*['"](${HYPHENATED})['"]`));
    }
  }
  if (file.startsWith(".github/workflows/")) {
    names.push(...namesInExcludedComment(line));
  }
  return names;
}

function walk(root, rel, out) {
  if (rel === REGISTRY_FILE) return;
  const abs = join(root, rel);
  let info;
  try {
    info = statSync(abs);
  } catch {
    return;
  }
  if (info.isFile()) {
    if (TEXT_FILE.test(rel)) out.push(rel);
    return;
  }
  if (!info.isDirectory()) return;
  for (const name of readdirSync(abs)) {
    if (name === "node_modules" || name === "dist") continue;
    walk(root, join(rel, name), out);
  }
}

function filesToScan(root) {
  const files = [];
  for (const dir of SCAN_DIRS) walk(root, dir, files);
  for (const file of SCAN_FILES) walk(root, file, files);
  return files;
}

export function collectLabelMentions(root = repoRoot()) {
  const mentions = [];
  for (const file of filesToScan(root)) {
    const lines = readFileSync(join(root, file), "utf8").split("\n");
    const sections = [];
    for (let i = 0; i < lines.length; i += 1) {
      if (/^#{2,3} ラベル\s*$/.test(lines[i])) {
        let end = i + 1;
        while (end < lines.length && !/^#{1,3} /.test(lines[end])) end += 1;
        sections.push([i, end]);
      }
    }
    lines.forEach((line, index) => {
      const names = mentionsOnLine(line, lines, index, file);
      if (sections.some(([start, end]) => index >= start && index < end)) {
        names.push(...namesInLabelSection(line));
      }
      for (const name of names) {
        mentions.push({ name, file, line: index + 1 });
      }
    });
  }
  return mentions;
}

export function labelDrift(root = repoRoot()) {
  const known = new Set(PR_LABELS.map((label) => label.name));
  const seen = new Set();
  const unregistered = [];
  const listed = new Set();
  for (const mention of collectLabelMentions(root)) {
    seen.add(mention.name);
    const key = `${mention.name}\0${mention.file}\0${mention.line}`;
    if (known.has(mention.name) || listed.has(key)) continue;
    listed.add(key);
    unregistered.push(mention);
  }
  unregistered.sort((a, b) =>
    `${a.file}:${a.line}:${a.name}`.localeCompare(
      `${b.file}:${b.line}:${b.name}`,
    ),
  );
  const unused = PR_LABELS.map((label) => label.name).filter(
    (name) => !seen.has(name),
  );
  return { unregistered, unused };
}

export function formatLabelDrift(drift) {
  const lines = ["ラベル台帳と、使われているラベル名がずれています。"];
  const unregistered = drift.unregistered ?? [];
  const unused = drift.unused ?? [];
  if (unregistered.length > 0) {
    lines.push("台帳に無いラベル:");
    for (const item of unregistered) {
      lines.push(`- ${item.name}（${item.file}:${item.line}）`);
    }
    lines.push(
      "直し方: scripts/pr-labels.mjsのPR_LABELSに、名前とautoMergeを足す。blockは付いていたら自動マージを止める。requireは無かったら止める。stampは成功のあとで付ける。noneはこの判定では見ない。",
    );
  }
  if (unused.length > 0) {
    lines.push("台帳だけにあるラベル:");
    for (const name of unused) lines.push(`- ${name}`);
    lines.push(
      "直し方: .github、docs、scripts、.claude、.agents、AGENTS.mdのどれかにその名前を書くか、PR_LABELSからその行を消す。",
    );
  }
  lines.push(
    "拾う書き方: 文書の「ラベル`名前`」（ハイフンを含む名前）、`名前`ラベル、workflowの対象外コメント、labelsの比較、labels.includes、LABEL定数。台帳のファイル自身は見ない。",
  );
  return lines.join("\n");
}
