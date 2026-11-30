// decision-register.mjs（ADRと論点の記録から決定の台帳を作る）のテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseRecord } from '../scripts/discussion.mjs';
import { REGISTER_PATH, collectRows, parseAdr, parsePointReplacements, parseReplacements, renderRegister, rowsFromAdr, rowsFromRecord } from '../scripts/decision-register.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const RECORD = `# 論点の記録: 試し

- 機能名: trial
- 確認のページ: なし
- 進み具合: docs/discussions/trial.progress.json

## 論点

### 招待の期限を何日にするか

<!-- id: invite-ttl -->

- 工程: 要件
- 種類: アプリの決まり
- 優先度: 高
- 状態: 決定
- 選択肢:
  - A) 7日
    - 利点: x
    - 欠点: y
  - B) 1日
    - 利点: x
    - 欠点: y
- 推奨: A（z）
- 決定: B
- 推奨と同じか: 違う
- 選ばなかった理由: A（y）
- 決めた日: 2026-11-30

### 戻る操作で入力を残すか

<!-- id: back -->

- 工程: 設計
- 種類: 画面
- 優先度: 中
- 状態: 仮決定
- 選択肢:
  - A) 下書きに残す
    - 利点: x
    - 欠点: y
  - B) 消す
    - 利点: x
    - 欠点: y
- 推奨: A（z）

### まだ答えていない問い

<!-- id: open -->

- 工程: 設計
- 種類: 設計
- 優先度: 高
- 状態: 回答待ち
- 選択肢:
  - A) あ
    - 利点: x
    - 欠点: y
  - B) い
    - 利点: x
    - 欠点: y
- 推奨: A（z）
`;

test('論点の記録は、決定と仮決定だけを台帳の行にし、回答待ちは入れない', () => {
  const rows = rowsFromRecord(parseRecord(RECORD), 'trial');
  assert.deepEqual(rows.map((r) => r.id), ['trial/invite-ttl', 'trial/back']);
  const [decided, prov] = rows;
  assert.equal(decided.chosen, 'B）1日');
  assert.equal(decided.same, '違う');
  assert.equal(decided.domain, 'アプリの決まり');
  assert.equal(decided.provisional, false);
  assert.equal(prov.provisional, true);
  assert.equal(prov.domain, '画面の体験');
  assert.equal(prov.chosen, 'A）下書きに残す');
});

test('仮決定は決定と別の段に出し、決まったことの段に混ぜない', () => {
  const md = renderRegister(rowsFromRecord(parseRecord(RECORD), 'trial'));
  const decided = md.slice(md.indexOf('## 大関さんの決定'), md.indexOf('## AIの仮決定'));
  const prov = md.slice(md.indexOf('## AIの仮決定'), md.indexOf('## 置き換えた決定'));
  assert.match(decided, /trial\/invite-ttl/);
  assert.doesNotMatch(decided, /trial\/back/);
  assert.match(prov, /trial\/back/);
});

test('論点の記録の見出しに「置き換え」があれば、置き換えた決定の段に出す', () => {
  const rec = RECORD.replace('- 進み具合:', '- 置き換え: ADR-0009\n- 進み具合:');
  const md = renderRegister(rowsFromRecord(parseRecord(rec), 'trial'));
  const replaced = md.slice(md.indexOf('## 置き換えた決定'));
  assert.match(replaced, /trial\/invite-ttl.*ADR-0009/);
});

const ADR_OLD = `# ADR-0001 古い決定

- 状態：承認（2026-11-05）
- 決めた人：大関

## 決定

### 1. 東京に置く

本文

### 2.TypeScriptにする

本文

### 3. 試しに仮で決めた

- 決め方: 仮決定（Claude）

## 検討した案

### 1. 置かない
`;

const ADR_NEW = `# ADR-0002 新しい決定

- 状態：承認（2026-11-27）
- 置き換えるもの：ADR-0001の決定1〜2

## 決定

### 1. シンガポールに置く
`;

test('ADRは「## 決定」の下の見出しだけを読み、決め方が仮なら仮決定にする', () => {
  const adr = parseAdr(ADR_OLD, 'ADR-0001-old.md');
  assert.deepEqual(adr.decisions.map((d) => [d.num, d.title, d.provisional]), [
    [1, '東京に置く', false],
    [2, 'TypeScriptにする', false],
    [3, '試しに仮で決めた', true],
  ]);
});

test('置き換えた側の範囲で置き換えを読み、置き換えられた側の追記があればそちらを使う', () => {
  const old = parseAdr(ADR_OLD, 'ADR-0001-old.md');
  const neu = parseAdr(ADR_NEW, 'ADR-0002-new.md');
  let rows = rowsFromAdr(old, parseReplacements([old, neu]));
  assert.deepEqual(rows.map((r) => [r.id, r.replacedBy]), [['ADR-0001/1', 'ADR-0002'], ['ADR-0001/2', 'ADR-0002'], ['ADR-0001/3', null]]);

  const withAppendix = parseAdr(`${ADR_OLD}\n## 2026-11-27の追記（ADR-0002で置き換えた決定）\n\n- 決定1（東京）：シンガポールにする。\n- 決定2のうち、型の共有：変える。\n`, 'ADR-0001-old.md');
  rows = rowsFromAdr(withAppendix, parseReplacements([withAppendix, neu]));
  assert.equal(rows[0].replacedBy, 'ADR-0002');
  assert.equal(rows[1].replacedBy, null);
  assert.match(rows[1].note, /一部はADR-0002/);
});

