// --fix で消える規則だけを入れる。今の no-debugger、no-unreachable、boundaries/* は消えない。
export const FIXABLE_LINT_RULES = new Set();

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
  const json = {
    layer: hit ? hit[1] : "static",
    check,
    message: firstMessage(rows, hit),
    path: located.path,
    line: located.line,
  };
  return finish(json, rows);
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
  return /error|FAIL|失敗|Code style issues|\[warn\]|差分は\d+行|github-token|private-key|aws-access-key-id|: license |: high\b|: critical\b/i.test(
    row.text,
  );
}

function passed(row) {
  return row.text.startsWith("✔") || row.text.startsWith("✓");
}

function isSummary(text) {
  return /^(?:[✗✓]\s*)?FAIL: [\w-]+\s*$/.test(text.trim());
}

function firstMessage(rows, hit) {
  const candidates = rows.filter((row) => !passed(row));
  const index = hit
    ? candidates.findIndex((item) => hit[2].test(`${item.step}\n${item.text}`))
    : -1;
  let chosen = index >= 0 ? candidates[index] : null;
  if (chosen && isSummary(chosen.text)) {
    const at = rows.indexOf(chosen);
    const diagnostic = gateDiagnostics(rows, at)[0];
    if (diagnostic) chosen = diagnostic;
  }
  const fallback = candidates.find((item) =>
    /error|FAIL|失敗|Code style/i.test(item.text),
  );
  const text = redact((chosen || fallback)?.text || "失敗の行が無い");
  return text.slice(0, 180);
}

function gateDiagnostics(rows, summaryIndex) {
  const found = [];
  for (let i = summaryIndex - 1; i >= 0; i -= 1) {
    const row = rows[i];
    if (/^── gate:/.test(row.text)) break;
    if (passed(row) || isSummary(row.text)) continue;
    if (/error|\[warn\]|Code style issues/i.test(row.text)) found.push(row);
  }
  return found.reverse();
}

