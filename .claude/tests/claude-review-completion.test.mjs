import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { GUARD_WORKFLOW_PATH, WORKFLOW_PATH } from '../scripts/check-claude-review-exemption.mjs';
import { CODE_PREFIXES, docsOnlySkip, isDocsOnlyPath } from '../scripts/skip-claude-review-docs.mjs';

const REPO = fileURLToPath(new URL('../../', import.meta.url));

const HEAD = '0123456789abcdef0123456789abcdef01234567';
const BASE = 'abcdef0123456789abcdef0123456789abcdef01';

function extractRunStep(stepName) {
  const workflow = readFileSync(new URL('../../.github/workflows/claude-code-review.yml', import.meta.url), 'utf8');
  const step = workflow.indexOf(`      - name: ${stepName}`);
  assert.notEqual(step, -1);
  const runToken = '        run: |';
  const run = workflow.indexOf(runToken, step);
  assert.notEqual(run, -1);
  const start = workflow.indexOf('\n', run) + 1;
  const lines = [];
  for (const line of workflow.slice(start).split('\n')) {
    if (!line.startsWith('          ')) break;
    lines.push(line.slice(10));
  }
  return lines.join('\n');
}

function extractCompletionStep() {
  return extractRunStep('Post that the Claude review finished');
}

function extractInputStep() {
  return extractRunStep('Prepare review input');
}

function extractReviewedStep() {
  return extractRunStep('Check for an existing review of this sha');
}

function fakeGh() {
  return `#!/usr/bin/env bash
set -euo pipefail
if [[ "\${1:-}" == "api" ]]; then
  args="$*"
  if [[ "$args" == *"git/ref/heads"* ]]; then
    printf '%s\\n' "\${FAKE_BASE_SHA:-abcdef0123456789abcdef0123456789abcdef01}"
  elif [[ "$args" == *"pulls/"*"/files"* && "$args" == *"claude-review-exemption.yml"* ]]; then
    printf '%s\\n' "\${FAKE_WORKFLOW_FILES:-}"
  elif [[ "$args" == *"pulls/"*"/files"* ]]; then
    printf '%s\\n' "\${FAKE_FILES_B64:-}"
  elif [[ "$args" == *"pulls/"* ]]; then
    printf '%s\\n' "\${FAKE_CURRENT_HEAD_SHA:-\${HEAD_SHA:-}}"
  elif [[ "$args" == *"claude[bot]"* ]]; then
    printf '%s\\n' "\${FAKE_CLAUDE_LINES:-}"
  elif [[ "$args" == *"github-actions[bot]"* ]]; then
    printf '%s\\n' "\${FAKE_ACTION_LINES:-}"
  fi
elif [[ "\${1:-}" == "pr" && "\${2:-}" == "comment" ]]; then
  body=""
  while (($#)); do
    if [[ "$1" == "--body" ]]; then
      body="$2"
      shift 2
    else
      shift
    fi
  done
  printf '%s' "$body" > "$GH_BODY_FILE"
fi
`;
}

