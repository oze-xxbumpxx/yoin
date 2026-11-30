#!/usr/bin/env node
// 決定の台帳（docs/decisions/register.md）を、ADRの決定と論点の記録の決定から作る。
// 大関さんの決定と、AIが推奨で仮に決めたことを別の段に分ける（docs/agents/human-decisions.md）。
//
// 使い方（リポジトリのルートで）:
//   node .claude/scripts/decision-register.mjs build   台帳を作り直して書く
//   node .claude/scripts/decision-register.mjs check   台帳が出典と食い違えば1で終わる
//
// 方針:
// - 台帳は手で直さない。出典（ADRと論点の記録）を直してから作り直す。
// - 番号は出典から作る。並び順で振ると、決定が増えるたびにずれるため。
// - 読み解きと台帳の文は純粋関数にし、テストで固定する。
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { UsageError, choiceKey, parseRecord } from './discussion.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.CLAUDE_PROJECT_DIR || resolve(here, '../..');
export const REGISTER_PATH = 'docs/decisions/register.md';

/** 決める範囲の5つの領域（docs/agents/human-decisions.md）。論点に「領域」があればそれを使う。 */
export const DOMAINS = ['設計判断', 'アプリの決まり', '画面の体験', '暗黙知', 'セキュリティ方針'];
/** 論点の記録の「種類」から、決める範囲の領域へ。「領域」が無い論点に使う。 */
const DOMAIN_BY_KIND = { 画面: '画面の体験', アプリの決まり: 'アプリの決まり', API: '設計判断', 設計: '設計判断' };

const DATE = /(\d{4}-\d{2}-\d{2})/;

/** ADRの「置き換えるもの」と、置き換えられた側の追記から、置き換えられたADRの決定を集める。 */
export function parseReplacements(adrs) {
  const replaced = new Map(); // "ADR-0002/1" -> { by, partial }
  const whole = new Map(); // "ADR-0007" -> by
  for (const adr of adrs) {
    const line = adr.header['置き換えるもの'];
    if (!line) continue;
    // 「ADR-0002の決定1、決定3」のように読点で続けた区間は、直前のADRの決定として読む
    let last = null;
    for (const seg of line.split('、')) {
      const m = seg.match(/ADR-(\d{4})の(.+)/);
      if (m) last = `ADR-${m[1]}`;
      else if (!last || !/^\s*決定\d/.test(seg)) continue;
      const target = last;
      const rest = m ? m[2] : seg;
      if (/全部/.test(rest)) {
        whole.set(target, adr.id);
        continue;
      }
      const range = rest.match(/決定(\d+)[〜~](\d+)/);
      const nums = range
        ? Array.from({ length: Number(range[2]) - Number(range[1]) + 1 }, (_, i) => Number(range[1]) + i)
        : [...rest.matchAll(/決定(\d+)/g)].map((x) => Number(x[1]));
      for (const n of nums) {
        const partial = new RegExp(`決定${n}の一部`).test(rest);
        replaced.set(`${target}/${n}`, { by: adr.id, partial });
      }
    }
  }
  // 置き換えられた側のADRが自分の追記に書いた決定は、そちらを使う。どの決定の一部かまで書いてあるため。
  // 追記に書いていない決定は、置き換えた側の範囲のまま残す
  for (const adr of adrs) {
    for (const r of adr.replacedHere ?? []) replaced.set(`${adr.id}/${r.num}`, { by: r.by, partial: r.partial });
  }
  return { replaced, whole };
}

