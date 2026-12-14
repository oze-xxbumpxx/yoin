import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  classifyClaudeExecution,
  claudeDidNotRun,
  formatClaudeNotRunReason,
  shouldRetryClaude,
} from "../scripts/claude-not-run.mjs";

const notRun = {
  type: "result",
  subtype: "success",
  is_error: true,
  duration_ms: 320,
  num_turns: 1,
  total_cost_usd: 0,
  modelUsage: {},
};

test("費用0で利用が空なら、動いていない", () => {
  assert.equal(claudeDidNotRun(notRun), true);
  assert.equal(claudeDidNotRun({ ...notRun, duration_ms: 99999 }), true);
  assert.equal(claudeDidNotRun({ ...notRun, modelUsage: null }), true);
});

test("費用か利用がある失敗は、動いていない扱いにしない", () => {
  assert.equal(
    claudeDidNotRun({ ...notRun, total_cost_usd: 0.01, duration_ms: 100 }),
    false,
  );
  assert.equal(
    claudeDidNotRun({
      ...notRun,
      modelUsage: { "claude-sonnet-5-5": { inputTokens: 1 } },
    }),
    false,
  );
  assert.equal(claudeDidNotRun({ ...notRun, num_turns: 2 }), false);
  assert.equal(claudeDidNotRun({ ...notRun, is_error: false }), false);
  const missingCost = { ...notRun };
  delete missingCost.total_cost_usd;
  assert.equal(claudeDidNotRun(missingCost), false);
  assert.equal(shouldRetryClaude(classifyClaudeExecution(missingCost)), false);
});

// Actions run 49232411140（PR #343）。ログに出た実行結果。num_turnsは1で、0ではない。
const realNotRun = [
  {
    type: "system",
    subtype: "init",
    message: "Claude Code initialized",
    model: "claude-sonnet-5-5",
  },
  {
    type: "result",
    subtype: "success",
    is_error: true,
    duration_ms: 371,
    num_turns: 1,
    total_cost_usd: 0,
    permission_denials_count: 0,
    modelUsage: {},
  },
];

// Actions run 49230160181。レビューが動いた成功の結果。
const realSuccess = [
  {
    type: "system",
    subtype: "init",
    message: "Claude Code initialized",
    model: "claude-sonnet-5-5",
  },
  {
    type: "result",
    subtype: "success",
    is_error: false,
    duration_ms: 17013,
    num_turns: 8,
    total_cost_usd: 0.27384179999999997,
    permission_denials_count: 0,
    modelUsage: {
      "claude-haiku-5-5": { contextWindow: 1000000, maxOutputTokens: 128000 },
      "claude-sonnet-5-5": { contextWindow: 1000000, maxOutputTokens: 128000 },
    },
  },
];

const scriptPath = fileURLToPath(
  new URL("../scripts/claude-not-run.mjs", import.meta.url),
);
const workflowPath = new URL(
  "../../.github/workflows/claude-code-review.yml",
  import.meta.url,
);

function runCli(file) {
  try {
    const stdout = execFileSync(process.execPath, [scriptPath, file], {
      encoding: "utf8",
    });
    return { status: 0, stdout };
  } catch (error) {
    return { status: error.status, stdout: String(error.stdout ?? "") };
  }
}

function extractRunBodies(stepName) {
  const workflow = readFileSync(workflowPath, "utf8");
  const bodies = [];
  let from = 0;
  const header = `      - name: ${stepName}`;
  while (from < workflow.length) {
    const step = workflow.indexOf(header, from);
    if (step < 0) break;
    const runToken = "        run: |";
    const run = workflow.indexOf(runToken, step);
    assert.notEqual(run, -1);
    const start = workflow.indexOf("\n", run) + 1;
    const lines = [];
    for (const line of workflow.slice(start).split("\n")) {
      if (!line.startsWith("          ")) break;
      lines.push(line.slice(10));
    }
    bodies.push(lines.join("\n"));
    from = start + lines.join("\n").length;
  }
  return bodies;
}

