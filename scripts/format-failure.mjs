const CHECKS = [
  ["test", "dynamic", /FAIL: test\b|Playwright tests/],
  ["lint", "static", /FAIL: lint\b/],
  ["type-check", "static", /FAIL: type-check/],
  ["harness", "static", /FAIL: harness/],
  ["format", "static", /prettier|format:check|Code style issues/i],
  ["secret", "static", /秘密の値の形|private-key|github-token/],
  ["diff-size", "static", /上限400行|差分は\d+行で/],
  ["dependency", "static", /license |high以上|依存の比較/],
];

export function failureJson(log) {
  const rows = String(log ?? "")
    .split("\n")
    .map(parseRow)
    .filter((row) => row.text !== "");
  const check = detectCheck(rows);
  const hit = CHECKS.find((item) => item[0] === check);
  const located = locate(rows);
  return {
    layer: hit ? hit[1] : "static",
    check,
    message: firstMessage(rows),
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
  const blob = rows.map((row) => `${row.step}\n${row.text}`).join("\n");
  for (const [check, , pattern] of CHECKS) {
    if (pattern.test(blob)) return check;
  }
  return "Quality";
}

function firstMessage(rows) {
  const row = rows.find((item) =>
    /error|FAIL|失敗|Code style/i.test(item.text),
  );
  const text = redact(row ? row.text : "失敗の行が無い");
  return text.slice(0, 180);
}

function locate(rows) {
  for (const row of rows) {
    const match = row.text.match(
      /([\w./-]+\.(?:ts|tsx|mjs|js|yml|yaml|json)):(\d+)/,
    );
    if (match) return { path: match[1], line: Number(match[2]) };
  }
  return { path: null, line: null };
}

function redact(text) {
  return text
    .replace(/ghp_[A-Za-z0-9]+/g, "[redacted]")
    .replace(/github_pat_[A-Za-z0-9_]+/g, "[redacted]")
    .replace(/-----BEGIN [A-Z ]*KEY-----/g, "[redacted]");
}
