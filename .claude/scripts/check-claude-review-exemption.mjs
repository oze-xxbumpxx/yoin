#!/usr/bin/env node
// Claudeレビュー完了印の免除が、workflowと検査まわりだけのPRに限られるかを確かめる。
// workflow_run でベースブランチの版を実行し、PR側のworkflowやスクリプトを信用しない。

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const WORKFLOW_PATH = '.github/workflows/claude-code-review.yml';
export const GUARD_WORKFLOW_PATH = '.github/workflows/claude-review-exemption.yml';
export const EXEMPTION_MARKER = 'claude-review-exemption';
export const FILE_LIST_LIMIT = 3000;
export const RECEIPT_PREFIX = 'claude-review-exemption-receipt';

const EXEMPT_FILES = new Set([
  'AGENTS.md',
  'CLAUDE.md',
  'REVIEW.md',
  '.github/AGENTS.md',
  WORKFLOW_PATH,
  GUARD_WORKFLOW_PATH,
]);
const EXEMPT_PREFIXES = ['.claude/', '.agents/', 'docs/'];

export function isExemptionPath(path) {
  return EXEMPT_FILES.has(path) || EXEMPT_PREFIXES.some((prefix) => path.startsWith(prefix));
}

function sortedUnique(paths) {
  return [...new Set(paths)].sort();
}

export function pathsDigest(paths) {
  return createHash('sha256').update(JSON.stringify(sortedUnique(paths))).digest('hex');
}