function locate(rows, hit) {
  const start = hit
    ? rows.findIndex(
        (row) => !passed(row) && hit[2].test(`${row.step}\n${row.text}`),
      )
    : -1;
  let from = start === -1 ? 0 : start;
  if (start > 0) {
    for (let i = start - 1; i >= 0; i -= 1) {
      if (/^── gate:/.test(rows[i].text)) break;
      from = i;
    }
  }
  const window = rows.slice(from);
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

function finish(json, rows) {
  const formatFiles = warnFiles(rows);
  if (json.check === "format" && formatFiles.length > 0) {
    const shown = formatFiles.slice(0, 20);
    const rest = formatFiles.length - shown.length;
    const tail = rest > 0 ? ` ほか${rest}件` : "";
    json.path = shown[0];
    json.message = `整形が崩れている。pnpm exec prettier --write ${shown.join(" ")}${tail}`;
  }
  if (json.check === "Quality") {
    const guessed = guessCheck(rows);
    if (guessed) {
      json.check = guessed.check;
      json.layer = guessed.layer;
    }
  }
  if (json.check === "lint") {
    const repair = lintRepair(rows);
    if (repair) {
      json.path = repair.path;
      json.line = repair.line;
      json.message = repair.message;
    }
  }
  if (!json.path) {
    const file = rows
      .map((row) => row.text.trim())
      .find((text) => /^[\w./-]+\.(?:ts|tsx|mjs|js|yml|yaml)$/.test(text));
    if (file) json.path = file;
  }
  if (!json.message || json.message === "失敗の行が無い") {
    json.message = lastUseful(rows) || "ログを読めなかった";
  }
  const limit = json.check === "format" || json.check === "lint" ? 2000 : 180;
  json.message = redact(json.message).slice(0, limit);
  return json;
}

function warnFiles(rows) {
  const files = [];
  for (const row of rows) {
    const match = row.text.match(
      /\[warn\]\s+([\w./-]+\.(?:mjs|js|ts|tsx|yml|yaml))/,
    );
    if (match && !files.includes(match[1])) files.push(match[1]);
  }
  return files;
}

function lintRepair(rows) {
  const findings = [];
  let current = null;
  for (const row of rows) {
    const text = row.text.trim();
    if (text === "") continue;
    if (/^\d+:\d+\s+error\s+\S/.test(text)) {
      const error = text.match(/^(\d+):\d+\s+error\s+\S.*\s([\w/@-]+)$/);
      if (error && current) {
        findings.push({
          path: current,
          line: Number(error[1]),
          rule: error[2],
        });
      }
      continue;
    }
    const header = lintFile(text);
    if (header) {
      current = header;
      continue;
    }
    if (isUnparsedHeader(text)) current = null;
  }
  if (findings.length === 0) return null;
  const rules = unique(findings.map((item) => item.rule));
  const fixableRules = rules.filter((rule) => FIXABLE_LINT_RULES.has(rule));
  const stuckRules = rules.filter((rule) => !FIXABLE_LINT_RULES.has(rule));
  const files = unique(
    findings
      .filter((item) => FIXABLE_LINT_RULES.has(item.rule))
      .map((item) => item.path),
  );
  if (files.length === 0) {
    return {
      path: findings[0].path,
      line: findings[0].line,
      message: `規則${stuckRules.join("、")}は--fixで直らない。手で直さず止まって持ち主に聞く。`,
    };
  }
  const shown = files.slice(0, 20);
  const rest = files.length - shown.length;
  const tail = rest > 0 ? ` ほか${rest}件` : "";
  const stuck = stuckRules.length
    ? `直らない規則は${stuckRules.join("、")}。`
    : "";
  const first = findings.find((item) => item.path === shown[0]);
  return {
    path: shown[0],
    line: first ? first.line : null,
    message: `直せる規則は${fixableRules.join("、")}。${stuck}pnpm exec eslint --fix ${shown.map(shellQuote).join(" ")}${tail}。--fixのあともerrorが残ったら、手で直さず止まって持ち主に聞く。`,
  };
}

function shellQuote(path) {
  return `'${path.replaceAll("'", `'\\''`)}'`;
}

function isUnparsedHeader(text) {
  if (/^\d+:\d+\s+error\b/.test(text)) return false;
  if (/^[✖✓]/.test(text)) return false;
  if (text.startsWith("[warn]")) return false;
  if (/\[[^\]]+\]/.test(text) && /[\\/]/.test(text)) return true;
  return /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(text);
}

function lintFile(text) {
  const ext = "ts|tsx|mts|cts|js|jsx|mjs|cjs";
  const fileName = new RegExp(`^[\\w./\\[\\]-]+\\.(?:${ext})$`);
  if (!text.startsWith("/") && fileName.test(text)) return text;
  if (!text.startsWith("/") || !fileName.test(text.slice(1))) return null;
  const roots = ["apps/", "scripts/", "src/", "tests/", "db/"];
  let best = null;
  for (const root of roots) {
    const at = text.lastIndexOf(`/${root}`);
    if (at < 0) continue;
    const rel = text.slice(at + 1);
    if (!best || rel.length > best.length) best = rel;
  }
  if (best) return best;
  const marker = "/yoin/";
  const at = text.lastIndexOf(marker);
  if (at < 0) return null;
  const rel = text.slice(at + marker.length);
  if (new RegExp(`^[\\w./\\[\\]-]+\\.(?:${ext})$`).test(rel)) return rel;
  return null;
}

function unique(items) {
  const found = [];
  for (const item of items) {
    if (!found.includes(item)) found.push(item);
  }
  return found;
}

function guessCheck(rows) {
  const blob = rows.map((row) => row.text).join("\n");
  if (/error TS\d+/.test(blob)) return { check: "type-check", layer: "static" };
  if (/\bFAIL\b/.test(blob) && /\.test\./.test(blob)) {
    return { check: "test", layer: "dynamic" };
  }
  if (/\d+:\d+\s+error\b/.test(blob)) return { check: "lint", layer: "static" };
  return null;
}

function lastUseful(rows) {
  const useful = rows
    .map((row) => row.text)
    .filter(
      (text) =>
        text &&
        !/^##\[(group|endgroup)\]/.test(text) &&
        !/^(shell:|env:)/.test(text),
    );
  return useful.slice(-2).join(" ");
}

function redact(text) {
  return text
    .replace(/ghp_[A-Za-z0-9]+/g, "[redacted]")
    .replace(/github_pat_[A-Za-z0-9_]+/g, "[redacted]")
    .replace(/-----BEGIN [A-Z ]*KEY-----/g, "[redacted]");
}
