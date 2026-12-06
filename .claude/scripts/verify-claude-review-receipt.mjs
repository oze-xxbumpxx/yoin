#!/usr/bin/env node
// ActionsのClaudeレビュー完了印が、同じworkflow runのログにある証明と一致するかを確かめる。
// コメントは手がかりで、証明はGitHubがrunに結び付けた完了投稿stepのログだけにする。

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

export function validRun(run, headSha, prNumber) {
  return run?.event === 'pull_request'
    && run?.path === WORKFLOW_PATH
    && run?.head_sha === headSha
    && run?.conclusion === 'success'
    && (run?.pull_requests ?? []).some((pr) => String(pr.number) === String(prNumber));
}


export function isCompletionLogName(name) {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '').includes('postthattheclaudereviewfinished');
}

export function hasReceipt(logText, headSha, prNumber, baseSha, runId) {
  return logText.includes(receiptLine(headSha, prNumber, baseSha, runId));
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
      .filter((name) => name.endsWith('.txt') && isCompletionLogName(name));
    let text = '';
    for (const name of names) {
      text += execFileSync('unzip', ['-p', zip, name], {
        encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
    }
    return text;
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


export async function findReceiptAttempt({ repo, runId, token, attempts, headSha, prNumber, baseSha, fetchLogsImpl = fetchLogs }) {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    let logs;
    try {
      logs = await fetchLogsImpl(repo, runId, token, attempt);
    } catch {
      continue;
    }
    if (hasReceipt(logs, headSha, prNumber, baseSha, runId)) return attempt;
  }
  return null;
}


export function branchEndpoint(repo, ref) {
  return `repos/${repo}/branches/${encodeURIComponent(ref)}`;
}

function pullBaseSha(repo, number) {
  const ref = runGh(['api', `repos/${repo}/pulls/${number}`, '--jq', '.base.ref']).trim();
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
  const baseSha = pullBaseSha(repo, number);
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
    if (!validRun(run, headSha, number)) continue;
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
