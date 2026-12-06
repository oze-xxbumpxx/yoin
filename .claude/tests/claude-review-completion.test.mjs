import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { WORKFLOW_PATH } from '../scripts/check-claude-review-exemption.mjs';

const HEAD = '0123456789abcdef0123456789abcdef01234567';

function extractCompletionStep() {
  const workflow = readFileSync(new URL('../../.github/workflows/claude-code-review.yml', import.meta.url), 'utf8');
  const step = workflow.indexOf('      - name: Post that the Claude review finished');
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

function fakeGh() {
  return `#!/usr/bin/env bash
set -euo pipefail
if [[ "\${1:-}" == "api" ]]; then
  args="$*"
  if [[ "$args" == *"pulls/"*"/files"* ]]; then
    printf '%s\\n' "\${FAKE_FILES_B64:-}"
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

function runCompletion({ files, claudeLines = '', actionLines = '', outcomes = {} }) {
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
      RUN_URL: 'https://example.test/run',
      GITHUB_RUN_ID: '12345',
      REVIEWED_OUTCOME: outcomes.reviewed ?? 'success',
      CHECKOUT_OUTCOME: outcomes.checkout ?? 'success',
      BASE_OUTCOME: outcomes.base ?? 'success',
      INPUT_OUTCOME: outcomes.input ?? 'success',
      CLAUDE_OUTCOME: outcomes.claude ?? 'success',
    };
    execFileSync('bash', [script], { cwd: dir, env, encoding: 'utf8' });
    return existsSync(bodyFile) ? readFileSync(bodyFile, 'utf8') : '';
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('通常PRでメインコメントがある成功だけ claude-review-done になる', () => {
  const body = runCompletion({
    files: ['src/app.ts'],
    claudeLines: `<!-- claude-review round=1 sha=${HEAD} asked=0 source=actions -->`,
    outcomes: { claude: 'success' },
  });
  const first = body.split('\n')[0];
  assert.equal(first, `<!-- claude-review-done sha=${HEAD} source=actions result=success run=12345 -->`);
  assert.match(body, /結果: success/);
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
  assert.equal(first, `<!-- claude-review-done sha=${HEAD} source=actions result=success run=12345 -->`);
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

test('同じshaの成功印がある再実行では重複投稿しない', () => {
  const body = runCompletion({
    files: ['src/app.ts'],
    claudeLines: `<!-- claude-review round=1 sha=${HEAD} asked=0 source=actions -->`,
    actionLines: `<!-- claude-review-done sha=${HEAD} source=actions result=success run=12345 -->`,
    outcomes: { claude: 'skipped' },
  });
  assert.equal(body, '');
});
