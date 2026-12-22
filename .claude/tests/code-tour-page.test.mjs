import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkResult,
  checkRunState,
  excerptPatch,
  parsePatch,
  classifyFile,
  diffUrl,
  escapeHtml,
  listItems,
  parseSpot,
  renderBlocks,
  renderCodeTourPage,
  splitSections,
} from "../../scripts/code-tour-page.mjs";

const SHA = "b".repeat(40);

test("ファイルの種類は、人が見る範囲を先に判定する", () => {
  assert.equal(classifyFile("routes/api/_group.ts").id, "auth");
  assert.equal(classifyFile("db/migrations/20261221_x.sql").id, "db");
  assert.equal(classifyFile("routes/api/groups/[groupId]/merch.ts").id, "api");
  assert.equal(classifyFile(".github/workflows/ci.yml").id, "secret");
  assert.equal(classifyFile("tests/contexts/merch/a.test.ts").id, "test");
  assert.equal(classifyFile("apps/web/src/app/home.tsx").id, "screen");
  assert.equal(classifyFile("docs/designs/merch.md").id, "docs");
  assert.equal(classifyFile("src/contexts/merch/index.ts").id, "app");
  assert.equal(classifyFile("env.ts").id, "secret");
  assert.equal(
    classifyFile("src/contexts/merch/image-cleanup.ts").id,
    "delete",
  );
  assert.equal(
    classifyFile("src/contexts/merch/object-deletion-claims.ts").id,
    "delete",
  );
});

test("どこを見るかの項目を、パス・行・理由に分ける", () => {
  assert.deepEqual(parseSpot("`a/b.ts:12-30`: 理由"), {
    path: "a/b.ts",
    start: 12,
    end: 30,
    reason: "理由",
  });
  assert.deepEqual(parseSpot("`a/b.ts`: 理由"), {
    path: "a/b.ts",
    start: null,
    end: null,
    reason: "理由",
  });
  assert.equal(parseSpot("なし。文言だけ").path, null);
});

test("確かめたことの結果を読む", () => {
  assert.equal(checkResult("`pnpm test`: 12 passed"), "pass");
  assert.equal(checkResult("`run-quality-gates.sh`: FAIL"), "fail");
  assert.equal(checkResult("`pnpm e2e`: unknown（動かしていない）"), "unknown");
  assert.equal(checkResult("`pnpm test`: 10 passed, 0 failed"), "pass");
  assert.equal(checkResult("`pnpm test`: 10 failed, 90 passed"), "fail");
  assert.equal(checkResult("`pnpm test`: 90 passed, 10 failed"), "fail");
  assert.equal(checkResult("`pnpm e2e`: 実行していない"), "unknown");
  assert.equal(
    checkResult("`pnpm e2e`: `unknown`（ブラウザが無い）"),
    "unknown",
  );
  assert.equal(checkResult("`pnpm test`: `FAIL`"), "fail");
  assert.equal(checkResult("`pnpm test`:"), "unknown");
  assert.equal(checkResult("`pnpm test --reporter failed`: 12 passed"), "pass");
});

test("表とdiffのコードを描く", () => {
  const html = renderBlocks([
    "| 口 | 断るとき |",
    "| --- | --- |",
    "| `POST` | 401 |",
    "```diff",
    "+足した",
    "-消した",
    "```",
  ]);
  assert.match(html, /<table>/);
  assert.match(html, /<th>口<\/th>/);
  assert.match(html, /<span class="d-add">\+足した<\/span>/);
  assert.match(html, /<span class="d-del">-消した<\/span>/);
});

test("文字を逃がし、括弧も文字参照にする", () => {
  assert.equal(escapeHtml("<a>[x]!"), "&lt;a&gt;&#91;x&#93;&#33;");
});

const markdown = `# コードツアー

## この変更で何が変わるか

画像をAPIから読めるようにする。

## どこを見るか

- \`routes/api/_group.ts:10-20\`: メンバーを確かめる。

## 確かめたこと

- \`pnpm test\`: pass。
- \`pnpm e2e\`: unknown。
`;

