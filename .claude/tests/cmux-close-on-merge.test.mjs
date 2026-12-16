import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closeOnMerge, findMergedPr, locateSurface, parseCloseArgs, siblingDevins } from '../scripts/cmux-close-on-merge.mjs';

const SINCE = '2026-12-10T00:00:00Z';
const merged = (overrides = {}) => ({ number: 330, title: 't', body: 'Closes #321', headRefName: 'devin/x-321', createdAt: '2026-12-11T00:00:00Z', mergedAt: '2026-12-12T00:00:00Z', closingIssuesReferences: [], ...overrides });

/** cmuxのtreeの出力の形。ワークスペースごとに、ペインに入った端末のIDを渡す。 */
const tree = (workspaces) => JSON.stringify({ windows: [{ workspaces: Object.entries(workspaces).map(([id, panes]) => ({ id, panes: panes.map((surface_ids) => ({ surface_ids })) })) }] });
const ENV = { CMUX_WORKSPACE_ID: 'W1', CMUX_SURFACE_ID: 'S1' };
const closes = (calls) => calls.filter(([bin, sub]) => bin === '/cmux' && sub.startsWith('close-'));

/** ghとcmuxの呼び出しを記録する偽物。ghの答えは呼ばれた順に返す。 */
function fake(prLists, { closeOk = true, createdAt = SINCE, openPrs = [], layout = tree({ W1: [['S1']] }), ps = [''] } = {}) {
  const calls = [];
  let i = 0;
  let p = 0;
  const run = async (bin, args) => {
    calls.push([bin, ...args]);
    if (bin === 'gh' && args[0] === 'issue') return { ok: true, stdout: `${createdAt}\n` };
    if (bin === 'gh' && args.includes('open')) return { ok: true, stdout: JSON.stringify(openPrs) };
    if (bin === 'gh') {
      const next = prLists[Math.min(i, prLists.length - 1)];
      i += 1;
      return next === null ? { ok: false, stdout: '' } : { ok: true, stdout: JSON.stringify(next) };
    }
    if (bin === '/bin/ps') return { ok: true, stdout: ps[Math.min(p++, ps.length - 1)] };
    if (args.includes('tree')) return { ok: layout !== null, stdout: layout ?? '' };
    return { ok: closeOk, stdout: 'OK' };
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

test('CL-03: マージを見つけたら、端末が自分だけのワークスペースを、閉じる', async () => {
  const { run, calls } = fake([[], null, [merged()]]);
  const c = clock();
  const result = await closeOnMerge({ issue: 321, interval: 10, timeout: 1000 }, { env: ENV, run, bin: '/cmux', ...c });
  assert.deepEqual(result, { exitCode: 0, pr: 330 });
  assert.deepEqual(closes(calls), [['/cmux', 'close-workspace', '--workspace', 'W1']]);
  // ghの失敗（2周目）では止めず、次の周期で確かめ直した。
  assert.equal(calls.filter(([bin, sub, , , state]) => bin === 'gh' && sub === 'pr' && state === 'merged').length, 3);
});

test('CL-04: cmuxの外、マージ前の時間切れ、閉じるのを断られたときは、それぞれ別の終了コードを返す', async () => {
  const outside = fake([[merged()]]);
  assert.deepEqual(await closeOnMerge({ issue: 321, interval: 10, timeout: 100 }, { env: {}, run: outside.run, bin: '/cmux', ...clock() }), { exitCode: 2 });
  assert.equal(outside.calls.length, 0);

  const never = fake([[merged({ mergedAt: '' })]]);
  assert.deepEqual(await closeOnMerge({ issue: 321, interval: 10, timeout: 30 }, { env: ENV, run: never.run, bin: '/cmux', ...clock() }), { exitCode: 3 });
  assert.equal(never.calls.some(([bin]) => bin === '/cmux'), false);

  const refused = fake([[merged()]], { closeOk: false });
  assert.deepEqual(await closeOnMerge({ issue: 321, interval: 10, timeout: 30 }, { env: ENV, run: refused.run, bin: '/cmux', ...clock() }), { exitCode: 4, pr: 330 });
});

test('CL-05: 一覧が上限の1000件に届いたら、全件と言えないので閉じない', async () => {
  const many = Array.from({ length: 1000 }, (_, k) => merged({ number: 1000 + k, body: '', headRefName: `devin/y-${k}` }));
  many[0] = merged();
  const { run, calls } = fake([many]);
  assert.deepEqual(await closeOnMerge({ issue: 321, interval: 10, timeout: 15 }, { env: ENV, run, bin: '/cmux', ...clock() }), { exitCode: 3 });
  assert.equal(calls.some(([bin]) => bin === '/cmux'), false);
});

test('CL-06: 同じIssueに紐づく開いたPRがあれば、前のPRがマージ済みでも閉じない', async () => {
  const { run, calls } = fake([[merged()]], { openPrs: [merged({ number: 340, mergedAt: null, body: 'Closes #321' })] });
  assert.deepEqual(await closeOnMerge({ issue: 321, interval: 10, timeout: 15 }, { env: ENV, run, bin: '/cmux', ...clock() }), { exitCode: 3 });
  assert.equal(calls.some(([bin]) => bin === '/cmux'), false);
  const other = fake([[merged()]], { openPrs: [merged({ number: 341, mergedAt: null, body: 'Closes #999', headRefName: 'devin/z-999' })] });
  assert.equal((await closeOnMerge({ issue: 321, interval: 10, timeout: 15 }, { env: ENV, run: other.run, bin: '/cmux', ...clock() })).exitCode, 0);
});

test('CL-07: 同じIssueでやり直しを起動したとき、前にマージ済みのPRだけでは閉じない', async () => {
  const before = merged({ mergedAt: '2026-12-11T00:00:00Z' });
  const { run, calls } = fake([[before], [before, merged({ number: 345, headRefName: 'devin/redo-321', mergedAt: '2026-12-11T12:00:20Z' })]]);
  const result = await closeOnMerge({ issue: 321, interval: 10, timeout: 100 }, { env: ENV, run, bin: '/cmux', ...clock() });
  // 1周目は前のPRだけなので閉じない。2周目に、起動のあとにマージされたPRで閉じる。
  // 前のPRは起動より前のマージなので除かれ、紐づくものがちょうど1つになる。
  assert.deepEqual(result, { exitCode: 0, pr: 345 });
  assert.equal(closes(calls).length, 1);
});

test('CL-08: 端末が別のワークスペースへ移されていたら、今の場所で自分の端末だけを閉じる', async () => {
  for (const layout of [tree({ W2: [['S2'], ['S1']], W1: [] }), tree({ W2: [['S2', 'S1']] }), tree({ W1: [['S1'], ['S2']] })]) {
    const { run, calls } = fake([[merged()]], { layout });
    assert.deepEqual(await closeOnMerge({ issue: 321, interval: 10, timeout: 30 }, { env: ENV, run, bin: '/cmux', ...clock() }), { exitCode: 0, pr: 330 });
    const workspace = layout.includes('W2') ? 'W2' : 'W1';
    assert.deepEqual(closes(calls), [['/cmux', 'close-surface', '--workspace', workspace, '--surface', 'S1']]);
  }
});

test('CL-09: 自分の端末が見つからない、一覧を読めないときは、何も閉じない', async () => {
  for (const layout of [tree({ W1: [['S2']] }), 'not json', null]) {
    const { run, calls } = fake([[merged()]], { layout });
    assert.deepEqual(await closeOnMerge({ issue: 321, interval: 10, timeout: 30 }, { env: ENV, run, bin: '/cmux', ...clock() }), { exitCode: 4, pr: 330 });
    assert.deepEqual(closes(calls), []);
  }
  assert.equal(locateSurface('{}', 'S1'), null);
  // 端末のIDが無ければ、ワークスペースのIDだけでは動かない。
  assert.deepEqual(await closeOnMerge({ issue: 321, interval: 10, timeout: 30 }, { env: { CMUX_WORKSPACE_ID: 'W1' }, run: fake([[merged()]]).run, bin: '/cmux', ...clock() }), { exitCode: 2 });
});

const SHELL = 500;
const DEVIN = '  601   500 devin --model m --prompt-file p\n';
const OTHERS = '  600   500 /bin/node cmux-close-on-merge.mjs 321\n  602   601 /opt/homebrew/bin/devin acp\n  701   700 devin --model m\n';

test('CL-10: 同じシェルから起動したDevinだけを選ぶ', () => {
  assert.deepEqual(siblingDevins(DEVIN + OTHERS, SHELL), [601]);
  assert.deepEqual(siblingDevins('  601   500 /opt/homebrew/bin/devin --model m\n', SHELL), [601]);
  assert.deepEqual(siblingDevins('  500   400 devin --model m\n', SHELL), [500]);
  assert.deepEqual(siblingDevins('  601   500 node devin-watch.mjs\n  603   500 devin-watch 321\n', SHELL), []);
});

test('CL-11: 自分のDevinにSIGTERMを1回送り、終わってから強制せずに閉じる', async () => {
  const { run, calls } = fake([[merged()]], { ps: [DEVIN + OTHERS, DEVIN + OTHERS, OTHERS] });
  const killed = [];
  const kill = (pid, signal) => { assert.deepEqual(closes(calls), []); killed.push([pid, signal]); };
  assert.deepEqual(await closeOnMerge({ issue: 321, interval: 10, timeout: 30 }, { env: ENV, run, kill, shellPid: SHELL, bin: '/cmux', ...clock() }), { exitCode: 0, pr: 330 });
  assert.deepEqual(killed, [[601, 'SIGTERM']]);
  assert.deepEqual(closes(calls), [['/cmux', 'close-workspace', '--workspace', 'W1']]);
});

test('CL-12: Devinが終わらなければ、端末を閉じずに諦める', async () => {
  const { run, calls } = fake([[merged()]], { ps: [DEVIN] });
  assert.deepEqual(await closeOnMerge({ issue: 321, interval: 10, timeout: 30 }, { env: ENV, run, kill: () => {}, shellPid: SHELL, bin: '/cmux', ...clock() }), { exitCode: 4, pr: 330 });
  assert.deepEqual(closes(calls), []);
});

test('CL-13: zshが最後のDevinをexecした形でも、そのPIDへSIGTERMを送る', async () => {
  const running = '  500   400 devin --model m --prompt-file p\n  600   500 /bin/node cmux-close-on-merge.mjs 321\n';
  const stopped = '  600   500 /bin/node cmux-close-on-merge.mjs 321\n';
  const { run } = fake([[merged()]], { ps: [running, stopped] });
  const killed = [];
  const kill = (pid, signal) => { killed.push([pid, signal]); };
  assert.deepEqual(await closeOnMerge({ issue: 321, interval: 10, timeout: 30 }, { env: ENV, run, kill, shellPid: SHELL, bin: '/cmux', ...clock() }), { exitCode: 0, pr: 330 });
  assert.deepEqual(killed, [[500, 'SIGTERM']]);
});
