import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  filesWithSecrets,
  secretFileKinds,
  secretKinds,
} from "../../scripts/check-secrets.mjs";

const SCRIPT = fileURLToPath(
  new URL("../../scripts/check-secrets.mjs", import.meta.url),
);

function accessKeyId(prefix, body) {
  return prefix + body;
}

function withTrackedRepo(files, run) {
  const dir = mkdtempSync(join(tmpdir(), "yoin-secrets-"));
  try {
    execFileSync("git", ["init"], { cwd: dir, stdio: "ignore" });
    for (const [path, content] of Object.entries(files)) {
      const full = join(dir, path);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content);
    }
    execFileSync("git", ["add", "-f", ...Object.keys(files)], {
      cwd: dir,
      stdio: "ignore",
    });
    return run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runScan(cwd) {
  return spawnSync(process.execPath, [SCRIPT], {
    cwd,
    encoding: "utf8",
  });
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

test("秘密ファイルの名前は落ち、テンプレートと普通のファイルは通る", () => {
  assert.deepEqual(secretFileKinds(".env"), ["secret-file"]);
  assert.deepEqual(secretFileKinds(".env.local"), ["secret-file"]);
  assert.deepEqual(secretFileKinds("apps/web/.env.production"), ["secret-file"]);
  assert.deepEqual(secretFileKinds("certs/server.pem"), ["secret-file"]);
  assert.deepEqual(secretFileKinds("id_rsa"), ["secret-file"]);
  assert.deepEqual(secretFileKinds("home/.ssh/id_rsa.pub"), ["secret-file"]);
  assert.deepEqual(secretFileKinds(".ENV"), ["secret-file"]);
  assert.deepEqual(secretFileKinds("keys/ID_RSA"), ["secret-file"]);
  assert.deepEqual(secretFileKinds(".env.example"), []);
  assert.deepEqual(secretFileKinds("apps/web/.env.sample"), []);
  assert.deepEqual(secretFileKinds(".env.template"), []);
  assert.deepEqual(secretFileKinds(".env.dist"), []);
  assert.deepEqual(secretFileKinds("src/environment.ts"), []);
  assert.deepEqual(secretFileKinds("docs/env.md"), []);
  assert.deepEqual(secretFileKinds("readme.pem.txt"), []);
});

test("名前で当たったファイルは、中身が空でもパスだけを返す", () => {
  const hits = filesWithSecrets([
    { path: ".env.example", text: "TOKEN=replace-me" },
    { path: ".env", text: "TOKEN=not-a-known-shape" },
    { path: "certs/server.pem" },
  ]);
  assert.deepEqual(hits, [
    { path: ".env", kinds: ["secret-file"] },
    { path: "certs/server.pem", kinds: ["secret-file"] },
  ]);
  assert.equal(JSON.stringify(hits).includes("not-a-known-shape"), false);
});

test("追跡された.envはCLIで落ち、.env.exampleは通る", () => {
  withTrackedRepo(
    {
      ".env.example": "TOKEN=replace-me\n",
      "src/ok.ts": "export const n = 1;\n",
    },
    (dir) => {
      const ok = runScan(dir);
      assert.equal(ok.status, 0, ok.stderr);
      assert.match(ok.stdout, /秘密の値の形は見つからなかった/);
    },
  );

  withTrackedRepo(
    {
      ".env": "CLOUDFLARE_API_TOKEN=not-a-known-shape\n",
      ".env.example": "TOKEN=replace-me\n",
    },
    (dir) => {
      const bad = runScan(dir);
      assert.equal(bad.status, 1);
      assert.match(bad.stderr, /^\.env: secret-file$/m);
      assert.equal(bad.stderr.includes("CLOUDFLARE_API_TOKEN"), false);
      assert.equal(bad.stderr.includes("not-a-known-shape"), false);
    },
  );
});

test("追跡されたpemとid_rsaはCLIで落ちる", () => {
  withTrackedRepo(
    {
      "certs/server.pem": Buffer.from([0, 1, 2, 3]),
      id_rsa: "not-a-known-shape\n",
    },
    (dir) => {
      const bad = runScan(dir);
      assert.equal(bad.status, 1);
      assert.match(bad.stderr, /^certs\/server\.pem: secret-file$/m);
      assert.match(bad.stderr, /^id_rsa: secret-file$/m);
    },
  );
});

test("このリポジトリの追跡ファイルは、秘密の名前でも形でも落ちない", () => {
  const result = runScan(fileURLToPath(new URL("../..", import.meta.url)));
  assert.equal(result.status, 0, result.stderr);
});

test("この試験ファイル自体は、秘密の形を含まない", () => {
  const text = readFileSync(new URL(import.meta.url), "utf8");
  assert.deepEqual(secretKinds(text), []);
});
