import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const templatePath = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../.github/ISSUE_TEMPLATE/devin-task.md",
);
const text = readFileSync(templatePath, "utf8");

function section(heading) {
  const start = text.indexOf(`## ${heading}`);
  assert.notEqual(start, -1, heading);
  const rest = text.slice(start + heading.length + 3);
  const next = rest.search(/^## /m);
  return next === -1 ? rest : rest.slice(0, next);
}

test("依頼の4見出しがある", () => {
  for (const heading of ["背景", "対象ファイル", "触らない場所", "受け入れ条件"]) {
    assert.match(text, new RegExp(`^## ${heading}$`, "m"));
  }
});

test("受け入れ条件は、確かめることと期待する結果を書く", () => {
  const body = section("受け入れ条件");
  assert.match(body, /確かめること/);
  assert.match(body, /期待する結果/);
});

test("今ある節は残る", () => {
  for (const heading of ["目的", "やらないこと", "完了条件", "マージに必要な証拠"]) {
    assert.match(text, new RegExp(`^## ${heading}$`, "m"));
  }
});

test("人間向けの欄は目的より前にある", () => {
  const human = text.indexOf("## この変更でできるようになること");
  const purpose = text.indexOf("## 目的");
  assert.notEqual(human, -1);
  assert.ok(human < purpose);
  for (const label of ["今まで → これから", "使う人の流れ", "気にすること", "見本の画像"]) {
    assert.match(text, new RegExp(label));
  }
  const comment = text.slice(human, purpose);
  const open = comment.indexOf("<!--");
  const close = comment.indexOf("-->");
  assert.notEqual(open, -1);
  assert.ok(close > open);
  assert.equal(comment.slice(open + 4, close).includes("-->"), false);
});
