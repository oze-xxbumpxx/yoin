import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  escapePullNumbersFromIssues,
  escapeReport,
  falsePositivePrs,
  falsePositiveRate,
  isFixOrRevertTitle,
  monthStart,
  monthWindow,
  parseEscapePullNumber,
  parseGoldMisses,
  pullsSince,
  qualityFailedCount,
  reportBody,
  wideningReady,
} from "../../scripts/count-verification.mjs";

const DAY = 24 * 60 * 60 * 1000;
const start = Date.parse("2026-01-01T00:00:00.000Z");

function testTempDir(prefix) {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const base = join(root, "node_modules", ".cache");
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, prefix));
}

test("14日以内の同じファイルだけを見逃しにする", () => {
  assert.equal(isFixOrRevertTitle("fix(web): 落ちる"), true);
  assert.equal(isFixOrRevertTitle("fixture: 落ちる"), false);
  const base = {
    number: 1,
    mergedAt: new Date(start + 29 * DAY).toISOString(),
    title: "feat: 足す",
    files: ["src/a.ts"],
    labels: [],
  };
  const fix = {
    number: 2,
    mergedAt: new Date(start + 40 * DAY).toISOString(),
    title: "fix: 直す",
    files: ["src/a.ts"],
    labels: [],
  };
  const early = escapeReport([base, fix], start + 40 * DAY, [base]);
  assert.deepEqual(early.escapes, [1]);
  const cleared = escapeReport(
    [{ ...fix, labels: ["not-escape"] }, base],
    start + 50 * DAY,
    [base],
  );
  assert.deepEqual(cleared.escapes, []);
});

test("見逃し0件は、測る月の14日後まで決めない", () => {
  const month = monthWindow(start, start);
  assert.equal(month.canJudgeEscapes, false);
  assert.equal(monthWindow(start, start + 44 * DAY).canJudgeEscapes, true);
  const early = wideningReady({
    canJudgeEscapes: false,
    escapes: [],
    waiting: [1],
    rate: 0,
    failedCount: 5,
    goldMisses: 0,
  });
  assert.equal(early.ok, false);
});

test("同じコミットの再実行だけを誤検知にし、size-exceptionは外す", () => {
  const rerun = {
    number: 3,
    labels: [],
    shas: [
      {
        runs: [
          { conclusion: "failure", at: "2026-01-02T00:00:00Z" },
          { conclusion: "success", at: "2026-01-02T01:00:00Z" },
        ],
      },
    ],
  };
  const sized = { ...rerun, number: 4, labels: ["size-exception"] };
  const labeled = { number: 5, labels: ["false-positive"], shas: [] };
  assert.deepEqual(falsePositivePrs([rerun, sized, labeled]), [3, 5]);
  assert.equal(qualityFailedCount([rerun, sized]), 2);
  const timedOut = {
    number: 6,
    labels: [],
    shas: [{ runs: [{ conclusion: "timed_out", at: "2026-01-02T00:00:00Z" }] }],
  };
  assert.equal(qualityFailedCount([timedOut]), 1);
  const cancelled = {
    number: 7,
    labels: [],
    shas: [{ runs: [{ conclusion: "cancelled", at: "2026-01-02T00:00:00Z" }] }],
  };
  assert.equal(qualityFailedCount([cancelled]), 0);
  assert.deepEqual(
    falsePositivePrs([
      {
        ...cancelled,
        shas: [
          {
            runs: [
              { conclusion: "cancelled", at: "2026-01-02T00:00:00Z" },
              { conclusion: "success", at: "2026-01-02T01:00:00Z" },
            ],
          },
        ],
      },
    ]),
    [],
  );
  assert.deepEqual(
    falsePositivePrs([
      {
        ...timedOut,
        shas: [
          {
            runs: [
              { conclusion: "timed_out", at: "2026-01-02T00:00:00Z" },
              { conclusion: "success", at: "2026-01-02T01:00:00Z" },
            ],
          },
        ],
      },
    ]),
    [6],
  );
  assert.equal(falsePositiveRate(1, 5), 0.2);
  assert.equal(falsePositiveRate(0, 0), null);
});

