import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { STATUS_CONTEXT } from "../scripts/check-app-harness-separation.mjs";

const HEAD = "abcdef0123456789abcdef0123456789abcdef01";
const scriptPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "../scripts/check-app-harness-separation.mjs",
);

function fakeGh() {
  return `#!/usr/bin/env bash
set -euo pipefail
if [[ "\${1:-}" == "api" ]]; then
  args="$*"
  if [[ "$args" == *"/statuses/"* ]]; then
    printf '%s\\n' "$args" >> "\${GH_STATUS_FILE}"
  elif [[ "$args" == *"/pulls/"*"/files"* ]]; then
    printf '%s\\n' "\${FAKE_FILES_JSONL:-}"
  elif [[ "$args" == *"/pulls/"* ]]; then
    printf '%s\\n' "\${FAKE_HEAD_SHA:-abcdef0123456789abcdef0123456789abcdef01}"
  fi
fi
`;
}

function runCheck({ files, currentHead = HEAD }) {
  const dir = mkdtempSync(join(tmpdir(), "app-harness-separation-"));
  try {
    const bin = join(dir, "gh");
    const statusFile = join(dir, "status.txt");
    writeFileSync(bin, fakeGh());
    chmodSync(bin, 0o755);
    writeFileSync(statusFile, "");
    const result = spawnSync(process.execPath, [scriptPath], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH}`,
        REPO: "oze-xxbumpxx/yoin",
        PR_NUMBER: "374",
        HEAD_SHA: HEAD,
        FAKE_HEAD_SHA: currentHead,
        FAKE_FILES_JSONL: files.map((path) => JSON.stringify(path)).join("\n"),
        GH_STATUS_FILE: statusFile,
        GITHUB_STEP_SUMMARY: "",
      },
    });
    return { result, status: readFileSync(statusFile, "utf8") };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("CLIは混在で失敗し、検査だけのPRでは成功する", () => {
  const mixed = runCheck({
    files: ["apps/web/src/App.tsx", ".github/workflows/ci.yml"],
  });
  assert.equal(mixed.result.status, 1);
  assert.match(mixed.result.stdout, /混ざっている/);
  assert.match(mixed.status, /state=failure/);

  const harness = runCheck({
    files: [".claude/tests/check-app-harness-separation.test.mjs", "REVIEW.md"],
  });
  assert.equal(harness.result.status, 0);
  assert.match(harness.result.stdout, /検査・ハーネス・CIだけの変更/);
  assert.match(harness.status, /state=success/);

  const app = runCheck({ files: ["routes/api/me/index.ts"] });
  assert.equal(app.result.status, 0);
  assert.match(app.result.stdout, /アプリだけの変更/);
  assert.match(app.status, /state=success/);
});

test("CLIは現在headが違うと判定しない", () => {
  const mismatch = runCheck({
    files: ["apps/web/src/App.tsx"],
    currentHead: "bbbbbb0123456789abcdef0123456789abcdef01",
  });
  assert.equal(mismatch.result.status, 1);
  assert.match(mismatch.result.stderr, /現在headとpayloadのheadが一致しません/);
  assert.equal(mismatch.status, "");
});

test("statusのcontext名は固定する", () => {
  assert.equal(STATUS_CONTEXT, "アプリと検査の分離");
});
