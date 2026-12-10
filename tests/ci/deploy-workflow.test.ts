import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

function extractBetween(
  source: string,
  start: string,
  end: string,
  searchFrom = 0,
): string {
  const first = source.indexOf(start, searchFrom);
  const last = source.indexOf(end, first + start.length);
  expect(first).toBeGreaterThanOrEqual(0);
  expect(last).toBeGreaterThan(first);
  return source.slice(first + start.length, last);
}

function outputValue(output: string, name: string): string | null {
  return output.match(new RegExp(`^${name}=(.*)$`, "mu"))?.[1] ?? null;
}

function runExtracted(
  prefix: string,
  start: string,
  end: string,
  extension: string,
  command: string[],
  env: Record<string, string>,
  searchFrom = 0,
) {
  sequence += 1;
  const base = `${prefix}-${sequence}`;
  const scriptPath = join(fixture, `${base}.${extension}`);
  const outputPath = join(fixture, `${base}.out`);
  const summaryPath = join(fixture, `${base}.summary`);
  writeFileSync(scriptPath, extractBetween(deploy, start, end, searchFrom));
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
  return {
    result,
    output: readFileSync(outputPath, "utf8"),
    summary: readFileSync(summaryPath, "utf8"),
  };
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

function runCredentials(env: Record<string, string>) {
  return runExtracted(
    "credentials",
    "        run: |\n",
    "\n\n  deploy:",
    "sh",
    ["bash"],
    env,
    deploy.indexOf("  credentials:"),
  );
}

function credentialsEnv(overrides: Record<string, string> = {}) {
  return {
    CLOUDFLARE_API_TOKEN: "test-only-token",
    CLOUDFLARE_ACCOUNT_ID: "test-only-account-id",
    SEND_LOG_D1_ID: "test-only-send-log-d1-id",
    VAPID_PUBLIC_KEY: "test-only-vapid-public-key",
    ...overrides,
  };
}

function extractedRunScript(stepName: string): string {
  const stepStart = deploy.indexOf(`      - name: ${stepName}`);
  expect(stepStart).toBeGreaterThanOrEqual(0);
  const nextStep = deploy.indexOf("\n      - name:", stepStart + 1);
  const block = deploy.slice(
    stepStart,
    nextStep === -1 ? deploy.length : nextStep,
  );
  const marker = "        run: |\n";
  const scriptStart = block.indexOf(marker);
  expect(scriptStart).toBeGreaterThanOrEqual(0);
  return block
    .slice(scriptStart + marker.length)
    .split("\n")
    .map((line) => (line.startsWith("          ") ? line.slice(10) : line))
    .join("\n")
    .trimEnd();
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
  git([
    "-c",
    "user.name=Deploy Test",
    "-c",
    "user.email=deploy-test@example.invalid",
    "commit",
    "-q",
    "-m",
    message,
  ]);
  return git(["rev-parse", "HEAD"]);
}

function mergeFixture(branch: string, path: string, contents: string): string {
  git(["switch", "-q", "-c", branch]);
  commitFixture(path, contents, `change ${branch}`);
  git(["switch", "-q", "main"]);
  git([
    "-c",
    "user.name=Deploy Test",
    "-c",
    "user.email=deploy-test@example.invalid",
    "merge",
    "-q",
    "--no-ff",
    branch,
    "-m",
    `merge ${branch}`,
  ]);
  return git(["rev-parse", "HEAD"]);
}

function initRepository() {
  git(["init", "-q", "-b", "main", fixture]);
  commitFixture("src/app.ts", "export const version = 1;\n", "initial");
}

function installGhFake() {
  const gh = join(fixture, "gh");
  writeFileSync(
    gh,
    [
      "#!/bin/bash",
      'if [ "$1" = "api" ] && [[ "$2" == repos/*/commits/main ]]; then',
      "  printf '%s\n' \"$FAKE_CURRENT\"",
      'elif [ "$1" = "api" ] && [[ "$2" == repos/*/compare/* ]]; then',
      "  printf '%s' \"$FAKE_COMPARISON\"",
      "else",
      '  echo "unexpected gh call" >&2',
      "  exit 1",
      "fi",
    ].join("\n"),
  );
  chmodSync(gh, 0o755);
}

function runFreshnessScript(env: Record<string, string>) {
  installGhFake();
  sequence += 1;
  const base = `freshness-${sequence}`;
  const scriptPath = join(fixture, `${base}.sh`);
  const outputPath = join(fixture, `${base}.out`);
  const summaryPath = join(fixture, `${base}.summary`);
  writeFileSync(
    scriptPath,
    extractedRunScript("Check whether the target is still deployable"),
  );
  writeFileSync(outputPath, "");
  writeFileSync(summaryPath, "");
  const result = spawnSync("bash", [scriptPath], {
    cwd: fixture,
    encoding: "utf8",
    env: {
      PATH: `${fixture}:${process.env.PATH ?? "/usr/bin:/bin"}`,
      HOME: fixture,
      GITHUB_OUTPUT: outputPath,
      GITHUB_STEP_SUMMARY: summaryPath,
      GITHUB_REPOSITORY: "oze-xxbumpxx/yoin",
      TARGET_SHA: validSha,
      ...env,
    },
  });
  return {
    result,
    output: readFileSync(outputPath, "utf8"),
    summary: readFileSync(summaryPath, "utf8"),
  };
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

  const packageJson: unknown = JSON.parse(
    readFileSync(resolve("package.json"), "utf8"),
  );
  expect(packageJson).toMatchObject({
    scripts: {
      test: "vitest run",
      "test:integration": "node scripts/test-integration.ts",
    },
  });
  const vitest = readFileSync(resolve("vitest.config.ts"), "utf8");
  expect(vitest).toContain("**/tests/**/*.{test,spec}");
  expect(
    readFileSync(
      resolve("tests/contexts/notification/reminders.test.ts"),
      "utf8",
    ),
  ).toContain('from "fast-check"');
});

