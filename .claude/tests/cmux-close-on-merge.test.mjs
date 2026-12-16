import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closeOnMerge, findDevin, findMergedPr, parseCloseArgs, stopDevin } from '../scripts/cmux-close-on-merge.mjs';

const SINCE = '2026-12-10T00:00:00Z';
const merged = (overrides = {}) => ({ number: 330, title: 't', body: 'Closes #321', headRefName: 'devin/x-321', createdAt: '2026-12-11T00:00:00Z', mergedAt: '2026-12-12T00:00:00Z', closingIssuesReferences: [], ...overrides });

/** ghとcmuxの呼び出しを記録する偽物。ghの答えは呼ばれた順に返す。 */
function fake(prLists, { closeOk = true, createdAt = SINCE, openPrs = [], pgrep = { ok: false, stdout: '' }, pgid = '' } = {}) {
  const calls = [];
  let i = 0;
  const run = async (bin, args) => {
    calls.push([bin, ...args]);
    if (bin === '/usr/bin/pgrep') return pgrep;
    if (bin === '/bin/ps') return { ok: true, stdout: pgid };
    if (bin === 'gh' && args[0] === 'issue') return { ok: true, stdout: `${createdAt}\n` };
    if (bin === 'gh' && args.includes('open')) return { ok: true, stdout: JSON.stringify(openPrs) };
    if (bin === 'gh') {
      const next = prLists[Math.min(i, prLists.length - 1)];
      i += 1;
      return next === null ? { ok: false, stdout: '' } : { ok: true, stdout: JSON.stringify(next) };
    }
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

test('CL-03: マージを見つけたら、自分のワークスペースだけを閉じる', async () => {
  const { run, calls } = fake([[], null, [merged()]]);
  const c = clock();
  const result = await closeOnMerge({ issue: 321, interval: 10, timeout: 1000 }, { env: { CMUX_WORKSPACE_ID: 'A1B2-uuid' }, run, bin: '/cmux', ...c });
  assert.deepEqual(result, { exitCode: 0, pr: 330, devin: 'not_asked' });
  const cmuxCalls = calls.filter(([bin]) => bin === '/cmux');
  assert.deepEqual(cmuxCalls, [['/cmux', 'close-workspace', '--workspace', 'A1B2-uuid']]);
  // ghの失敗（2周目）では止めず、次の周期で確かめ直した。
  assert.equal(calls.filter(([bin, sub, , , state]) => bin === 'gh' && sub === 'pr' && state === 'merged').length, 3);
});

test('CL-04: cmuxの外、マージ前の時間切れ、閉じるのを断られたときは、それぞれ別の終了コードを返す', async () => {
  const outside = fake([[merged()]]);
  assert.deepEqual(await closeOnMerge({ issue: 321, interval: 10, timeout: 100 }, { env: {}, run: outside.run, bin: '/cmux', ...clock() }), { exitCode: 2 });
  assert.equal(outside.calls.length, 0);

  const never = fake([[merged({ mergedAt: '' })]]);
  assert.deepEqual(await closeOnMerge({ issue: 321, interval: 10, timeout: 30 }, { env: { CMUX_WORKSPACE_ID: 'w' }, run: never.run, bin: '/cmux', ...clock() }), { exitCode: 3 });
  assert.equal(never.calls.some(([bin]) => bin === '/cmux'), false);

  const refused = fake([[merged()]], { closeOk: false });
  assert.deepEqual(await closeOnMerge({ issue: 321, interval: 10, timeout: 30 }, { env: { CMUX_WORKSPACE_ID: 'w' }, run: refused.run, bin: '/cmux', ...clock() }), { exitCode: 4, pr: 330, devin: 'not_asked' });
});

test('CL-05: 一覧が上限の1000件に届いたら、全件と言えないので閉じない', async () => {
  const many = Array.from({ length: 1000 }, (_, k) => merged({ number: 1000 + k, body: '', headRefName: `devin/y-${k}` }));
  many[0] = merged();
  const { run, calls } = fake([many]);
  assert.deepEqual(await closeOnMerge({ issue: 321, interval: 10, timeout: 15 }, { env: { CMUX_WORKSPACE_ID: 'w' }, run, bin: '/cmux', ...clock() }), { exitCode: 3 });
  assert.equal(calls.some(([bin]) => bin === '/cmux'), false);
});

test('CL-06: 同じIssueに紐づく開いたPRがあれば、前のPRがマージ済みでも閉じない', async () => {
  const { run, calls } = fake([[merged()]], { openPrs: [merged({ number: 340, mergedAt: null, body: 'Closes #321' })] });
  assert.deepEqual(await closeOnMerge({ issue: 321, interval: 10, timeout: 15 }, { env: { CMUX_WORKSPACE_ID: 'w' }, run, bin: '/cmux', ...clock() }), { exitCode: 3 });
  assert.equal(calls.some(([bin]) => bin === '/cmux'), false);
  const other = fake([[merged()]], { openPrs: [merged({ number: 341, mergedAt: null, body: 'Closes #999', headRefName: 'devin/z-999' })] });
  assert.equal((await closeOnMerge({ issue: 321, interval: 10, timeout: 15 }, { env: { CMUX_WORKSPACE_ID: 'w' }, run: other.run, bin: '/cmux', ...clock() })).exitCode, 0);
});

test('CL-07: 同じIssueでやり直しを起動したとき、前にマージ済みのPRだけでは閉じない', async () => {
  const before = merged({ mergedAt: '2026-12-11T00:00:00Z' });
  const { run, calls } = fake([[before], [before, merged({ number: 345, headRefName: 'devin/redo-321', mergedAt: '2026-12-11T12:00:20Z' })]]);
  const result = await closeOnMerge({ issue: 321, interval: 10, timeout: 100 }, { env: { CMUX_WORKSPACE_ID: 'w' }, run, bin: '/cmux', ...clock() });
  // 1周目は前のPRだけなので閉じない。2周目に、起動のあとにマージされたPRで閉じる。
  // 前のPRは起動より前のマージなので除かれ、紐づくものがちょうど1つになる。
  assert.deepEqual(result, { exitCode: 0, pr: 345, devin: 'not_asked' });
  assert.equal(calls.filter(([bin]) => bin === '/cmux').length, 1);
});

const EXPORT = '/state/devin-logs/export-abc.json';
const ENV = { CMUX_WORKSPACE_ID: 'w', YOIN_DEVIN_EXPORT: EXPORT };

/** 送った合図を記録し、aliveの回数だけ生きているふりをするkillとisAlive。 */
function processes(aliveChecks) {
  const signals = [];
  let left = aliveChecks;
  return { signals, kill: (pid, signal) => { signals.push([pid, signal]); }, isAlive: () => { left -= 1; return left >= 0; } };
}

test('CL-08: マージを見つけたら、同じ端末のDevinをグループごと止めてから閉じる（2026-12-17 大関さんの依頼）', async () => {
  const { run, calls } = fake([[merged()]], { pgrep: { ok: true, stdout: '4242\n' }, pgid: ' 4242\n' });
  const p = processes(2);
  const result = await closeOnMerge({ issue: 321, interval: 10, timeout: 100 }, { env: ENV, run, bin: '/cmux', ...clock(), kill: p.kill, isAlive: p.isAlive, parent: 900, self: 901 });
  assert.deepEqual(result, { exitCode: 0, pr: 330, devin: 'stopped' });
  assert.deepEqual(p.signals, [[-4242, 'SIGTERM']]);
  // 探すのは、見張りと同じ親の子で、引数に書き出し先を持つものだけ。
  assert.deepEqual(calls.find(([bin]) => bin === '/usr/bin/pgrep'), ['/usr/bin/pgrep', '-P', '900', '-f', '--', EXPORT]);
  // 止めたあとに閉じる。
  const order = calls.map(([bin]) => bin).filter((bin) => bin !== 'gh');
  assert.deepEqual(order, ['/usr/bin/pgrep', '/bin/ps', '/cmux']);
});

test('CL-09: SIGTERMで30秒たっても終わらなければSIGKILL、それでも残れば閉じない', async () => {
  const c = clock();
  const killed = processes(31);
  const ran = fake([], { pgrep: { ok: true, stdout: '4242\n' }, pgid: '100\n' });
  assert.equal(await stopDevin(EXPORT, { run: ran.run, sleep: c.sleep, kill: killed.kill, isAlive: killed.isAlive, parent: 900, self: 901 }), 'stopped');
  // グループの先頭でなければ、そのプロセスだけに送る。
  assert.deepEqual(killed.signals, [[4242, 'SIGTERM'], [4242, 'SIGKILL']]);

  const stuck = processes(Infinity);
  const { run, calls } = fake([[merged()]], { pgrep: { ok: true, stdout: '4242\n' }, pgid: '4242\n' });
  const result = await closeOnMerge({ issue: 321, interval: 10, timeout: 100 }, { env: ENV, run, bin: '/cmux', ...clock(), kill: stuck.kill, isAlive: stuck.isAlive, parent: 900, self: 901 });
  assert.deepEqual(result, { exitCode: 5, pr: 330, devin: 'still_running' });
  assert.equal(calls.some(([bin]) => bin === '/cmux'), false);
});

test('CL-10: Devinがもういない、または2つ以上当たるときは、合図を送らずに閉じる', async () => {
  for (const [pgrep, expected] of [[{ ok: false, stdout: '' }, 'none'], [{ ok: true, stdout: '11\n12\n' }, 'ambiguous']]) {
    const { run, calls } = fake([[merged()]], { pgrep });
    const p = processes(0);
    const result = await closeOnMerge({ issue: 321, interval: 10, timeout: 100 }, { env: ENV, run, bin: '/cmux', ...clock(), kill: p.kill, isAlive: p.isAlive, parent: 900, self: 901 });
    assert.deepEqual(result, { exitCode: 0, pr: 330, devin: expected });
    assert.deepEqual(p.signals, []);
    assert.equal(calls.filter(([bin]) => bin === '/cmux').length, 1);
  }
  // 自分自身と、1以下のpidは数えない。
  const own = fake([], { pgrep: { ok: true, stdout: '901\n1\n' } });
  assert.deepEqual(await findDevin(own.run, EXPORT, { parent: 900, self: 901 }), { state: 'none' });
  // 相対パスの書き出し先は使わない。
  const relative = fake([[merged()]], { pgrep: { ok: true, stdout: '4242\n' } });
  const result = await closeOnMerge({ issue: 321, interval: 10, timeout: 100 }, { env: { ...ENV, YOIN_DEVIN_EXPORT: 'export.json' }, run: relative.run, bin: '/cmux', ...clock() });
  assert.equal(result.devin, 'not_asked');
});