test("計測開始はmainに入った日のうち後の日にする", () => {
  const dir = testTempDir("count-verification-git-");
  const write = (path, text) => {
    const full = join(dir, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
  };
  const git = (args, at) =>
    execFileSync("git", args, {
      cwd: dir,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "test",
        GIT_COMMITTER_EMAIL: "test@example.com",
        GIT_AUTHOR_DATE: at,
        GIT_COMMITTER_DATE: at,
      },
      stdio: "pipe",
    });
  try {
    git(["init", "-q", "-b", "main"]);
    write("docs/verification/pipeline.md", "pipeline\n");
    git(["add", "."]);
    git(["commit", "-q", "-m", "pipeline"], "2026-01-01T00:00:00Z");
    git(["checkout", "-q", "-b", "topic"]);
    write(".github/workflows/verification-report.yml", "workflow\n");
    git(["add", "."]);
    git(["commit", "-q", "-m", "report"], "2026-01-02T00:00:00Z");
    git(["checkout", "-q", "main"]);
    write("other.txt", "other\n");
    git(["add", "."]);
    git(["commit", "-q", "-m", "other"], "2026-01-03T00:00:00Z");
    git(
      ["merge", "-q", "--no-ff", "topic", "-m", "merge report"],
      "2026-01-04T00:00:00Z",
    );
    write("later.txt", "later\n");
    git(["add", "."]);
    git(["commit", "-q", "-m", "later"], "2026-01-05T00:00:00Z");
    assert.equal(
      new Date(monthStart(dir, "main")).getTime(),
      Date.parse("2026-01-04T00:00:00Z"),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("pullsSinceは同じbranchの別PRへQuality履歴を混ぜない", () => {
  const dir = testTempDir("count-verification-gh-");
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const fakeGh = `#!/usr/bin/env node
const endpoint = process.argv[3] ?? "";
const out = (value) => console.log(JSON.stringify(value));
if (process.argv[2] !== "api") process.exit(2);
if (endpoint.includes("check-runs") || endpoint.includes("/commits")) process.exit(3);
if (endpoint === "graphql") {
  const field = (key) => process.argv.find((part) => part.startsWith(key + "="))?.slice(key.length + 1);
  const number = field("number");
  if (number === "14") process.exit(10);
  const nodes = process.env.FORCE_PUSH_MODE === "mismatch" ? [] : number === "12" ? [
    { beforeCommit: { oid: "before-a" }, afterCommit: { oid: "b" } },
    { beforeCommit: null, afterCommit: { oid: "after-null-before" } },
  ] : [];
  out({ data: { repository: { pullRequest: { timelineItems: {
    nodes,
    pageInfo: { hasNextPage: false, endCursor: null },
  } } } } });
} else if (endpoint.startsWith("repos/o/r/pulls?")) {
  out([
    { number: 12, created_at: "2026-01-10T00:00:00Z", merged_at: "2026-01-20T00:00:00Z", title: "feat".padEnd(1100 * 1024, "x"), labels: [], head: { ref: "feature/x", sha: "b" } },
    { number: 14, created_at: "2026-01-21T00:00:00Z", merged_at: "2026-01-25T00:00:00Z", title: "feat: reuse", labels: [], head: { ref: "feature/x", sha: "c" } },
    { number: 13, created_at: "2026-02-20T00:00:00Z", merged_at: "2026-03-01T00:00:00Z", title: "feat: outside", labels: [], head: { ref: "outside", sha: "z" } },
  ]);
} else if (endpoint.includes("/pulls/12/files") || endpoint.includes("/pulls/13/files") || endpoint.includes("/pulls/14/files")) {
  process.exit(4);
} else if (endpoint.includes("/issues/12/timeline")) {
  out([{ event: "head_ref_force_pushed" }]);
} else if (endpoint.includes("/issues/14/timeline")) {
  out([{ event: "committed", sha: "a" }]);
} else if (endpoint.includes("actions/workflows/ci.yml/runs")) {
  if (endpoint.includes("branch=") || !endpoint.includes("created=")) process.exit(5);
  out({ total_count: 15, workflow_runs: [
    { id: 99, head_sha: "c", conclusion: "failure", run_attempt: 1, created_at: "2026-01-20T23:00:00Z", pull_requests: [] },
    { id: 100, head_sha: "before-a", head_branch: "other-branch", conclusion: "failure", run_attempt: 1, created_at: "2026-01-18T00:00:00Z", pull_requests: [] },
    { id: 107, head_sha: "before-a", head_branch: "feature/x", conclusion: "failure", run_attempt: 1, created_at: "2026-01-18T01:00:00Z", pull_requests: [] },
    { id: 101, head_sha: "a", conclusion: "success", run_attempt: 1, run_started_at: "2026-01-19T01:00:00Z", pull_requests: [] },
    { id: 102, head_sha: "b", conclusion: "success", run_attempt: 2, created_at: "2026-01-20T00:00:00Z", pull_requests: [] },
    { id: 103, head_sha: "c", conclusion: "timed_out", run_attempt: 1, created_at: "2026-01-24T00:00:00Z", pull_requests: [] },
    { id: 104, head_sha: "c", conclusion: "cancelled", run_attempt: 1, created_at: "2026-01-24T01:00:00Z", pull_requests: [] },
    { id: 105, head_sha: "c", conclusion: "cancelled", run_attempt: 1, created_at: "2026-01-24T02:00:00Z", pull_requests: [] },
    { id: 106, head_sha: "c", conclusion: "failure", run_attempt: 1, created_at: "2026-01-24T03:00:00Z", pull_requests: [{ number: 99 }] },
    { id: 108, head_sha: "c", conclusion: "cancelled", run_attempt: 1, created_at: "2026-01-24T04:00:00Z", pull_requests: [] },
    { id: 109, head_sha: "c", conclusion: "cancelled", run_attempt: 1, created_at: "2026-01-24T05:00:00Z", pull_requests: [] },
    { id: 110, head_sha: "c", conclusion: "cancelled", run_attempt: 1, created_at: "2026-01-24T06:00:00Z", pull_requests: [] },
    { id: 111, head_sha: "c", conclusion: "cancelled", run_attempt: 1, created_at: "2026-01-24T07:00:00Z", pull_requests: [] },
    { id: 112, head_sha: "c", conclusion: "cancelled", run_attempt: 1, created_at: "2026-01-24T08:00:00Z", pull_requests: [] },
    { id: 113, head_sha: "c", conclusion: "cancelled", run_attempt: 1, created_at: "2026-01-24T09:00:00Z", pull_requests: [] },
  ] });
} else if (endpoint.includes("/actions/runs/100/jobs")) {
  process.exit(9);
} else if (endpoint.includes("/actions/runs/101/jobs")) {
  process.exit(7);
} else if (endpoint.includes("/actions/runs/102/jobs")) {
  if (!endpoint.includes("filter=all")) process.exit(6);
  out({ total_count: 2, jobs: [
    { name: "Quality", conclusion: "failure", started_at: "2026-01-19T00:00:00Z" },
    { name: "Quality", conclusion: "success", started_at: "2026-01-19T01:00:00Z" },
  ] });
} else if (endpoint.includes("/actions/runs/103/jobs")) {
  process.exit(9);
} else if (endpoint.includes("/actions/runs/104/jobs")) {
  out({ total_count: 1, jobs: [
    { name: "Quality", conclusion: "cancelled", started_at: null },
  ] });
} else if (endpoint.includes("/actions/runs/105/jobs")) {
  out({ total_count: 1, jobs: [
    { name: "Quality", conclusion: "cancelled", started_at: "2026-01-24T02:00:00Z" },
  ] });
} else if (endpoint.includes("/actions/runs/108/jobs")) {
  out({ total_count: 2, jobs: [
    { name: "e2e (1/3)", conclusion: "cancelled", started_at: "2026-01-24T04:00:00Z" },
    { name: "Quality", conclusion: "failure", started_at: "2026-01-24T04:01:00Z" },
  ] });
} else if (endpoint.includes("/actions/runs/109/jobs")) {
  out({ total_count: 2, jobs: [
    { name: "e2e (1)", conclusion: "failure", started_at: "2026-01-24T05:00:00Z" },
    { name: "Quality", conclusion: "failure", started_at: "2026-01-24T05:01:00Z" },
  ] });
} else if (endpoint.includes("/actions/runs/110/jobs")) {
  out({ total_count: 2, jobs: [
    { name: "比べる元のmainの画面を撮る (1/3)", conclusion: "failure", started_at: "2026-01-24T06:00:00Z" },
    { name: "Quality", conclusion: "failure", started_at: "2026-01-24T06:01:00Z" },
  ] });
} else if (endpoint.includes("/actions/runs/111/jobs")) {
  out({ total_count: 2, jobs: [
    { name: "画面の操作テスト (1/3)", conclusion: "failure", started_at: "2026-01-24T07:00:00Z" },
    { name: "Quality", conclusion: "failure", started_at: "2026-01-24T07:01:00Z" },
  ] });
} else if (endpoint.includes("/actions/runs/112/jobs")) {
  out({ total_count: 2, jobs: [
    { name: "コードの検査（書式・型・単体テスト・DB・ビルド）", conclusion: "failure", started_at: "2026-01-24T08:00:00Z" },
    { name: "Quality", conclusion: "failure", started_at: "2026-01-24T08:01:00Z" },
  ] });
} else if (endpoint.includes("/actions/runs/113/jobs")) {
  out({ total_count: 2, jobs: [
    { name: "checks", conclusion: "failure", started_at: "2026-01-24T09:00:00Z" },
    { name: "Quality", conclusion: "failure", started_at: "2026-01-24T09:01:00Z" },
  ] });
} else {
  out([]);
}
`;
  const fakeGit = `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === "log") console.log("merge12\\0base12 b\\nmerge14\\0base14 c");
else if (args[0] === "diff" && args.includes("--name-status") && args.includes("merge12")) console.log("R100\told.ts\tsrc/a.ts");
else if (args[0] === "diff" && args.includes("--name-status")) console.log("M\tsrc/a.ts");
else if (args[0] === "rev-list" && args.includes("base12..b")) console.log("b\\na");
else if (args[0] === "rev-list" && args.includes("base14..c")) console.log("c");
else process.exit(8);
`;
  writeFileSync(join(bin, "gh"), fakeGh);
  writeFileSync(join(bin, "git"), fakeGit);
  chmodSync(join(bin, "gh"), 0o755);
  chmodSync(join(bin, "git"), 0o755);
  const previousPath = process.env.PATH;
  process.env.PATH = `${bin}:${previousPath}`;
  try {
    const prs = pullsSince(
      "o/r",
      Date.parse("2026-01-01T00:00:00Z"),
      Date.parse("2026-02-14T00:00:00Z"),
    );
    assert.equal(prs.length, 2);
    assert.deepEqual(prs[0].files, ["old.ts", "src/a.ts"]);
    assert.deepEqual(
      prs[0].shas.map((sha) => [
        sha.sha,
        sha.runs.map((run) => run.conclusion),
      ]),
      [
        ["before-a", ["failure"]],
        ["a", ["success"]],
        ["b", ["failure", "success"]],
      ],
    );
    assert.deepEqual(
      prs[1].shas.map((sha) => [
        sha.sha,
        sha.runs.map((run) => run.conclusion),
      ]),
      [
        [
          "c",
          [
            "timed_out",
            "cancelled",
            "failure",
            "cancelled",
            "failure",
            "cancelled",
            "failure",
            "failure",
            "failure",
          ],
        ],
      ],
    );
    assert.equal(prs[0].forcePushMissingCount, 1);
    assert.equal(prs[1].forcePushMissingCount, 0);
    process.env.FORCE_PUSH_MODE = "mismatch";
    const mismatch = pullsSince(
      "o/r",
      Date.parse("2026-01-01T00:00:00Z"),
      Date.parse("2026-02-14T00:00:00Z"),
    );
    assert.equal(mismatch[0].forcePushMissingCount, 2);
  } finally {
    delete process.env.FORCE_PUSH_MODE;
    process.env.PATH = previousPath;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("verification-escape Issueの元PRを見逃しに足す", () => {
  const body = [
    "## 背景",
    "",
    "<!-- コメントの#99は読まない -->",
    "",
    "## 対象のPR",
    "",
    "元: #12 / 修正: #34",
    "",
    "## 規則では見えない理由",
  ].join("\n");
  assert.equal(parseEscapePullNumber(body), 12);
  assert.equal(parseEscapePullNumber(body.replace("元: #12", "元: 12")), 12);
  assert.equal(
    parseEscapePullNumber(body.replace("元: #12", "実行: 123456\n元: 12")),
    12,
  );
  assert.equal(parseEscapePullNumber(body.replace("元: #12", "12")), 12);
  assert.equal(parseEscapePullNumber(body.replace("元: #12", "PR 12")), 12);
  assert.equal(parseEscapePullNumber(body.replace("元: #12", "12番")), 12);
  assert.equal(parseEscapePullNumber(body.replace("元: #12", "12.")), 12);
  assert.equal(
    parseEscapePullNumber(body.replace("元: #12 / 修正: #34", "12.\n#34")),
    12,
  );
  assert.equal(
    parseEscapePullNumber(body.replace("元: #12 / 修正: #34", "12.\n2. #34")),
    12,
  );
  assert.equal(
    parseEscapePullNumber(
      body.replace("元: #12 / 修正: #34", "1. #12\n2. #34"),
    ),
    12,
  );
  assert.equal(
    parseEscapePullNumber(
      body.replace("元: #12 / 修正: #34", "1. 元: #12\n2. 修正: #34"),
    ),
    12,
  );
  assert.equal(
    parseEscapePullNumber(
      body.replace(
        "元: #12 / 修正: #34",
        "1. 元: https://github.com/oze-xxbumpxx/yoin/pull/12\n2. 修正: #34",
      ),
    ),
    12,
  );
  assert.equal(
    parseEscapePullNumber(
      body.replace("元: #12 / 修正: #34", "1. **元: #12**\n2. **修正: #34**"),
    ),
    12,
  );
  assert.equal(
    parseEscapePullNumber(
      body.replace("元: #12 / 修正: #34", "1. 元:\n#12\n2. 修正: #34"),
    ),
    12,
  );
  assert.equal(
    parseEscapePullNumber(body.replace("元: #12 / 修正: #34", "1. 12\n2. 34")),
    12,
  );
  assert.equal(
    parseEscapePullNumber(body.replace("元: #12", "変更元: #34\n元: 12")),
    12,
  );
  assert.equal(
    parseEscapePullNumber(
      body.replace("元: #12 / 修正: #34", "元のPR: 12 / 修正したPR: 34"),
    ),
    12,
  );
  const emptyTarget = body
    .replace("元: #12 / 修正: #34\n", "")
    .replace(
      "## 規則では見えない理由",
      "## 規則では見えない理由\n\n理由は #34 を見て直した",
    );
  assert.equal(parseEscapePullNumber(emptyTarget), null);
  assert.deepEqual(
    escapePullNumbersFromIssues([{ body }, { body }, { body: "対象なし" }]),
    [12],
  );
  const base = {
    number: 12,
    mergedAt: new Date(start + 29 * DAY).toISOString(),
    title: "feat: 足す",
    files: ["src/a.ts"],
    labels: [],
  };
  const result = escapeReport([base], start + 35 * DAY, [base], [12]);
  assert.deepEqual(result.escapes, [12]);
  assert.deepEqual(result.waiting, []);
});

test("workflowはmainの全履歴を取ってから集計する", () => {
  const workflow = readFileSync(
    new URL("../../.github/workflows/verification-report.yml", import.meta.url),
    "utf8",
  );
  assert.match(
    workflow,
    /fetch --unshallow origin "\+main:refs\/remotes\/origin\/main"/,
  );
  assert.match(workflow, /actions: read/);
  assert.match(
    workflow,
    /concurrency:\n  group: verification-report\n  cancel-in-progress: false/,
  );
  assert.doesNotMatch(workflow, /checks: read/);
});

test("見本の見逃しが0で、ほかの条件もそろえば広げてよい", () => {
  assert.equal(parseGoldMisses("見逃し 0\n誤検知 1\n"), 0);
  assert.equal(
    wideningReady({
      canJudgeEscapes: true,
      escapes: [],
      waiting: [],
      rate: 0.2,
      failedCount: 5,
      goldMisses: 0,
    }).ok,
    true,
  );
  const missing = wideningReady({
    canJudgeEscapes: true,
    escapes: [],
    waiting: [],
    rate: 0,
    failedCount: 5,
    goldMisses: 0,
    forcePushMissingCount: 1,
  });
  assert.equal(missing.ok, false);
  assert.ok(missing.reasons.includes("force-push履歴に欠損がある"));
  const body = reportBody({
    canJudgeEscapes: true,
    escapes: [],
    waiting: [],
    falsePositives: [],
    failedCount: 5,
    rate: 0,
    goldMisses: 0,
    verdict: missing,
    forcePushMissingCount: 1,
  });
  assert.match(body, /force-push履歴の欠損: 1件/);
  assert.match(body, /force-push履歴に欠損がある/);
});
