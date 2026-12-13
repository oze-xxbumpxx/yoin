import assert from "node:assert/strict";
import { test } from "node:test";
import {
  changedLines,
  isExcludedPath,
  isUncountedBySizeLimit,
  judgeDiffSize,
  LINE_LIMIT,
  parseUnifiedDiff,
  sizeLimitMessage,
} from "../../scripts/check-diff-size.mjs";
import { failureJson } from "../../scripts/format-failure.mjs";

test("新しく書いた行が400行なら通り、401行なら落ちる", () => {
  const under = judgeDiffSize({ numstat: "400\t0\tsrc/a.ts\n", labels: "" });
  const over = judgeDiffSize({ numstat: "401\t0\tsrc/a.ts\n", labels: "" });
  assert.equal(under.ok, true);
  assert.equal(under.lines, 400);
  assert.equal(under.excluded, 0);
  assert.equal(over.ok, false);
  assert.equal(over.lines, 401);
  assert.equal(over.excluded, 0);
  assert.equal(over.excepted, false);
  assert.equal(LINE_LIMIT, 400);
  assert.equal(
    sizeLimitMessage(under),
    "差分は400行（新しく書いた行だけ数える）。数えない行は、移した行0行、消した行0行、試験や文書など0行",
  );
  assert.equal(
    sizeLimitMessage(over),
    "差分は401行で、上限400行を超えている（新しく書いた行だけ数える）。数えない行は、移した行0行、消した行0行、試験や文書など0行",
  );
});

test("コードが401行なら、試験や文書を足しても落ちる", () => {
  const result = judgeDiffSize({
    numstat: "401\t0\tsrc/a.ts\n900\t0\tdocs/a.md\n",
    labels: "",
  });
  assert.equal(result.ok, false);
  assert.equal(result.lines, 401);
  assert.equal(result.excluded, 900);
});

test("lockfileとmigrationのmetaは数に入れない", () => {
  const numstat = [
    "1000\t1000\tpnpm-lock.yaml",
    "1000\t0\tyarn.lock",
    "50\t50\tdb/migrations/meta/snapshot.json",
    "10\t0\tsrc/a.ts",
  ].join("\n");
  assert.equal(isExcludedPath("pnpm-lock.yaml"), true);
  assert.equal(isExcludedPath("db/migrations/meta/snapshot.json"), true);
  const judged = judgeDiffSize({ numstat, labels: "" });
  assert.equal(judged.lines, 10);
  assert.equal(judged.excluded, 3100);
  assert.equal(judged.ok, true);
});

test("試験と文書とLICENSEだけで400行を超えても通る", () => {
  const numstat = [
    "201\t0\t.claude/hooks/japanese-guard.LICENSE",
    "2\t0\t.claude/hooks/japanese-guard.NOTICE",
    "176\t0\t.claude/tests/test_japanese_guard.py",
    "1\t0\t.claude/AGENTS.md",
    "2\t0\tdocs/claude-code/agent-responsibilities.md",
    "500\t0\ttests/a.test.ts",
    "500\t0\tapps/web/tests/app/b.spec.tsx",
    "258\t0\t.claude/hooks/japanese-guard.py",
    "17\t0\t.claude/settings.json",
  ].join("\n");
  const result = judgeDiffSize({ numstat, labels: "" });
  assert.equal(result.lines, 275);
  assert.equal(result.excluded, 1382);
  assert.equal(result.ok, true);
  assert.equal(
    sizeLimitMessage(result),
    "差分は275行（新しく書いた行だけ数える）。数えない行は、移した行0行、消した行0行、試験や文書など1382行",
  );
});

test("生成物とfixtureとsnapshotも行数に入れない", () => {
  const numstat = [
    "40\t0\tapps/web/src/generated/client.ts",
    "15\t0\tsrc/client.generated.ts",
    "30\t0\tfixtures/sample.json",
    "20\t0\tsrc/__snapshots__/a.snap",
    "10\t0\tsrc/a.ts",
  ].join("\n");
  const result = judgeDiffSize({ numstat, labels: "" });
  assert.equal(result.lines, 10);
  assert.equal(result.excluded, 105);
  assert.equal(result.ok, true);
});

