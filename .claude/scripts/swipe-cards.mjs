#!/usr/bin/env node
// swipe-reviewのカードを作り、claude.aiの非公開のページに載せる形にし、結果を読む。
// スワイプで見るのは「推奨で仮に決めた問い」と「書き上げた要件・設計の項目」の2つ（docs/discussions/swipe-review.md）。
//
// 使い方:
//   node .claude/scripts/swipe-cards.mjs provisional <機能名> --out <batch.json> [--visuals <visuals.js>]
//     論点の記録の「仮決定」の論点から、1論点1枚のカードを作る。
//   node .claude/scripts/swipe-cards.mjs check <batch.json>
//     手で書いたカード（書き上げた項目）の形を確かめる。
//   node .claude/scripts/swipe-cards.mjs page <batch.json> --swipe-review <swipe-reviewのクローン> --out <ディレクトリ>
//     swipe-reviewの画面にカードと結果の送り先を埋め込み、Artifactで出すファイル一式を作る。
//   node .claude/scripts/swipe-cards.mjs results <batch.json> <保存したカードのディレクトリ> [<機能名>]
//     ArtifactDataで保存したカードごとの判定（results/<batchId>/cards）を、論点と並べて読む。
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DEFAULT_DIR, UsageError, choiceKey, embedJson, parseRecord } from './discussion.mjs';

const REPO = 'oze-xxbumpxx/yoin';

/** 要件と設計の差し戻しで使う理由。idは直し方に1対1で対応する。 */
export const DESIGN_REASONS = [
  { id: 'other_option', label: '別の案にする' },
  { id: 'gap', label: '抜けがある' },
  { id: 'conflict', label: 'ほかと食い違う' },
  { id: 'hard_to_read', label: '読みにくい' },
  { id: 'other', label: 'その他' },
];

/** 理由ごとの直し方。結果を読んだあと、Claudeが何をするかを出す。 */
export const REASON_ACTIONS = {
  other_option: '論点の記録の決定を変える。どの案かを自由記述から読み、無ければ聞く',
  gap: '抜けている項目を足す',
  conflict: '食い違う2つの文書を比べ直す',
  hard_to_read: 'revise-documentスキルで直す',
  other: '自由記述を読んで直す',
};

const SWIPE_FILES = ['index.html', 'app.js', 'review.js', 'demo.js', 'style.css'];
const BATCH_ID = /^[A-Za-z0-9_-]{1,120}$/;
const CARD_ID = /^[A-Za-z0-9_.-]{1,200}$/;

const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// カードの中のHTMLは枠（iframe）の中で描くので、色と形はここで持つ。ボードの絵（visuals）が使う変数も置く。
const CARD_STYLE = `<style>
:root{--ink:#1F2430;--sub:#5B6372;--faint:#8A93A3;--line:#DCE1EA;--soft:#F3F5F9;--panel:#fff;--ok:#1E9E6A;--ok-soft:#E3F5EC;--hot:#D9480F;--hot-soft:#FDEBE3;
--g-deploy:#2F6FEB;--g-people:#E2573B;--g-notify:#8B4FD8;--kb:#6C4FD8;--kb-soft:#EFEAFE;--cf:#F38020;--dev:#2F6FEB;--me:#E2573B;--accent:#2F6FEB;--sans:-apple-system,BlinkMacSystemFont,"Hiragino Sans",sans-serif;--mono:ui-monospace,Menlo,monospace}
body{font:14px/1.65 var(--sans);color:var(--ink);background:var(--panel)}
.c{padding:18px 16px 22px}
.tag{display:inline-block;font-size:11px;font-weight:700;padding:2px 9px;border-radius:999px;background:var(--kb-soft);color:var(--kb)}
h2{font-size:18px;line-height:1.4;margin:8px 0 6px}
h3{font-size:12.5px;color:var(--sub);margin:16px 0 6px;letter-spacing:.04em}
p{margin:0 0 8px}
.rec{border:2px solid var(--ok);border-radius:12px;padding:10px 12px;background:var(--ok-soft)}
.rec b{color:var(--ok)}
.pc{display:grid;grid-template-columns:auto 1fr;gap:4px 8px;font-size:13px;margin-top:6px}
.pc i{font-style:normal;font-weight:800}.pc .p{color:var(--ok)}.pc .m{color:var(--hot)}
.alt{border:1px solid var(--line);border-radius:10px;padding:8px 10px;margin-top:6px;font-size:13px;background:var(--soft)}
.alt b{color:var(--sub)}
.fig{border:1px solid var(--line);border-radius:12px;padding:10px;margin-top:6px;background:var(--panel)}
.bars{display:grid;gap:6px}.bar{display:grid;grid-template-columns:22px 1fr;gap:8px;align-items:center;font-size:12px}
.bar span{display:grid;place-items:center;width:22px;height:22px;border-radius:50%;background:var(--line);font-weight:800}
.bar.on span{background:var(--ok);color:#fff}.bar div{border-radius:8px;padding:6px 8px;background:var(--soft)}.bar.on div{background:var(--ok-soft);font-weight:700}
.note{font-size:12px;color:var(--faint)}
.steps{margin:0;padding:0;list-style:none;display:grid;gap:4px;font-size:12px}.steps li{background:var(--soft);border-radius:7px;padding:4px 8px}
.steps li.ok{color:var(--ok)}.steps li.hot,.steps li.warn{color:var(--hot)}
.envs{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:4px 0 8px}
.env{background:var(--soft);border:1px solid var(--line);border-radius:9px;padding:6px 8px;font-weight:700;font-size:12px;display:grid;text-align:center}
.env small{font-weight:400;font-size:10.5px;color:var(--sub)}
.env.c-ok{border-color:var(--ok);background:var(--ok-soft)}.env.c-bad{border-color:var(--hot);background:var(--hot-soft);color:var(--hot)}
.env.c-kb{border-color:var(--kb);background:var(--kb-soft)}.env.c-dev,.env.c-me,.env.c-cf{border-color:var(--accent)}
</style>`;

