import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  findReceiptAttempt,
  branchEndpoint,
  hasReceipt,
  isCompletionLogName,
  logsEndpoint,
  parseDoneRunId,
  receiptLine,
  validRun,
  verifyCandidates,
  WORKFLOW_PATH,
} from '../scripts/verify-claude-review-receipt.mjs';

const HEAD = '0123456789abcdef0123456789abcdef01234567';
const BASE = 'abcdef0123456789abcdef0123456789abcdef01';

test('完了印から完全一致のrun idだけを取り出す', () => {
  assert.equal(
    parseDoneRunId(`<!-- claude-review-done sha=${HEAD} base=${BASE} source=actions result=success run=12345 -->`, HEAD, BASE),
    '12345',
  );
  assert.equal(parseDoneRunId(`<!-- claude-review-done sha=${HEAD} base=${BASE} source=actions result=success -->`, HEAD, BASE), null);
  assert.equal(parseDoneRunId(`<!-- claude-review-finished sha=${HEAD} source=actions result=failure reason=claude-not-run run=12345 -->`, HEAD, BASE), null);
  assert.equal(parseDoneRunId(`<!-- claude-review-done sha=${HEAD} base=${BASE} source=actions result=未実施（Claudeが動かなかった） run=12345 -->`, HEAD, BASE), null);
  assert.equal(parseDoneRunId(`<!-- claude-review-done sha=${HEAD} base=${HEAD} source=actions result=success run=12345 -->`, HEAD, BASE), null);
  assert.equal(parseDoneRunId(`x <!-- claude-review-done sha=${HEAD} base=${BASE} source=actions result=success run=12345 -->`, HEAD, BASE), null);
});

test('run metadataはworkflow path event sha conclusionを全部確かめる', () => {
  const valid = {
    event: 'pull_request',
    path: WORKFLOW_PATH,
    head_sha: HEAD,
    conclusion: 'success',
    pull_requests: [{ number: 1 }],
  };
  assert.equal(validRun(valid, HEAD, '1'), true);
  for (const override of [
    { event: 'workflow_dispatch' },
    { path: '.github/workflows/merge-evidence.yml' },
    { head_sha: 'abcdef0123456789abcdef0123456789abcdef01' },
    { conclusion: 'failure' },
  ]) {
    assert.equal(validRun({ ...valid, ...override }, HEAD, '1'), false, JSON.stringify(override));
  }
});


test('run metadataは対象PRが違うものを認めない', () => {
  const run = {
    event: 'pull_request',
    path: WORKFLOW_PATH,
    head_sha: HEAD,
    conclusion: 'success',
    pull_requests: [{ number: 2 }],
  };
  assert.equal(validRun(run, HEAD, '1'), false);
});

test('完了証明はrun idが一致する行だけを認める', () => {
  const line = receiptLine(HEAD, '1', BASE, '12345');
  assert.equal(hasReceipt(`2026-12-06T00:00:00Z ${line}\n`, HEAD, '1', BASE, '12345'), true);
  assert.equal(hasReceipt(`2026-12-06T00:00:00Z ${receiptLine(HEAD, '1', BASE, '54321')}\n`, HEAD, '1', BASE, '12345'), false);
  assert.equal(hasReceipt(`2026-12-06T00:00:00Z ${line}\n`, HEAD, '1', HEAD, '12345'), false);
  assert.equal(hasReceipt('', HEAD, '1', BASE, '12345'), false);
});


test('証明を読むログは完了投稿stepのファイルだけに限る', () => {
  assert.equal(isCompletionLogName('security/12_Post that the Claude review finished.txt'), true);
  assert.equal(isCompletionLogName('security/10_Run anthropics/claude-code-action@v1.txt'), false);
  assert.equal(isCompletionLogName('security/0_security.txt'), false);
});


test('再実行を含めてattemptごとのログURLを作る', () => {
  assert.equal(
    logsEndpoint('oze-xxbumpxx/yoin', '12345', 2),
    'https://api.github.com/repos/oze-xxbumpxx/yoin/actions/runs/12345/attempts/2/logs',
  );
  assert.equal(
    logsEndpoint('oze-xxbumpxx/yoin', '12345', 0),
    'https://api.github.com/repos/oze-xxbumpxx/yoin/actions/runs/12345/logs',
  );
});


test('attemptのログ取得に失敗しても後のattemptを確かめる', async () => {
  const calls = [];
  const attempt = await findReceiptAttempt({
    repo: 'oze-xxbumpxx/yoin',
    runId: '12345',
    token: 'token',
    attempts: 2,
    headSha: HEAD,
    prNumber: '1',
    baseSha: BASE,
    fetchLogsImpl: async (_repo, _runId, _token, attemptNumber) => {
      calls.push(attemptNumber);
      if (attemptNumber === 1) throw new Error('missing');
      return receiptLine(HEAD, '1', BASE, '12345');
    },
  });
  assert.equal(attempt, 2);
  assert.deepEqual(calls, [1, 2]);
});


test('base branchの現在先頭を引くAPI pathを作る', () => {
  assert.equal(
    branchEndpoint('oze-xxbumpxx/yoin', 'main'),
    'repos/oze-xxbumpxx/yoin/branches/main',
  );
  assert.equal(
    branchEndpoint('oze-xxbumpxx/yoin', 'feature/base'),
    'repos/oze-xxbumpxx/yoin/branches/feature%2Fbase',
  );
});

test('候補は同じshaのメインコメントと完了印のrun idを分ける', () => {
  const result = verifyCandidates({
    claudeLines: [`<!-- claude-review round=1 sha=${HEAD} asked=0 source=actions -->`],
    actionLines: [`<!-- claude-review-done sha=${HEAD} base=${BASE} source=actions result=success run=12345 -->`],
  }, HEAD, BASE);
  assert.equal(result.mainReview, true);
  assert.deepEqual(result.runIds, ['12345']);
});
