import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  API_VERSION,
  artifactArgs,
  deleteArgs,
  httpStatusFromGh,
  parseArgs,
  publishCodeTour,
  readCheckRuns,
  readPrFiles,
  tourProblem,
} from "../../scripts/publish-code-tour.mjs";

const SHA = "a".repeat(40);

test("引数が3つでなければ使い方を返す", () => {
  const parsed = parseArgs(["oze-xxbumpxx/yoin", "1"]);
  assert.equal("error" in parsed, true);
});

test("空と雛形の残りは公開しない", () => {
  assert.match(tourProblem("  \n"), /空/);
  assert.match(
    tourProblem("<!-- yoin-code-tour:unfilled -->\n# 案内"),
    /HTMLコメント/,
  );
  assert.match(
    tourProblem("# 案内\n\nyoin-code-tour:unfilled\n"),
    /HTMLコメント/,
  );
  assert.equal(tourProblem("# コードツアー\n\n本文。"), null);
});

test("コードとして書いたコメント記法は公開できる", () => {
  assert.equal(
    tourProblem(
      "# コードツアー\n\n失敗JSONは`<!-- repair-failure-json -->`の次にある。\n",
    ),
    null,
  );
  assert.equal(
    tourProblem(
      "# コードツアー\n\n```md\n<!-- repair-failure-json -->\n```\n\n本文。\n",
    ),
    null,
  );
  assert.equal(tourProblem("# コードツアー\n\n~~~\n<!-- 例 -->\n~~~\n"), null);
});

test("コードの外にあるHTMLコメントは公開しない", () => {
  assert.match(
    tourProblem("# 案内\n\n`<!-- 例 -->`\n\n<!-- 本物 -->\n"),
    /HTMLコメント/,
  );
  assert.match(
    tourProblem("# 案内\n\n```md\n例\n\n<!-- 本物 -->\n"),
    /HTMLコメント/,
  );
  assert.match(tourProblem("# 案内\n\n`<!-- 閉じない\n"), /HTMLコメント/);
});

test("ghの失敗からHTTPステータスを読む", () => {
  assert.equal(httpStatusFromGh("gh: HTTP 404: Not Found\n", 1), 404);
  assert.equal(httpStatusFromGh("gh: Not Found (HTTP 404)\n", 1), 404);
  assert.equal(
    httpStatusFromGh('{"message":"Not Found","status":"404"}\n', 1),
    404,
  );
  assert.equal(httpStatusFromGh("", 0), 200);
  assert.equal(httpStatusFromGh("boom", 1), null);
});

test("公開リクエストは公式のPUTと同じ形", () => {
  assert.deepEqual(artifactArgs("oze-xxbumpxx/yoin", "12", SHA, "tour.md"), [
    "api",
    "--method",
    "PUT",
    "--silent",
    "-H",
    "Accept: application/vnd.github+json",
    "-H",
    `X-GitHub-Api-Version: ${API_VERSION}`,
    "repos/oze-xxbumpxx/yoin/pulls/12/artifacts/code-tour",
    "-f",
    "type=embedded_html",
    "-f",
    `commit_oid=${SHA}`,
    "-F",
    "body=@tour.md",
  ]);
});

test("APIが404なら注記して終了0", () => {
  const calls = [];
  const result = publishCodeTour({
    repo: "oze-xxbumpxx/yoin",
    number: "12",
    file: writeTour("変更の案内。"),
    run(args) {
      calls.push(args);
      if (args.includes("--jq")) {
        return { status: 0, stdout: `${SHA}\nタイトル\n`, stderr: "" };
      }
      if (String(args[1]).includes("/files?")) {
        return { status: 0, stdout: "[]", stderr: "" };
      }
      return { status: 1, stdout: "", stderr: "gh: HTTP 404: Not Found\n" };
    },
  });
  assert.equal(result.code, 0);
  assert.match(result.message, /載せていない（HTTP 404）/);
  assert.equal(calls.length, 4);
  assert.equal(calls[2][1], `repos/oze-xxbumpxx/yoin/commits/${SHA}/check-runs?per_page=100`);
  assert.equal(calls[3][2], "PUT");
});

