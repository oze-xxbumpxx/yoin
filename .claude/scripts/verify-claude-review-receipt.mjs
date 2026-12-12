#!/usr/bin/env node
// ActionsのClaudeレビュー完了印が、同じworkflow runのログにある証明と一致するかを確かめる。
// コメントは手がかりで、証明はGitHubがrunに結び付けた完了投稿stepのログだけにする。
// GitHubがstepごとのログファイルを返さず、ジョブ全体のログだけを返すときは、
// jobs APIのstepの時刻から完了投稿stepだけの時間帯を出し、その中の行だけを証明として読む。

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const RECEIPT_PREFIX = 'claude-review-receipt';
export const DONE_MARKER = 'claude-review-done';
export const WORKFLOW_PATH = '.github/workflows/claude-code-review.yml';
const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

export function parseDoneRunId(line, headSha, baseSha) {
  const escaped = headSha.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = line.match(new RegExp(`^<!-- ${DONE_MARKER} sha=${escaped} base=${baseSha} source=actions result=success run=([0-9]+) -->$`));
  return match?.[1] ?? null;
}

export function receiptLine(headSha, prNumber, baseSha, runId) {
  return `${RECEIPT_PREFIX} sha=${headSha} pr=${prNumber} base=${baseSha} run=${runId} result=success`;
}

export const COMPLETION_STEP_NAME = 'Post that the Claude review finished';
// jobs APIのstepの時刻は秒で切り捨てられる。前のstepの終わりは、記録より最大1秒あとになる。
const STEP_TIME_SLACK_MS = 1000;

// pullの`head`は、同じリポジトリのブランチから出たPRのときだけ代わりの照合に使う。
// run metadataの`pull_requests`は、同じリポジトリのPRでも空のことがある（2026-12-12の#300など）。
export function validRun(run, headSha, prNumber, pull = null) {
  if (run?.event !== 'pull_request'
    || run?.path !== WORKFLOW_PATH
    || run?.head_sha !== headSha
    || run?.conclusion !== 'success') return false;
  const linked = run?.pull_requests ?? [];
  if (linked.length > 0) return linked.some((pr) => String(pr.number) === String(prNumber));
  return pull !== null
    && pull.number !== undefined
    && String(pull.number) === String(prNumber)
    && pull.headSha === headSha
    && typeof pull.headRef === 'string'
    && pull.headRef !== ''
    && pull.headRepo === pull.baseRepo
    && run?.head_branch === pull.headRef
    && run?.head_repository?.full_name === pull.headRepo
    && run?.repository?.full_name === pull.baseRepo;
}


export function isCompletionLogName(name) {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '').includes('postthattheclaudereviewfinished');
}

export function hasReceipt(logText, headSha, prNumber, baseSha, runId) {
  return logText.includes(receiptLine(headSha, prNumber, baseSha, runId));
}

function parseStepTime(value) {
  const time = Date.parse(value ?? '');
  return Number.isFinite(time) ? time : null;
}

// 完了投稿stepだけが書いたと言える時間帯。前のstep（Claudeのaction）の終わりの1秒あとから、
// 完了投稿stepの終わりの1秒あとまで。決められないときはnullで、ジョブ全体のログは読まない。
export function completionWindow(job) {
  if (job?.conclusion !== 'success') return null;
  const steps = job?.steps ?? [];
  const matches = steps.filter((step) => step?.name === COMPLETION_STEP_NAME);
  if (matches.length !== 1) return null;
  const step = matches[0];
  if (step.conclusion !== 'success') return null;
  const previous = steps.find((candidate) => candidate?.number === step.number - 1);
  const previousEnd = parseStepTime(previous?.completed_at);
  const end = parseStepTime(step.completed_at);
  if (previousEnd === null || end === null) return null;
  const from = previousEnd + STEP_TIME_SLACK_MS;
  const to = end + STEP_TIME_SLACK_MS;
  return from <= to ? { from, to } : null;
}

