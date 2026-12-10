import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const ci = readFileSync(resolve(".github/workflows/ci.yml"), "utf8");
const deploy = readFileSync(resolve(".github/workflows/deploy.yml"), "utf8");
const validSha = "0123456789abcdef0123456789abcdef01234567";
let fixture: string;
let sequence = 0;

beforeEach(() => {
  mkdirSync("dist", { recursive: true });
  fixture = mkdtempSync(resolve("dist/deploy-workflow-test-"));
});
afterEach(() => rmSync(fixture, { force: true, recursive: true }));

function extractBetween(source: string, start: string, end: string): string {
  const first = source.indexOf(start);
  const last = source.indexOf(end, first + start.length);
  expect(first).toBeGreaterThanOrEqual(0);
  expect(last).toBeGreaterThan(first);
  return source.slice(first + start.length, last);
}

function extractScriptAfterRun(source: string, start: string): string {
  const first = source.indexOf(start);
  expect(first).toBeGreaterThanOrEqual(0);
  return source.slice(first + "        run: |\n".length);
}

function outputValue(output: string, name: string): string | null {
  return output.match(new RegExp(`^${name}=(.*)$`, "mu"))?.[1] ?? null;
}

function runExtracted(prefix: string, start: string, end: string | null, extension: string, command: string[], env: Record<string, string>) {
  sequence += 1;
  const base = `${prefix}-${sequence}`;
  const scriptPath = join(fixture, `${base}.${extension}`);
  const outputPath = join(fixture, `${base}.out`);
  const summaryPath = join(fixture, `${base}.summary`);
  writeFileSync(scriptPath, end === null ? extractScriptAfterRun(deploy, start) : extractBetween(deploy, start, end));
  writeFileSync(outputPath, "");
  writeFileSync(summaryPath, "");
  const result = spawnSync(command[0], [...command.slice(1), scriptPath], {
    cwd: fixture,
    encoding: "utf8",
    env: {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      HOME: fixture,
      GITHUB_OUTPUT: outputPath,
      GITHUB_STEP_SUMMARY: summaryPath,
      ...env,
    },
  });
  return { result, output: readFileSync(outputPath, "utf8"), summary: readFileSync(summaryPath, "utf8") };
}

function runTrigger(env: Record<string, string>) {
  return runExtracted(
    "trigger",
    "        run: |\n",
    "\n\n      - uses: actions/checkout@v6",
    "sh",
    ["bash"],
    env,
  );
}

function triggerEnv(overrides: Record<string, string> = {}) {
  return {
    RUN_CONCLUSION: "success",
    RUN_EVENT: "push",
    RUN_HEAD_BRANCH: "main",
    RUN_HEAD_SHA: validSha,
    DEPLOY_PRODUCTION: "true",
    ...overrides,
  };
}

function git(args: string[]): string {
  return execFileSync("git", args, { cwd: fixture, encoding: "utf8" }).trim();
}

function writeFixture(path: string, contents: string) {
  mkdirSync(join(fixture, dirname(path)), { recursive: true });
  writeFileSync(join(fixture, path), contents);
}

function commitFixture(path: string, contents: string, message: string) {
  writeFixture(path, contents);
  git(["add", path]);
  git(["-c", "user.name=Deploy Test", "-c", "user.email=deploy-test@example.invalid", "commit", "-q", "-m", message]);
  return git(["rev-parse", "HEAD"]);
}

function mergeFixture(branch: string, path: string, contents: string): string {
  git(["switch", "-q", "-c", branch]);
  commitFixture(path, contents, `change ${branch}`);
  git(["switch", "-q", "main"]);
  git(["-c", "user.name=Deploy Test", "-c", "user.email=deploy-test@example.invalid", "merge", "-q", "--no-ff", branch, "-m", `merge ${branch}`]);
  return git(["rev-parse", "HEAD"]);
}

function initRepository() {
  git(["init", "-q", "-b", "main", fixture]);
  commitFixture("src/app.ts", "export const version = 1;\n", "initial");
}

function runDeployScript(env: Record<string, string>) {
  return runExtracted("deploy", "        run: |\n          set -euo pipefail\n          current", null, "sh", ["bash"], env);
}

function installDeployFakes() {
  const gh = join(fixture, "gh");
  writeFileSync(gh, [
    "#!/bin/bash",
    'if [ "$1" = "api" ] && [[ "$2" == repos/*/commits/main ]]; then',
    "  printf '%s\\n' \"$FAKE_CURRENT\"",
    'elif [ "$1" = "api" ] && [[ "$2" == repos/*/compare/* ]]; then',
    "  printf '%s' \"$FAKE_COMPARISON\"",
    "else",
    '  echo "unexpected gh call" >&2',
    "  exit 1",
    "fi",
  ].join("\n"));
  chmodSync(gh, 0o755);
  const pnpm = join(fixture, "pnpm");
  writeFileSync(pnpm, ["#!/bin/bash", "printf '%s\\n' \"$*\" > \"$PNPM_CALLS\""].join("\n"));
  chmodSync(pnpm, 0o755);
}