test('置き換えるものを読点で続けて書いても、直前のADRの決定として読む', () => {
  const old = parseAdr(ADR_OLD, 'ADR-0001-old.md');
  const neu = parseAdr(ADR_NEW.replace('ADR-0001の決定1〜2', 'ADR-0001の決定1、決定3、2026-11-21の追記'), 'ADR-0002-new.md');
  const rows = rowsFromAdr(old, parseReplacements([old, neu]));
  assert.deepEqual(rows.map((r) => [r.id, r.replacedBy]), [['ADR-0001/1', 'ADR-0002'], ['ADR-0001/2', null], ['ADR-0001/3', 'ADR-0002']]);
});

test('決定の記号のあとの但し書きを、選んだ案に残す', () => {
  const rows = rowsFromRecord(parseRecord(RECORD.replace('- 決定: B\n', '- 決定: B。ただし、2日にする\n')), 'trial');
  assert.equal(rows[0].chosen, 'B）1日／決定の補足: ただし、2日にする');
});

test('「置き換えた論点」に書いた論点だけを、置き換えた決定の段に移す', () => {
  assert.deepEqual([...parsePointReplacements('a、b（ADR-0009）；c（別の記録）')], [['a', 'ADR-0009'], ['b', 'ADR-0009'], ['c', '別の記録']]);
  const rows = rowsFromRecord(parseRecord(RECORD.replace('- 進み具合:', '- 置き換えた論点: invite-ttl（ADR-0009）\n- 進み具合:')), 'trial');
  assert.deepEqual(rows.map((r) => [r.id, r.replacedBy]), [['trial/invite-ttl', 'ADR-0009'], ['trial/back', null]]);
});

test('論点に「領域」があれば、種類より先に使う', () => {
  const rows = rowsFromRecord(parseRecord(RECORD.replace('- 種類: 画面\n', '- 種類: 画面\n- 領域: 暗黙知\n')), 'trial');
  assert.equal(rows[1].domain, '暗黙知');
});

test('置き換えられた側の追記の範囲（決定5〜7）を展開し、追記に無い決定は置き換えた側の範囲のまま残す', () => {
  const old = parseAdr(`${ADR_OLD}\n## 2026-11-27の追記（ADR-0002で置き換えた決定）\n\n- 決定2〜3：替える。\n`, 'ADR-0001-old.md');
  // 置き換えた側は決定1だけを書き、決定2〜3は追記の範囲だけから読む
  const neu = parseAdr(ADR_NEW.replace('ADR-0001の決定1〜2', 'ADR-0001の決定1'), 'ADR-0002-new.md');
  const rows = rowsFromAdr(old, parseReplacements([old, neu]));
  assert.deepEqual(rows.map((r) => r.replacedBy), ['ADR-0002', 'ADR-0002', 'ADR-0002']);
});

test('英語の決定の節や、番号の無い決定の節でも、ADRを台帳から落とさない', () => {
  const en = parseAdr('# ADR-0003 英語の節\n\n- 状態：承認（2026-11-30）\n\n## Decision（採用した決定）\n\n### 1. 東京に置く\n', 'ADR-0003-en.md');
  assert.deepEqual(en.decisions.map((d) => d.title), ['東京に置く']);
  const plain = parseAdr('# ADR-0004 番号の無い決定\n\n- 状態：承認（2026-11-30）\n\n## 決定\n\n本文だけ\n', 'ADR-0004-plain.md');
  assert.deepEqual(plain.decisions.map((d) => [d.num, d.title]), [[1, '番号の無い決定']]);
});

test('テンプレートどおりのStatusとDateで書いたADRも、日付と置き換えを読む', () => {
  const adr = parseAdr('# ADR-0009: テンプレート\n\n- Status: Superseded by ADR-0010\n- Date: 2026-11-30\n\n## 決定\n\n### 1. 東京に置く\n', 'ADR-0009-tpl.md');
  const [row] = rowsFromAdr(adr, parseReplacements([adr]));
  assert.equal(row.date, '2026-11-30');
  assert.equal(row.replacedBy, 'ADR-0010');
});

test('表の中の縦棒はエスケープする', () => {
  const md = renderRegister([{ id: 'a/b', domain: '設計判断', title: 'A|B', chosen: '', same: '', date: '', source: 'x.md', provisional: false, replacedBy: null, note: '' }]);
  assert.match(md, /A\\\|B/);
});

test('リポジトリの決定の台帳は、出典（ADRと論点の記録）から作り直したものと同じ', () => {
  const now = readFileSync(join(ROOT, REGISTER_PATH), 'utf8');
  assert.equal(now, renderRegister(collectRows(ROOT)), 'node .claude/scripts/decision-register.mjs build で作り直す');
});