/** 選択肢を縦に並べ、推奨に色を付けた図。ボードの絵が無い論点でも、カードに図を1つ置く。 */
function optionsFigure(options, rec) {
  return `<div class="fig"><div class="bars">${options
    .map((o) => `<div class="bar${o.key === rec ? ' on' : ''}"><span>${esc(o.key)}</span><div>${esc(o.label)}${o.key === rec ? '（推奨）' : ''}</div></div>`)
    .join('')}</div></div>`;
}

/** 仮決定の論点1つを、カード1枚のHTMLにする。背景、推奨の利点と欠点、ほかの案、図を載せ、カードだけで判断できるようにする。 */
export function provisionalCardHtml(point, visual = null) {
  const f = point.fields;
  const rec = choiceKey(f['推奨']);
  const recOpt = point.options.find((o) => o.key === rec) ?? null;
  const others = point.options.filter((o) => o.key !== rec);
  const recFig = visual?.opts?.[rec]?.m ?? '';
  const side = (visual?.side ?? []).map((s) => `<div class="fig"><b style="font-size:12.5px">${esc(s.title)}</b>${s.html}${s.note ? `<p class="note">${esc(s.note)}</p>` : ''}</div>`).join('');
  return `${CARD_STYLE}<div class="c">
<span class="tag">推奨で仮に決めた問い${f['種類'] ? ` · ${esc(f['種類'])}` : ''}</span>
<h2>${esc(point.title)}</h2>
${f['なぜ今'] ? `<h3>なぜ今決めるか</h3><p>${esc(f['なぜ今'])}</p>` : ''}
<h3>推奨</h3>
<div class="rec"><b>${esc(rec ?? '')}）${esc(recOpt?.label ?? f['推奨'] ?? '')}</b>
<div class="pc">${recOpt?.pros ? `<i class="p">＋</i><span>${esc(recOpt.pros)}</span>` : ''}${recOpt?.cons ? `<i class="m">−</i><span>${esc(recOpt.cons)}</span>` : ''}</div></div>
${f['推奨'] ? `<p class="note" style="margin-top:6px">推奨の理由: ${esc(f['推奨'].replace(/^[A-Z]\s*[（(]?/, '').replace(/[）)]$/, ''))}</p>` : ''}
<h3>図</h3>${recFig ? `<div class="fig">${recFig}</div>` : ''}${optionsFigure(point.options, rec)}${side}
${others.length ? `<h3>ほかの案</h3>${others.map((o) => `<div class="alt"><b>${esc(o.key)}）${esc(o.label)}</b><div class="pc">${o.pros ? `<i class="p">＋</i><span>${esc(o.pros)}</span>` : ''}${o.cons ? `<i class="m">−</i><span>${esc(o.cons)}</span>` : ''}</div></div>`).join('')}` : ''}
${f['根拠'] ? `<h3>根拠</h3><p class="note">${esc(f['根拠'])}</p>` : ''}
</div>`;
}