const LOG_LINE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(\.\d+)?Z (.*)$/;

function lineTime(date, fraction) {
  const ms = fraction ? fraction.slice(1, 4).padEnd(3, '0') : '000';
  return Date.parse(`${date}.${ms}Z`);
}

// ジョブ全体のログで、時間帯の中にあり、時刻のあとが証明の行と完全に同じ行だけを認める。
// 時刻を切り捨てて比べるので、時間帯の始まりより前の行は認めない側に寄る。
export function hasReceiptInWindow(logText, window, headSha, prNumber, baseSha, runId) {
  if (window === null) return false;
  const expected = receiptLine(headSha, prNumber, baseSha, runId);
  return logText.split('\n').some((raw) => {
    const match = raw.replace(/\r$/, '').match(LOG_LINE);
    if (!match || match[3] !== expected) return false;
    const time = lineTime(match[1], match[2]);
    return time >= window.from && time <= window.to;
  });
}

// ジョブ全体のログのファイル名は`<番号>_<ジョブ名>.txt`で、フォルダの外に置かれる。
export function isJobLogName(name, jobName) {
  if (name.includes('/') || !name.endsWith('.txt')) return false;
  const match = name.match(/^[0-9]+_(.*)\.txt$/);
  return match !== null && match[1] === jobName;
}

function runGh(args) {
  return execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}

function commentFirstLines(repo, number, login) {
  return runGh([
    'api',
    '--paginate',
    `repos/${repo}/issues/${number}/comments`,
    '--jq',
    `.[] | select(.user.login == "${login}") | .body | split("\n")[0]`,
  ]).split('\n').map((line) => line.trim()).filter(Boolean);
}

function hasMainReview(lines, headSha) {
  return lines.some((line) => line.includes('claude-review round=') && line.includes(`sha=${headSha}`));
}

function runMetadata(repo, runId) {
  return JSON.parse(runGh(['api', `repos/${repo}/actions/runs/${runId}`]));
}

export function logsEndpoint(repo, runId, attempt) {
  const base = `https://api.github.com/repos/${repo}/actions/runs/${runId}`;
  return attempt ? `${base}/attempts/${attempt}/logs` : `${base}/logs`;
}

async function downloadLogs(url, token) {
  const first = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    redirect: 'manual',
  });
  if (!responseOkOrRedirect(first)) throw new Error('log download failed');
  const response = first.status >= 300 && first.status < 400
    ? await fetch(first.headers.get('location'), { redirect: 'follow' })
    : first;
  if (!response.ok) throw new Error('log download failed');
  return Buffer.from(await response.arrayBuffer());
}

function responseOkOrRedirect(response) {
  return response.ok || (response.status >= 300 && response.status < 400 && response.headers.get('location'));
}

