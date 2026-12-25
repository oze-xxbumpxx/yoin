#!/usr/bin/env node
// Devinを起動したRexの端末で裏に動き、Issueに紐づくPRがマージされたら、その端末を閉じる
// （2026-12-13 大関さんの依頼。2026-12-25にcmuxからRexへ移した）。
//
// 使い方（delegation-launch.mjsがRexの起動の命令に付ける。人が直接動かすことは想定しない）:
//   node .claude/scripts/rex-close-on-merge.mjs <issue番号> [--interval秒] [--timeout秒]
//     既定: 120秒ごとに確かめ、14日で諦める。閉じる先は環境変数REX_BLOCK（Rexが端末に渡す）。
//
// 終了コード:
//   0 … マージを見つけて端末を閉じた（閉じると、このプロセスも一緒に終わる）
//   2 … 引数の誤り、またはREX_BLOCKが無い（Rexの外で動いた）
//   3 … 時間切れ
//   4 … マージを見つけたが、閉じるのに失敗した
//
// 方針:
// - 閉じるのは、自分が動いているブロック（REX_BLOCK）だけ。名前で探さない。同じ名前のセッションを何個でも作れるため。
// - ブロックは、人が別のセッションへ移せる。閉じる直前に今のセッションを調べる。
//   セッションごと消すのは、中のブロックが自分だけのとき（ブロックを閉じるだけだと空のセッションが残る）。
//   ほかのブロックがある、または調べられないときは、自分のブロックだけを閉じる。
// - Rexは動いているプログラムがあっても断らずに閉じ、裏の子プロセスも終わる（1.0.1で2026-12-25に確認）。
//   Devinを先に止める処理は要らない。
// - 「マージされた」は、Issueの作成以降に作られたマージ済みのPRのうち、wait-for-pr.mjsのfindLinkedPrで
//   ちょうど1つが紐づき、紐づく開いたPRが無いこと。閉じただけ（マージしていない）のPRでは閉じない。
//   さらに、見張りを起動したあとにマージされたPRだけを数える。
//   同じIssueでやり直しのDevinを起動したとき、前のマージ済みPRで作業中のDevinを止めないため。
// - ghの一時的な失敗では止めず、次の周期で確かめ直す。ghとrexには30秒のタイムアウトを付ける。

import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { REX_BIN } from './delegation-launch.mjs';
import { findLinkedPr } from './wait-for-pr.mjs';

export const DEFAULT_INTERVAL_SEC = 120;
export const DEFAULT_TIMEOUT_SEC = 14 * 24 * 60 * 60;
const CALL_TIMEOUT_MS = 30_000;

export function parseCloseArgs(argv) {
  const [issueText, ...rest] = argv;
  if (!/^[1-9]\d*$/.test(issueText ?? '')) return null;
  const options = { issue: Number(issueText), interval: DEFAULT_INTERVAL_SEC, timeout: DEFAULT_TIMEOUT_SEC };
  for (let i = 0; i < rest.length; i += 2) {
    const field = { '--interval': 'interval', '--timeout': 'timeout' }[rest[i]];
    const value = Number(rest[i + 1]);
    if (field === undefined || !Number.isFinite(value) || value <= 0) return null;
    options[field] = value;
  }
  return options;
}

/** 見張りの起動（mergedAfter）よりあとにマージされたPRから、Issueに紐づくものをちょうど1つ選ぶ。無い・複数ならnull。 */
export function findMergedPr(mergedPrs, issue, since, mergedAfter) {
  if (!Array.isArray(mergedPrs)) return null;
  const after = Date.parse(mergedAfter);
  if (!Number.isFinite(after)) return null;
  return findLinkedPr(mergedPrs.filter((pr) => Date.parse(pr?.mergedAt ?? '') >= after), issue, since);
}

/** 開いたPRの一覧に、Issueに紐づくものが1つでもあるか。 */
export function hasOpenLinkedPr(openPrs, issue, since) {
  return openPrs.some((pr) => findLinkedPr([pr], issue, since) !== null);
}

async function listPrs(run, state, since) {
  const { ok, stdout } = await run('gh', [
    'pr', 'list', '--state', state, '--limit', '1000', '--search', `created:>=${since}`,
    '--json', 'number,title,body,headRefName,createdAt,mergedAt,closingIssuesReferences',
  ]);
  let prs = null;
  try { prs = ok ? JSON.parse(stdout) : null; } catch { prs = null; }
  // 上限に届いた一覧は全件と言えないので、その周期は判断しない。
  return Array.isArray(prs) && prs.length < 1000 ? prs : null;
}

async function closeOwnBlock(run, bin, block) {
  const json = async (args) => {
    const { ok, stdout } = await run(bin, args);
    try { return ok ? JSON.parse(stdout) : null; } catch { return null; }
  };
  const session = (await json(['block', 'inspect', block, '--json']))?.session_id;
  const blocks = typeof session === 'string' ? (await json(['block', 'ls', '-s', session, '--json']))?.blocks : null;
  const alone = Array.isArray(blocks) && blocks.length === 1 && blocks[0]?.block_id === block;
  return (await run(bin, alone ? ['kill', session] : ['block', 'close', block])).ok;
}

function runFile(bin, args) {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout: CALL_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, env: process.env }, (error, stdout) => {
      resolve({ ok: error === null, stdout: String(stdout ?? '') });
    });
  });
}

/**
 * マージを待って自分の端末を閉じる。外のコマンド、待ち、時刻は差し替えられる（試験のため）。
 * @returns {Promise<{exitCode:number, pr?:number}>}
 */
export async function closeOnMerge(options, { env = process.env, run = runFile, sleep, now = Date.now, bin = REX_BIN } = {}) {
  const block = env.REX_BLOCK?.trim() ?? '';
  if (block === '') return { exitCode: 2 };
  const startedAt = new Date(now()).toISOString();
  const deadline = now() + options.timeout * 1000;
  let since = null;
  for (;;) {
    if (since === null) {
      const { ok, stdout } = await run('gh', ['issue', 'view', String(options.issue), '--json', 'createdAt', '--jq', '.createdAt']);
      if (ok && stdout.trim() !== '') since = stdout.trim();
    }
    if (since !== null) {
      const merged = await listPrs(run, 'merged', since);
      const candidate = merged === null ? null : findMergedPr(merged, options.issue, since, startedAt);
      const open = candidate === null ? null : await listPrs(run, 'open', since);
      const pr = open !== null && !hasOpenLinkedPr(open, options.issue, since) ? candidate : null;
      if (pr !== null) {
        const closed = await closeOwnBlock(run, bin, block);
        return { exitCode: closed ? 0 : 4, pr: pr.number };
      }
    }
    if (now() + options.interval * 1000 > deadline) return { exitCode: 3 };
    await sleep(options.interval * 1000);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const options = parseCloseArgs(process.argv.slice(2));
  if (options === null) {
    console.error('usage: rex-close-on-merge.mjs <issue番号> [--interval 秒] [--timeout 秒]');
    process.exit(2);
  }
  closeOnMerge(options, { sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) })
    .then(({ exitCode }) => { process.exitCode = exitCode; })
    .catch(() => { process.exitCode = 1; });
}