test("ページはスクリプトを含まず、注意が要るのに載っていないファイルを出す", () => {
  const html = renderCodeTourPage({
    markdown,
    repo: "oze-xxbumpxx/yoin",
    pr: { number: 12, title: "<script>題</script>", headSha: SHA },
    files: [
      {
        filename: "routes/api/_group.ts",
        status: "modified",
        additions: 5,
        deletions: 1,
      },
      {
        filename: "db/migrations/1.sql",
        status: "added",
        additions: 3,
        deletions: 0,
      },
      {
        filename: "tests/a.test.ts",
        status: "added",
        additions: 9,
        deletions: 0,
      },
    ],
  });
  assert.doesNotMatch(html, /<script/i);
  assert.match(html, /&lt;script&gt;題/);
  assert.match(html, /注意が要るファイルが1件ある/);
  assert.match(html, /db\/migrations\/1\.sql/);
  assert.ok(
    html.includes(diffUrl("oze-xxbumpxx/yoin", 12, "routes/api/_group.ts", 10)),
  );
  assert.match(html, /1<small>通った<\/small>/);
});

test("URLのあと150字のうちに空白を置く", () => {
  const html = renderCodeTourPage({
    markdown,
    repo: "oze-xxbumpxx/yoin",
    pr: { number: 12, title: "題", headSha: SHA },
    files: [
      {
        filename: "routes/api/groups/[groupId]/images/[...key].ts",
        additions: 2,
        deletions: 0,
      },
    ],
  });
  for (const match of html.matchAll(/https?:\/\//g)) {
    const after = html.slice(match.index, match.index + 150);
    assert.match(after, /\s/, after);
  }
  assert.doesNotMatch(html, /!\[|\]\(|\]:/);
});

test("字下げした見出しや空白の無い見出しでも止まらない", () => {
  assert.match(renderBlocks(["###", "  ### x"]), /<h3>/);
  const html = renderBlocks(["  ### 補足", "###補足2", "本文"]);
  assert.match(html, /<h3>補足<\/h3>/);
  assert.match(html, /<h3>補足2<\/h3>/);
  assert.match(html, /<p>本文<\/p>/);
});

test("項目の下のコードは、項目の字下げだけを除く", () => {
  const { extras } = listItems([
    "- `a.ts`: 理由",
    "  ```diff",
    "  +    return 1;",
    "       keep();",
    "  ```",
  ]);
  assert.deepEqual(extras[0], [
    "```diff",
    "+    return 1;",
    "     keep();",
    "```",
  ]);
});

test("コードの中の見出しは節に分けない", () => {
  const sections = splitSections(
    "# 題\n\n## どこを見るか\n\n```md\n# 例の題\n## 例の節\n```\n",
  );
  assert.equal(sections.length, 1);
  assert.ok(sections[0].lines.includes("# 例の題"));
  assert.ok(sections[0].lines.includes("## 例の節"));
});

test("数行だけ変えた公開APIも、載っていなければ警告する", () => {
  const html = renderCodeTourPage({
    markdown: "## どこを見るか\n\n- なし。\n",
    repo: "oze-xxbumpxx/yoin",
    pr: { number: 12, title: "題", headSha: SHA },
    files: [
      {
        filename: "routes/api/groups/[groupId]/concerts.ts",
        additions: 2,
        deletions: 1,
      },
    ],
  });
  assert.match(html, /注意が要るファイルが1件ある/);
});

test("番号つきの項目も、どこを見るかに数える", () => {
  const { items } = listItems(["1. `a.ts`: 理由", "2) `b.ts`: 理由"]);
  assert.deepEqual(items, ["`a.ts`: 理由", "`b.ts`: 理由"]);
});

test("別の記号の囲みの行で、コードを閉じない", () => {
  const sections = splitSections(
    "## この変更で何が変わるか\n\n```text\n~~~diff\n```\n\n## どこを見るか\n\n- `a.ts`: 理由\n\n## 確かめたこと\n\n- `pnpm test`: pass\n",
  );
  assert.deepEqual(
    sections.map((section) => section.title),
    ["この変更で何が変わるか", "どこを見るか", "確かめたこと"],
  );
  assert.match(
    renderBlocks(["```text", "~~~diff", "```", "本文"]),
    /<p>本文<\/p>/,
  );
});

test("行頭のインラインコードの囲み記号は、コードの開きにしない", () => {
  assert.match(renderBlocks(["```diff```のコードは色が付く", "次の文"]), /<p>/);
  assert.doesNotMatch(renderBlocks(["```diff```のコードは色が付く"]), /<pre/);
});

const PATCH = [
  "@@ -1,3 +1,4 @@",
  " a",
  "-b",
  "+B",
  "+C",
  " d",
  "\\ No newline at end of file",
  "@@ -20,2 +21,2 @@ function x() {",
  "-old",
  "+new",
].join("\n");

test("差分を行番号つきの行に分ける", () => {
  const rows = parsePatch(PATCH);
  assert.deepEqual(
    rows.map((row) => [row.type, row.oldNo, row.newNo, row.text]),
    [
      ["hunk", null, null, ""],
      ["ctx", 1, 1, "a"],
      ["del", 2, null, "b"],
      ["add", null, 2, "B"],
      ["add", null, 3, "C"],
      ["ctx", 3, 4, "d"],
      ["hunk", null, null, "function x() {"],
      ["del", 20, null, "old"],
      ["add", null, 21, "new"],
    ],
  );
  assert.deepEqual(parsePatch(undefined), []);
});

test("見る行の前後2行だけを抜き、上限を超えたら続きがあると返す", () => {
  const rows = parsePatch(PATCH);
  const near = excerptPatch(rows, 21, 21);
  assert.deepEqual(
    near.rows.map((row) => row.text),
    ["old", "new"],
  );
  assert.equal(near.truncated, false);
  const all = excerptPatch(rows, null, null, 3);
  assert.equal(all.rows.length, 3);
  assert.equal(all.truncated, true);
  assert.deepEqual(excerptPatch(rows, 500, 510).rows, []);
});

test("CIの状態を、通った・落ちた・待ち・数えないに分ける", () => {
  assert.equal(checkRunState({ name: "a", status: "completed", conclusion: "success" }), "pass");
  assert.equal(checkRunState({ name: "a", status: "completed", conclusion: "failure" }), "fail");
  assert.equal(checkRunState({ name: "a", status: "completed", conclusion: "cancelled" }), "fail");
  assert.equal(checkRunState({ name: "a", status: "queued", conclusion: null }), "wait");
  assert.equal(checkRunState({ name: "a", status: "completed", conclusion: "skipped" }), "skip");
});

test("決めてほしいことを先に出し、差分の抜き出しと読む量を出す", () => {
  const html = renderCodeTourPage({
    markdown: [
      "## この変更で何が変わるか",
      "",
      "変える。",
      "",
      "## 決めてほしいこと",
      "",
      "- 5分でよいか。",
      "",
      "## どこを見るか",
      "",
      "- `routes/api/_group.ts:21`: 入口。",
      "- `tests/a.test.ts`: 証拠。",
    ].join("\n"),
    repo: "oze-xxbumpxx/yoin",
    pr: { number: 12, title: "題", headSha: SHA },
    files: [
      { filename: "routes/api/_group.ts", status: "modified", additions: 30, deletions: 0, patch: PATCH },
      { filename: "tests/a.test.ts", status: "added", additions: 900, deletions: 0, patch: "@@ -0,0 +1 @@\n+t" },
      { filename: "docs/a.md", status: "added", additions: 7, deletions: 0 },
    ],
    checkRuns: [
      { name: "Quality", status: "completed", conclusion: "success" },
      { name: "security", status: "completed", conclusion: "failure" },
    ],
  });
  assert.ok(html.indexOf("決めてほしいこと") < html.indexOf("どこを見るか"));
  assert.match(html, /<details class="excerpt" open>/);
  assert.match(html, /<tr class="d-add"><td class="ln"><\/td><td class="ln">21<\/td>/);
  // 試験は全行を読まないので、読む量に数えない。
  assert.match(html, /30<small>行を約2分<\/small>/);
  assert.match(html, /要約で足りる 2ファイル・907行/);
  assert.match(html, /<span class="run fail">security<\/span>/);
});

test("試験の行を消した変更は、畳まずにじっくり読む側に置く", () => {
  const html = renderCodeTourPage({
    markdown: "## どこを見るか\n\nなし。\n",
    repo: "oze-xxbumpxx/yoin",
    pr: { number: 12, title: "題", headSha: SHA },
    files: [
      { filename: "tests/a.test.ts", status: "modified", additions: 2, deletions: 5 },
      { filename: "tests/b.test.ts", status: "added", additions: 40, deletions: 0 },
    ],
  });
  assert.match(html, /じっくり読む 1ファイル・7行/);
  assert.match(html, /要約で足りる 1ファイル・40行/);
});
