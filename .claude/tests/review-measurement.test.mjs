import test from 'node:test';
import assert from 'node:assert/strict';
import { classify, summarize } from '../scripts/weekly-review.mjs';
import { cases, score } from '../scripts/review-comparison.mjs';

test('区分は文書優先、複数なら混在', () => {
  assert.equal(classify(['scripts/a.md']), '文書');
  assert.equal(classify(['.github/workflows/test.yml', 'tests/ci/a.ts']), '開発基盤');
  assert.equal(classify(['src/a.ts']), 'アプリ');
  assert.equal(classify(['src/a.ts', 'docs/b']), '混在');
});

test('自己レビューを除き、中央値、停止ラベル、PRごとの原因を集計する', () => {
  const prs = [1, 2, 3].map(number => ({ number, kind: 'アプリ' }));
  const review = (login, seconds) => ({ author: { login }, submittedAt: new Date(seconds * 1000).toISOString() });
  const data = [1, 2].map(number => ({
    number, createdAt: new Date(0).toISOString(), author: { login: 'owner' },
    labels: number === 1 ? [{ name: 'repair-stop' }] : [],
    reviews: [review('owner', 1), review('b', 60), review('a', number * 10)],
  }));
  assert.deepEqual(summarize(prs, data, { 1: ['A', 'A'], 2: ['A'] })[0],
    ['アプリ', 3, 2, 15, 1, 2, 2, 2]);
  assert.deepEqual(summarize(prs, [])[0], ['アプリ', 3, 0, '不明', '不明', 0, '不明', 0]);
  assert.equal(summarize(prs, [], { 1: [] })[0][6], 0);
  assert.throws(() => summarize(prs, [], { 1: [' '] }));
});

test('5組×3回を版別に採点し、欠測と重複と条件違いを拒む', () => {
  const tasks = [];
  for (const [commit] of cases) for (const fixed of [false, true])
    for (const version of [0, 1]) for (const trial of [1, 2, 3])
      tasks.push({ id: String(tasks.length), commit, fixed, version, trial });
  const key = { tasks, refs: ['a', 'b'] };
  const rows = tasks.map(({ id, fixed, version }) => ({ id, model: 'test', flagged: version ? !fixed : fixed }));
  assert.deepEqual(score(key, rows).map(r => [r.missed, r.falsePositive]), [[15, 15], [0, 0]]);
  assert.throws(() => score(key, rows.slice(1)));
  assert.throws(() => score(key, [rows[1], ...rows.slice(1)]));
  for (const patch of [{ model: 'other' }, { flagged: null }])
    assert.throws(() => score(key, [{ ...rows[0], ...patch }, ...rows.slice(1)]));
});
