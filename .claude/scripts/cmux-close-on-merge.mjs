#!/usr/bin/env node
// Devinを起動したcmuxのワークスペースで裏に動き、Issueに紐づくPRがマージされたら、そのワークスペースを閉じる
// （2026-12-13 大関さんの依頼）。
//
// 使い方（delegation-launch.mjsがcmuxの起動の命令に付ける。人が直接動かすことは想定しない）:
//   YOIN_DEVIN_EXPORT=<パス> node .claude/scripts/cmux-close-on-merge.mjs <issue番号> [--interval秒] [--timeout秒]
//     既定: 120秒ごとに確かめ、14日で諦める。閉じる先は環境変数CMUX_WORKSPACE_ID（cmuxが端末に渡す）。
//     YOIN_DEVIN_EXPORTは、同じ端末で動かすDevinの`--export`の書き出し先。閉じる前にそのDevinを止めるのに使う。
//     引数でなく環境変数で渡すのは、delegation-launch.mjsが`pgrep -f <書き出し先>`でDevinのpidを探すとき、
//     この見張りまで当たらないようにするため。
//
// 終了コード:
//   0 … マージを見つけてワークスペースを閉じた（閉じると、このプロセスも一緒に終わる）
//   2 … 引数の誤り、またはCMUX_WORKSPACE_IDが無い（cmuxの外で動いた）
//   3 … 時間切れ
//   4 … マージを見つけたが、閉じるのをcmuxに断られた
//   5 … マージを見つけたが、Devinが止まらなかったので閉じていない
//
// 方針:
// - 閉じるのは、自分が動いているワークスペース（CMUX_WORKSPACE_ID）だけ。名前や番号で探さない。
//   番号はcmuxを起動し直すと別のワークスペースを指しうるため。
// - 「マージされた」は、Issueの作成以降に作られたマージ済みのPRのうち、wait-for-pr.mjsのfindLinkedPrで
//   ちょうど1つが紐づき、紐づく開いたPRが無いこと。閉じただけ（マージしていない）のPRでは閉じない。
//   さらに、見張りを起動したあとにマージされたPRだけを数える。
//   同じIssueでやり直しのDevinを起動したとき、前のマージ済みPRで作業中のDevinを止めないため。
// - ghの一時的な失敗では止めず、次の周期で確かめ直す。ghとcmuxには30秒のタイムアウトを付ける。
// - 閉じる前に、同じ端末のDevinを止める（2026-12-17 大関さんの依頼）。Devinが動いたままだと、
//   cmuxが閉じてよいかを画面で聞き、ワークスペースもDevinも残るため。cmuxのclose-workspaceに確認を飛ばす指定は無い。
//   止める相手は、この見張りと同じ親（端末のシェル）の子で、引数に書き出し先を持つプロセスがちょうど1つのときだけ。
//   ほかのクローンのDevinを止めないため。見つからなければ（もう終わっていれば）そのまま閉じ、2つ以上なら止めずに閉じる
//   （cmuxが聞けば、人が画面で決める）。止め方は、プロセスのグループへSIGTERM、30秒で終わらなければSIGKILL。
//   PRはマージ済みなので、作業の途中で止めることにはならない。

import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { findLinkedPr } from './wait-for-pr.mjs';

export const DEFAULT_INTERVAL_SEC = 120;
export const DEFAULT_TIMEOUT_SEC = 14 * 24 * 60 * 60;
export const CMUX_BIN = '/Applications/cmux.app/Contents/Resources/bin/cmux';
const CALL_TIMEOUT_MS = 30_000;
export const STOP_GRACE_MS = 30_000;
export const KILL_WAIT_MS = 5_000;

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

function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

/** 同じ親（端末のシェル）の子のうち、引数に書き出し先を持つものを探す。ちょうど1つならそのpidとグループ、無ければnone。 */
export async function findDevin(run, exportFile, { parent = process.ppid, self = process.pid } = {}) {
  const { ok, stdout } = await run('/usr/bin/pgrep', ['-P', String(parent), '-f', '--', exportFile]);
  // pgrepは見つからないと終了コード1で、出力は空になる。
  const pids = stdout.split('\n').map((line) => Number(line.trim())).filter((pid) => Number.isSafeInteger(pid) && pid > 1 && pid !== self);
  if (pids.length === 0) return ok || stdout.trim() === '' ? { state: 'none' } : { state: 'unknown' };
  if (pids.length > 1) return { state: 'ambiguous' };
  const group = await run('/bin/ps', ['-o', 'pgid=', '-p', String(pids[0])]);
  const pgid = Number(group.stdout.trim());
  return { state: 'found', pid: pids[0], group: group.ok && pgid === pids[0] };
}

/**
 * 同じ端末のDevinを止める。SIGTERMのあと、30秒で終わらなければSIGKILL。
 * @returns {Promise<'stopped'|'none'|'ambiguous'|'unknown'|'still_running'>}
 */
export async function stopDevin(exportFile, { run, sleep, kill = process.kill.bind(process), isAlive = processAlive, parent, self, graceMs = STOP_GRACE_MS, killWaitMs = KILL_WAIT_MS }) {
  const found = await findDevin(run, exportFile, { parent, self });
  if (found.state !== 'found') return found.state;
  // 対話のDevinは端末の前面のジョブで、自分のグループの先頭になる。そのときはグループごと止め、子のプロセスも残さない。
  const target = found.group ? -found.pid : found.pid;
  const send = (signal) => { try { kill(target, signal); } catch { /* もう終わっている */ } };
  const waitExit = async (ms) => {
    for (let waited = 0; waited < ms; waited += 1_000) {
      if (!isAlive(found.pid)) return true;
      await sleep(1_000);
    }
    return !isAlive(found.pid);
  };
  send('SIGTERM');
  if (await waitExit(graceMs)) return 'stopped';
  send('SIGKILL');
  return (await waitExit(killWaitMs)) ? 'stopped' : 'still_running';
}

function runFile(bin, args) {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout: CALL_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, CMUX_QUIET: '1' } }, (error, stdout) => {
      resolve({ ok: error === null, stdout: String(stdout ?? '') });
    });
  });
}

/**
 * マージを待ってワークスペースを閉じる。ghとcmuxの呼び出し、待ち、時刻は差し替えられる（試験のため）。
 * @returns {Promise<{exitCode:number, pr?:number, devin?:string}>}
 */
export async function closeOnMerge(options, { env = process.env, run = runFile, sleep, now = Date.now, bin = CMUX_BIN, kill, isAlive, parent, self } = {}) {
  const workspace = env.CMUX_WORKSPACE_ID;
  if (typeof workspace !== 'string' || workspace.trim() === '') return { exitCode: 2 };
  const exportFile = typeof env.YOIN_DEVIN_EXPORT === 'string' && env.YOIN_DEVIN_EXPORT.startsWith('/') ? env.YOIN_DEVIN_EXPORT : null;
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
        const devin = exportFile !== null ? await stopDevin(exportFile, { run, sleep, kill, isAlive, parent, self }) : 'not_asked';
        if (devin === 'still_running') return { exitCode: 5, pr: pr.number, devin };
        const closed = await run(bin, ['close-workspace', '--workspace', workspace.trim()]);
        return { exitCode: closed.ok ? 0 : 4, pr: pr.number, devin };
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
