import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  COMPLETION_STEP_NAME,
  completionWindow,
  findReceiptAttempt,
  hasReceiptInWindow,
  isJobLogName,
  receiptInLogs,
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
      return { stepText: receiptLine(HEAD, '1', BASE, '12345'), jobLogs: new Map() };
    },
    jobsImpl: () => {
      throw new Error('stepのファイルがあるときはjobsを読まない');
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


const PULL = {
  number: 1,
  headSha: HEAD,
  headRef: 'devin/topic',
  headRepo: 'oze-xxbumpxx/yoin',
  baseRepo: 'oze-xxbumpxx/yoin',
};

const EMPTY_LINK_RUN = {
  event: 'pull_request',
  path: WORKFLOW_PATH,
  head_sha: HEAD,
  conclusion: 'success',
  pull_requests: [],
  head_branch: 'devin/topic',
  head_repository: { full_name: 'oze-xxbumpxx/yoin' },
  repository: { full_name: 'oze-xxbumpxx/yoin' },
};

test('pull_requestsが空のrunは、同じリポジトリのPRのブランチとheadが一致するときだけ認める', () => {
  assert.equal(validRun(EMPTY_LINK_RUN, HEAD, '1', PULL), true);
  assert.equal(validRun(EMPTY_LINK_RUN, HEAD, '1'), false);
  for (const [label, run, pull] of [
    ['ブランチが違う', { ...EMPTY_LINK_RUN, head_branch: 'devin/other' }, PULL],
    ['runのリポジトリが違う', { ...EMPTY_LINK_RUN, head_repository: { full_name: 'someone/yoin' } }, PULL],
    ['forkのPR', EMPTY_LINK_RUN, { ...PULL, headRepo: 'someone/yoin' }],
    ['PRのheadが進んだ', EMPTY_LINK_RUN, { ...PULL, headSha: BASE }],
    ['PR番号が違う', EMPTY_LINK_RUN, { ...PULL, number: 2 }],
    ['ブランチ名が空', { ...EMPTY_LINK_RUN, head_branch: '' }, { ...PULL, headRef: '' }],
  ]) {
    assert.equal(validRun(run, HEAD, '1', pull), false, label);
  }
});

test('pull_requestsに番号があるrunは、PRのブランチが一致しても別のPRを認めない', () => {
  assert.equal(validRun({ ...EMPTY_LINK_RUN, pull_requests: [{ number: 2 }] }, HEAD, '1', PULL), false);
});

function job(overrides = {}) {
  return {
    name: 'security',
    conclusion: 'success',
    steps: [
      { number: 6, name: 'Run anthropics/claude-code-action@v1', conclusion: 'success', started_at: '2026-12-12T18:17:14Z', completed_at: '2026-12-12T18:17:47Z' },
      { number: 7, name: COMPLETION_STEP_NAME, conclusion: 'success', started_at: '2026-12-12T18:17:47Z', completed_at: '2026-12-12T18:17:49Z' },
      { number: 8, name: 'Complete job', conclusion: 'success', started_at: '2026-12-12T18:17:49Z', completed_at: '2026-12-12T18:17:49Z' },
    ],
    ...overrides,
  };
}

test('完了投稿stepの時間帯は、前のstepの終わりの1秒あとから、そのstepの終わりの1秒あとまで', () => {
  assert.deepEqual(completionWindow(job()), {
    from: Date.parse('2026-12-12T18:17:48Z'),
    to: Date.parse('2026-12-12T18:17:50Z'),
  });
  assert.equal(completionWindow(job({ conclusion: 'failure' })), null);
  const steps = job().steps;
  assert.equal(completionWindow(job({ steps: steps.filter((step) => step.number !== 6) })), null, '前のstepが無い');
  assert.equal(completionWindow(job({ steps: steps.filter((step) => step.number !== 7) })), null, '完了投稿stepが無い');
  assert.equal(completionWindow(job({ steps: [...steps, { ...steps[1], number: 9 }] })), null, '同じ名前のstepが2つ');
  assert.equal(completionWindow(job({ steps: steps.map((step) => (step.number === 7 ? { ...step, conclusion: 'skipped' } : step)) })), null);
});

test('ジョブ全体のログでは、時間帯の中で時刻のあとが証明と完全に同じ行だけを認める', () => {
  const window = completionWindow(job());
  const line = receiptLine(HEAD, '1', BASE, '12345');
  assert.equal(hasReceiptInWindow(`2026-12-12T18:17:49.2972055Z ${line}\r\n`, window, HEAD, '1', BASE, '12345'), true);
  assert.equal(hasReceiptInWindow(`2026-12-12T18:17:47.9000000Z ${line}\n`, window, HEAD, '1', BASE, '12345'), false, 'Claudeのactionが終わった秒の行');
  assert.equal(hasReceiptInWindow(`2026-12-12T18:17:30.0000000Z ${line}\n`, window, HEAD, '1', BASE, '12345'), false, 'Claudeのactionの最中の行');
  assert.equal(hasReceiptInWindow(`2026-12-12T18:17:50.5000000Z ${line}\n`, window, HEAD, '1', BASE, '12345'), false, '終わったあとの行');
  assert.equal(hasReceiptInWindow(`2026-12-12T18:17:49.2972055Z echo ${line}\n`, window, HEAD, '1', BASE, '12345'), false, '前に文字がある');
  assert.equal(hasReceiptInWindow(`${line}\n`, window, HEAD, '1', BASE, '12345'), false, '時刻が無い');
  assert.equal(hasReceiptInWindow(`2026-12-12T18:17:49.2972055Z ${line}\n`, null, HEAD, '1', BASE, '12345'), false);
});

test('ジョブ全体のログのファイルは、フォルダの外の<番号>_<ジョブ名>.txtだけ', () => {
  assert.equal(isJobLogName('0_security.txt', 'security'), true);
  assert.equal(isJobLogName('security/system.txt', 'security'), false);
  assert.equal(isJobLogName('1_other.txt', 'security'), false);
  assert.equal(isJobLogName('0_security.txt.bak', 'security'), false);
});

test('stepのファイルがあれば、ジョブ全体のログは読まない', () => {
  const line = `2026-12-12T18:17:49.2972055Z ${receiptLine(HEAD, '1', BASE, '12345')}\n`;
  const jobLogs = new Map([['0_security.txt', line]]);
  assert.equal(receiptInLogs({ stepText: 'ほかの出力\n', jobLogs }, [job()], HEAD, '1', BASE, '12345'), false);
  assert.equal(receiptInLogs({ stepText: '', jobLogs }, [job()], HEAD, '1', BASE, '12345'), true);
  assert.equal(receiptInLogs({ stepText: '', jobLogs }, [job({ name: 'other' })], HEAD, '1', BASE, '12345'), false, 'ジョブ名が合わない');
  assert.equal(receiptInLogs({ stepText: '', jobLogs }, [], HEAD, '1', BASE, '12345'), false, 'jobsが読めない');
});

test('stepのファイルが無いattemptは、jobs APIの時刻でジョブ全体のログを読む', async () => {
  const line = `2026-12-12T18:17:49.2972055Z ${receiptLine(HEAD, '1', BASE, '12345')}\n`;
  const attempt = await findReceiptAttempt({
    repo: 'oze-xxbumpxx/yoin',
    runId: '12345',
    token: 'token',
    attempts: 1,
    headSha: HEAD,
    prNumber: '1',
    baseSha: BASE,
    fetchLogsImpl: async () => ({ stepText: '', jobLogs: new Map([['0_security.txt', line]]) }),
    jobsImpl: () => [job()],
  });
  assert.equal(attempt, 1);
});
