import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { EXEMPTION_MARKER, WORKFLOW_PATH, exemptionReceiptLine, pathsDigest } from '../scripts/check-claude-review-exemption.mjs';

const HEAD = 'abcdef0123456789abcdef0123456789abcdef01';
const scriptPath = join(dirname(fileURLToPath(import.meta.url)), '../scripts/check-claude-review-exemption.mjs');

function fakeGh() {
  return `#!/usr/bin/env bash
set -euo pipefail
if [[ "\${FAKE_GH_FAIL:-}" == "1" ]]; then
  echo 'fatal token-secret' >&2
  exit 1
fi
if [[ "\${1:-}" == "api" ]]; then
  args="$*"
  if [[ "$args" == *"/pulls/"*"/files"* ]]; then
    printf '%s\\n' "\${FAKE_FILES_JSONL:-}"
  elif [[ "$args" == *"/pulls/"* ]]; then
    printf '%s\\n' "\${FAKE_HEAD_SHA:-abcdef0123456789abcdef0123456789abcdef01}"
  elif [[ "$args" == *"/issues/"*"/comments"* ]]; then
    printf '%s\\n' "\${FAKE_ACTION_LINES:-}"
  fi
elif [[ "\${1:-}" == "pr" && "\${2:-}" == "comment" ]]; then
  body_file=""
  while (($#)); do
    if [[ "$1" == "--body-file" ]]; then
      body_file="$2"
      shift 2
    else
      shift
    fi
  done
  cat "$body_file" > "$GH_BODY_FILE"
fi
`;
}

function runGuard({ files, actionLines = '', failGh = false, useEvent = false, currentHead = HEAD }) {
  const dir = mkdtempSync(join(tmpdir(), 'exemption-guard-'));
  try {
    const bin = join(dir, 'gh');
    writeFileSync(bin, fakeGh());
    chmodSync(bin, 0o755);
    const bodyFile = join(dir, 'body.md');
    const env = {
      ...process.env,
      PATH: `${dir}:${process.env.PATH}`,
      GH_BODY_FILE: bodyFile,
      FAKE_FILES_JSONL: files.map((path) => JSON.stringify(path)).join('\n'),
      FAKE_ACTION_LINES: actionLines,
      FAKE_HEAD_SHA: currentHead,
      GITHUB_RUN_ID: '12345',
      FAKE_GH_FAIL: failGh ? '1' : '',
      GH_TOKEN: 'test-token',
      REPO: 'oze-xxbumpxx/yoin',
      ...(useEvent ? {} : { PR_NUMBER: '1', HEAD_SHA: HEAD }),
    };
    if (useEvent) {
      const eventPath = join(dir, 'event.json');
      writeFileSync(eventPath, JSON.stringify({
        workflow_run: {
          event: 'pull_request',
          path: WORKFLOW_PATH,
          pull_requests: [{ number: 1, head: { sha: HEAD } }],
        },
      }));
      env.GITHUB_EVENT_PATH = eventPath;
    }
    const result = spawnSync(process.execPath, [scriptPath], { cwd: dir, env, encoding: 'utf8' });
    return {
      ...result,
      body: existsSync(bodyFile) ? readFileSync(bodyFile, 'utf8') : '',
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('guardはworkflowと検査まわりだけのPRにeligibleの機械印を残す', () => {
  const files = [WORKFLOW_PATH, 'docs/agents/review.md'];
  const result = runGuard({ files });
  assert.equal(result.status, 0, result.stderr);
  const digest = pathsDigest(files);
  assert.equal(
    result.body.split('\n')[0],
    `<!-- ${EXEMPTION_MARKER} sha=${HEAD} result=eligible source=workflow_run files_sha256=${digest} run=12345 -->`,
  );
  assert.match(result.stdout, new RegExp(exemptionReceiptLine(HEAD, '1', digest, '12345')));
});

test('guardはアプリのコード混在をblockedにしてチェックを落とす', () => {
  const files = [WORKFLOW_PATH, 'src/app.ts'];
  const result = runGuard({ files });
  assert.equal(result.status, 1, result.stderr);
  const digest = pathsDigest(files);
  assert.equal(
    result.body.split('\n')[0],
    `<!-- ${EXEMPTION_MARKER} sha=${HEAD} result=blocked source=workflow_run files_sha256=${digest} run=12345 -->`,
  );
  assert.match(result.body, /対象外: "src\/app\.ts"/);
});


test('guardはworkflow_runのpayloadから対象PRを解決する', () => {
  const files = [WORKFLOW_PATH, 'docs/agents/review.md'];
  const result = runGuard({ files, useEvent: true });
  assert.equal(result.status, 0, result.stderr);
  const digest = pathsDigest(files);
  assert.equal(
    result.body.split('\n')[0],
    `<!-- ${EXEMPTION_MARKER} sha=${HEAD} result=eligible source=workflow_run files_sha256=${digest} run=12345 -->`,
  );
});


test('guardはpayloadのheadと現在headが違うとき失敗する', () => {
  const result = runGuard({ files: [WORKFLOW_PATH], currentHead: '999990123456789abcdef0123456789abcdef01' });
  assert.equal(result.status, 1);
  assert.equal(result.body, '');
});

test('guardは失敗の詳細をログへ出さない', () => {
  const result = runGuard({ files: [WORKFLOW_PATH], failGh: true });
  assert.equal(result.status, 1);
  assert.equal(result.stderr.includes('token-secret'), false);
  assert.match(result.stderr, /Claudeレビュー免除の確認に失敗した/);
});

test('guardは対象workflowを変えないPRにコメントを出さない', () => {
  const result = runGuard({ files: ['src/app.ts'] });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.body, '');
});

test('guardは同じshaとdigestの印を重複して出さない', () => {
  const files = [WORKFLOW_PATH, 'docs/agents/review.md'];
  const digest = pathsDigest(files);
  const existing = `<!-- ${EXEMPTION_MARKER} sha=${HEAD} result=eligible source=workflow_run files_sha256=${digest} run=12345 -->`;
  const result = runGuard({ files, actionLines: existing });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.body, '');
});