test("数えないパスと、数えるパス", () => {
  const skip = [
    "tests/a.ts",
    "apps/web/tests/app/a.test.tsx",
    ".claude/tests/test_japanese_guard.py",
    "src/__tests__/a.ts",
    "src/a.test.ts",
    "src/a.spec.tsx",
    "docs/verification/pipeline.md",
    "docs/images/tech-stack.svg",
    "README.md",
    ".claude/AGENTS.md",
    "LICENSE",
    "LICENSE-APACHE",
    "LICENSE.md",
    "NOTICE",
    "NOTICE.txt",
    "COPYING",
    ".claude/hooks/japanese-guard.LICENSE",
    ".claude/hooks/japanese-guard.NOTICE",
    "pnpm-lock.yaml",
    "yarn.lock",
    "db/migrations/meta/snapshot.json",
    "apps/web/src/generated/client.ts",
    "src/client.generated.ts",
    "src/client.gen.ts",
    "fixtures/sample.json",
    "tests/fixtures/c04/main/0001_main_fixture.sql",
    "src/__snapshots__/a.snap",
    "src/a.snap",
  ];
  const count = [
    "src/a.ts",
    "src/license.ts",
    "src/contest.ts",
    "src/spec.ts",
    "src/generated.ts",
    "src/snapshots.ts",
    "src/fixtures.ts",
    ".claude/hooks/japanese-guard.py",
    ".claude/settings.json",
    "scripts/check-diff-size.mjs",
    "db/migrations/0001.sql",
    ".github/workflows/ci.yml",
    "package.json",
  ];
  for (const path of skip) {
    assert.equal(isUncountedBySizeLimit(path), true, path);
  }
  for (const path of count) {
    assert.equal(isUncountedBySizeLimit(path), false, path);
  }
});

test("自動マージが使うisExcludedPathは、試験と文書を外さないまま", () => {
  const numstat = "300\t0\ttests/a.test.ts\n200\t0\tREADME.md\n10\t0\tsrc/a.ts\n";
  assert.equal(isExcludedPath("tests/a.test.ts"), false);
  assert.equal(isExcludedPath("README.md"), false);
  assert.equal(judgeDiffSize({ numstat, labels: "" }).lines, 10);
});

test("ログの文は、数えた行と数えない行の両方を書く", () => {
  const over = judgeDiffSize({ numstat: "401\t0\tsrc/a.ts\n", labels: "" });
  const pass = judgeDiffSize({
    numstat: "10\t0\tsrc/a.ts\n500\t0\tLICENSE\n",
    labels: "",
  });
  const failed = failureJson(
    `Quality\tCheck the pull request diff size\t${sizeLimitMessage(over)}`,
  );
  const passed = failureJson(
    `Quality\tCheck the pull request diff size\t${sizeLimitMessage(pass)}`,
  );
  assert.equal(failed.check, "diff-size");
  assert.match(failed.message, /401行/);
  assert.match(failed.message, /消した行0行/);
  assert.notEqual(passed.check, "diff-size");
});

test("ラベルsize-exceptionがあると、上限を超えても通る", () => {
  const result = judgeDiffSize({
    numstat: "500\t0\tsrc/a.ts\n200\t0\tLICENSE\n",
    labels: "docs, size-exception",
  });
  assert.equal(result.ok, true);
  assert.equal(result.excepted, true);
  assert.equal(result.lines, 500);
  assert.equal(result.excluded, 200);
  assert.equal(
    sizeLimitMessage(result),
    "size-exception: 500行。数えない行は、移した行0行、消した行0行、試験や文書など200行",
  );
});

function fileDiff(path, { added = [], deleted = [], created = false, removed = false }) {
  const from = created ? "/dev/null" : `a/${path}`;
  const to = removed ? "/dev/null" : `b/${path}`;
  return [
    `diff --git a/${path} b/${path}`,
    `--- ${from}`,
    `+++ ${to}`,
    `@@ -1,${deleted.length} +1,${added.length} @@`,
    ...deleted.map((line) => `-${line}`),
    ...added.map((line) => `+${line}`),
  ].join("\n");
}

const body = (count, prefix) =>
  Array.from({ length: count }, (_, index) => `const ${prefix}${index} = ${index};`);

