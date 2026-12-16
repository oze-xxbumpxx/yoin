#!/usr/bin/env node
// Devinを起動したcmuxの端末で裏に動き、Issueに紐づくPRがマージされたら、Devinを止めてその端末を閉じる
// （2026-12-13 大関さんの依頼）。
//
// 使い方（delegation-launch.mjsがcmuxの起動の命令に付ける。人が直接動かすことは想定しない）:
//   node .claude/scripts/cmux-close-on-merge.mjs <issue番号> [--interval秒] [--timeout秒]
//     既定: 120秒ごとに確かめ、14日で諦める。閉じる先は環境変数CMUX_SURFACE_ID（cmuxが端末に渡す）。
//
// 終了コード:
//   0 … マージを見つけて端末を閉じた（閉じると、このプロセスも一緒に終わる）
//   2 … 引数の誤り、またはCMUX_SURFACE_IDが無い（cmuxの外で動いた）
//   3 … 時間切れ
//   4 … マージを見つけたが、Devinが終わらない、端末が見つからない、閉じるのをcmuxに断られたのどれか
//
// 方針:
// - 閉じるのは、自分が動いている端末（CMUX_SURFACE_ID）だけ。名前や番号で探さない。
//   番号はcmuxを起動し直すと別の端末を指しうるため。
// - 端末は、人が別のワークスペースへ移せる。起動のときのCMUX_WORKSPACE_IDは使わず、閉じる直前に今の場所を調べる。
//   ワークスペースごと閉じるのは、中の端末が自分だけのとき（cmuxは最後の端末だけを閉じられない）。
//   ほかのDevinの端末が同じワークスペースにあるとき、一緒に止めないため。
// - Devinは作業を終えても動き続け、動いているあいだはcmuxが閉じるのを断る（2026-12-17に3本で確認）。
//   先に、見張りと同じシェルから起動したDevinだけをSIGTERMで終わらせる。
//   zshは最後のforegroundの命令をexecするので、その形ではDevinがシェルのPIDそのものに置き換わる。
// - --forceは付けない。場所を調べてから閉じるまでに別のDevinの端末が移ってきても、cmuxが断るので止めずに済む。
// - 「マージされた」は、Issueの作成以降に作られたマージ済みのPRのうち、wait-for-pr.mjsのfindLinkedPrで
//   ちょうど1つが紐づき、紐づく開いたPRが無いこと。閉じただけ（マージしていない）のPRでは閉じない。
//   さらに、見張りを起動したあとにマージされたPRだけを数える。
//   同じIssueでやり直しのDevinを起動したとき、前のマージ済みPRで作業中のDevinを止めないため。
// - ghの一時的な失敗では止めず、次の周期で確かめ直す。ghとcmuxには30秒のタイムアウトを付ける。

import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { findLinkedPr } from './wait-for-pr.mjs';

export const DEFAULT_INTERVAL_SEC = 120;
export const DEFAULT_TIMEOUT_SEC = 14 * 24 * 60 * 60;
export const CMUX_BIN = '/Applications/cmux.app/Contents/Resources/bin/cmux';
const CALL_TIMEOUT_MS = 30_000;
const STOP_TRIES = 30;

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

/**
 * `cmux --json --id-format uuids tree --all`の出力から、端末が今あるワークスペースと、そこに端末が1つだけかを返す。
 * 見つからない・読めないならnull。
 */
export function locateSurface(stdout, surface) {
  let tree;
  try { tree = JSON.parse(stdout); } catch { return null; }
  for (const workspace of (tree?.windows ?? []).flatMap((window) => window.workspaces ?? [])) {
    const surfaces = (workspace.panes ?? []).flatMap((pane) => pane.surface_ids ?? []);
    if (surfaces.includes(surface)) return { workspace: workspace.id, alone: surfaces.length === 1 };
  }
  return null;
}

/** `ps -axo pid=,ppid=,command=`の出力から、見張りと同じシェルで動くDevinを選ぶ。zshがexecした形ではシェルのPIDそのもの。 */
export function siblingDevins(stdout, shellPid) {
  return stdout.split('\n').flatMap((line) => {
    const match = /^\s*(\d+)\s+(\d+)\s+(?:\S*\/)?devin(?:\s|$)/.exec(line);
    return match !== null && (Number(match[2]) === shellPid || Number(match[1]) === shellPid) ? [Number(match[1])] : [];
  });
}

/** 自分の端末のDevinを終わらせる。すでに終わっていればtrue、30秒待っても終わらなければfalse。 */
async function stopDevin({ run, kill, sleep, shellPid }) {
  const signaled = new Set();
  for (let i = 0; i <= STOP_TRIES; i += 1) {
    const { ok, stdout } = await run('/bin/ps', ['-axo', 'pid=,ppid=,command=']);
    if (ok) {
      const pids = siblingDevins(stdout, shellPid);
      if (pids.length === 0) return true;
      for (const pid of pids.filter((id) => !signaled.has(id))) {
        signaled.add(pid);
        try { kill(pid, 'SIGTERM'); } catch { /* 見つけてから終わったプロセス。次の周期で確かめる。 */ }
      }
    }
    await sleep(1_000);
  }
  return false;
}

async function closeOwnSurface(run, bin, surface) {
  const { ok, stdout } = await run(bin, ['--json', '--id-format', 'uuids', 'tree', '--all']);
  const place = ok ? locateSurface(stdout, surface) : null;
  if (place === null) return false;
  const args = place.alone
    ? ['close-workspace', '--workspace', place.workspace]
    : ['close-surface', '--workspace', place.workspace, '--surface', surface];
  return (await run(bin, args)).ok;
}

function runFile(bin, args) {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout: CALL_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, CMUX_QUIET: '1' } }, (error, stdout) => {
      resolve({ ok: error === null, stdout: String(stdout ?? '') });
    });
  });
}

/**
 * マージを待って自分の端末を閉じる。外のコマンド、シグナル、待ち、時刻は差し替えられる（試験のため）。
 * @returns {Promise<{exitCode:number, pr?:number}>}
 */
export async function closeOnMerge(options, { env = process.env, run = runFile, sleep, now = Date.now, bin = CMUX_BIN, kill = process.kill, shellPid = process.ppid } = {}) {
  const surface = env.CMUX_SURFACE_ID?.trim() ?? '';
  if (surface === '') return { exitCode: 2 };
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
        const closed = await stopDevin({ run, kill, sleep, shellPid }) && await closeOwnSurface(run, bin, surface);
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
    console.error('usage: cmux-close-on-merge.mjs <issue番号> [--interval 秒] [--timeout 秒]');
    process.exit(2);
  }
  closeOnMerge(options, { sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) })
    .then(({ exitCode }) => { process.exitCode = exitCode; })
    .catch(() => { process.exitCode = 1; });
}