/** 論点の記録の仮決定から、swipe-reviewのバッチを作る。 */
export function provisionalBatch(record, feature, { visuals = {}, round = 1 } = {}) {
  const points = record.points.filter((p) => p.fields['状態'] === '仮決定');
  if (points.length === 0) throw new UsageError(`${feature}: 仮決定の論点が無い`);
  return {
    schemaVersion: 1,
    batchId: `${feature}-provisional-r${round}`,
    project: 'yoin',
    title: `${record.title || feature}の仮決定`,
    reasons: DESIGN_REASONS,
    cards: points.map((p) => ({
      id: p.id,
      title: p.title,
      description: `推奨（${choiceKey(p.fields['推奨']) ?? '?'}）で決めてよければ右、違えば左にスワイプしてください。`,
      checklist: ['推奨の案で困ることが無い', 'ほかの案を選ぶ理由が無い'],
      html: provisionalCardHtml(p, visuals[p.id] ?? null),
      source: { repo: REPO, taskId: `${feature}/${p.id}`, bot: 'Claude（要件定義と設計）' },
    })),
  };
}

/** 図があるか。svg、表、またはクラスにfigを持つ要素（要素名とほかのクラスは問わない）を図とみなす。 */
export function hasFigure(html) {
  return /<(svg|table)[\s>]/i.test(html) || /\bclass\s*=\s*["'](?:[^"']*\s)?fig(?:\s[^"']*)?["']/i.test(html);
}

/** カードの形を確かめる。swipe-reviewのvalidateBatchより厳しく、yoinの決まり（理由、返却先、図）も見る。 */
export function checkBatch(batch) {
  const problems = [];
  if (!batch || batch.schemaVersion !== 1) problems.push('schemaVersion: 1 にする');
  if (!BATCH_ID.test(batch?.batchId ?? '')) problems.push('batchIdは英数字・_・-の120文字までにする（結果の保存先の名前に使う）');
  if (!Array.isArray(batch?.cards) || batch.cards.length < 1 || batch.cards.length > 100) problems.push('カードは1〜100枚にする');
  if (JSON.stringify(batch?.reasons) !== JSON.stringify(DESIGN_REASONS)) problems.push('reasonsは DESIGN_REASONS と同じにする');
  for (const [i, c] of (batch?.cards ?? []).entries()) {
    const at = `${i + 1}枚目（${c?.id ?? 'idなし'}）`;
    if (!c?.id || !c?.title) problems.push(`${at}: idとtitleが要る`);
    else if (!CARD_ID.test(c.id)) problems.push(`${at}: idは英数字・_・-・.の200文字までにする（判定の保存先の名前に使う）`);
    if (!c?.html) problems.push(`${at}: htmlが要る（説明と図を載せる）`);
    else if (!hasFigure(c.html)) problems.push(`${at}: 図が無い。svg、表、または class="fig" の図を1つ以上載せる`);
    if (!Array.isArray(c?.checklist) || c.checklist.length < 1 || c.checklist.length > 3) problems.push(`${at}: 確認ポイントは1〜3個にする`);
    if (!c?.source?.taskId) problems.push(`${at}: source.taskIdに「<機能名>/<論点のidか項目の番号>」を書く`);
  }
  return problems;
}

/**
 * 埋め込み先からswipe-reviewへ渡す口。判定はカードごとに results/<batchId>/cards/<cardId> へ残す。
 * 束全体を1つの文書に上書きすると、別の端末や画面で開いた古い状態が、ほかの画面の判定を消すため。
 * 同じカードに判定が2つあれば、判定した時刻（reviewedAt）が新しいほうを残す。
 */