async function fetchLogs(repo, runId, token, attempt) {
  const dir = mkdtempSync(join(REPO_ROOT, '.claude-review-receipt-'));
  try {
    const zip = join(dir, 'logs.zip');
    const body = await downloadLogs(logsEndpoint(repo, runId, attempt), token);
    writeFileSync(zip, body);
    const names = execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .split('\n')
      .filter((name) => name.endsWith('.txt'));
    const read = (name) => execFileSync('unzip', ['-p', zip, name], {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const stepNames = names.filter((name) => isCompletionLogName(name));
    const jobLogs = new Map();
    if (stepNames.length === 0) {
      for (const name of names.filter((candidate) => !candidate.includes('/'))) jobLogs.set(name, read(name));
    }
    return { stepText: stepNames.map(read).join(''), jobLogs };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function verifyCandidates({ claudeLines, actionLines }, headSha, baseSha) {
  return {
    mainReview: hasMainReview(claudeLines, headSha),
    runIds: actionLines.map((line) => parseDoneRunId(line, headSha, baseSha)).filter(Boolean),
  };
}


function attemptJobs(repo, runId, attempt) {
  return JSON.parse(runGh(['api', `repos/${repo}/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100`])).jobs ?? [];
}

// stepごとのファイルがあれば、これまでどおりそれだけを読む。無いときだけジョブ全体のログを時間帯で読む。
export function receiptInLogs(logs, jobs, headSha, prNumber, baseSha, runId) {
  if (logs.stepText !== '') return hasReceipt(logs.stepText, headSha, prNumber, baseSha, runId);
  for (const job of jobs) {
    const window = completionWindow(job);
    if (window === null) continue;
    const files = [...logs.jobLogs.keys()].filter((name) => isJobLogName(name, job.name));
    if (files.length !== 1) continue;
    if (hasReceiptInWindow(logs.jobLogs.get(files[0]), window, headSha, prNumber, baseSha, runId)) return true;
  }
  return false;
}

export async function findReceiptAttempt({
  repo,
  runId,
  token,
  attempts,
  headSha,
  prNumber,
  baseSha,
  fetchLogsImpl = fetchLogs,
  jobsImpl = attemptJobs,
}) {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const logs = await fetchLogsImpl(repo, runId, token, attempt);
      const jobs = logs.stepText === '' ? jobsImpl(repo, runId, attempt) : [];
      if (receiptInLogs(logs, jobs, headSha, prNumber, baseSha, runId)) return attempt;
    } catch {
      continue;
    }
  }
  return null;
}


export function branchEndpoint(repo, ref) {
  return `repos/${repo}/branches/${encodeURIComponent(ref)}`;
}

function pullInfo(repo, number) {
  const pull = JSON.parse(runGh(['api', `repos/${repo}/pulls/${number}`]));
  return {
    number: pull.number,
    headSha: pull.head?.sha ?? '',
    headRef: pull.head?.ref ?? '',
    headRepo: pull.head?.repo?.full_name ?? null,
    baseRepo: pull.base?.repo?.full_name ?? null,
    baseRef: pull.base?.ref ?? '',
  };
}

function branchSha(repo, ref) {
  return runGh(['api', branchEndpoint(repo, ref), '--jq', '.commit.sha']).trim();
}

function authToken() {
  const configured = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN ?? '';
  if (configured !== '') return configured;
  try {
    return execFileSync('gh', ['auth', 'token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

async function main() {
  const [repo, number, headSha] = process.argv.slice(2);
  const token = authToken();
  if (!repo || !number || !/^[0-9a-f]{40}$/.test(headSha ?? '') || token === '') {
    throw new Error('使い方: GH_TOKEN=<token> node .claude/scripts/verify-claude-review-receipt.mjs <owner/repo> <PR番号> <完全なhead SHA>');
  }
  const pull = pullInfo(repo, number);
  const baseSha = branchSha(repo, pull.baseRef);
  const candidates = verifyCandidates({
    claudeLines: commentFirstLines(repo, number, 'claude[bot]'),
    actionLines: commentFirstLines(repo, number, 'github-actions[bot]'),
  }, headSha, baseSha);
  if (!candidates.mainReview) {
    console.error('同じshaのClaudeメインコメントが無い');
    process.exitCode = 1;
    return;
  }
  for (const runId of candidates.runIds) {
    const run = runMetadata(repo, runId);
    if (!validRun(run, headSha, number, pull)) continue;
    const attempts = Number(run.run_attempt ?? 1);
    const attempt = await findReceiptAttempt({
      repo,
      runId,
      token,
      attempts,
      headSha,
      prNumber: number,
      baseSha,
    });
    if (attempt !== null) {
      console.log(`Claudeレビュー完了を確認: run ${runId} attempt ${attempt}`);
      return;
    }
  }
  console.error('run metadataとrunログの証明が一致しない');
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    console.error('Claudeレビュー完了証明の確認に失敗した');
    process.exitCode = 1;
  });
}
