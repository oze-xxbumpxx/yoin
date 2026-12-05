import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { filesWithSecrets, secretKinds } from "../../scripts/check-secrets.mjs";

function accessKeyId(prefix, body) {
  return prefix + body;
}

test("秘密鍵とGitHubのトークンの形は落ち、fixture-は通る", () => {
  const key = `-----BEGIN ${["PRIVATE", "KEY"].join(" ")}-----`;
  const token = "gh" + "p_" + "a".repeat(36);
  assert.deepEqual(secretKinds(key), ["private-key"]);
  assert.deepEqual(secretKinds(token), ["github-token"]);
  assert.deepEqual(secretKinds("fixture-recovery"), []);
  assert.deepEqual(secretKinds("fixture-setup"), []);
});

test("当たったファイルのパスだけを返し、中身は返さない", () => {
  const token = "github_" + "pat_" + "b".repeat(22);
  const hits = filesWithSecrets([
    { path: "src/ok.ts", text: "fixture-recovery" },
    { path: "src/bad.ts", text: token },
  ]);
  assert.deepEqual(hits, [{ path: "src/bad.ts", kinds: ["github-token"] }]);
  assert.equal(JSON.stringify(hits).includes(token), false);
});

test("AWSのアクセスキーIDの形は落ち、値そのものは返さない", () => {
  const longTerm = accessKeyId("AK" + "IA", "A".repeat(16));
  const temporary = accessKeyId("AS" + "IA", "B".repeat(16));
  assert.deepEqual(secretKinds(longTerm), ["aws-access-key-id"]);
  assert.deepEqual(secretKinds(`key=${temporary}`), ["aws-access-key-id"]);
  const hits = filesWithSecrets([{ path: "src/bad.ts", text: longTerm }]);
  assert.deepEqual(hits, [
    { path: "src/bad.ts", kinds: ["aws-access-key-id"] },
  ]);
  assert.equal(JSON.stringify(hits).includes(longTerm), false);
});

test("小文字、長さ違い、単語の途中はAWSの鍵とみなさない", () => {
  const body = "A".repeat(16);
  const id = accessKeyId("AK" + "IA", body);
  assert.deepEqual(secretKinds(accessKeyId("ak" + "ia", body)), []);
  assert.deepEqual(secretKinds(accessKeyId("AK" + "IA", "a".repeat(16))), []);
  assert.deepEqual(secretKinds(accessKeyId("AK" + "IA", "A".repeat(15))), []);
  assert.deepEqual(secretKinds(accessKeyId("AK" + "IA", "A".repeat(17))), []);
  assert.deepEqual(secretKinds("x" + id), []);
  assert.deepEqual(secretKinds("9" + id), []);
  assert.deepEqual(secretKinds(id + "Z"), []);
  assert.deepEqual(secretKinds("AS" + "IA"), []);
});

test("この試験ファイル自体は、秘密の形を含まない", () => {
  const text = readFileSync(new URL(import.meta.url), "utf8");
  assert.deepEqual(secretKinds(text), []);
});