function runClassifyStep(body, file) {
  const dir = mkdtempSync(join(tmpdir(), "claude-classify-"));
  try {
    const outputFile = join(dir, "github-output.txt");
    const summaryFile = join(dir, "summary.md");
    const scriptFile = join(dir, "classify.sh");
    writeFileSync(scriptFile, body);
    writeFileSync(summaryFile, "");
    execFileSync("bash", [scriptFile], {
      cwd: dir,
      env: {
        ...process.env,
        CLAUDE_RESULT_FILE: file,
        GITHUB_WORKSPACE: fileURLToPath(new URL("../../", import.meta.url)),
        GITHUB_OUTPUT: outputFile,
        GITHUB_STEP_SUMMARY: summaryFile,
        GH_TOKEN: "test-token",
        GITHUB_TOKEN: "test-token",
        HEAD_SHA: "4e6924d73c2ed61d671034540d85737b3763bee6",
      },
      encoding: "utf8",
    });
    return {
      output: readFileSync(outputFile, "utf8"),
      summary: readFileSync(summaryFile, "utf8"),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("実ログの未実施は理由が付き、再実行の条件が真になる", () => {
  const mark = classifyClaudeExecution(realNotRun);
  assert.equal(mark.notRun, true);
  assert.deepEqual(mark.reasons, [
    "zero-cost-error",
    "empty-model-usage",
    "no-assistant-message",
  ]);
  assert.equal(shouldRetryClaude(mark), true);
  assert.equal(
    formatClaudeNotRunReason(mark),
    "zero-cost-error,empty-model-usage,no-assistant-message",
  );
  const workflow = readFileSync(workflowPath, "utf8");
  assert.match(
    workflow,
    /id: claude_retry\n        if: success\(\) && steps\.claude_run\.outputs\.not_run == 'true'/,
  );
  assert.equal(
    (workflow.match(/uses: anthropics\/claude-code-action@/g) ?? []).length,
    2,
  );
  assert.equal((workflow.match(/^ {8}id: claude_retry$/gm) ?? []).length, 1);
  assert.doesNotMatch(workflow, /gh run rerun|\/rerun/);
  const dir = mkdtempSync(join(tmpdir(), "claude-not-run-fixture-"));
  const file = join(dir, "execution.json");
  try {
    writeFileSync(file, `${JSON.stringify(realNotRun, null, 2)}\n`);
    const cli = runCli(file);
    assert.equal(cli.status, 0);
    assert.equal(
      cli.stdout,
      "zero-cost-error,empty-model-usage,no-assistant-message\n",
    );
    const [first, second] = extractRunBodies("Classify whether Claude ran").concat(
      extractRunBodies("Classify whether the Claude retry ran"),
    );
    assert.equal(first, second);
    const classified = runClassifyStep(first, file);
    assert.match(classified.output, /^not_run=true$/m);
    assert.match(
      classified.output,
      /^reason=zero-cost-error,empty-model-usage,no-assistant-message$/m,
    );
    assert.match(classified.summary, /claude-not-run reason=zero-cost-error/);
    assert.match(classified.summary, /もう一度だけ実行する/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("成功したレビューは再実行の条件が偽になる", () => {
  const mark = classifyClaudeExecution(realSuccess);
  assert.equal(mark.notRun, false);
  assert.deepEqual(mark.reasons, []);
  assert.equal(shouldRetryClaude(mark), false);
  const dir = mkdtempSync(join(tmpdir(), "claude-ran-fixture-"));
  const file = join(dir, "execution.json");
  try {
    writeFileSync(file, `${JSON.stringify(realSuccess, null, 2)}\n`);
    const cli = runCli(file);
    assert.equal(cli.status, 1);
    assert.equal(cli.stdout, "");
    const [body] = extractRunBodies("Classify whether Claude ran");
    const classified = runClassifyStep(body, file);
    assert.match(classified.output, /^not_run=false$/m);
    assert.equal(classified.summary, "");
    const workflow = readFileSync(workflowPath, "utf8");
    assert.match(workflow, /steps\.claude_run\.outputs\.not_run == 'true'/);
    assert.equal(classified.output.includes("not_run=true"), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("動いたあとの失敗は、指摘があっても再実行しない", () => {
  const ran = structuredClone(realSuccess);
  ran[1].is_error = true;
  ran[1].num_turns = 6;
  ran[1].total_cost_usd = 0.4;
  const mark = classifyClaudeExecution(ran);
  assert.equal(mark.notRun, false);
  assert.equal(shouldRetryClaude(mark), false);
});

test("num_turnsが0の未実施はzero-turnsを付ける", () => {
  const value = structuredClone(realNotRun);
  value[1].num_turns = 0;
  const mark = classifyClaudeExecution(value);
  assert.equal(shouldRetryClaude(mark), true);
  assert.equal(mark.reasons[0], "zero-turns");
  assert.equal(mark.reasons.includes("zero-cost-error"), true);
});

test("実行ファイルが無いときはmissing-result-fileで未実施にする", () => {
  const missing = join(tmpdir(), `missing-claude-${process.pid}.json`);
  const cli = runCli(missing);
  assert.equal(cli.status, 0);
  assert.equal(cli.stdout, "missing-result-file\n");
  assert.deepEqual(
    classifyClaudeExecution(null, { missingFile: true }).reasons,
    ["missing-result-file"],
  );
});

test("assistantまで進んだ不完全なログは再実行しない", () => {
  const worked = [
    realNotRun[0],
    {
      type: "assistant",
      message: {
        role: "assistant",
        content: [
          {
            type: "tool_use",
            name: "Bash",
            input: { command: "gh pr comment 1 --body-file .review-output/main.md" },
          },
        ],
      },
    },
    {
      type: "user",
      message: {
        role: "user",
        content: [{ type: "tool_result", content: "posted" }],
      },
    },
  ];
  const mark = classifyClaudeExecution(worked);
  assert.equal(mark.notRun, false);
  assert.equal(shouldRetryClaude(mark), false);
});

test("結果のオブジェクトが無いログはmissing-resultにする", () => {
  const mark = classifyClaudeExecution([realNotRun[0]]);
  assert.equal(mark.notRun, true);
  assert.deepEqual(mark.reasons, ["missing-result"]);
  assert.equal(shouldRetryClaude(mark), true);
});
