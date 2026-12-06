import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  isExpectedHeadConflict,
  resolvePrNumber,
  summarizePullFiles,
} from "../../scripts/request-auto-merge.mjs";

test("特権のauto-merge workflowは既定ブランチのコードだけを実行する", () => {
  const workflow = readFileSync(".github/workflows/auto-merge.yml", "utf8");
  assert.equal(/^  pull_request:/m.test(workflow), false);
  assert.match(workflow, /  contents: write/);
  assert.match(
    workflow,
    /ref: \$\{\{ github\.event\.repository\.default_branch \|\| 'main' \}\}/,
  );
  assert.equal(
    workflow.includes(
      "ref: ${{ github.event_name == 'workflow_run' && github.event.workflow_run.head_sha || github.sha }}",
    ),
    false,
  );

  const source = readFileSync("scripts/request-auto-merge.mjs", "utf8");
  assert.equal(source.includes('["diff"'), false);
  assert.equal(source.includes("pulls/${number}/files"), true);
  assert.equal(source.includes("headRefOid"), true);
  assert.equal(source.includes("sha=${sha}"), true);
});

test("PRファイルAPIの差分で、renameの新旧パスと行数を作る", () => {
  const result = summarizePullFiles([
    {
      filename: "docs/guide.md",
      status: "modified",
      additions: 3,
      deletions: 2,
    },
    {
      filename: "tests/new.test.ts",
      status: "renamed",
      previous_filename: "tests/old.test.ts",
      additions: 1,
      deletions: 1,
    },
    {
      filename: "pnpm-lock.yaml",
      status: "modified",
      additions: 100,
      deletions: 100,
    },
    {
      filename: "db/migrations/meta/0001_snapshot.json",
      status: "modified",
      additions: 50,
      deletions: 0,
    },
  ]);

  assert.deepEqual(result.paths, [
    "docs/guide.md",
    "tests/new.test.ts",
    "tests/old.test.ts",
    "pnpm-lock.yaml",
    "db/migrations/meta/0001_snapshot.json",
  ]);
  assert.equal(result.lines, 7);
});

test("sha不一致の409だけをhead変更とみなす", () => {
  assert.equal(
    isExpectedHeadConflict({
      stderr:
        "gh: Head branch was modified. Review and try the merge again. (HTTP 409)",
      message: "Command failed",
    }),
    true,
  );
  assert.equal(
    isExpectedHeadConflict({
      stderr: "gh: Pull Request is not mergeable (HTTP 405)",
      message: "Command failed",
    }),
    false,
  );
});

test("PR番号はcommitに1件だけあるときだけ使う", () => {
  assert.equal(resolvePrNumber("123", [{ number: 123 }]), "123");
  assert.equal(resolvePrNumber("", [{ number: 123 }]), "123");
  assert.equal(resolvePrNumber("123", [{ number: 123 }, { number: 124 }]), "");
  assert.equal(resolvePrNumber("123", [{ number: 124 }]), "");
  assert.equal(resolvePrNumber("123", []), "");
});
