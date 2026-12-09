import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const ALLOWED_LICENSES = new Set([
  "MIT",
  "Apache-2.0",
  "ISC",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "0BSD",
  "Unlicense",
  "CC0-1.0",
]);

const BLOCKING = new Set(["high", "critical"]);

export function licenseAllowed(license) {
  const ids = String(license ?? "").match(/[A-Za-z0-9.+-]+/g) ?? [];
  const names = ids.filter(
    (id) => id !== "OR" && id !== "AND" && id !== "WITH",
  );
  if (names.length === 0) return false;
  return names.every((id) => ALLOWED_LICENSES.has(id));
}

export function violations(changes) {
  const problems = [];
  for (const change of changes ?? []) {
    if (change.change_type !== "added") continue;
    const name = `${change.name ?? "unknown"}@${change.version ?? ""}`;
    // 依存関係グラフは、GitHub Actions（ecosystem=actions）のライセンスを返さない（2026-12-09、PR #281で確かめた）。
    // 値が無いactionsだけライセンスを見ず、脆弱性は見る。ライセンスが付いていれば、ほかと同じに見る。
    const actionsWithoutLicense =
      change.ecosystem === "actions" &&
      String(change.license ?? "").trim() === "";
    if (!actionsWithoutLicense && !licenseAllowed(change.license))
      problems.push(`${name}: license ${change.license || "unknown"}`);
    for (const vuln of change.vulnerabilities ?? []) {
      const severity = String(vuln.severity ?? "").toLowerCase();
      if (BLOCKING.has(severity)) problems.push(`${name}: ${severity}`);
    }
  }
  return problems;
}

export function graphDisabled(status, body) {
  if (status !== 403 && status !== 404 && status !== 422) return false;
  const text = String(body);
  if (/dependency graph|not supported|disabled/i.test(text)) return true;
  // 2026-12-05に、このリポジトリの比較APIはグラフ無効のとき本文が {"message":"Forbidden"} だけだった。
  // Resource not accessible や rate limit は別の本文なので、ここではスキップしない。
  return status === 403 && /"message"\s*:\s*"Forbidden"/i.test(text);
}

async function main() {
  const base = process.env.BASE_REF ?? "";
  const head = process.env.HEAD_SHA ?? "";
  const token = process.env.GITHUB_TOKEN ?? "";
  const repo = process.env.GITHUB_REPOSITORY ?? "";
  if (base === "" || head === "" || token === "" || repo === "") {
    console.log("比較に必要な環境が無いので、新しい依存は見ない");
    return;
  }
  const url = `https://api.github.com/repos/${repo}/dependency-graph/compare/${base}...${head}`;
  const response = await fetch(url, {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
  const body = await response.text();
  if (graphDisabled(response.status, body)) {
    const note =
      "依存の比較APIは403 Forbiddenを返した。このリポジトリでは依存関係グラフが無効なときの応答なので、検査はスキップする。別の403本文は失敗にする。SettingsのCode securityでDependency graphを有効にすると、このステップが検査を始める。";
    console.log(note);
    if (process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- ${note}\n`);
    return;
  }
  if (!response.ok) {
    console.error(`依存の比較に失敗した: ${response.status}`);
    process.exitCode = 1;
    return;
  }
  const problems = violations(JSON.parse(body));
  if (problems.length === 0) {
    console.log("新しい依存に、許可外のライセンスとhigh以上は無い");
    return;
  }
  for (const problem of problems) console.error(problem);
  process.exitCode = 1;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await main();
}