describe("C05 deployment gate", () => {
  it.each([
    [
      "a failed CI run",
      { RUN_CONCLUSION: "failure" },
      "CIが成功していないため配置しない",
    ],
    [
      "a pull request CI run",
      { RUN_EVENT: "pull_request" },
      "mainへのpushまたはrepository_dispatchのCIではないため配置しない",
    ],
    [
      "a non-main CI run",
      { RUN_HEAD_BRANCH: "devin/example-1" },
      "mainのCIではないため配置しない",
    ],
    [
      "an unrecognized commit",
      { RUN_HEAD_SHA: "not-a-sha" },
      "CIのcommitを解決できないため配置しない",
    ],
    [
      "the repository switch being off",
      { DEPLOY_PRODUCTION: "false" },
      "リポジトリ変数DEPLOY_PRODUCTIONがtrueではないため配置しない",
    ],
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
    const sha = mergeFixture(
      "test-only",
      "tests/unit/example.test.ts",
      "export {};\n",
    );
    const outcome = runDiffGate(sha);
    expect(outcome.result.status).toBe(0);
    expect(outcome.result.stderr).toBe("");
    expect(outputValue(outcome.output, "deploy")).toBe("false");
    expect(outcome.summary).toContain("試験だけのマージのため配置しない");
  });

  it("continues to deployment when the merge changes production or inspection files", () => {
    initRepository();
    const sha = mergeFixture(
      "product-change",
      "src/app.ts",
      "export const version = 2;\n",
    );
    const outcome = runDiffGate(sha);
    expect(outcome.result.status).toBe(0);
    expect(outcome.result.stderr).toBe("");
    expect(outputValue(outcome.output, "deploy")).toBe("true");
    expect(outcome.summary).toContain("配置に進む");
  });
});

describe("C05 deployment freshness", () => {
  it("deploys when the target is current main", () => {
    const outcome = runFreshnessScript({
      FAKE_CURRENT: validSha,
      FAKE_COMPARISON: "",
    });
    expect(outcome.result.status).toBe(0);
    expect(outcome.result.stderr).toBe("");
    expect(outputValue(outcome.output, "deployable")).toBe("true");
    expect(outcome.summary).toBe("");
  });

  it("deploys when newer commits are test-only", () => {
    const comparison = JSON.stringify({
      status: "ahead",
      files: [
        { filename: "tests/unit/example.test.ts" },
        { filename: ".claude/tests/auto-merge-eligibility.test.mjs" },
      ],
    });
    const outcome = runFreshnessScript({
      FAKE_CURRENT: "f".repeat(40),
      FAKE_COMPARISON: comparison,
    });
    expect(outcome.result.status).toBe(0);
    expect(outcome.result.stderr).toBe("");
    expect(outputValue(outcome.output, "deployable")).toBe("true");
  });

  it.each([
    [
      "a newer commit changes production or inspection files",
      { status: "ahead", files: [{ filename: "src/app.ts" }] },
    ],
    [
      "the target is not an ancestor of current main",
      { status: "diverged", files: [] },
    ],
    [
      "the compare file list can be truncated",
      {
        status: "ahead",
        files: Array.from({ length: 300 }, (_, index) => ({
          filename: `tests/unit/example-${index}.test.ts`,
        })),
      },
    ],
  ])("skips when %s", (_name, comparison) => {
    const outcome = runFreshnessScript({
      FAKE_CURRENT: "f".repeat(40),
      FAKE_COMPARISON: JSON.stringify(comparison),
    });
    expect(outcome.result.status).toBe(0);
    expect(outcome.result.stderr).toBe("");
    expect(outputValue(outcome.output, "deployable")).toBe("false");
    expect(outcome.summary).toContain(
      "mainに配置対象の新しいcommitがあるため配置を飛ばす",
    );
  });

  it("prevents both production mutations when the freshness check rejects the target", () => {
    const freshnessStep = deploy.indexOf(
      "      - name: Check whether the target is still deployable",
    );
    const migrationStep = deploy.indexOf(
      "      - name: Apply send-log D1 migrations",
    );
    const deployStep = deploy.indexOf(
      "      - name: Deploy to production with Void",
    );
    expect(freshnessStep).toBeGreaterThanOrEqual(0);
    expect(migrationStep).toBeGreaterThan(freshnessStep);
    expect(deployStep).toBeGreaterThan(migrationStep);
    const guard = "if: steps.freshness.outputs.deployable == 'true'";
    expect(deploy.slice(migrationStep, deployStep)).toContain(guard);
    expect(deploy.slice(deployStep)).toContain(guard);
  });
});

