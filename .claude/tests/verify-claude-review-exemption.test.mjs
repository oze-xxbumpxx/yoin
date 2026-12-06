import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GUARD_WORKFLOW_PATH, parseGuardRunId, validGuardRun, validRunMetadata } from '../scripts/verify-claude-review-exemption.mjs';
import { pathsDigest, WORKFLOW_PATH } from '../scripts/check-claude-review-exemption.mjs';

const HEAD = 'abcdef0123456789abcdef0123456789abcdef01';
const BASE = 'bbbbbb0123456789abcdef0123456789abcdef01';
const digest = pathsDigest([WORKFLOW_PATH, 'docs/agents/review.md']);

test('免除guardの機械印からrun idとbaseを取り出す', () => {
  const line = `<!-- claude-review-exemption sha=${HEAD} result=eligible source=workflow_run files_sha256=${digest} base_sha=${BASE} run=12345 -->`;
  assert.deepEqual(parseGuardRunId(line, HEAD, digest), { baseSha: BASE, runId: '12345' });
  assert.equal(parseGuardRunId(line.replace('result=eligible', 'result=blocked'), HEAD, digest), null);
  assert.equal(parseGuardRunId(line, HEAD, pathsDigest(['docs/other.md'])), null);
  assert.deepEqual(parseGuardRunId(line.replace(BASE, '9999990123456789abcdef0123456789abcdef01'), HEAD, digest), { baseSha: '9999990123456789abcdef0123456789abcdef01', runId: '12345' });
});

test('免除証明は既定branch先頭のguard workflow成功runだけに限る', () => {
  const run = { event: 'workflow_run', path: GUARD_WORKFLOW_PATH, head_branch: 'main', head_sha: BASE, conclusion: 'success' };
  assert.equal(validGuardRun(run, 'main', BASE), true);
  assert.equal(validGuardRun({ ...run, event: 'workflow_dispatch' }, 'main', BASE), true);
  for (const override of [
    { event: 'pull_request' },
    { path: WORKFLOW_PATH },
    { conclusion: 'failure' },
    { head_branch: 'devin/example' },
    { head_sha: HEAD },
  ]) {
    assert.equal(validGuardRun({ ...run, ...override }, 'main', BASE), false, JSON.stringify(override));
  }
});

test('削除済みや期限切れの候補runは飛ばす', () => {
  assert.equal(validRunMetadata('oze-xxbumpxx/yoin', '1', 'main', BASE, () => {
    throw new Error('gone');
  }), false);
  assert.equal(validRunMetadata('oze-xxbumpxx/yoin', '1', 'main', BASE, () => ({
    event: 'workflow_run', path: GUARD_WORKFLOW_PATH, head_branch: 'main', head_sha: BASE, conclusion: 'success',
  })), true);
});
