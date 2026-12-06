import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GUARD_WORKFLOW_PATH, parseGuardRunId, validGuardRun } from '../scripts/verify-claude-review-exemption.mjs';
import { pathsDigest, WORKFLOW_PATH } from '../scripts/check-claude-review-exemption.mjs';

const HEAD = 'abcdef0123456789abcdef0123456789abcdef01';
const digest = pathsDigest([WORKFLOW_PATH, 'docs/agents/review.md']);

test('免除guardの機械印からrun idだけを取り出す', () => {
  const line = `<!-- claude-review-exemption sha=${HEAD} result=eligible source=workflow_run files_sha256=${digest} run=12345 -->`;
  assert.equal(parseGuardRunId(line, HEAD, digest), '12345');
  assert.equal(parseGuardRunId(line.replace('result=eligible', 'result=blocked'), HEAD, digest), null);
  assert.equal(parseGuardRunId(line, HEAD, pathsDigest(['docs/other.md'])), null);
  assert.equal(parseGuardRunId(line.replace('sha=', 'sha=999990123456789abcdef0123456789abcdef0'.replace(/./g, '9'), 1), HEAD, digest), null);
});

test('免除証明はguard workflowの成功runだけに限る', () => {
  const run = { event: 'workflow_run', path: GUARD_WORKFLOW_PATH, head_branch: 'main', conclusion: 'success' };
  assert.equal(validGuardRun(run, 'main'), true);
  assert.equal(validGuardRun({ ...run, event: 'workflow_dispatch' }, 'main'), true);
  for (const override of [
    { event: 'pull_request' },
    { path: WORKFLOW_PATH },
    { conclusion: 'failure' },
    { head_branch: 'devin/example' },
  ]) {
    assert.equal(validGuardRun({ ...run, ...override }, 'main'), false, JSON.stringify(override));
  }
});