function runReviewed({ files, claudeLines = '', actionLines = '', currentHeadSha = HEAD }) {
  const dir = mkdtempSync(join(tmpdir(), 'claude-reviewed-'));
  try {
    const bin = join(dir, 'gh');
    writeFileSync(bin, fakeGh());
    chmodSync(bin, 0o755);
    const script = join(dir, 'reviewed.sh');
    writeFileSync(script, extractReviewedStep());
    const outputFile = join(dir, 'github-output.txt');
    const workflowChanged = files.some((path) => path === WORKFLOW_PATH || path === GUARD_WORKFLOW_PATH);
    const env = {
      ...process.env,
      PATH: `${dir}:${process.env.PATH}`,
      FAKE_FILES_B64: files.map((path) => Buffer.from(path, 'utf8').toString('base64')).join('\n'),
      FAKE_WORKFLOW_FILES: workflowChanged ? WORKFLOW_PATH : '',
      FAKE_CLAUDE_LINES: claudeLines,
      FAKE_ACTION_LINES: actionLines,
      FAKE_CURRENT_HEAD_SHA: currentHeadSha,
      GH_TOKEN: 'test-token',
      REPO: 'oze-xxbumpxx/yoin',
      PR: '1',
      HEAD_SHA: HEAD,
      BASE_REF: 'main',
      GITHUB_OUTPUT: outputFile,
      GITHUB_STEP_SUMMARY: join(dir, 'summary.md'),
    };
    execFileSync('bash', [script], { cwd: dir, env, encoding: 'utf8' });
    return readFileSync(outputFile, 'utf8');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runCompletionResult({ files, claudeLines = '', actionLines = '', outcomes = {}, resultFile = '' }) {
  const dir = mkdtempSync(join(tmpdir(), 'claude-completion-'));
  try {
    const bin = join(dir, 'gh');
    writeFileSync(bin, fakeGh());
    chmodSync(bin, 0o755);
    const script = join(dir, 'completion.sh');
    writeFileSync(script, extractCompletionStep());
    const bodyFile = join(dir, 'body.md');
    const env = {
      ...process.env,
      PATH: `${dir}:${process.env.PATH}`,
      GH_BODY_FILE: bodyFile,
      FAKE_FILES_B64: files.map((path) => Buffer.from(path, 'utf8').toString('base64')).join('\n'),
      FAKE_CLAUDE_LINES: claudeLines,
      FAKE_ACTION_LINES: actionLines,
      GH_TOKEN: 'test-token',
      REPO: 'oze-xxbumpxx/yoin',
      PR: '1',
      HEAD_SHA: HEAD,
      BASE_SHA: BASE,
      RUN_URL: 'https://example.test/run',
      GITHUB_RUN_ID: '12345',
      GITHUB_WORKSPACE: REPO,
      RUNNER_TEMP: '',
      CLAUDE_RESULT_FILE: resultFile,
      REVIEWED_OUTCOME: outcomes.reviewed ?? 'success',
      CHECKOUT_OUTCOME: outcomes.checkout ?? 'success',
      BASE_OUTCOME: outcomes.base ?? 'success',
      INPUT_OUTCOME: outcomes.input ?? 'success',
      CLAUDE_OUTCOME: outcomes.claude ?? 'success',
      CLAUDE_RETRY_OUTCOME: outcomes.retry ?? '',
      FIRST_NOT_RUN: outcomes.firstNotRun ?? '',
      FIRST_REASON: outcomes.firstReason ?? '',
      RETRY_NOT_RUN: outcomes.retryNotRun ?? '',
      RETRY_REASON: outcomes.retryReason ?? '',
    };
    const output = execFileSync('bash', [script], { cwd: dir, env, encoding: 'utf8' });
    return {
      body: existsSync(bodyFile) ? readFileSync(bodyFile, 'utf8') : '',
      output,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}


function fakeInputGh() {
  return `#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> "$GH_CALLS_FILE"
if [[ "\${1:-}" == "pr" && "\${2:-}" == "diff" ]]; then
  if [[ "$*" == *"--name-only"* ]]; then
    echo 'src/app.ts'
  else
    echo 'full diff'
  fi
elif [[ "\${1:-}" == "api" ]]; then
  args="$*"
  if [[ "$args" == *"/pulls/1 --jq"* ]]; then
    printf '# title\n\nbody\n'
  elif [[ "$args" == *"/issues/1/comments"* && "$args" == *'startswith("<!-- claude-review round='* ]]; then
    printf '%s\n' "\${FAKE_TRUSTED_JSONL:-}"
  elif [[ "$args" == *"/compare/"* ]]; then
    echo 'since diff'
  fi
fi
`;
}

function runInput({ trustedJsonl }) {
  const dir = mkdtempSync(join(tmpdir(), 'claude-input-'));
  try {
    const bin = join(dir, 'gh');
    writeFileSync(bin, fakeInputGh());
    chmodSync(bin, 0o755);
    const script = join(dir, 'input.sh');
    writeFileSync(script, extractInputStep());
    const callsFile = join(dir, 'gh-calls.txt');
    const env = {
      ...process.env,
      PATH: `${dir}:${process.env.PATH}`,
      GH_CALLS_FILE: callsFile,
      FAKE_TRUSTED_JSONL: trustedJsonl,
      GH_TOKEN: 'test-token',
      REPO: 'oze-xxbumpxx/yoin',
      PR: '1',
      HEAD_SHA: HEAD,
      OWNER: 'oze-xxbumpxx',
      CLAUDE_LOGIN: 'claude[bot]',
    };
    execFileSync('bash', [script], { cwd: dir, env, encoding: 'utf8' });
    return {
      state: readFileSync(join(dir, '.review-input/state.txt'), 'utf8'),
      calls: existsSync(callsFile) ? readFileSync(callsFile, 'utf8') : '',
      hasSinceDiff: existsSync(join(dir, '.review-input/since.diff')),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}


function runCompletion(options) {
  return runCompletionResult(options).body;
}


test('checkoutはevent時点のmerge commitではなくheadそのものにする', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/claude-code-review.yml', import.meta.url), 'utf8');
  assert.match(workflow, /ref: \$\{\{ github\.event\.pull_request\.head\.sha \}\}/);
});

test('完了印のない同じshaの再入力は前回shaを比較元にしない', () => {
  const marker = `<!-- claude-review round=1 sha=${HEAD} asked=0 source=actions -->\nprevious review`;
  const result = runInput({ trustedJsonl: JSON.stringify(marker) });
  assert.match(result.state, /previous_sha=\n/);
  assert.equal(result.hasSinceDiff, false);
  assert.equal(result.calls.includes(`/compare/${HEAD}...${HEAD}`), false);
});


test('guard用workflowを変えるPRではaction実行前にskipにする', () => {
  const output = runReviewed({ files: [GUARD_WORKFLOW_PATH, 'docs/agents/review.md'] });
  assert.match(output, /skip=true/);
  assert.match(output, /base_sha=/);
});

test('通常PRではaction実行前のskipをfalseにする', () => {
  const output = runReviewed({ files: ['src/app.ts'] });
  assert.match(output, /skip=false/);
});

test('headが進んだ古い実行ではaction実行前にskipにする', () => {
  const output = runReviewed({ files: ['src/app.ts'], currentHeadSha: 'f'.repeat(40) });
  assert.match(output, /skip=true/);
  assert.doesNotMatch(output, /skip=false/);
});

test('レビュー省略の事前判定は2つのreview workflowを見る', () => {
  const script = extractReviewedStep();
  assert.match(script, /claude-code-review\.yml/);
  assert.match(script, /claude-review-exemption\.yml/);
});

test('通常PRでメインコメントがある成功だけ claude-review-done になる', () => {
  const body = runCompletion({
    files: ['src/app.ts'],
    claudeLines: `<!-- claude-review round=1 sha=${HEAD} asked=0 source=actions -->`,
    outcomes: { claude: 'success' },
  });
  const first = body.split('\n')[0];
  assert.equal(first, `<!-- claude-review-done sha=${HEAD} base=${BASE} source=actions result=success run=12345 -->`);
  assert.match(body, /結果: success/);
});

test('成功のrunログにはrun idと一致する完了証明を残す', () => {
  const result = runCompletionResult({
    files: ['src/app.ts'],
    claudeLines: `<!-- claude-review round=1 sha=${HEAD} asked=0 source=actions -->`,
    outcomes: { claude: 'success' },
  });
  assert.match(result.output, new RegExp(`claude-review-receipt sha=${HEAD} pr=1 base=${BASE} run=12345 result=success`));
});

test('workflowと検査まわりだけのPRは done にせず workflow-harness-only の skipped にする', () => {
  const body = runCompletion({
    files: [WORKFLOW_PATH, 'docs/agents/review.md', '.claude/tests/example.test.mjs'],
    outcomes: { claude: 'skipped' },
  });
  const first = body.split('\n')[0];
  assert.equal(first, `<!-- claude-review-finished sha=${HEAD} source=actions result=skipped reason=workflow-harness-only run=12345 -->`);
  assert.equal(body.includes('claude-review-done'), false);
});


test('guard用workflowだけのPRもworkflow-harness-onlyのskippedにする', () => {
  const body = runCompletion({
    files: [GUARD_WORKFLOW_PATH, 'docs/agents/review.md'],
    outcomes: { claude: 'skipped' },
  });
  const first = body.split('\n')[0];
  assert.equal(first, `<!-- claude-review-finished sha=${HEAD} source=actions result=skipped reason=workflow-harness-only run=12345 -->`);
  assert.equal(body.includes('claude-review-done'), false);
});

test('workflowにアプリのコードが混ざるPRは skipped にせず failure にする', () => {
  const body = runCompletion({
    files: [WORKFLOW_PATH, 'src/app.ts'],
    outcomes: { claude: 'success' },
  });
  const first = body.split('\n')[0];
  assert.equal(first, `<!-- claude-review-finished sha=${HEAD} source=actions result=failure reason=workflow-mixed-scope run=12345 -->`);
  assert.equal(body.includes('claude-review-done'), false);
});

test('通常PRでClaudeがskippedでも skipped の完了印にせず failure にする', () => {
  const body = runCompletion({
    files: ['src/app.ts'],
    outcomes: { claude: 'skipped' },
  });
  const first = body.split('\n')[0];
  assert.equal(first, `<!-- claude-review-finished sha=${HEAD} source=actions result=failure reason=review-not-completed run=12345 -->`);
  assert.equal(body.includes('claude-review-done'), false);
});

test('メインコメントだけが残った再実行では成功印にしない', () => {
  const body = runCompletion({
    files: ['src/app.ts'],
    claudeLines: `<!-- claude-review round=1 sha=${HEAD} asked=0 source=actions -->`,
    outcomes: { claude: 'skipped' },
  });
  const first = body.split('\n')[0];
  assert.equal(first, `<!-- claude-review-finished sha=${HEAD} source=actions result=failure reason=review-not-completed run=12345 -->`);
});

test('旧形式の完了印があっても新形式の成功印を出す', () => {
  const body = runCompletion({
    files: ['src/app.ts'],
    claudeLines: `<!-- claude-review round=1 sha=${HEAD} asked=0 source=actions -->`,
    actionLines: `<!-- claude-review-done sha=${HEAD} source=actions -->`,
    outcomes: { claude: 'success' },
  });
  const first = body.split('\n')[0];
  assert.equal(first, `<!-- claude-review-done sha=${HEAD} base=${BASE} source=actions result=success run=12345 -->`);
});


test('baseが違う成功印では重複投稿を止めない', () => {
  const body = runCompletion({
    files: ['src/app.ts'],
    claudeLines: `<!-- claude-review round=1 sha=${HEAD} asked=0 source=actions -->`,
    actionLines: `<!-- claude-review-done sha=${HEAD} base=${HEAD} source=actions result=success run=12345 -->`,
    outcomes: { claude: 'success' },
  });
  assert.equal(body.split('\n')[0], `<!-- claude-review-done sha=${HEAD} base=${BASE} source=actions result=success run=12345 -->`);
});

test('レビュー省略の判定もbaseつきの成功印だけを見る', () => {
  const script = extractRunStep('Check for an existing review of this sha');
  assert.match(script, /base=\$\{BASE_SHA\}/);
  assert.match(script, /git\/ref\/heads\/\$\{BASE_REF\}/);
  assert.match(script, /base_sha=\$\{BASE_SHA\}/);
});

test('費用0で利用が空なら、未実施として分け、成功にはしない', () => {
  const resultFile = join(tmpdir(), `claude-not-run-${process.pid}.json`);
  writeFileSync(resultFile, JSON.stringify({
    type: 'result',
    subtype: 'success',
    is_error: true,
    duration_ms: 320,
    num_turns: 1,
    total_cost_usd: 0,
    modelUsage: {},
  }));
  try {
    const result = runCompletionResult({
      files: ['src/app.ts'],
      outcomes: { claude: 'failure' },
      resultFile,
    });
    const first = result.body.split('\n')[0];
    assert.equal(first, `<!-- claude-review-finished sha=${HEAD} source=actions result=failure reason=claude-not-run run=12345 -->`);
    assert.match(result.body, /未実施（Claudeが動かなかった）/);
    assert.match(result.body, /理由: zero-cost-error,empty-model-usage/);
    assert.equal(result.body.includes('claude-review-done'), false);
    assert.equal(result.body.includes('result=success'), false);
    assert.equal(result.output.includes('claude-review-receipt'), false);
  } finally {
    rmSync(resultFile, { force: true });
  }
});

test('再実行が成功したときは、先の未実施の結果ファイルがあっても成功印にする', () => {
  const resultFile = join(tmpdir(), `claude-retry-ok-${process.pid}.json`);
  writeFileSync(resultFile, JSON.stringify({
    type: 'result',
    is_error: true,
    num_turns: 1,
    total_cost_usd: 0,
    modelUsage: {},
  }));
  try {
    const result = runCompletionResult({
      files: ['src/app.ts'],
      claudeLines: `<!-- claude-review round=1 sha=${HEAD} asked=0 source=actions -->`,
      outcomes: { claude: 'failure', retry: 'success' },
      resultFile,
    });
    assert.equal(
      result.body.split('\n')[0],
      `<!-- claude-review-done sha=${HEAD} base=${BASE} source=actions result=success run=12345 -->`,
    );
    assert.equal(result.body.includes('未実施'), false);
    assert.match(result.output, /claude-review-receipt/);
  } finally {
    rmSync(resultFile, { force: true });
  }
});

test('実行ファイルが無くても、再実行の未実施判定を完了印に使う', () => {
  const body = runCompletion({
    files: ['src/app.ts'],
    outcomes: {
      claude: 'failure',
      retry: 'failure',
      retryNotRun: 'true',
      retryReason: 'missing-result-file',
    },
  });
  assert.equal(
    body.split('\n')[0],
    `<!-- claude-review-finished sha=${HEAD} source=actions result=failure reason=claude-not-run run=12345 -->`,
  );
  assert.match(body, /理由: missing-result-file/);
});

test('再実行が成功したときは、先の未実施判定を完了印にしない', () => {
  const body = runCompletion({
    files: ['src/app.ts'],
    claudeLines: `<!-- claude-review round=1 sha=${HEAD} asked=0 source=actions -->`,
    outcomes: {
      claude: 'failure',
      retry: 'success',
      firstNotRun: 'true',
      firstReason: 'missing-result-file',
    },
  });
  assert.equal(
    body.split('\n')[0],
    `<!-- claude-review-done sha=${HEAD} base=${BASE} source=actions result=success run=12345 -->`,
  );
  assert.equal(body.includes('未実施'), false);
});

test('費用か利用がある失敗は、いままでどおり失敗にする', () => {
  const resultFile = join(tmpdir(), `claude-ran-${process.pid}.json`);
  writeFileSync(resultFile, JSON.stringify({
    type: 'result',
    is_error: true,
    num_turns: 2,
    total_cost_usd: 0.01,
    modelUsage: { 'claude-sonnet-5-5': { inputTokens: 10 } },
  }));
  try {
    const body = runCompletion({
      files: ['src/app.ts'],
      outcomes: { claude: 'failure' },
      resultFile,
    });
    assert.equal(body.split('\n')[0], `<!-- claude-review-finished sha=${HEAD} source=actions result=failure reason=step-failed run=12345 -->`);
    assert.equal(body.includes('未実施'), false);
    assert.equal(body.includes('claude-review-done'), false);
  } finally {
    rmSync(resultFile, { force: true });
  }
});

test('failureでも claude-review-done を出さない', () => {
  const body = runCompletion({
    files: ['src/app.ts'],
    outcomes: { claude: 'failure' },
  });
  const first = body.split('\n')[0];
  assert.equal(first, `<!-- claude-review-finished sha=${HEAD} source=actions result=failure reason=step-failed run=12345 -->`);
  assert.equal(body.includes('claude-review-done'), false);
});

test('同じshaの成功印がある再実行では重複投稿も証明もしない', () => {
  const result = runCompletionResult({
    files: ['src/app.ts'],
    claudeLines: `<!-- claude-review round=1 sha=${HEAD} asked=0 source=actions -->`,
    actionLines: `<!-- claude-review-done sha=${HEAD} base=${BASE} source=actions result=success run=12345 -->`,
    outcomes: { claude: 'skipped' },
  });
  assert.equal(result.body, '');
  assert.equal(result.output.includes('claude-review-receipt'), false);
});

test('成功証明は完了コメントを投稿したあとに出す', () => {
  const script = extractCompletionStep();
  assert.ok(script.indexOf('gh pr comment') < script.indexOf('claude-review-receipt'));
});

test('文書だけなら飛ばせて、コードが混ざると飛ばせない', () => {
  const pr291 = [
    'docs/decisions/register.md',
    'docs/discussions/concert-catalog.progress.json',
    'docs/requirements/concert-catalog.md',
  ];
  const pr345 = ['apps/web/src/app/concert-detail.tsx', 'docs/decisions/register.md'];
  assert.deepEqual(docsOnlySkip(pr291), { allow: true, reason: 'docs-only' });
  assert.deepEqual(docsOnlySkip(pr345), { allow: false, reason: 'non-docs' });
  for (const path of ['AGENTS.md', 'logs/a.md', '.claude/skills/develop-feature/SKILL.md']) {
    assert.equal(isDocsOnlyPath(path), true, path);
  }
  for (const path of ['apps/web/README.md', '.github/workflows/ci.yml', '.claude/settings.json', 'docs/../src/a.ts', '']) {
    assert.equal(isDocsOnlyPath(path), false, path);
  }
  assert.equal(docsOnlySkip([]).reason, 'no-files');
  assert.equal(docsOnlySkip(pr291, { truncated: true }).reason, 'file-list-truncated');
  const review = readFileSync(new URL('../../docs/agents/review.md', import.meta.url), 'utf8');
  for (const prefix of CODE_PREFIXES) assert.equal(review.includes(`\`${prefix}\``), true, prefix);
});

test('判定スクリプトは文書以外で終了1になる', () => {
  const file = join(tmpdir(), `skip-docs-${process.pid}.txt`);
  const script = fileURLToPath(new URL('../scripts/skip-claude-review-docs.mjs', import.meta.url));
  writeFileSync(file, 'docs/a.md\nsrc/a.ts\n');
  try {
    execFileSync(process.execPath, [script, file], { encoding: 'utf8' });
    assert.fail('refused');
  } catch (error) {
    assert.equal(error.status, 1);
    assert.match(String(error.stdout), /non-docs/);
  } finally {
    rmSync(file, { force: true });
  }
});

function runSkipLabel(showFail) {
  const dir = mkdtempSync(join(tmpdir(), 'skip-label-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const put = (name, body) => {
    const path = join(bin, name);
    writeFileSync(path, body);
    chmodSync(path, 0o755);
  };
  put('git', '#!/bin/sh\n[ "$1" = -C ] && shift 2\n[ "$1" = fetch ] && exit 0\n[ "$1" = show ] || exit 1\n[ -n "$FAKE_SHOW_FAIL" ] && exit 1\necho base\n');
  put('gh', '#!/bin/sh\nprintf "%s\\n" "$FAKE_FILES"\n');
  put('node', '#!/bin/sh\necho "$*" >> "$NODE_CALLS_FILE"\n[ -n "${GH_TOKEN}${GITHUB_TOKEN}" ] && echo leaked >> "$NODE_CALLS_FILE"\necho docs-only\nexit 0\n');
  const root = join(dir, 'repo');
  mkdirSync(join(root, '.claude/scripts'), { recursive: true });
  writeFileSync(join(root, '.claude/scripts/skip-claude-review-docs.mjs'), 'workspace\n');
  writeFileSync(join(dir, 'decide.sh'), extractRunStep('Decide whether skip-claude-review applies'));
  const outputFile = join(dir, 'out.txt');
  const callsFile = join(dir, 'calls.txt');
  writeFileSync(callsFile, '');
  execFileSync('bash', [join(dir, 'decide.sh')], {
    cwd: dir,
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      FAKE_FILES: 'docs/a.md',
      FAKE_SHOW_FAIL: showFail ? '1' : '',
      GH_TOKEN: 'secret',
      GITHUB_TOKEN: 'secret',
      REPO: 'oze-xxbumpxx/yoin',
      PR: '1',
      BASE_REF: 'main',
      GITHUB_WORKSPACE: root,
      GITHUB_OUTPUT: outputFile,
      GITHUB_STEP_SUMMARY: join(dir, 'summary.md'),
      RUNNER_TEMP: dir,
      NODE_CALLS_FILE: callsFile,
    },
    encoding: 'utf8',
  });
  const result = {
    output: readFileSync(outputFile, 'utf8'),
    summary: readFileSync(join(dir, 'summary.md'), 'utf8'),
    calls: readFileSync(callsFile, 'utf8'),
  };
  rmSync(dir, { recursive: true, force: true });
  return result;
}

test('ラベルの判定はベースのスクリプトだけを実行する', () => {
  const allowed = runSkipLabel(false);
  assert.match(allowed.output, /allow=true/);
  assert.match(allowed.summary, /レビューを飛ばす/);
  assert.match(allowed.calls, /skip-claude-review-docs\.mjs/);
  assert.equal(allowed.calls.includes('.claude/scripts/'), false);
  assert.equal(allowed.calls.includes('leaked'), false);
  const refused = runSkipLabel(true);
  assert.match(refused.output, /allow=false/);
  assert.match(refused.output, /reason=missing-base-script/);
  assert.match(refused.summary, /PRの版は実行しない/);
  assert.equal(refused.calls, '');
});

test('security は文書だけの allow のときだけ止まり、未実施の再実行は残す', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/claude-code-review.yml', import.meta.url), 'utf8');
  const decide = extractRunStep('Decide whether skip-claude-review applies');
  assert.match(workflow, /needs: skip_label/);
  assert.match(workflow, /needs\.skip_label\.outputs\.allow != 'true'/);
  assert.match(workflow, /id: claude_retry/);
  assert.match(workflow, /claude-not-run\.mjs/);
  assert.match(decide, /script=""/);
  assert.match(decide, /previous_filename/);
  assert.match(decide, /--truncated/);
  assert.match(decide, /env -u GH_TOKEN -u GITHUB_TOKEN node/);
  assert.equal(decide.includes('"$root/.claude/scripts/skip-claude-review-docs.mjs"'), false);
});
