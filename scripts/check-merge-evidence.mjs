#!/usr/bin/env node
// PR本文の「マージに必要な証拠」が、あるか、空でないかだけを見る。中身の正しさは見ない。

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const HEADING = "マージに必要な証拠";
const SKIP_LABEL = "skip-merge-evidence";

/**
 * @param {string | null | undefined} body
 * @param {string[]} labels
 * @returns {'missing' | 'empty' | null}
 */
function withoutAutoFooter(body) {
  let text = String(body ?? "");
  const end = text.indexOf("<!-- CURSOR_AGENT_PR_BODY_END -->");
  if (end !== -1) text = text.slice(0, end);
  const footer = text.search(/<div>\s*<a\b[^>]*https:\/\/cursor\.com\//i);
  if (footer !== -1) text = text.slice(0, footer);
  return text;
}

export function mergeEvidenceIssue(body, labels = []) {
  if (labels.some((label) => label.trim() === SKIP_LABEL)) return null;
  const lines = withoutAutoFooter(body).split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === `## ${HEADING}`);
  if (start === -1) return "missing";
  const section = [];
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,2}\s+\S/.test(line)) break;
    section.push(line);
  }
  const text = section.join("\n").replace(/<!--[\s\S]*?-->/g, "");
  return text.trim() === "" ? "empty" : null;
}

function labelsFromEnv(value) {
  return String(value ?? "")
    .split(",")
    .map((label) => label.trim())
    .filter(Boolean);
}

function main() {
  const issue = mergeEvidenceIssue(
    process.env.PR_BODY,
    labelsFromEnv(process.env.PR_LABELS),
  );
  if (issue === "missing") {
    console.error(
      `「${HEADING}」の節が無い。中身の正しさは見ていない。元のIssueに節が無く、このPRにも節を置けないときは、ラベル ${SKIP_LABEL} を付ける。`,
    );
    process.exitCode = 1;
    return;
  }
  if (issue === "empty") {
    console.error(
      `「${HEADING}」の節が空。結果か、「対象外」と理由を書く。HTMLコメントだけは空とみなす。中身の正しさは見ていない。`,
    );
    process.exitCode = 1;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  main();