test("前の版がMarkdownで断られたら、消してから載せ直す", () => {
  const calls = [];
  let puts = 0;
  const result = publishCodeTour({
    repo: "oze-xxbumpxx/yoin",
    number: "12",
    file: writeTour("## どこを見るか\n\n- `routes/api/x.ts`: 入口。"),
    run(args) {
      calls.push(args);
      if (args.includes("--jq") && String(args[3]).includes("/artifacts?")) {
        return { status: 0, stdout: "generic\n", stderr: "" };
      }
      if (args.includes("--jq")) {
        return { status: 0, stdout: `${SHA}\nタイトル\n`, stderr: "" };
      }
      if (String(args[1]).includes("/files?")) {
        return {
          status: 0,
          stdout: JSON.stringify([
            {
              filename: "routes/api/x.ts",
              status: "added",
              additions: 3,
              deletions: 0,
            },
          ]),
          stderr: "",
        };
      }
      if (String(args[1]).includes("/check-runs?")) {
        return { status: 1, stdout: "", stderr: "gh: HTTP 403\n" };
      }
      if (args[2] === "DELETE") return { status: 0, stdout: "", stderr: "" };
      puts += 1;
      if (puts === 1) {
        return {
          status: 1,
          stdout: "",
          stderr: "gh: HTTP 422: Unprocessable\n",
        };
      }
      return { status: 0, stdout: "", stderr: "" };
    },
  });
  assert.equal(result.code, 0);
  assert.match(result.message, /載せた/);
  assert.deepEqual(
    calls.map((args) =>
      args[1] === "--method" ? args[2] : args[1] === "-H" ? args[3] : args[1],
    ),
    [
      "repos/oze-xxbumpxx/yoin/pulls/12",
      "repos/oze-xxbumpxx/yoin/pulls/12/files?per_page=100&page=1",
      `repos/oze-xxbumpxx/yoin/commits/${SHA}/check-runs?per_page=100`,
      "PUT",
      "repos/oze-xxbumpxx/yoin/pulls/12/artifacts?per_page=100",
      "DELETE",
      "PUT",
    ],
  );
  assert.deepEqual(calls[5], deleteArgs("oze-xxbumpxx/yoin", "12"));
});

test("今の版がHTMLなら、断られても消さない", () => {
  const calls = [];
  const result = publishCodeTour({
    repo: "oze-xxbumpxx/yoin",
    number: "12",
    file: writeTour("変更の案内。"),
    run(args) {
      calls.push(args);
      if (args.includes("--jq") && String(args[3]).includes("/artifacts?")) {
        return { status: 0, stdout: "embedded_html\n", stderr: "" };
      }
      if (args.includes("--jq")) {
        return { status: 0, stdout: `${SHA}\nタイトル\n`, stderr: "" };
      }
      if (String(args[1]).includes("/files?")) {
        return { status: 0, stdout: "[]", stderr: "" };
      }
      return { status: 1, stdout: "", stderr: "gh: HTTP 422: Unprocessable\n" };
    },
  });
  assert.equal(result.code, 0);
  assert.match(result.message, /載せていない（HTTP 422）/);
  assert.doesNotMatch(result.message, /消した/);
  assert.equal(
    calls.some((args) => args[2] === "DELETE"),
    false,
  );
});

test("変更ファイルの一覧を読めなければ注記して終了0", () => {
  const result = publishCodeTour({
    repo: "oze-xxbumpxx/yoin",
    number: "12",
    file: writeTour("変更の案内。"),
    run(args) {
      if (args.includes("--jq")) {
        return { status: 0, stdout: `${SHA}\nタイトル\n`, stderr: "" };
      }
      return { status: 1, stdout: "", stderr: "gh: HTTP 500\n" };
    },
  });
  assert.equal(result.code, 0);
  assert.match(result.message, /変更ファイルの一覧を読めない/);
});

