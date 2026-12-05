const CHECKS = [
  ["test", "dynamic", /FAIL: test\b|Playwright tests/],
  ["lint", "static", /FAIL: lint\b/],
  ["type-check", "static", /FAIL: type-check/],
  ["harness", "static", /FAIL: harness/],
  [
    "format",
    "static",
    /Code style issues|\[warn\] [\w./-]+\.(?:mjs|js|ts|tsx|yml|yaml)/,
  ],
  ["secret", "static", /private-key|github-token|aws-access-key-id/],
  ["diff-size", "static", /上限400行|差分は\d+行で/],
  ["dependency", "static", /依存の比較に失敗|: license |: high\b|: critical\b/],
];

export function failureJson(log) {
  const rows = String(log ?? "")
    .replace(/^\uFEFF/, "")
    .replace(/\u001b\[[0-9;]*m/g, "")
    .split("\n")
    .map(parseRow)
    .filter((row) => row.text !== "");
  const check = detectCheck(rows);
  const hit = CHECKS.find((item) => item[0] === check);
  const located = locate(rows, hit);
  return {
    layer: hit ? hit[1] : "static",
    check,
    message: firstMessage(rows, hit),
    path: located.path,
    line: located.line,
  };
}

function parseRow(line) {
  const parts = line.split("\t");
  const text = parts.length >= 3 ? parts.slice(2).join("\t") : line;
  return {
    step: parts.length >= 2 ? parts[1] : "",
    text: text
      .replace(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z\s*/, "")
      .replace(/^##\[error\]/, "")
      .trim(),
  };
}

function detectCheck(rows) {
  const blob = rows
    .filter((row) => !passed(row) && signal(row))
    .map((row) => `${row.step}\n${row.text}`)
    .join("\n");
  for (const [check, , pattern] of CHECKS) {
    if (pattern.test(blob)) return check;
  }
  return "Quality";
}

function signal(row) {
  return /error|FAIL|失敗|Code style issues|\[warn\]|差分は\d+行|github-token|private-key|aws-access-key-id/i.test(
    row.text,
  );
}

function passed(row) {
  return row.text.startsWith("✔") || row.text.startsWith("✓");
}

function firstMessage(rows, hit) {
  const candidates = rows.filter((row) => !passed(row));
  const matched = hit
    ? candidates.find((item) => hit[2].test(`${item.step}\n${item.text}`))
    : null;
  const fallback = rows.find((item) =>
    /error|FAIL|失敗|Code style/i.test(item.text),
  );
  const text = redact((matched || fallback)?.text || "失敗の行が無い");
  return text.slice(0, 180);
}

function locate(rows, hit) {
  const start = hit
    ? rows.findIndex(
        (row) => !passed(row) && hit[2].test(`${row.step}\n${row.text}`),
      )
    : -1;
  const window = start === -1 ? rows : rows.slice(start);
  const focused = window.filter(
    (row) =>
      (hit && hit[2].test(`${row.step}\n${row.text}`)) ||
      /error|FAIL|失敗|Code style/i.test(row.text),
  );
  return findLocation(focused);
}

function findLocation(rows) {
  const file = "[\\w./-]+\\.(?:ts|tsx|mjs|js|yml|yaml|json|md)";
  let pathOnly = null;
  for (const row of rows) {
    const paren = row.text.match(new RegExp(`(${file})\\((\\d+),`));
    if (paren) return { path: paren[1], line: Number(paren[2]) };
    const colon = row.text.match(new RegExp(`(${file}):(\\d+)`));
    if (colon) return { path: colon[1], line: Number(colon[2]) };
    if (!pathOnly) {
      const bare = row.text.match(new RegExp(`(${file})\\b`));
      if (bare) pathOnly = bare[1];
    }
  }
  return { path: pathOnly, line: null };
}

function redact(text) {
  return text
    .replace(/ghp_[A-Za-z0-9]+/g, "[redacted]")
    .replace(/github_pat_[A-Za-z0-9_]+/g, "[redacted]")
    .replace(/-----BEGIN [A-Z ]*KEY-----/g, "[redacted]");
}
