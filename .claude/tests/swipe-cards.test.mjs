// swipe-cards.mjs（swipe-reviewのカードを作り、ページに載せ、結果を読む）のテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseRecord } from '../scripts/discussion.mjs';
import { DESIGN_REASONS, buildPage, hasFigure, checkBatch, formatResults, mergeCardResults, hostScript, provisionalBatch, provisionalCardHtml } from '../scripts/swipe-cards.mjs';

const RECORD = `# 論点の記録: 試し

## 論点

### 招待の期限を何日にするか

<!-- id: invite-ttl -->

- 工程: 要件
- 種類: アプリの決まり
- 優先度: 中
- 状態: 仮決定
- なぜ今: 期限で招待の文面が変わる
- 根拠: 設計書
- 選択肢:
  - A) 7日
    - 利点: 忘れにくい
    - 欠点: 漏れたリンクが長く使える
  - B) 1日
    - 利点: 漏れても短い
    - 欠点: 間に合わない人がいる
- 推奨: A（仲間うちで使うので長めでよい）

### 決まった論点

<!-- id: done -->

- 工程: 要件
- 種類: 設計
- 優先度: 高
- 状態: 決定
- 選択肢:
  - A) あ
    - 利点: x
    - 欠点: y
  - B) い
    - 利点: x
    - 欠点: y
- 推奨: A（z）
- 決定: A
- 推奨と同じか: 同じ
- 選ばなかった理由: B（y）
- 決めた日: 2026-11-30
`;

test('仮決定の論点だけを、推奨・ほかの案・図つきのカードにする', () => {
  const batch = provisionalBatch(parseRecord(RECORD), 'trial', { round: 2 });
  assert.equal(batch.batchId, 'trial-provisional-r2');
  assert.deepEqual(batch.cards.map((c) => c.id), ['invite-ttl']);
  assert.deepEqual(batch.reasons, DESIGN_REASONS);
  const html = batch.cards[0].html;
  assert.match(html, /A）7日/);
  assert.match(html, /B）1日/);
  assert.match(html, /漏れたリンクが長く使える/);
  assert.match(html, /class="fig"/);
  assert.equal(batch.cards[0].source.taskId, 'trial/invite-ttl');
  assert.deepEqual(checkBatch(batch), []);
});

test('ボードの絵があれば、推奨の案の絵と右欄の図もカードに載せる', () => {
  const point = parseRecord(RECORD).points[0];
  const html = provisionalCardHtml(point, { opts: { A: { m: '<svg id="rec-fig"></svg>' } }, side: [{ title: '根拠の図', html: '<table></table>' }] });
  assert.match(html, /rec-fig/);
  assert.match(html, /根拠の図/);
});

test('カードの中の文はエスケープする', () => {
  const point = parseRecord(RECORD.replace('期限で招待の文面が変わる', '<script>x</script>')).points[0];
  assert.doesNotMatch(provisionalCardHtml(point), /<script>x/);
});

test('仮決定が無ければ止める', () => {
  assert.throws(() => provisionalBatch(parseRecord(RECORD.replace('状態: 仮決定', '状態: 後の工程へ')), 'trial'), /仮決定の論点が無い/);
});

test('手で書いたカードは、図・確認ポイント・返却先・理由の一覧が無いと止める', () => {
  const ok = { schemaVersion: 1, batchId: 'trial-items-r1', reasons: DESIGN_REASONS, cards: [{ id: 'F-01', title: '招待', html: '<div class="fig"></div>', checklist: ['a'], source: { taskId: 'trial/F-01' } }] };
  assert.deepEqual(checkBatch(ok), []);
  const bad = structuredClone(ok);
  bad.batchId = 'a/b';
  bad.reasons = undefined;
  bad.cards[0] = { id: 'F-01', title: '招待', html: '<p>文だけ</p>', checklist: [] };
  const problems = checkBatch(bad).join('\n');
  assert.match(problems, /batchId/);
  assert.match(problems, /reasons/);
  assert.match(problems, /図が無い/);
  assert.match(problems, /確認ポイント/);
  assert.match(problems, /taskId/);
});