export function classifyExemption(paths) {
  const files = sortedUnique(paths);
  const workflowChanged = files.some((path) => path === WORKFLOW_PATH || path === GUARD_WORKFLOW_PATH);
  const outside = files.filter((path) => !isExemptionPath(path));
  if (files.length >= FILE_LIST_LIMIT) {
    return { kind: 'file-list-truncated', eligible: false, workflowChanged, outside, files };
  }
  if (!workflowChanged) {
    return { kind: 'not-workflow', eligible: false, workflowChanged, outside, files };
  }
  if (outside.length > 0) {
    return { kind: 'mixed-scope', eligible: false, workflowChanged, outside, files };
  }
  return { kind: 'workflow-harness-only', eligible: true, workflowChanged, outside, files };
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

function existingFirstLines(repo, number) {
  const output = runGh([
    'api',
    '--paginate',
    `repos/${repo}/issues/${number}/comments`,
    '--jq',
    '.[] | select(.user.login == "github-actions[bot]") | .body | split("\n")[0]',
  ]);
  return output.split('\n').map((line) => line.trim()).filter(Boolean);
}

function displayPaths(paths) {
  const shown = paths.slice(0, 3).map((path) => JSON.stringify(path));
  if (paths.length <= 3) return shown.join('、');
  return `${shown.join('、')}、ほか${paths.length - 3}件`;
}

function summaryLine(result) {
  if (result.kind === 'not-workflow') return 'Claudeレビュー免除の対象ではない';
  if (result.kind === 'workflow-harness-only') return 'Claudeレビュー免除の対象';
  if (result.kind === 'file-list-truncated') return 'Claudeレビュー免除は使えない: ファイル一覧が上限に達した';
  return `Claudeレビュー免除は使えない: ${displayPaths(result.outside)}`;
}

export function exemptionReceiptLine(headSha, prNumber, digest, baseSha, runId) {
  return `${RECEIPT_PREFIX} sha=${headSha} pr=${prNumber} files_sha256=${digest} base_sha=${baseSha} run=${runId} result=eligible`;
}

function commentBody(result, headSha, digest, baseSha, runId, source) {
  const markerKind = result.eligible ? 'eligible' : 'blocked';
  const firstLine = `<!-- ${EXEMPTION_MARKER} sha=${headSha} result=${markerKind} source=${source} files_sha256=${digest} base_sha=${baseSha} run=${runId} -->`;
  const short = headSha.slice(0, 7);
  if (result.eligible) {
    return {
      firstLine,
      body: `${firstLine}\n⏭️ Claudeレビュー完了印の免除対象（sha: ${short}）。変更はworkflowと検査・ハーネス文書だけです。このコメントは手がかりで、マージ判断ではコメントだけを根拠にしません。現在の差分を再計算し、このguardのworkflow_run実行が現在headで成功していること、人レビュー、PRの「マージに必要な証拠」の実行の記録を確かめます。敵対確認が無いことは、マージを止めません。\n`,
    };
  }
  const detail = result.kind === 'file-list-truncated'
    ? `ファイル一覧がGitHub APIの上限${FILE_LIST_LIMIT}件に達したため、全件を確認できません。`
    : `workflowの変更にアプリのコードや許可外のファイルが混ざっています。検査の変更とアプリの変更は別のPRに分けます。対象外: ${displayPaths(result.outside)}`;
  return {
    firstLine,
    body: `${firstLine}\n❌ Claudeレビュー完了印の免除は使えない（sha: ${short}）。${detail}\n`,
  };
}


export function workflowRunTarget(event) {
  const run = event?.workflow_run;
  if (run?.event !== 'pull_request' || run?.path !== WORKFLOW_PATH) return null;
  const pullRequests = run?.pull_requests ?? [];
  if (pullRequests.length !== 1) return null;
  const number = String(pullRequests[0]?.number ?? '');
  const headSha = pullRequests[0]?.head?.sha ?? '';
  if (!/^[0-9]+$/.test(number) || !/^[0-9a-f]{40}$/.test(headSha)) return null;
  return { number, headSha };
}

export function workflowRunProblem(event) {
  const run = event?.workflow_run;
  if (run?.event !== 'pull_request' || run?.path !== WORKFLOW_PATH) {
    return 'workflow_run payloadがpull_requestのClaude Reviewではありません';
  }
  const pullRequests = run?.pull_requests ?? [];
  if (pullRequests.length === 0) {
    return 'workflow_run payloadにPRがありません。forkでは空になることがあるため、workflow_dispatchで現在headを指定してください';
  }
  if (pullRequests.length !== 1) return 'workflow_run payloadに複数のPRがあります';
  const number = String(pullRequests[0]?.number ?? '');
  const headSha = pullRequests[0]?.head?.sha ?? '';
  if (!/^[0-9]+$/.test(number) || !/^[0-9a-f]{40}$/.test(headSha)) {
    return 'workflow_run payloadのPR番号またはhead SHAが不正です';
  }
  return null;
}

function publicError(message) {
  return Object.assign(new Error(message), { publicMessage: message });
}

function targetFromEnvironment() {
  const number = process.env.PR_NUMBER ?? '';
  const headSha = process.env.HEAD_SHA ?? '';
  if (/^[0-9]+$/.test(number) && /^[0-9a-f]{40}$/.test(headSha)) return { target: { number, headSha }, problem: null };
  const eventPath = process.env.GITHUB_EVENT_PATH ?? '';
  if (eventPath === '') return { target: null, problem: null };
  const event = JSON.parse(readFileSync(eventPath, 'utf8'));
  return { target: workflowRunTarget(event), problem: workflowRunProblem(event) };
}

async function main() {
  const repo = process.env.REPO ?? '';
  const { target, problem } = targetFromEnvironment();
  if (repo === '' || target === null) {
    throw publicError(problem ?? 'REPOと、pull_requestのClaude Reviewに対応するPR1件が必要です');
  }
  const { number, headSha } = target;
  const currentHeadSha = fetchCurrentHeadSha(repo, number);
  if (currentHeadSha !== headSha) {
    throw publicError('対象PRの現在headとpayloadのheadが一致しません');
  }
  const runId = process.env.GITHUB_RUN_ID ?? '';
  const baseSha = process.env.BASE_SHA ?? '';
  if (!/^[0-9]+$/.test(runId) || !/^[0-9a-f]{40}$/.test(baseSha)) {
    throw new Error('GITHUB_RUN_IDと40桁のBASE_SHAが必要です');
  }
  const source = process.env.GITHUB_EVENT_NAME === 'workflow_dispatch' ? 'workflow_dispatch' : 'workflow_run';
  const paths = fetchPaths(repo, number);
  const result = classifyExemption(paths);
  const line = summaryLine(result);
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- ${line}\n`);
  }
  if (result.kind === 'not-workflow') return;

  const digest = pathsDigest(paths);
  const comment = commentBody(result, headSha, digest, baseSha, runId, source);
  if (!existingFirstLines(repo, number).includes(comment.firstLine)) {
    const dir = mkdtempSync(join(tmpdir(), 'claude-review-exemption-'));
    try {
      const path = join(dir, 'comment.md');
      writeFileSync(path, JSON.stringify({ body: comment.body }));
      execFileSync('gh', ['api', `repos/${repo}/issues/${number}/comments`, '--input', path], {
        stdio: ['ignore', 'inherit', 'ignore'],
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  if (!result.eligible) {
    process.exitCode = 1;
    return;
  }
  console.log(exemptionReceiptLine(headSha, number, digest, baseSha, runId));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error?.publicMessage ?? 'Claudeレビュー免除の確認に失敗した');
    process.exitCode = 1;
  });
}
