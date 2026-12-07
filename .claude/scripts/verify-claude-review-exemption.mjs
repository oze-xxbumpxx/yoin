#!/usr/bin/env node
// 免除guardの成功が、対象PRの現在headとrunログの証明に結び付くかを確かめる。

import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import {
  EXEMPTION_MARKER,
  classifyExemption,
  exemptionReceiptLine,
  pathsDigest,
} from './check-claude-review-exemption.mjs';

export const GUARD_WORKFLOW_PATH = '.github/workflows/claude-review-exemption.yml';

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function parseGuardRunId(line, headSha, digest) {
  const sha = escapeRegExp(headSha);
  const hash = escapeRegExp(digest);
  const match = line.match(new RegExp(`^<!-- ${EXEMPTION_MARKER} sha=${sha} result=eligible source=(workflow_run|workflow_dispatch) files_sha256=${hash} base_sha=([0-9a-f]{40}) run=([0-9]+) -->$`));
  return match ? { baseSha: match[2], runId: match[3] } : null;
}

export function validGuardRun(run, defaultBranch, baseSha) {
  return (run?.event === 'workflow_run' || run?.event === 'workflow_dispatch')
    && run?.path === GUARD_WORKFLOW_PATH
    && run?.head_branch === defaultBranch
    && run?.head_sha === baseSha
    && run?.conclusion === 'success';
}

export function validRunMetadata(repo, runId, defaultBranch, baseSha, runMetadataImpl = runMetadata) {
  try {
    return validGuardRun(runMetadataImpl(repo, runId), defaultBranch, baseSha);
  } catch {
    return false;
  }
}

function runGh(args) {
  return execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}

function fetchCurrentHeadSha(repo, number) {
  return runGh(['api', `repos/${repo}/pulls/${number}`, '--jq', '.head.sha']).trim();
}

function fetchPaths(repo, number) {
  const output = runGh([
    'api',
    '--paginate',
    `repos/${repo}/pulls/${number}/files`,
    '--jq',
    '.[] | (.filename, (.previous_filename // empty)) | select(. != "") | @json',
  ]);
  return output
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function commentFirstLines(repo, number) {
  return runGh([
    'api',
    '--paginate',
    `repos/${repo}/issues/${number}/comments`,
    '--jq',
    '.[] | select(.user.login == "github-actions[bot]") | .body | split("\n")[0]',
  ]).split('\n').map((line) => line.trim()).filter(Boolean);
}

function defaultBranch(repo) {
  return runGh(['api', `repos/${repo}`, '--jq', '.default_branch']).trim();
}

function runMetadata(repo, runId) {
  return JSON.parse(runGh(['api', `repos/${repo}/actions/runs/${runId}`]));
}

function runLogs(repo, runId) {
  return execFileSync('gh', ['run', 'view', runId, '--repo', repo, '--log'], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

async function main() {
  const [repo, number, headSha] = process.argv.slice(2);
  if (!repo || !/^[0-9]+$/.test(number ?? '') || !/^[0-9a-f]{40}$/.test(headSha ?? '')) {
    throw new Error('使い方: node .claude/scripts/verify-claude-review-exemption.mjs <owner/repo> <PR番号> <完全なhead SHA>');
  }
  if (fetchCurrentHeadSha(repo, number) !== headSha) {
    console.error('指定したshaは対象PRの現在headではない');
    process.exitCode = 1;
    return;
  }
  const paths = fetchPaths(repo, number);
  const result = classifyExemption(paths);
  if (!result.eligible) {
    console.error(`免除対象ではない: ${result.kind}`);
    process.exitCode = 1;
    return;
  }
  const digest = pathsDigest(paths);
  const branch = defaultBranch(repo);
  const candidates = commentFirstLines(repo, number)
    .map((line) => parseGuardRunId(line, headSha, digest))
    .filter(Boolean);
  for (const { runId, baseSha } of candidates) {
    if (!validRunMetadata(repo, runId, branch, baseSha)) continue;
    let logs;
    try {
      logs = runLogs(repo, runId);
    } catch {
      continue;
    }
    if (logs.includes(exemptionReceiptLine(headSha, number, digest, baseSha, runId))) {
      console.log(`Claudeレビュー免除を確認: run ${runId}`);
      return;
    }
  }
  console.error('guardのrun metadataとrunログの証明が一致しない');
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    console.error('Claudeレビュー免除証明の確認に失敗した');
    process.exitCode = 1;
  });
}