/** ADRのMarkdownを読み解く。「## 決定」の下の「### N.」を決定1つとして読む。 */
export function parseAdr(md, file) {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const id = (file.match(/^(ADR-\d{4})/) ?? [])[1] ?? file;
  const title = (lines[0] ?? '').replace(/^#\s*/, '').replace(/^ADR-\d{4}\s*/, '').trim();
  const header = {};
  const decisions = [];
  const replacedHere = []; // 自分の追記に書いた置き換え。{ num, partial, by }
  let section = null;
  let current = null;
  let hasDecisionSection = false;
  for (const line of lines.slice(1)) {
    if (line.startsWith('## ')) {
      section = line.slice(3).trim();
      current = null;
      continue;
    }
    if (section === null) {
      const m = line.match(/^- ([^:：]+)[:：]\s*(.*)$/);
      if (m) header[m[1].trim()] = m[2].trim();
      continue;
    }
    if (/追記/.test(section) && /置き換え/.test(section)) {
      // 「## 2026-11-27の追記（ADR-0008で置き換えた決定）」の「- 決定3（…）」は全部、「- 決定2のうち」は一部
      const by = (section.match(/(ADR-\d{4})/) ?? [])[1] ?? 'ほかのADR';
      const r = line.match(/^- 決定(\d+)(?:[〜~](\d+))?(のうち)?/);
      if (r) {
        const from = Number(r[1]);
        const to = r[2] ? Number(r[2]) : from;
        for (let n = from; n <= to; n++) replacedHere.push({ num: n, partial: Boolean(r[3]), by });
      }
      continue;
    }
    if (!/^(決定|Decision)/.test(section)) continue;
    hasDecisionSection = true;
    const h = line.match(/^### (\d+)\.\s*(.+)$/);
    if (h) {
      current = { num: Number(h[1]), title: h[2].trim(), provisional: false, firstLine: true };
      decisions.push(current);
      continue;
    }
    if (current && line.trim() !== '' && current.firstLine) {
      // 決定の見出しの直後に「- 決め方: 仮決定」があれば、AIの仮決定として扱う
      if (/^- 決め方[:：]\s*仮/.test(line.trim())) current.provisional = true;
      current.firstLine = false;
    }
  }
  // 決定の節に番号つきの見出しが無いADR（古い書き方）は、ADR全体を1つの決定として載せ、落とさない
  if (hasDecisionSection && decisions.length === 0) decisions.push({ num: 1, title, provisional: false, firstLine: false });
  return { id, file, title, header, replacedHere, decisions: decisions.map(({ firstLine, ...d }) => d) };
}

/**
 * 論点の記録の見出しの「- 置き換えた論点: id1、id2（置き換えた先）；id3（別の先）」を読む。
 * 記録の一部の論点だけを、あとの決定で置き換えたときに使う。論点のidから置き換えた先へのMapを返す。
 */
export function parsePointReplacements(line) {
  const map = new Map();
  for (const group of String(line ?? '').split('；')) {
    const m = group.match(/^\s*([^（(]+)[（(](.+)[）)]\s*$/);
    if (!m) continue;
    for (const id of m[1].split(/[、,]/).map((s) => s.trim()).filter(Boolean)) map.set(id, m[2].trim());
  }
  return map;
}

/** 論点の記録の決定と仮決定を、台帳の行にする。 */
export function rowsFromRecord(record, feature) {
  const rows = [];
  const header = record.header;
  const replacedBy = header['置き換え'] || null;
  const pointReplaced = parsePointReplacements(header['置き換えた論点']);
  for (const p of record.points) {
    const f = p.fields;
    const state = f['状態'];
    if (state !== '決定' && state !== '仮決定') continue;
    const raw = state === '決定' ? f['決定'] : f['推奨'];
    const key = choiceKey(raw);
    const opt = key ? p.options.find((o) => o.key === key) : null;
    // 記号のあとに但し書き（「A。ただし…」「A（…）」）があれば、案の名前のあとに残す。決定を変える但し書きがあるため
    // 仮決定の推奨のあとは理由なので載せない
    const rest = key && state === '決定' ? String(raw).slice(1).replace(/^[。、\s]+/, '').trim() : '';
    const chosen = opt
      ? `${key}）${opt.label}${rest ? `／決定の補足: ${rest}` : ''}`
      : String(raw ?? '').replace(/^その他[:：]\s*/, '');
    rows.push({
      id: `${feature}/${p.id}`,
      domain: DOMAINS.includes(f['領域']) ? f['領域'] : (DOMAIN_BY_KIND[f['種類']] ?? ''),
      title: p.title,
      chosen,
      same: state === '決定' ? f['推奨と同じか'] || '' : '（推奨で仮に決めた）',
      date: (String(f['決めた日'] ?? '').match(DATE) ?? [])[1] ?? '',
      source: `../discussions/${feature}.md`,
      provisional: state === '仮決定',
      replacedBy: replacedBy ?? pointReplaced.get(p.id) ?? null,
      note: '',
    });
  }
  return rows;
}

/** ADRの決定を、台帳の行にする。 */
export function rowsFromAdr(adr, replacements) {
  // 既存のADRは「状態：承認（日付）」、テンプレートは「Status」と「Date」で書く
  const status = adr.header['状態'] ?? adr.header['Status'] ?? '';
  const wholeBy = replacements.whole.get(adr.id) ?? (/^(置き換え|Superseded)/.test(status) ? (status.match(/ADR-\d{4}/) ?? ['ほかのADR'])[0] : null);
  const date = (`${status} ${adr.header['Date'] ?? ''}`.match(DATE) ?? [])[1] ?? '';
  return adr.decisions.map((d) => {
    const rep = replacements.replaced.get(`${adr.id}/${d.num}`);
    return {
      id: `${adr.id}/${d.num}`,
      domain: '設計判断',
      title: d.title,
      chosen: '',
      same: '',
      date,
      source: `${adr.file}`,
      provisional: d.provisional,
      replacedBy: wholeBy ?? (rep && !rep.partial ? rep.by : null),
      note: rep?.partial ? `一部は${rep.by}で置き換え` : '',
    };
  });
}

const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');

function table(rows, { withReplaced = false } = {}) {
  if (rows.length === 0) return 'なし\n';
  const head = withReplaced
    ? '| 番号 | 決めたこと | 選んだ案 | 置き換えた先 |\n| --- | --- | --- | --- |\n'
    : '| 番号 | 領域 | 決めたこと | 選んだ案 | 推奨と同じか | 決めた日 |\n| --- | --- | --- | --- | --- | --- |\n';
  return (
    head +
    rows
      .map((r) => {
        const id = `[${cell(r.id)}](${r.source})`;
        const title = r.note ? `${cell(r.title)}（${cell(r.note)}）` : cell(r.title);
        return withReplaced
          ? `| ${id} | ${title} | ${cell(r.chosen)} | ${cell(r.replacedBy)} |`
          : `| ${id} | ${cell(r.domain)} | ${title} | ${cell(r.chosen)} | ${cell(r.same)} | ${cell(r.date)} |`;
      })
      .join('\n') +
    '\n'
  );
}

/** 台帳のMarkdown。 */
export function renderRegister(rows) {
  const decided = rows.filter((r) => !r.provisional && !r.replacedBy);
  const provisional = rows.filter((r) => r.provisional && !r.replacedBy);
  const replaced = rows.filter((r) => r.replacedBy);
  return `# 決定の台帳

<!-- このファイルは node .claude/scripts/decision-register.mjs build で作る。手で直さず、出典（ADRと論点の記録）を直してから作り直す。 -->

大関さんが決めたことと、AIが推奨で仮に決めたことの一覧。決める範囲と使い方は[大関さんが決めること](../agents/human-decisions.md)にある。

番号は出典へのリンクで、論点の記録は\`<機能名>/<論点のid>\`、ADRは\`ADR-0008/3\`の形。ADRの選んだ案と推奨と同じかは、ADRの本文と論点の記録にある。

## 大関さんの決定（${decided.length}件）

${table(decided)}
## AIの仮決定（${provisional.length}件）

大関さんが異議なしで承認するか、PRのマージで決定に移るまで、決まったこととして扱わない。

${table(provisional)}
## 置き換えた決定（${replaced.length}件）

あとの決定で置き換えたもの。いまの実装の根拠にしない。

${table(replaced, { withReplaced: true })}`;
}

/** リポジトリから台帳の行を集める。 */
export function collectRows(root = ROOT) {
  const adrDir = join(root, 'docs/decisions');
  const adrs = readdirSync(adrDir)
    .filter((f) => /^ADR-\d{4}.*\.md$/.test(f))
    .sort()
    .map((f) => parseAdr(readFileSync(join(adrDir, f), 'utf8'), f));
  const replacements = parseReplacements(adrs);
  const discDir = join(root, 'docs/discussions');
  const records = readdirSync(discDir)
    .filter((f) => f.endsWith('.md') && f !== 'README.md')
    .sort()
    .map((f) => rowsFromRecord(parseRecord(readFileSync(join(discDir, f), 'utf8')), f.replace(/\.md$/, '')));
  return [...adrs.flatMap((a) => rowsFromAdr(a, replacements)), ...records.flat()];
}

export function main(argv, { root = ROOT, out = console.log, err = console.error } = {}) {
  const [cmd] = argv;
  const path = join(root, REGISTER_PATH);
  const text = renderRegister(collectRows(root));
  if (cmd === 'build') {
    writeFileSync(path, text);
    out(`作った: ${REGISTER_PATH}`);
    return 0;
  }
  if (cmd === 'check') {
    let now = '';
    try {
      now = readFileSync(path, 'utf8');
    } catch {
      /* 無ければ食い違いとして扱う */
    }
    if (now === text) {
      out('決定の台帳は出典と同じ');
      return 0;
    }
    err(`${REGISTER_PATH}が出典と食い違う。node .claude/scripts/decision-register.mjs build で作り直す`);
    return 1;
  }
  throw new UsageError('使い方: decision-register.mjs build|check');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (e) {
    console.error(e instanceof UsageError ? e.message : '台帳を作れなかった');
    process.exit(e instanceof UsageError ? 2 : 1);
  }
}