test("ghが無ければ注記して終了0", () => {
  const result = publishCodeTour({
    repo: "oze-xxbumpxx/yoin",
    number: "12",
    file: writeTour("変更の案内。"),
    run() {
      return { status: null, error: new Error("spawn gh ENOENT") };
    },
  });
  assert.equal(result.code, 0);
  assert.match(result.message, /ghが無い/);
});

test("コマンドは雛形のままだと終了2で、APIの失敗は終了0", () => {
  const dir = mkdtempSync(join(tmpdir(), "code-tour-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(
    join(bin, "gh"),
    `#!/usr/bin/env node
const { appendFileSync } = require("node:fs");
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(join(dir, "gh.log"))}, JSON.stringify(args) + "\\n");
if (args.includes("--jq")) {
  process.stdout.write("${SHA}\\nタイトル\\n");
  process.exit(0);
}
if (String(args[1]).includes("/files?")) {
  process.stdout.write("[]");
  process.exit(0);
}
console.error("gh: HTTP 404: Not Found");
process.exit(1);
`,
  );
  chmodSync(join(bin, "gh"), 0o755);

  const blank = join(dir, "blank.md");
  writeFileSync(blank, "<!-- yoin-code-tour:unfilled -->\n# コードツアー\n");
  const blocked = runCli(blank);
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /HTMLコメント/);

  const filled = writeTour("変更の案内。", dir);
  const skipped = runCli(filled, bin);
  assert.equal(skipped.status, 0);
  assert.match(skipped.stdout, /載せていない（HTTP 404）/);
});

function writeTour(body, dir = mkdtempSync(join(tmpdir(), "code-tour-body-"))) {
  const file = join(dir, "tour.md");
  writeFileSync(file, `# コードツアー\n\n${body}\n`);
  return file;
}

function runCli(file, bin) {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  return spawnSync(
    process.execPath,
    ["scripts/publish-code-tour.mjs", "oze-xxbumpxx/yoin", "12", file],
    {
      encoding: "utf8",
      cwd: root,
      env: {
        ...process.env,
        PATH: bin ? `${bin}:${process.env.PATH}` : process.env.PATH,
      },
    },
  );
}

test("CIの結果は同じ名前の新しい実行だけを残し、読めなければnull", () => {
  const runs = readCheckRuns("oze-xxbumpxx/yoin", SHA, () => ({
    status: 0,
    stdout: JSON.stringify({
      check_runs: [
        { id: 1, name: "Quality", status: "completed", conclusion: "failure" },
        { id: 2, name: "Quality", status: "completed", conclusion: "success" },
        { id: 3, name: "security", status: "in_progress", conclusion: null },
      ],
    }),
    stderr: "",
  }));
  assert.deepEqual(runs, [
    { name: "Quality", status: "completed", conclusion: "success" },
    { name: "security", status: "in_progress", conclusion: null },
  ]);
  assert.equal(
    readCheckRuns("oze-xxbumpxx/yoin", SHA, () => ({
      status: 1,
      stdout: "",
      stderr: "gh: HTTP 403\n",
    })),
    null,
  );
  assert.equal(
    readCheckRuns("oze-xxbumpxx/yoin", SHA, () => ({
      status: 0,
      stdout: "{",
      stderr: "",
    })),
    null,
  );
});

test("変更ファイルの差分（patch）を残す。無いファイルはundefined", () => {
  const files = readPrFiles("oze-xxbumpxx/yoin", "12", () => ({
    status: 0,
    stdout: JSON.stringify([
      { filename: "a.ts", additions: 1, deletions: 0, patch: "@@ -0,0 +1 @@\n+x" },
      { filename: "big.ts", additions: 9000, deletions: 0 },
    ]),
    stderr: "",
  }));
  assert.equal(files?.[0].patch, "@@ -0,0 +1 @@\n+x");
  assert.equal(files?.[1].patch, undefined);
});