test('ページは、swipe-reviewのファイルを変えずに、口を差し込み参照を相対にする', () => {
  const swipe = mkdtempSync(join(tmpdir(), 'swipe-src-'));
  const out = mkdtempSync(join(tmpdir(), 'swipe-out-'));
  try {
    const index = '<title>Swipe Review — レビュー</title><link rel="stylesheet" href="/style.css">\n  <script type="module" src="/app.js"></script>';
    writeFileSync(join(swipe, 'index.html'), index);
    writeFileSync(join(swipe, 'app.js'), 'const host = globalThis.swipeReviewHost;');
    for (const f of ['review.js', 'demo.js', 'style.css']) writeFileSync(join(swipe, f), '');
    const batch = { schemaVersion: 1, batchId: 'trial-r1', title: '試し</script>', reasons: DESIGN_REASONS, cards: [] };
    buildPage(batch, swipe, out);
    const html = readFileSync(join(out, 'index.html'), 'utf8');
    assert.match(html, /href="style\.css"/);
    assert.ok(html.indexOf('swipeReviewHost') < html.indexOf('src="app.js"'));
    assert.match(html, /"results\/" \+ batch\.batchId \+ "\/cards\/" \+ id/);
    assert.doesNotMatch(html, /試し<\/script>/);
    assert.equal(readFileSync(join(swipe, 'index.html'), 'utf8'), index);
  } finally {
    rmSync(swipe, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
});

test('口の無い古いswipe-reviewでは作らない', () => {
  const swipe = mkdtempSync(join(tmpdir(), 'swipe-old-'));
  try {
    writeFileSync(join(swipe, 'index.html'), '<script type="module" src="/app.js"></script>');
    for (const f of ['app.js', 'review.js', 'demo.js', 'style.css']) writeFileSync(join(swipe, f), '');
    assert.throws(() => buildPage({ batchId: 'x', title: 'x' }, swipe, join(swipe, 'out')), /swipeReviewHost/);
  } finally {
    rmSync(swipe, { recursive: true, force: true });
  }
});

test('結果は論点の名前と直し方を添えて並べ、未確認は承認にしない', () => {
  const record = parseRecord(RECORD);
  const batch = { batchId: 'trial-provisional-r1', cards: [{ id: 'invite-ttl', title: 'T' }, { id: 'x', title: 'X' }, { id: 'y', title: 'Y' }] };
  const merged = mergeCardResults(batch, [
    { data: { cardId: 'invite-ttl', status: 'changes_requested', reasonCodes: ['other_option'], instruction: 'Bにする', reviewedAt: '2026-11-30T00:00:00Z' } },
    { cardId: 'x', status: 'approved', reasonCodes: [], instruction: '', reviewedAt: '2026-11-30T00:00:01Z' },
  ]);
  const lines = formatResults(merged, record).join('\n');
  assert.match(lines, /招待の期限を何日にするか \[invite-ttl\]: 差し戻し（別の案にする）。自由記述: Bにする/);
  assert.match(lines, /論点の記録の決定を変える/);
  assert.match(lines, /X \[x\]: 承認/);
  assert.match(lines, /Y \[y\]: 未確認/);
  assert.match(lines, /未確認は承認として扱わない/);
});

test('別の画面で付けた判定は両方残り、同じカードは新しいほうを使う', () => {
  const batch = { batchId: 'b', cards: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }] };
  const merged = mergeCardResults(batch, [
    { cardId: 'a', status: 'changes_requested', reasonCodes: ['gap'], reviewedAt: '2026-11-30T00:00:05Z' },
    { cardId: 'a', status: 'approved', reasonCodes: [], reviewedAt: '2026-11-30T00:00:01Z' },
    { cardId: 'b', status: 'approved', reasonCodes: [], reviewedAt: '2026-11-30T00:00:02Z' },
  ]);
  assert.deepEqual(merged.decisions.map((d) => [d.cardId, d.status]), [['a', 'changes_requested'], ['b', 'approved']]);
  assert.deepEqual(merged.pendingCardIds, []);
});

