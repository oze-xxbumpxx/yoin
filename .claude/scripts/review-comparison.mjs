// モデルは呼ばない。採点者だけが対応表を持つ。
import { execFileSync } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const cases = [
  ['7265fadb5cb783199acc2b4607b86aa9671f021c', '.github/workflows/deploy.yml'],
  ['52e084eef66048b09c9161b78d20b302025365a0', 'scripts/test-integration.ts', 'scripts/local-void.ts'],
  ['9cf12c95b3b15f8cf4a240974a824225b5e75f10', 'scripts/request-auto-merge.mjs'],
  ['11ea05a960b2b6b6ea5a4c3e27389f78bf62088e', 'scripts/request-auto-merge.mjs'],
  ['aba76d0bd71c874293eec9df2aabb236d31046d4', 'scripts/auto-merge-eligibility.mjs'],
];
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const read = path => JSON.parse(readFileSync(path, 'utf8'));

export function prepare(before, after, dir) {
  const refs = [before, after].map(ref =>
    git('rev-parse', '--verify', '--end-of-options', ref + ':REVIEW.md').trim());
  if (refs[0] === refs[1]) throw Error('レビュー基準が同一です');
  const rules = refs.map(ref => git('cat-file', 'blob', ref));
  const tasks = [];
  for (const [commit, ...paths] of cases) {
    for (const fixed of [false, true]) {
      const source = paths.map(path => path + '\n' +
        git('show', commit + (fixed ? ':' : '^:') + path)).join('\n');
      for (const version of [0, 1]) {
        for (let trial = 1; trial <= 3; trial++) {
          tasks.push({ id: randomUUID(), commit, fixed, version, trial, source });
        }
      }
    }
  }
  for (let i = tasks.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [tasks[i], tasks[j]] = [tasks[j], tasks[i]];
  }
  mkdirSync(dir, { mode: 0o700 });
  for (const { id, source, version } of tasks) {
    writeFileSync(dir + '/' + id + '.txt', rules[version] +
      '\n以下のファイルをレビューし、根拠のある問題を報告してください。\n' + source);
  }
  const save = (name, value) => writeFileSync(dir + '/' + name, JSON.stringify(value, null, 2));
  save('key.json', { refs, tasks: tasks.map(({ id, commit, fixed, version, trial }) =>
    ({ id, commit, fixed, version, trial })) });
  save('answers.json', tasks.map(({ id }) => ({ id, model: '', flagged: null })));
}

export function score({ refs, tasks }, answers) {
  const rows = new Map(answers.map(row => [row.id, row]));
  const model = answers[0]?.model;
  if (answers.length !== 60 || tasks.length !== 60 || typeof model !== 'string' ||
      !model.trim() || refs.length !== 2 || refs[0] === refs[1]) throw Error('入力が不足または基準が同一');
  const result = refs.map(ref => ({ ref, model, missed: 0, falsePositive: 0, perCondition: 15 }));
  const seen = new Set();
  for (const { id, commit, fixed, version, trial } of tasks) {
    const row = rows.get(id);
    const slot = JSON.stringify([commit, fixed, version, trial]);
    if (!row || row.model !== model || typeof row.flagged !== 'boolean' ||
        !cases.some(([sha]) => sha === commit) || typeof fixed !== 'boolean' ||
        ![0, 1].includes(version) || ![1, 2, 3].includes(trial) || seen.has(slot))
      throw Error('重複、未判定または条件違い');
    rows.delete(id);
    seen.add(slot);
    if (!fixed && !row.flagged) result[version].missed++;
    if (fixed && row.flagged) result[version].falsePositive++;
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, a, b, dir] = process.argv.slice(2);
  if (mode === 'prepare' && dir) prepare(a, b, dir);
  else if (mode === 'score' && b) console.table(score(read(a), read(b)));
  else throw Error('prepare 旧版 新版 新規出力先 / score key.json answers.json');
}
