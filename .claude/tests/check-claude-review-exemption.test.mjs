import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  classifyExemption,
  FILE_LIST_LIMIT,
  isExemptionPath,
  pathsDigest,
  workflowRunProblem,
  workflowRunTarget,
  WORKFLOW_PATH,
  GUARD_WORKFLOW_PATH,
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


test('guard用workflowだけの変更も免除対象', () => {
  const result = classifyExemption([GUARD_WORKFLOW_PATH, 'docs/agents/review.md']);
  assert.equal(result.kind, 'workflow-harness-only');
  assert.equal(result.eligible, true);
  assert.equal(classifyExemption([GUARD_WORKFLOW_PATH, 'src/app.ts']).kind, 'mixed-scope');
  assert.equal(classifyExemption(['src/app.ts']).kind, 'not-workflow');
});

test('対象のworkflowを変えないPRは免除の判定に入らない', () => {
  assert.equal(classifyExemption(['.github/workflows/ci.yml']).kind, 'not-workflow');
  assert.equal(classifyExemption(['docs/agents/review.md']).kind, 'not-workflow');
  assert.equal(classifyExemption([]).kind, 'not-workflow');
});

test('許可パスは明示した検査まわりだけ', () => {
  for (const path of ['.github/workflows/claude-review-exemption.yml', '.github/AGENTS.md', '.claude/tests/a.test.mjs', '.agents/skills/a/SKILL.md', 'docs/guide.md', 'AGENTS.md', 'CLAUDE.md', 'REVIEW.md']) {
    assert.equal(isExemptionPath(path), true, path);
  }
  for (const path of ['.github/workflows/ci.yml', '.github/CODEOWNERS', 'src/app.ts', 'apps/web/src/App.tsx', 'routes/index.ts', 'scripts/request-auto-merge.mjs', 'tests/example.test.ts', 'package.json', 'pnpm-lock.yaml']) {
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
  assert.match(workflow, /workflow_run:/);
  assert.equal(workflow.includes('pull_request_target:'), false);
  assert.match(workflow, /workflows: \["Claude Review"\]/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /pr_number:/);
  assert.match(workflow, /head_sha:/);
  assert.match(workflow, /github\.ref_name == github\.event\.repository\.default_branch/);
  assert.match(workflow, /BASE_REPO: \$\{\{ github\.repository \}\}/);
  assert.match(workflow, /BASE_SHA: \$\{\{ github\.sha \}\}/);
  assert.equal(workflow.includes('git/ref/heads/${default_branch}'), false);
  assert.match(workflow, /contents\/\.claude\/scripts\/check-claude-review-exemption\.mjs\?ref=\$\{BASE_SHA\}/);
  assert.equal(workflow.includes('uses:'), false);
  assert.match(workflow, /pull-requests: write/);
  assert.match(workflow, /issues: write/);
});


test('workflow_runのpayloadから対象PRとheadを取り出す', () => {
  const head = '0123456789abcdef0123456789abcdef01234567';
  const event = {
    workflow_run: {
      event: 'pull_request',
      path: WORKFLOW_PATH,
      pull_requests: [{ number: 235, head: { sha: head } }],
    },
  };
  assert.deepEqual(workflowRunTarget(event), { number: '235', headSha: head });
  for (const override of [
    { event: 'push' },
    { path: '.github/workflows/other.yml' },
    { pull_requests: [] },
    { pull_requests: [{ number: 235, head: { sha: head } }, { number: 236, head: { sha: head } }] },
    { pull_requests: [{ number: 235, head: { sha: 'bad' } }] },
  ]) {
    assert.equal(workflowRunTarget({ workflow_run: { ...event.workflow_run, ...override } }), null, JSON.stringify(override));
  }
});


test('workflow_run payloadの失敗理由を秘密を含まない固定文言で分ける', () => {
  const head = '0123456789abcdef0123456789abcdef01234567';
  const base = { event: 'pull_request', path: WORKFLOW_PATH, pull_requests: [{ number: 235, head: { sha: head } }] };
  assert.match(workflowRunProblem({ workflow_run: { ...base, pull_requests: [] } }), /PRがありません/);
  assert.match(workflowRunProblem({ workflow_run: { ...base, pull_requests: [{ number: 235, head: { sha: head } }, { number: 236, head: { sha: head } }] } }), /複数のPR/);
  assert.match(workflowRunProblem({ workflow_run: { ...base, event: 'push' } }), /pull_requestのClaude Reviewではありません/);
  assert.equal(workflowRunProblem({ workflow_run: base }), null);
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
  assert.match(reviewDoc, /verify-claude-review-exemption\.mjs/);
  assert.match(reviewDoc, /workflow_dispatch/);
  assert.match(reviewDoc, /runログの証明が無い/);
  assert.match(reviewDoc, /base SHA|base_sha/);
  assert.match(reviewDoc, /run idがそのshaへの`pull_request`の`Claude Review`実行/);
  assert.match(reviewDoc, /ほかのworkflowや`\.github\/CODEOWNERS`は免除しない/);
  assert.match(reviewDoc, /上限3000件/);
});

test('ファイル一覧がAPIの上限に達したらfail closed', () => {
  const files = Array.from({ length: FILE_LIST_LIMIT }, (_, index) => `docs/${index}.md`);
  files[0] = WORKFLOW_PATH;
  const result = classifyExemption(files);
  assert.equal(result.kind, 'file-list-truncated');
  assert.equal(result.eligible, false);
});