describe("C05 deployment credentials", () => {
  it.each([
    ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_API_TOKENが無いため配置を飛ばす"],
    [
      "CLOUDFLARE_ACCOUNT_ID",
      "リポジトリ変数CLOUDFLARE_ACCOUNT_IDが無いため配置を飛ばす",
    ],
    ["SEND_LOG_D1_ID", "リポジトリ変数SEND_LOG_D1_IDが無いため配置を飛ばす"],
    ["VAPID_PUBLIC_KEY", "公開変数VAPID_PUBLIC_KEYが無いため配置を飛ばす"],
  ])("skips deployment without %s", (name, message) => {
    const outcome = runCredentials(credentialsEnv({ [name]: "" }));
    expect(outcome.result.status).toBe(0);
    expect(outputValue(outcome.output, "ready")).toBe("false");
    expect(outcome.summary).toContain(message);
  });

  it("marks credentials ready when every required value is present without printing values", () => {
    const outcome = runCredentials(credentialsEnv());
    expect(outcome.result.status).toBe(0);
    expect(outputValue(outcome.output, "ready")).toBe("true");
    expect(outcome.summary).toBe("");
  });

  it("uses repository variables for the account and send-log database ids and only the approved secret", () => {
    const secretNames = Array.from(
      deploy.matchAll(/secrets\.([A-Z0-9_]+)/gu),
      (match) => match[1],
    );
    expect(Array.from(new Set(secretNames))).toEqual(["CLOUDFLARE_API_TOKEN"]);
    expect(deploy).toContain(
      "CLOUDFLARE_ACCOUNT_ID: ${{ vars.CLOUDFLARE_ACCOUNT_ID }}",
    );
    expect(deploy).toContain("SEND_LOG_D1_ID: ${{ vars.SEND_LOG_D1_ID }}");
    expect(deploy).toContain("VAPID_PUBLIC_KEY: ${{ vars.VAPID_PUBLIC_KEY }}");
  });
});

it("C05 validates the embedded send-log migration configuration script", () => {
  const shell = extractedRunScript("Apply send-log D1 migrations");
  sequence += 1;
  const shellPath = join(fixture, `migration-${sequence}.sh`);
  writeFileSync(shellPath, shell);
  const syntax = spawnSync("bash", ["-n", shellPath], { encoding: "utf8" });
  expect(syntax.status).toBe(0);
  expect(syntax.stderr).toBe("");

  const nodeSource = shell.split("<<'EOF'\n")[1]?.split("\nEOF\n", 1)[0];
  expect(nodeSource).toBeDefined();
  const nodePath = join(fixture, `migration-${sequence}.mjs`);
  writeFileSync(nodePath, nodeSource ?? "");
  const configPath = join(fixture, "send-log-wrangler.json");
  const result = spawnSync(process.execPath, [nodePath], {
    cwd: fixture,
    encoding: "utf8",
    env: {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      SEND_LOG_WRANGLER_CONFIG: configPath,
      CLOUDFLARE_ACCOUNT_ID: "test-only-account-id",
      SEND_LOG_D1_ID: "test-only-send-log-d1-id",
    },
  });
  expect(result.status).toBe(0);
  expect(result.stderr).toBe("");

  const generated: unknown = JSON.parse(readFileSync(configPath, "utf8"));
  expect(generated).toMatchObject({
    name: "yoin",
    compatibility_date: "2026-02-24",
    account_id: "test-only-account-id",
    d1_databases: [
      {
        binding: "SEND_LOG_DB",
        database_name: "yoin-send-log",
        database_id: "test-only-send-log-d1-id",
        migrations_dir: `${fixture}/db/migrations/send-log`,
      },
    ],
  });
  expect(statSync(configPath).mode & 0o777).toBe(0o600);
});