test("消した行は数えない", () => {
  const result = judgeDiffSize({ numstat: "10\t900\tsrc/a.ts\n", labels: "" });
  assert.equal(result.lines, 10);
  assert.equal(result.deleted, 900);
  assert.equal(result.ok, true);
});

test("別のファイルへ移した行は数えず、新しく書いた行だけ数える", () => {
  const moved = body(500, "moved");
  const diff = [
    fileDiff("src/concerts.ts", { deleted: moved, removed: true }),
    fileDiff("src/drafts.ts", { added: [...moved.slice(0, 300), ...body(10, "fresh")], created: true }),
    fileDiff("src/shared.ts", { added: moved.slice(300), created: true }),
  ].join("\n");
  const result = judgeDiffSize({ diff, labels: "" });
  assert.equal(result.lines, 10);
  assert.equal(result.moved, 500);
  assert.equal(result.deleted, 500);
  assert.equal(result.ok, true);
});

test("移した行は、消した行の数までしか数えない", () => {
  const line = "return { ok: false };";
  const diff = [
    fileDiff("src/a.ts", { deleted: [line] }),
    fileDiff("src/b.ts", { added: Array.from({ length: 401 }, () => line) }),
  ].join("\n");
  const result = judgeDiffSize({ diff, labels: "" });
  assert.equal(result.moved, 1);
  assert.equal(result.lines, 400);
  assert.equal(result.ok, true);
});

test("4文字未満の行は、同じ中身が消されていても移した行にしない", () => {
  const short = Array.from({ length: 401 }, () => "  }");
  const diff = [
    fileDiff("src/a.ts", { deleted: short }),
    fileDiff("src/b.ts", { added: short }),
  ].join("\n");
  const result = judgeDiffSize({ diff, labels: "" });
  assert.equal(result.moved, 0);
  assert.equal(result.lines, 401);
  assert.equal(result.ok, false);
});

test("試験のファイルへ移した行は、移した行にも新しい行にも数えない", () => {
  const moved = body(450, "helper");
  const diff = [
    fileDiff("src/a.ts", { deleted: moved }),
    fileDiff("tests/a.test.ts", { added: moved }),
  ].join("\n");
  const result = judgeDiffSize({ diff, labels: "" });
  assert.equal(result.lines, 0);
  assert.equal(result.moved, 0);
  assert.equal(result.excluded, 450);
});

test("diffの読み取りは、足したファイル、消したファイル、中身が---で始まる行を見分ける", () => {
  const diff = [
    fileDiff("src/new.ts", { added: ["++x;"], created: true }),
    fileDiff("src/old.ts", { deleted: ["-- comment", "--- rule"], removed: true }),
    "diff --git a/src/b.png b/src/b.png",
    "Binary files a/src/b.png and b/src/b.png differ",
    "diff --git a/src/c.ts b/src/d.ts",
    "similarity index 100%",
    "rename from src/c.ts",
    "rename to src/d.ts",
    "\\ No newline at end of file",
  ].join("\n");
  const files = parseUnifiedDiff(diff);
  assert.deepEqual(
    files.map((file) => [file.path, file.added, file.deleted]),
    [
      ["src/new.ts", 1, 0],
      ["src/old.ts", 0, 2],
    ],
  );
  assert.deepEqual(files[0].addedText, ["++x;"]);
  assert.deepEqual(files[1].deletedText, ["-- comment", "--- rule"]);
});

test("名前に空白があるファイルは、gitが付ける行末のタブを外して読む", () => {
  const diff = [
    "diff --git a/notes/meeting notes.md b/notes/meeting notes.md",
    "--- /dev/null\t",
    "+++ b/notes/meeting notes.md\t",
    "@@ -0,0 +1,401 @@",
    ...Array.from({ length: 401 }, (_, index) => `+line ${index}`),
  ].join("\n");
  assert.equal(parseUnifiedDiff(diff)[0].path, "notes/meeting notes.md");
  const result = judgeDiffSize({ diff, labels: "" });
  assert.equal(result.lines, 0);
  assert.equal(result.excluded, 401);
});

test("修復の2倍が使う合計は、移した行も消した行も数え、ロックファイルだけ外す", () => {
  const numstat = "10\t900\tsrc/a.ts\n300\t0\ttests/a.test.ts\n50\t50\tpnpm-lock.yaml\n";
  assert.equal(changedLines({ numstat }), 1210);
});