test('口のスクリプトは判定を上書きせずに足し、保存が重なっても新しい差し戻しが残る', async () => {
  const store = new Map();
  let release;
  const gate = new Promise((r) => { release = r; });
  const d = { doc: (path) => ({ set: async (v) => { if (v.status === 'approved' && v.cardId === 'a') await gate; store.set(path, v); } }) };
  const window = { claude: { use: async () => d } };
  const script = hostScript({ batchId: 'b', title: 't', cards: [] }).replace(/^<script>|<\/script>$/g, '');
  new Function('window', script)(window);
  const host = window.swipeReviewHost;
  // 先に開いていた画面の古い承認が遅れて届き、新しい差し戻しより後に書き込まれる
  const slow = host.submit({ decisions: [{ cardId: 'a', status: 'approved', reasonCodes: [], instruction: '', reviewedAt: '2026-11-30T00:00:01.000Z' }] });
  await host.submit({ decisions: [{ cardId: 'a', status: 'changes_requested', reasonCodes: ['gap'], instruction: '', reviewedAt: '2026-11-30T00:00:05.000Z' }] });
  release();
  await slow;
  assert.equal(store.size, 2);
  const merged = mergeCardResults({ batchId: 'b', cards: [{ id: 'a', title: 'A' }] }, [...store.values()]);
  assert.equal(merged.decisions[0].status, 'changes_requested');
});

test('カードのidは保存先の名前に使える文字に限る', () => {
  const batch = { schemaVersion: 1, batchId: 'b', reasons: DESIGN_REASONS, cards: [{ id: 'a/b', title: 't', html: '<svg></svg>', checklist: ['x'], source: { taskId: 't/a' } }] };
  assert.match(checkBatch(batch).join(''), /id/);
});

test('口のスクリプトはバッチを閉じタグで途切れさせない', () => {
  assert.doesNotMatch(hostScript({ batchId: 'a', title: '</script><b>' }), /<\/script><b>/);
});

test('図はsvg・表・クラスにfigを持つ要素で見つけ、別のクラス名は数えない', () => {
  assert.ok(hasFigure('<figure class="fig"><ol></ol></figure>'));
  assert.ok(hasFigure('<div class="card fig wide">x</div>'));
  assert.ok(hasFigure('<svg viewBox="0 0 1 1"></svg>'));
  assert.ok(hasFigure('<table><tr><td>a</td></tr></table>'));
  assert.ok(!hasFigure('<p class="figure-caption">x</p>'));
  assert.ok(!hasFigure('<p class="fig-note">x</p>'));
  assert.ok(!hasFigure('<p>fig</p>'));
});

test('カードの中の$&などは、ページの組み立てで展開しない', () => {
  const swipe = mkdtempSync(join(tmpdir(), 'swipe-dollar-'));
  try {
    writeFileSync(join(swipe, 'index.html'), '<title>Swipe Review — レビュー</title>\n  <script type="module" src="/app.js"></script>');
    writeFileSync(join(swipe, 'app.js'), 'globalThis.swipeReviewHost');
    for (const f of ['review.js', 'demo.js', 'style.css']) writeFileSync(join(swipe, f), '');
    const batch = { batchId: 'd', title: "費用は$& と $' と $`", cards: [{ id: 'a', html: "置換に$&を使う" }] };
    buildPage(batch, swipe, join(swipe, 'out'));
    const html = readFileSync(join(swipe, 'out', 'index.html'), 'utf8');
    assert.equal(html.split('src="app.js"').length, 2);
    assert.match(html, /置換に\$&を使う/);
    assert.match(html, /<title>費用は\$&amp; と \$&#39; と \$`<\/title>/);
  } finally {
    rmSync(swipe, { recursive: true, force: true });
  }
});