it("C05 applies send-log migrations immediately before Void deployment", () => {
  const migrationStep = deploy.indexOf(
    "      - name: Apply send-log D1 migrations",
  );
  const deployStep = deploy.indexOf(
    "      - name: Deploy to production with Void",
  );
  expect(migrationStep).toBeGreaterThanOrEqual(0);
  expect(deployStep).toBeGreaterThan(migrationStep);

  const migrationBlock = deploy.slice(migrationStep, deployStep);
  expect(migrationBlock).toContain("db/migrations/send-log");
  expect(migrationBlock).toContain(
    "pnpm exec wrangler d1 migrations apply yoin-send-log --remote --force",
  );
  expect(migrationBlock).toContain('WRANGLER_SEND_METRICS: "false"');
  expect(migrationBlock).toContain(
    "CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}",
  );
  expect(migrationBlock).toContain(
    "CLOUDFLARE_ACCOUNT_ID: ${{ vars.CLOUDFLARE_ACCOUNT_ID }}",
  );
  expect(migrationBlock).toContain(
    "SEND_LOG_D1_ID: ${{ vars.SEND_LOG_D1_ID }}",
  );
  expect(migrationBlock).not.toContain("VAPID_PUBLIC_KEY");
  expect(
    Array.from(
      migrationBlock.matchAll(/secrets\.([A-Z0-9_]+)/gu),
      (match) => match[1],
    ),
  ).toEqual(["CLOUDFLARE_API_TOKEN"]);

  const deployBlock = deploy.slice(deployStep);
  expect(deployBlock).toContain(
    "CLOUDFLARE_ACCOUNT_ID: ${{ vars.CLOUDFLARE_ACCOUNT_ID }}",
  );
  expect(deployBlock).toContain("SEND_LOG_D1_ID: ${{ vars.SEND_LOG_D1_ID }}");
  expect(deployBlock).toContain("run: pnpm exec void deploy");

  expect(deploy.match(/d1 migrations apply/gu)).toHaveLength(1);
  expect(deploy).not.toContain("d1 execute");
  expect(deploy).not.toContain("staging");
});

it("C05 deploys only after the gate and credentials succeed", () => {
  expect(deploy).toContain('workflows: ["CI"]');
  expect(deploy).not.toContain("pull_request:");
  expect(deploy).not.toContain("workflow_dispatch:");
  expect(deploy).toContain("needs: [gate, credentials]");
  expect(deploy).toContain(
    "if: needs.gate.outputs.deploy == 'true' && needs.credentials.outputs.ready == 'true'",
  );
  expect(deploy).toContain("ref: ${{ needs.gate.outputs.sha }}");
  expect(deploy).toContain("run: pnpm exec void deploy");
});

describe("SEND_LOG_DB deployment binding", () => {
  async function sendLogEntry(value: string | undefined) {
    const original = process.env.SEND_LOG_D1_ID;
    if (value === undefined) delete process.env.SEND_LOG_D1_ID;
    else process.env.SEND_LOG_D1_ID = value;
    vi.resetModules();
    try {
      const config = await import("../../void.config");
      type D1Entry = { binding: string; database_id?: string };
      return (config.worker.d1_databases as D1Entry[]).find(
        (entry) => entry.binding === "SEND_LOG_DB",
      );
    } finally {
      if (original === undefined) delete process.env.SEND_LOG_D1_ID;
      else process.env.SEND_LOG_D1_ID = original;
      vi.resetModules();
    }
  }

  it("omits database_id when SEND_LOG_D1_ID is absent", async () => {
    const entry = await sendLogEntry(undefined);
    expect(entry).toMatchObject({
      binding: "SEND_LOG_DB",
      database_name: "yoin-send-log",
      preview_database_id: "SEND_LOG_DB-yoin",
      migrations_dir: "db/migrations/send-log",
    });
    expect(entry?.database_id).toBeUndefined();
  });

  it("adds database_id only when SEND_LOG_D1_ID is present", async () => {
    const entry = await sendLogEntry("test-only-send-log-d1-id");
    expect(entry?.database_id).toBe("test-only-send-log-d1-id");
  });
});
