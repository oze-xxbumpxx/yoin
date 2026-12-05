import assert from "node:assert/strict";
import { test } from "node:test";
import { filesWithSecrets, secretKinds } from "../../scripts/check-secrets.mjs";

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