function runFreshness(current: string, comparison: string) {
  installDeployFakes();
  const callsPath = join(fixture, "pnpm-calls");
  const outcome = runDeployScript({
    PATH: `${fixture}:${process.env.PATH ?? "/usr/bin:/bin"}`,
    GITHUB_REPOSITORY: "oze-xxbumpxx/yoin",
    TARGET_SHA: validSha,
    FAKE_CURRENT: current,
    FAKE_COMPARISON: comparison,
    PNPM_CALLS: callsPath,
  });
  return { outcome, callsPath };
}

function runDiffGate(sha: string) {
  return runExtracted(
    "diff",
    "node --input-type=module <<'EOF'\n",
    "\n          EOF",
    "mjs",
    [process.execPath],
    { RUN_HEAD_SHA: sha },
  );
}

it("C05 keeps pull request checks local and wires the required test layers", () => {
  expect(ci).toContain("permissions:\n  contents: read");
  expect(ci).toContain("bash .claude/scripts/run-quality-gates.sh");
  expect(ci).toContain("run: pnpm test:integration");
  expect(ci).toContain("pnpm exec playwright test --list");
  expect(ci).toContain("pnpm exec playwright test");
  expect(ci).not.toMatch(/\$\{\{\s*secrets\./u);
  expect(ci).not.toContain("CLOUDFLARE_API_TOKEN");
  expect(ci).not.toContain("void deploy");

  const packageJson: unknown = JSON.parse(readFileSync(resolve("package.json"), "utf8"));
  expect(packageJson).toMatchObject({
    scripts: {
      test: "vitest run",
      "test:integration": "node scripts/test-integration.ts",
    },
  });
  const vitest = readFileSync(resolve("vitest.config.ts"), "utf8");
  expect(vitest).toContain("**/tests/**/*.{test,spec}");
  expect(readFileSync(resolve("tests/contexts/notification/reminders.test.ts"), "utf8")).toContain('from "fast-check"');
});

describe("C05 deployment gate", () => {
  it.each([
    ["a failed CI run", { RUN_CONCLUSION: "failure" }, "CIが成功していないため配置しない"],
    ["a pull request CI run", { RUN_EVENT: "pull_request" }, "mainへのpushまたはrepository_dispatchのCIではないため配置しない"],
    ["a non-main CI run", { RUN_HEAD_BRANCH: "devin/example-1" }, "mainのCIではないため配置しない"],
    ["an unrecognized commit", { RUN_HEAD_SHA: "not-a-sha" }, "CIのcommitを解決できないため配置しない"],
    ["the repository switch being off", { DEPLOY_PRODUCTION: "false" }, "リポジトリ変数DEPLOY_PRODUCTIONがtrueではないため配置しない"],
  ])("rejects %s", (_name, overrides, message) => {
    const outcome = runTrigger(triggerEnv(overrides));
    expect(outcome.result.status).toBe(0);
    expect(outputValue(outcome.output, "candidate")).toBe("false");
    expect(outcome.summary).toContain(message);
  });

  it("accepts only a successful main push or dispatch CI run with the switch on", () => {
    for (const event of ["push", "repository_dispatch"]) {
      const outcome = runTrigger(triggerEnv({ RUN_EVENT: event }));
      expect(outcome.result.status).toBe(0);
      expect(outputValue(outcome.output, "candidate")).toBe("true");
      expect(outputValue(outcome.output, "sha")).toBe(validSha);
    }
  });

  it("skips a merge whose paths are all test files", () => {
    initRepository();
    const sha = mergeFixture("test-only", "tests/unit/example.test.ts", "export {};\n");
    const outcome = runDiffGate(sha);
    expect(outcome.result.status).toBe(0);
    expect(outcome.result.stderr).toBe("");
    expect(outputValue(outcome.output, "deploy")).toBe("false");
    expect(outcome.summary).toContain("試験だけのマージのため配置しない");
  });

  it("continues to deployment when the merge changes production or inspection files", () => {
    initRepository();
    const sha = mergeFixture("product-change", "src/app.ts", "export const version = 2;\n");
    const outcome = runDiffGate(sha);
    expect(outcome.result.status).toBe(0);
    expect(outcome.result.stderr).toBe("");
    expect(outputValue(outcome.output, "deploy")).toBe("true");
    expect(outcome.summary).toContain("配置に進む");
  });
});

describe("C05 deployment freshness", () => {
  it("deploys when the target is current main", () => {
    const { outcome, callsPath } = runFreshness(validSha, "");
    expect(outcome.result.status).toBe(0);
    expect(outcome.result.stderr).toBe("");
    expect(readFileSync(callsPath, "utf8")).toBe("exec void deploy\n");
  });

  it("deploys when newer commits are test-only", () => {
    const comparison = JSON.stringify({
      status: "ahead",
      files: [{ filename: "tests/unit/example.test.ts" }, { filename: ".claude/tests/auto-merge-eligibility.test.mjs" }],
    });
    const { outcome, callsPath } = runFreshness("f".repeat(40), comparison);
    expect(outcome.result.status).toBe(0);
    expect(outcome.result.stderr).toBe("");
    expect(readFileSync(callsPath, "utf8")).toBe("exec void deploy\n");
  });

  it("skips when a newer commit changes production or inspection files", () => {
    const comparison = JSON.stringify({ status: "ahead", files: [{ filename: "src/app.ts" }] });
    const { outcome, callsPath } = runFreshness("f".repeat(40), comparison);
    expect(outcome.result.status).toBe(0);
    expect(existsSync(callsPath)).toBe(false);
    expect(outcome.summary).toContain("mainに配置対象の新しいcommitがあるため配置を飛ばす");
  });

  it("skips when the target is not an ancestor of current main", () => {
    const comparison = JSON.stringify({ status: "diverged", files: [] });
    const { outcome, callsPath } = runFreshness("f".repeat(40), comparison);
    expect(outcome.result.status).toBe(0);
    expect(existsSync(callsPath)).toBe(false);
    expect(outcome.summary).toContain("mainに配置対象の新しいcommitがあるため配置を飛ばす");
  });

  it("skips when the compare file list can be truncated", () => {
    const files = Array.from({ length: 300 }, (_, index) => ({ filename: `tests/unit/example-${index}.test.ts` }));
    const comparison = JSON.stringify({ status: "ahead", files });
    const { outcome, callsPath } = runFreshness("f".repeat(40), comparison);
    expect(outcome.result.status).toBe(0);
    expect(existsSync(callsPath)).toBe(false);
    expect(outcome.summary).toContain("mainに配置対象の新しいcommitがあるため配置を飛ばす");
  });
});

it("C05 skips deployment without credentials and uses only the approved secret", () => {
  expect(deploy).toContain('if [ -z "${CLOUDFLARE_API_TOKEN:-}" ]; then');
  expect(deploy).toContain("CLOUDFLARE_API_TOKENが無いため配置を飛ばす");
  expect(deploy).toContain("VAPID_PUBLIC_KEYが無いため配置を飛ばす");
  expect(deploy).toContain("ready=false");

  const secretNames = Array.from(deploy.matchAll(/secrets\.([A-Z0-9_]+)/gu), (match) => match[1]);
  expect(Array.from(new Set(secretNames))).toEqual(["CLOUDFLARE_API_TOKEN"]);
  expect(deploy).toContain("VAPID_PUBLIC_KEY: ${{ vars.VAPID_PUBLIC_KEY }}");
});

it("C05 deploys only after the gate and credentials succeed", () => {
  expect(deploy).toContain('workflows: ["CI"]');
  expect(deploy).not.toContain("pull_request:");
  expect(deploy).not.toContain("workflow_dispatch:");
  expect(deploy).toContain("needs: [gate, credentials]");
  expect(deploy).toContain("if: needs.gate.outputs.deploy == 'true' && needs.credentials.outputs.ready == 'true'");
  expect(deploy).toContain("ref: ${{ needs.gate.outputs.sha }}");
  expect(deploy).toContain("GH_TOKEN: ${{ github.token }}");
  expect(deploy).toContain('current="$(gh api "repos/${GITHUB_REPOSITORY}/commits/main" --jq .sha)"');
  expect(deploy).toContain("/compare/${TARGET_SHA}...${current}");
  expect(deploy).toContain('if [ "$status" != "ahead" ] || [ "$non_test" != "0" ] || [ "$file_count" -ge 300 ]; then');
  expect(deploy).toContain("mainに配置対象の新しいcommitがあるため配置を飛ばす");
  expect(deploy).toContain("pnpm exec void deploy");
  expect(deploy).not.toContain("d1 execute");
  expect(deploy).not.toContain("migrations apply");
  expect(deploy).not.toContain("--remote");
  expect(deploy).not.toContain("staging");
});
