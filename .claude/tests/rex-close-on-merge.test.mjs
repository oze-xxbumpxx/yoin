import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closeOnMerge, findMergedPr, parseCloseArgs } from '../scripts/rex-close-on-merge.mjs';

const SINCE = '2026-12-10T00:00:00Z';
const merged = (overrides = {}) => ({ number: 330, title: 't', body: 'Closes #321', headRefName: 'devin/x-321', createdAt: '2026-12-11T00:00:00Z', mergedAt: '2026-12-12T00:00:00Z', closingIssuesReferences: [], ...overrides });

const ENV = { REX_BLOCK: 'block:me' };
const MINE = [{ block_id: 'block:me' }];
const closes = (calls) => calls.filter(([bin, a, b]) => bin === '/rex' && (a === 'kill' || b === 'close'));

/** ghとrexの呼び出しを記録する偽物。ghの答えは呼ばれた順に返す。 */
function fake(prLists, { closeOk = true, createdAt = SINCE, openPrs = [], session = 'session:s', blocks = MINE } = {}) {
  const calls = [];
  let i = 0;
  const run = async (bin, args) => {
    calls.push([bin, ...args]);
    if (bin === 'gh' && args[0] === 'issue') return { ok: true, stdout: `${createdAt}\n` };
    if (bin === 'gh' && args.includes('open')) return { ok: true, stdout: JSON.stringify(openPrs) };
    if (bin === 'gh') {
      const next = prLists[Math.min(i, prLists.length - 1)];
      i += 1;
      return next === null ? { ok: false, stdout: '' } : { ok: true, stdout: JSON.stringify(next) };
    }
    if (args[1] === 'inspect') return { ok: session !== null, stdout: JSON.stringify({ session_id: session }) };
    if (args[1] === 'ls') return { ok: blocks !== null, stdout: blocks === null ? '' : JSON.stringify({ blocks }) };
    return { ok: closeOk, stdout: '' };
  };
  return { run, calls };
}

// 見張りの起動の時刻。既定のPRはこれよりあとにマージされる。
const START = Date.parse('2026-12-11T12:00:00Z');
const clock = () => {
  let t = START;
  return { now: () => t, sleep: async (ms) => { t += ms; } };
};

test('CL-01: 引数はIssue番号と、任意の間隔・期限だけを受け取る', () => {
  assert.deepEqual(parseCloseArgs(['321']), { issue: 321, interval: 120, timeout: 14 * 24 * 60 * 60 });
  assert.deepEqual(parseCloseArgs(['321', '--interval', '5', '--timeout', '60']), { issue: 321, interval: 5, timeout: 60 });
  for (const bad of [[], ['0'], ['x'], ['3', '--interval'], ['3', '--other', '1'], ['3', '--timeout', '-1']]) assert.equal(parseCloseArgs(bad), null);
});

test('CL-02: マージ済みで、Issueにちょうど1つ紐づくPRだけを選ぶ', () => {
  const AFTER = '2026-12-11T12:00:00Z';
  assert.equal(findMergedPr([merged()], 321, SINCE, AFTER).number, 330);
  assert.equal(findMergedPr([merged({ mergedAt: null })], 321, SINCE, AFTER), null);
  assert.equal(findMergedPr([merged({ body: 'Issue #321 を参照', headRefName: 'devin/x' })], 321, SINCE, AFTER), null);
  assert.equal(findMergedPr([merged(), merged({ number: 331 })], 321, SINCE, AFTER), null);
  assert.equal(findMergedPr([merged({ createdAt: '2026-12-01T00:00:00Z' })], 321, SINCE, AFTER), null);
  assert.equal(findMergedPr(null, 321, SINCE, AFTER), null);
  // 見張りの起動より前にマージされたPRは数えない。
  assert.equal(findMergedPr([merged({ mergedAt: '2026-12-11T11:59:59Z' })], 321, SINCE, AFTER), null);
  assert.equal(findMergedPr([merged()], 321, SINCE, 'x'), null);
});

test('CL-03: マージを見つけたら、自分だけのセッションを消す', async () => {
  const { run, calls } = fake([[], null, [merged()]]);
  const c = clock();
  const result = await closeOnMerge({ issue: 321, interval: 10, timeout: 1000 }, { env: ENV, run, bin: '/rex', ...c });
  assert.deepEqual(result, { exitCode: 0, pr: 330 });
  assert.deepEqual(closes(calls), [['/rex', 'kill', 'session:s']]);
  // ghの失敗（2周目）では止めず、次の周期で確かめ直した。
  assert.equal(calls.filter(([bin, sub, , , state]) => bin === 'gh' && sub === 'pr' && state === 'merged').length, 3);
});