export function hostScript(batch) {
  return `<script>
(function () {
  var batch = ${embedJson(batch)};
  var dbReady = null;
  function db() {
    if (!dbReady) dbReady = window.claude && window.claude.use ? window.claude.use("db") : Promise.reject(new Error("no db"));
    return dbReady;
  }
  function saveCard(d, decision) {
    var ref = d.doc("results/" + batch.batchId + "/cards/" + decision.cardId);
    return ref.get().then(function (snap) {
      var old = snap && snap.exists ? snap.data() : null;
      if (old && old.reviewedAt && old.reviewedAt >= decision.reviewedAt) return;
      return ref.set({ cardId: decision.cardId, status: decision.status, reasonCodes: decision.reasonCodes, instruction: decision.instruction, reviewedAt: decision.reviewedAt, title: decision.title || "" });
    });
  }
  window.swipeReviewHost = {
    batch: batch,
    submitLabel: "Claudeに送信済み",
    submit: function (results) {
      return db().then(function (d) {
        if (!d) throw new Error("no db");
        return Promise.all((results.decisions || []).map(function (decision) { return saveCard(d, decision); }));
      });
    }
  };
})();
</script>`;
}

/** swipe-reviewのファイル一式をコピーし、index.htmlのapp.jsより前に口を差し込む。 */
export function buildPage(batch, swipeDir, outDir) {
  for (const f of SWIPE_FILES) {
    if (!existsSync(join(swipeDir, f))) throw new UsageError(`${swipeDir}に${f}が無い。swipe-reviewのクローンを渡す`);
  }
  // swipe-reviewのindex.htmlは/から始まる参照なので、ページの中で読めるよう相対に直す。swipe-reviewのファイルは変えない。
  const index = readFileSync(join(swipeDir, 'index.html'), 'utf8')
    .replace('href="/style.css"', 'href="style.css"')
    .replace('src="/app.js"', 'src="app.js"')
    .replace('href="/sample-batch.json"', 'href="sample-batch.json"');
  const tag = '<script type="module" src="app.js"></script>';
  if (!index.includes(tag)) throw new UsageError('index.htmlにapp.jsの読み込みが見つからない');
  if (!readFileSync(join(swipeDir, 'app.js'), 'utf8').includes('swipeReviewHost')) throw new UsageError('app.jsに埋め込みの口（swipeReviewHost）が無い');
  mkdirSync(outDir, { recursive: true });
  for (const f of SWIPE_FILES.slice(1)) copyFileSync(join(swipeDir, f), join(outDir, f));
  // 置換は関数で渡す。文字列で渡すと、カードの中の$&などが特別な意味に解釈される。
  const html = index.replace('<title>Swipe Review — レビュー</title>', () => `<title>${esc(batch.title)}</title>`).replace(tag, () => `${hostScript(batch)}\n  ${tag}`);
  writeFileSync(join(outDir, 'index.html'), html);
  return SWIPE_FILES.map((f) => join(outDir, f));
}

/** カードごとに保存した判定を、束のカードの順に並べる。同じカードが2つあれば、判定した時刻が新しいほうを使う。 */
export function mergeCardResults(batch, docs) {
  const latest = new Map();
  for (const raw of docs) {
    const d = raw?.data ?? raw;
    if (!d?.cardId || !['approved', 'changes_requested'].includes(d.status)) continue;
    const prev = latest.get(d.cardId);
    if (!prev || String(prev.reviewedAt) < String(d.reviewedAt)) latest.set(d.cardId, d);
  }
  const decisions = [];
  const pending = [];
  for (const c of batch.cards) {
    if (latest.has(c.id)) decisions.push({ title: c.title, reasonCodes: [], instruction: '', ...latest.get(c.id) });
    else pending.push(c.id);
  }
  return { batchId: batch.batchId, decisions, pendingCardIds: pending, cardTitles: Object.fromEntries(batch.cards.map((c) => [c.id, c.title])) };
}

