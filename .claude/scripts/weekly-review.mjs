import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const repo = 'oze-xxbumpxx/yoin';
const run = (cmd, ...args) => execFileSync(cmd, args, {
  encoding: 'utf8', timeout: 30000, maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
});
const git = (...args) => run('git', ...args);
const kinds = ['アプリ', '開発基盤', '文書', '混在'];

export function classify(files) {
  const categories = new Set(files.map(path => {
    if (path.startsWith('docs/') || path.endsWith('.md')) return '文書';
    if (/^(\.github|\.agents|\.claude|scripts|tests\/ci)\//.test(path)) return '開発基盤';
    return 'アプリ';
  }));
  return categories.size === 1 ? [...categories][0] : '混在';
}

function start(day) {
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || new Date(day).toISOString().slice(0, 10) !== day)
    throw Error('日付が不正');
  return Date.parse(day + 'T00:00:00+09:00');
}

export function history(from, to, sha) {
  const begin = start(from), end = start(to) + 86400000;
  if (end <= begin || !/^[a-f0-9]{40}$/.test(sha) ||
      git('rev-parse', '--is-shallow-repository').trim() !== 'false') throw Error('履歴か期間を確認');
  const log = git('log', '--first-parent', '--merges', '--format=%ct %H %s', sha);
  const result = [];
  for (const line of log.split('\n')) {
    const match = line.match(/^(\d+) (\w+) Merge pull request #(\d+) /);
    if (!match || match[1] * 1000 < begin || match[1] * 1000 >= end) continue;
    const hash = match[2];
    const files = git('diff', '--no-renames', '--name-only', '-z', hash + '^1', hash)
      .split('\0').filter(Boolean);
    result.push({ number: Number(match[3]), kind: classify(files) });
  }
  return result;
}

function median(values) {
  if (!values.length) return '不明';
  values.sort((a, b) => a - b);
  return (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2;
}

export function summarize(merges, metadata, confirmed = {}) {
  const byNumber = new Map(metadata.map(pr => [pr.number, pr]));
  return kinds.map(kind => {
    const group = merges.filter(m => m.kind === kind);
    const waits = [];
    let known = 0, stopped = 0, checked = 0, fixes = 0;
    for (const { number } of group) {
      if (Object.hasOwn(confirmed, number)) {
        const causes = confirmed[number];
        if (!Array.isArray(causes) || causes.some(c => typeof c !== 'string' || !c.trim()))
          throw Error('原因IDは空でない文字列の配列');
        checked++;
        fixes += new Set(causes.map(c => c.trim())).size;
      }
      const pr = byNumber.get(number);
      if (!pr) continue;
      known++;
      if (pr.labels.some(label => label.name === 'repair-stop')) stopped++;
      if (!pr.author?.login) continue;
      const times = pr.reviews.filter(r => r.author?.login && r.author.login !== pr.author.login &&
        r.submittedAt && r.state !== 'PENDING').map(r => (Date.parse(r.submittedAt) -
          Date.parse(pr.createdAt)) / 1000).filter(t => t >= 0);
      if (times.length) waits.push(Math.min(...times));
    }
    return [kind, group.length, waits.length, median(waits), known ? stopped : '不明',
      known, checked ? fixes : '不明', checked];
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [from, to, file] = process.argv.slice(2);
  const confirmed = file ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const sha = process.env.REVIEW_MAIN_SHA ||
    run('gh', 'api', 'repos/' + repo + '/commits/main', '--jq', '.sha').trim();
  const merges = history(from, to, sha);
  const previous = new Date(start(from)).toISOString().slice(0, 10);
  let metadata = [];
  if (merges.length) {
    try {
      metadata = JSON.parse(run('gh', 'pr', 'list', '--repo', repo, '--state', 'merged',
        '--search', 'merged:' + previous + '..' + to, '--limit', '200',
        '--json', 'number,createdAt,author,labels,reviews'));
    } catch { console.error('PR情報は不明。マージ履歴だけで集計します。'); }
  }
  console.log('## レビュー集計（日本時間 ' + from + ' 〜 ' + to + '、main ' + sha.slice(0, 7) + '）');
  console.log('|区分|PR|初回計測数|中央値（秒）|停止ラベルあり|取得PR|固有の原因数|確認済PR|');
  console.log('|---|---:|---:|---:|---:|---:|---:|---:|');
  for (const row of summarize(merges, metadata, confirmed)) console.log('|' + row.join('|') + '|');
  console.log('停止ラベルは取得時点。原因数は確認済PRのみ。初回は著者以外の提出済みレビュー。');
}
