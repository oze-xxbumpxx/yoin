import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export function dynamicGapLines({ fastCheck, contract, mutation, playwright }) {
  const line = (name, connected) =>
    `- ${name}: ${connected ? "接続済み" : "未接続"}`;
  return [
    line("性質（fast-check）", fastCheck),
    line("APIの形（契約）", contract),
    line("変異試験", mutation),
    line("E2E（Playwright）", playwright),
  ].join("\n");
}

function packageJson() {
  try {
    return JSON.parse(readFileSync("package.json", "utf8"));
  } catch {
    return {};
  }
}

export function currentDynamicGaps(exists = existsSync) {
  const pkg = packageJson();
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const scripts = pkg.scripts ?? {};
  return dynamicGapLines({
    fastCheck: Object.hasOwn(deps, "fast-check"),
    contract:
      exists("tests/contract") || typeof scripts["test:contract"] === "string",
    mutation:
      exists("stryker.config.json") ||
      typeof scripts["test:mutation"] === "string",
    playwright: exists("playwright.config.ts"),
  });
}

function main() {
  const lines = `${currentDynamicGaps()}\n`;
  console.log(lines.trimEnd());
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main();