/** 保存した結果を読み、カードごとに判定と直し方を並べる。未確認は承認として扱わない。 */
export function formatResults(merged, record = null) {
  const titles = new Map((record?.points ?? []).map((p) => [p.id, p.title]));
  const label = (id) => DESIGN_REASONS.find((r) => r.id === id)?.label ?? id;
  const approved = merged.decisions.filter((d) => d.status === 'approved').length;
  const pendingNote = merged.pendingCardIds.length ? '。未確認は承認として扱わない' : '';
  const lines = [`${merged.batchId}: 承認${approved}・差し戻し${merged.decisions.length - approved}・未確認${merged.pendingCardIds.length}${pendingNote}`];
  for (const d of merged.decisions) {
    const name = titles.get(d.cardId) ?? d.title ?? d.cardId;
    if (d.status === 'approved') lines.push(`- ${name} [${d.cardId}]: 承認${d.instruction ? `。メモ: ${d.instruction}` : ''}`);
    else {
      lines.push(`- ${name} [${d.cardId}]: 差し戻し（${d.reasonCodes.map(label).join('・')}）${d.instruction ? `。自由記述: ${d.instruction}` : ''}`);
      for (const r of d.reasonCodes) if (REASON_ACTIONS[r]) lines.push(`  → ${REASON_ACTIONS[r]}`);
    }
  }
  for (const id of merged.pendingCardIds) lines.push(`- ${titles.get(id) ?? merged.cardTitles?.[id] ?? id} [${id}]: 未確認`);
  return lines;
}

function parseArgs(rest) {
  const positional = [];
  const opts = {};
  for (let i = 0; i < rest.length; i++) {
    if (rest[i].startsWith('--')) opts[rest[i].slice(2)] = rest[i + 1]?.startsWith('--') || rest[i + 1] === undefined ? true : rest[++i];
    else positional.push(rest[i]);
  }
  return { positional, opts };
}

const loadRecord = (dir, feature) => parseRecord(readFileSync(join(dir, `${feature}.md`), 'utf8'));
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));

export async function main(argv, { dir = process.env.DISCUSSION_DIR || DEFAULT_DIR, out = console.log, err = console.error } = {}) {
  const [cmd, ...rest] = argv;
  const { positional, opts } = parseArgs(rest);
  switch (cmd) {
    case 'provisional': {
      if (!positional[0] || !opts.out) throw new UsageError('使い方: swipe-cards.mjs provisional <機能名> --out <batch.json> [--visuals <visuals.js>]');
      const feature = positional[0];
      const visuals = opts.visuals ? (await import(pathToFileURL(resolve(opts.visuals)).href)).visuals ?? {} : {};
      let round = 1;
      try { round = readJson(join(dir, `${feature}.progress.json`)).round ?? 1; } catch { /* 進み具合が無ければ1回目 */ }
      const batch = provisionalBatch(loadRecord(dir, feature), feature, { visuals, round });
      writeFileSync(opts.out, JSON.stringify(batch, null, 2));
      out(`作った: ${opts.out}（${batch.cards.length}枚、batchId ${batch.batchId}）`);
      return 0;
    }
    case 'check': {
      if (!positional[0]) throw new UsageError('使い方: swipe-cards.mjs check <batch.json>');
      const problems = checkBatch(readJson(positional[0]));
      if (problems.length) { for (const p of problems) err(`- ${p}`); return 1; }
      out('カードの形に問題なし');
      return 0;
    }
    case 'page': {
      if (!positional[0] || !opts['swipe-review'] || !opts.out) throw new UsageError('使い方: swipe-cards.mjs page <batch.json> --swipe-review <クローン> --out <ディレクトリ>');
      const batch = readJson(positional[0]);
      const problems = checkBatch(batch);
      if (problems.length) { for (const p of problems) err(`- ${p}`); return 1; }
      const files = buildPage(batch, opts['swipe-review'], opts.out);
      out(`作った: ${files.join(' ')}`);
      out(`判定の保存先: results/${batch.batchId}/cards`);
      return 0;
    }
    case 'results': {
      if (positional.length < 2) throw new UsageError('使い方: swipe-cards.mjs results <batch.json> <保存したカードのディレクトリ> [<機能名>]');
      const batch = readJson(positional[0]);
      const cardDir = positional[1];
      const docs = existsSync(cardDir) ? readdirSync(cardDir).filter((f) => f.endsWith('.json')).map((f) => readJson(join(cardDir, f))) : [];
      const record = positional[2] ? loadRecord(dir, positional[2]) : null;
      for (const line of formatResults(mergeCardResults(batch, docs), record)) out(line);
      return 0;
    }
    default:
      throw new UsageError('使い方: swipe-cards.mjs provisional|check|page|results ...（先頭のコメントを参照）');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (e) => {
    console.error(e instanceof UsageError ? e.message : e);
    process.exit(e instanceof UsageError ? 2 : 1);
  });
}