test('CL-04: Rexの外、マージ前の時間切れ、閉じるのを断られたときは、それぞれ別の終了コードを返す', async () => {
  const outside = fake([[merged()]]);
  assert.deepEqual(await closeOnMerge({ issue: 321, interval: 10, timeout: 100 }, { env: {}, run: outside.run, bin: '/rex', ...clock() }), { exitCode: 2 });
  assert.equal(outside.calls.length, 0);

  const never = fake([[merged({ mergedAt: '' })]]);
  assert.deepEqual(await closeOnMerge({ issue: 321, interval: 10, timeout: 30 }, { env: ENV, run: never.run, bin: '/rex', ...clock() }), { exitCode: 3 });
  assert.equal(never.calls.some(([bin]) => bin === '/rex'), false);

  const refused = fake([[merged()]], { closeOk: false });
  assert.deepEqual(await closeOnMerge({ issue: 321, interval: 10, timeout: 30 }, { env: ENV, run: refused.run, bin: '/rex', ...clock() }), { exitCode: 4, pr: 330 });
});

test('CL-05: 一覧が上限の1000件に届いたら、全件と言えないので閉じない', async () => {
  const many = Array.from({ length: 1000 }, (_, k) => merged({ number: 1000 + k, body: '', headRefName: `devin/y-${k}` }));
  many[0] = merged();
  const { run, calls } = fake([many]);
  assert.deepEqual(await closeOnMerge({ issue: 321, interval: 10, timeout: 15 }, { env: ENV, run, bin: '/rex', ...clock() }), { exitCode: 3 });
  assert.equal(calls.some(([bin]) => bin === '/rex'), false);
});

test('CL-06: 同じIssueに紐づく開いたPRがあれば、前のPRがマージ済みでも閉じない', async () => {
  const { run, calls } = fake([[merged()]], { openPrs: [merged({ number: 340, mergedAt: null, body: 'Closes #321' })] });
  assert.deepEqual(await closeOnMerge({ issue: 321, interval: 10, timeout: 15 }, { env: ENV, run, bin: '/rex', ...clock() }), { exitCode: 3 });
  assert.equal(calls.some(([bin]) => bin === '/rex'), false);
  const other = fake([[merged()]], { openPrs: [merged({ number: 341, mergedAt: null, body: 'Closes #999', headRefName: 'devin/z-999' })] });
  assert.equal((await closeOnMerge({ issue: 321, interval: 10, timeout: 15 }, { env: ENV, run: other.run, bin: '/rex', ...clock() })).exitCode, 0);
});

test('CL-07: 同じIssueでやり直しを起動したとき、前にマージ済みのPRだけでは閉じない', async () => {
  const before = merged({ mergedAt: '2026-12-11T00:00:00Z' });
  const { run, calls } = fake([[before], [before, merged({ number: 345, headRefName: 'devin/redo-321', mergedAt: '2026-12-11T12:00:20Z' })]]);
  const result = await closeOnMerge({ issue: 321, interval: 10, timeout: 100 }, { env: ENV, run, bin: '/rex', ...clock() });
  // 1周目は前のPRだけなので閉じない。2周目に、起動のあとにマージされたPRで閉じる。
  // 前のPRは起動より前のマージなので除かれ、紐づくものがちょうど1つになる。
  assert.deepEqual(result, { exitCode: 0, pr: 345 });
  assert.equal(closes(calls).length, 1);
});

test('CL-08: ほかのブロックがある、または調べられないときは、自分のブロックだけを閉じる', async () => {
  for (const options of [{ blocks: [...MINE, { block_id: 'block:other' }] }, { blocks: null }, { session: null }, { blocks: [{ block_id: 'block:other' }] }]) {
    const { run, calls } = fake([[merged()]], options);
    assert.deepEqual(await closeOnMerge({ issue: 321, interval: 10, timeout: 30 }, { env: ENV, run, bin: '/rex', ...clock() }), { exitCode: 0, pr: 330 });
    assert.deepEqual(closes(calls), [['/rex', 'block', 'close', 'block:me']]);
  }
});
