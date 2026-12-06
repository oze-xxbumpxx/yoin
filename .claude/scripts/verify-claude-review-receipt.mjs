#!/usr/bin/env node
// ActionsのClaudeレビュー完了印が、同じworkflow runのログにある証明と一致するかを確かめる。
// コメントは手がかりで、証明はGitHubがrunに結び付けた完了投稿stepのログだけにする。

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const RECEIPT_PREFIX = 'claude-review-receipt';
export const DONE_MARKER = 'claude-review-done';
export const WORKFLOW_PATH = '.github/workflows/claude-code-review.yml';

export function parseDoneRunId(line, headSha) {
  const escaped = headSha.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = line.match(new RegExp(`^<!-- ${DONE_MARKER} sha=${escaped} source=actions result=success run=([0-9]+) -->$`));
  return match?.[1] ?? null;
}

export function receiptLine(headSha, runId) {
  return `${RECEIPT_PREFIX} sha=${headSha} run=${runId} result=success`;
}

export function validRun(run, headSha) {
  return run?.event === 'pull_request'
    && run?.path === WORKFLOW_PATH
    && run?.head_sha === headSha
    && run?.conclusion === 'success';
}


export function isCompletionLogName(name) {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '').includes('postthattheclaudereviewfinished');
}

export function hasReceipt(logText, headSha, runId) {
  return logText.includes(receiptLine(headSha, runId));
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

function fetchLogs(repo, runId, token) {
  const dir = mkdtempSync(join(tmpdir(), 'claude-review-receipt-'));
  try {
    const zip = join(dir, 'logs.zip');
    execFileSync('curl', [
      '-fsSL',
      '-H', `Authorization: Bearer ${token}`,
      '-H', 'Accept: application/vnd.github+json',
      '-H', 'X-GitHub-Api-Version: 2022-11-28',
      `https://api.github.com/repos/${repo}/actions/runs/${runId}/logs`,
      '-o', zip,
    ], { stdio: ['ignore', 'ignore', 'ignore'] });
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

export function verifyCandidates({ claudeLines, actionLines }, headSha) {
  return {
    mainReview: hasMainReview(claudeLines, headSha),
    runIds: actionLines.map((line) => parseDoneRunId(line, headSha)).filter(Boolean),
  };
}

async function main() {
  const [repo, number, headSha] = process.argv.slice(2);
  const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN ?? '';
  if (!repo || !number || !/^[0-9a-f]{40}$/.test(headSha ?? '') || token === '') {
    throw new Error('使い方: GH_TOKEN=<token> node .claude/scripts/verify-claude-review-receipt.mjs <owner/repo> <PR番号> <完全なhead SHA>');
  }
  const candidates = verifyCandidates({
    claudeLines: commentFirstLines(repo, number, 'claude[bot]'),
    actionLines: commentFirstLines(repo, number, 'github-actions[bot]'),
  }, headSha);
  if (!candidates.mainReview) {
    console.error('同じshaのClaudeメインコメントが無い');
    process.exitCode = 1;
    return;
  }
  for (const runId of candidates.runIds) {
    if (!validRun(runMetadata(repo, runId), headSha)) continue;
    if (hasReceipt(fetchLogs(repo, runId, token), headSha, runId)) {
      console.log(`Claudeレビュー完了を確認: run ${runId}`);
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
