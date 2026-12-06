import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  classifyExemption,
  isExemptionPath,
  pathsDigest,
  WORKFLOW_PATH,
} from '../scripts/check-claude-review-exemption.mjs';

test('workflowと検査まわりだけの変更は免除対象', () => {
  const result = classifyExemption([
    WORKFLOW_PATH,
    '.github/workflows/claude-review-exemption.yml',
    '.claude/scripts/check-claude-review-exemption.mjs',
    '.claude/tests/check-claude-review-exemption.test.mjs',
    '.agents/skills/devin-workflow/SKILL.md',
    'docs/agents/review.md',
    'AGENTS.md',
    'REVIEW.md',
  ]);
  assert.equal(result.kind, 'workflow-harness-only');
  assert.equal(result.eligible, true);
  assert.deepEqual(result.outside, []);
});

test('workflowにアプリのコードが混ざると免除対象外', () => {
  const result = classifyExemption([
    WORKFLOW_PATH,
    'docs/agents/review.md',
    'src/contexts/group/index.ts',
  ]);
  assert.equal(result.kind, 'mixed-scope');
  assert.equal(result.eligible, false);
  assert.deepEqual(result.outside, ['src/contexts/group/index.ts']);
});

test('対象のworkflowを変えないPRは免除の判定に入らない', () => {
  assert.equal(classifyExemption(['.github/workflows/ci.yml']).kind, 'not-workflow');
  assert.equal(classifyExemption(['docs/agents/review.md']).kind, 'not-workflow');
  assert.equal(classifyExemption([]).kind, 'not-workflow');
});

test('許可パスは明示した検査まわりだけ', () => {
  for (const path of ['.github/workflows/ci.yml', '.claude/tests/a.test.mjs', '.agents/skills/a/SKILL.md', 'docs/guide.md', 'AGENTS.md', 'CLAUDE.md', 'REVIEW.md']) {
    assert.equal(isExemptionPath(path), true, path);
  }
  for (const path of ['src/app.ts', 'apps/web/src/App.tsx', 'routes/index.ts', 'scripts/request-auto-merge.mjs', 'tests/example.test.ts', 'package.json', 'pnpm-lock.yaml']) {
    assert.equal(isExemptionPath(path), false, path);
  }
});

test('files_sha256は順番に寄らず、差分の再計算と突き合わせられる', () => {
  const a = pathsDigest(['docs/a.md', WORKFLOW_PATH]);
  const b = pathsDigest([WORKFLOW_PATH, 'docs/a.md', 'docs/a.md']);
  assert.equal(a, b);
  assert.notEqual(a, pathsDigest(['docs/b.md', WORKFLOW_PATH]));
});

test('免除guardはベースブランチの信頼したコードだけを実行する', () => {
  const workflow = readFileSync(
    new URL('../../.github/workflows/claude-review-exemption.yml', import.meta.url),
    'utf8',
  );
  assert.match(workflow, /pull_request_target:/);
  assert.match(workflow, /repository: \$\{\{ github\.event\.pull_request\.base\.repo\.full_name \}\}/);
  assert.match(workflow, /ref: \$\{\{ github\.event\.pull_request\.base\.sha \}\}/);
  assert.match(workflow, /persist-credentials: false/);
  assert.equal(workflow.includes('ref: ${{ github.event.pull_request.head.sha }}'), false);
  assert.match(workflow, /pull-requests: read/);
  assert.match(workflow, /issues: write/);
});

test('差分の入力はrenameの旧パスも拾う', () => {
  const script = readFileSync(
    new URL('../scripts/check-claude-review-exemption.mjs', import.meta.url),
    'utf8',
  );
  const completion = readFileSync(
    new URL('../../.github/workflows/claude-code-review.yml', import.meta.url),
    'utf8',
  );
  assert.match(script, /previous_filename/);
  assert.match(completion, /previous_filename/);
  const renamedAppToDocs = classifyExemption([WORKFLOW_PATH, 'src/app.ts', 'docs/app.md']);
  assert.equal(renamedAppToDocs.kind, 'mixed-scope');
});

test('マージ判断はguardコメントだけを根拠にしない', () => {
  const reviewDoc = readFileSync(new URL('../../docs/agents/review.md', import.meta.url), 'utf8');
  assert.match(reviewDoc, /コメントだけを根拠にしない/);
  assert.match(reviewDoc, /pull_request_target`実行が成功している/);
});
