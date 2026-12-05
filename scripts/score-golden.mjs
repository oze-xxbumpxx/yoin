import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { judgeDiffSize } from "./check-diff-size.mjs";
import { secretKinds } from "./check-secrets.mjs";
import { failureJson } from "./format-failure.mjs";
import { violations } from "./review-new-dependencies.mjs";

const CASES = new URL(
  "../docs/verification/golden/cases.json",
  import.meta.url,
);

export function buildSample(name) {
  const aws = (prefix, count) => prefix + "A".repeat(count);
  const akia = aws("AK" + "IA", 16);
  if (name === "ghp") return "gh" + "p_" + "a".repeat(36);
  if (name === "akia") return akia;
  if (name === "asia") return aws("AS" + "IA", 16);
  if (name === "akia-lower") return aws("ak" + "ia", 16);
  if (name === "akia-15") return aws("AK" + "IA", 15);
  if (name === "akia-17") return aws("AK" + "IA", 17);
  if (name === "akia-before") return "x" + akia;
  if (name === "akia-after") return akia + "Z";
  if (name === "uuid") return "00000000-0000-4000-8000-000000000000";
  if (name === "hash") return "ab".repeat(32);
  throw new Error(`unknown sample ${name}`);
}

function formatFails() {
  const dir = mkdtempSync(join(tmpdir(), "yoin-golden-"));
  const file = join(dir, "sample.mjs");
  writeFileSync(file, "export const trial={a:1}\n");
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  try {
    execFileSync("pnpm", ["exec", "prettier", "--check", file], {
      stdio: "ignore",
      env,
    });
    return false;
  } catch (error) {
    if (error.status === 1) return true;
    throw error;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function nodeTestFails(filePath) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  try {
    execFileSync("node", ["--test", filePath], { stdio: "ignore", env });
    return false;
  } catch {
    return true;
  }
}

export function caseFlagged(item) {
  if (item.kind === "secret") {
    return secretKinds(buildSample(item.build)).length > 0;
  }
  if (item.kind === "diff") {
    const numstat = `${item.added}\t0\t${item.path}`;
    return !judgeDiffSize({ numstat, labels: "" }).ok;
  }
  if (item.kind === "format") return formatFails();
  if (item.kind === "node-test") return nodeTestFails(item.path);
  if (item.kind === "license") {
    return (
      violations([
        {
          change_type: "added",
          name: item.name,
          version: "1.0.0",
          license: item.license,
          vulnerabilities: [],
        },
      ]).length > 0
    );
  }
  if (item.kind === "repair")
    return failureJson(item.log).check === item.problemCheck;
  throw new Error(`unknown kind ${item.kind}`);
}

export function scoreCases(cases) {
  const misses = [];
  const falsePositives = [];
  for (const item of cases) {
    const flagged = caseFlagged(item);
    if (item.expect === "ng" && !flagged) misses.push(item.id);
    if (item.expect === "ok" && flagged) falsePositives.push(item.id);
  }
  return { misses, falsePositives };
}

export function loadCases() {
  return JSON.parse(readFileSync(CASES, "utf8")).cases;
}

function main() {
  const result = scoreCases(loadCases());
  console.log(`見逃し ${result.misses.length}`);
  console.log(`誤検知 ${result.falsePositives.length}`);
  if (result.misses.length > 0) console.log(result.misses.join(" "));
  if (result.falsePositives.length > 0)
    console.log(result.falsePositives.join(" "));
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main();
}
