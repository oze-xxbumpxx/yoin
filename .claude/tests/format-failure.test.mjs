import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { failureJson, FIXABLE_LINT_RULES } from "../../scripts/format-failure.mjs";

const keys = ["layer", "check", "message", "path", "line"];

test("見本のログから、層と検査と理由と場所だけを出す", () => {
  const log = [
    "Quality\tHarness, lint, boundaries, types and Vitest\t2026-12-05T00:00:00.000Z ✗ FAIL: lint",
    "Quality\tHarness, lint, boundaries, types and Vitest\t##[error]src/example.ts:12:1 error extra",
  ].join("\n");
  const json = failureJson(log);
  assert.deepEqual(Object.keys(json), keys);
  assert.equal(json.layer, "static");
  assert.equal(json.check, "lint");
  assert.equal(json.path, "src/example.ts");
  assert.equal(json.line, 12);
  assert.match(json.message, /FAIL: lint/);
});

test("試験の失敗はdynamic、説明文の欄は無い", () => {
  const json = failureJson(
    "Quality\tVitest\tFAIL: test tests/example.test.ts:4",
  );
  assert.equal(json.layer, "dynamic");
  assert.equal(json.check, "test");
  assert.equal(json.path, "tests/example.test.ts");
  assert.equal(json.line, 4);
  assert.equal("detail" in json, false);
});

test("Actionsのログ行から、行数超過の検査と場所を読む", () => {
  const log = [
    "Quality\tCheck the pull request diff size\t2026-12-05T07:36:28.9091604Z 差分は401行で、上限400行を超えている",
    "Quality\tHarness, lint, boundaries, types and Vitest\t2026-12-05T07:37:30.6697131Z ##[error]scripts/trial-lint-and-type.ts(1,14): error TS2322",
  ].join("\n");
  const json = failureJson(log);
  assert.equal(json.check, "diff-size");
  assert.equal(json.layer, "static");
  assert.match(json.message, /401行/);
  const typed = failureJson(log.split("\n")[1]);
  assert.equal(typed.path, "scripts/trial-lint-and-type.ts");
  assert.equal(typed.line, 1);
});

test("整形の失敗は、ファイルとprettier --writeを理由にする", () => {
  const log = [
    "\u001b[33m[warn]\u001b[39m scripts/trial-devin-format.mjs",
    "[warn] Code style issues found in the above file. Run Prettier with --write to fix.",
  ].join("\n");
  const json = failureJson(log);
  assert.equal(json.check, "format");
  assert.equal(json.path, "scripts/trial-devin-format.mjs");
  assert.match(
    json.message,
    /prettier --write scripts\/trial-devin-format\.mjs/,
  );
});

test("eslintと型と試験の行から、検査名を読む", () => {
  const lint = failureJson(
    "src/a.ts\n  3:1  error  Unexpected debugger  no-debugger",
  );
  assert.equal(lint.check, "lint");
  assert.equal(lint.path, "src/a.ts");
  const typed = failureJson("scripts/a.ts(2,1): error TS2322: bad");
  assert.equal(typed.check, "type-check");
  assert.equal(typed.line, 2);
  const testFailure = failureJson(
    "FAIL tests/a.test.ts\nAssertionError: expected 1 to be 2",
  );
  assert.equal(testFailure.check, "test");
  assert.equal(testFailure.layer, "dynamic");
});

test("読めない失敗でも、理由を空にしない", () => {
  const json = failureJson("##[group]Run something\n最後の行です");
  assert.notEqual(json.message, "失敗の行が無い");
  assert.match(json.message, /最後の行です/);
  assert.equal(failureJson("").message, "ログを読めなかった");
});

test("整形が複数ファイルでも、20件までと残り件数を書く", () => {
  const names = Array.from(
    { length: 21 },
    (_, i) => `[warn] scripts/f${i}.mjs`,
  );
  const json = failureJson(
    names.concat("[warn] Code style issues found").join("\n"),
  );
  assert.equal(json.check, "format");
  assert.match(json.message, /scripts\/f0\.mjs/);
  assert.match(json.message, /scripts\/f19\.mjs/);
  assert.match(json.message, /ほか1件/);
  assert.equal(json.message.includes("scripts/f20.mjs"), false);
});

test("読めない失敗の理由も伏字にする", () => {
  const token = "gh" + "p_" + "b".repeat(20);
  const json = failureJson(`command output: ${token}`);
  assert.equal(json.message.includes(token), false);
  assert.match(json.message, /\[redacted\]/);
});

test("整形の失敗は、warnのファイルを場所にする", () => {
  const log = [
    "[warn] scripts/trial-prettier-break.mjs",
    "[warn] Code style issues found in the above file.",
  ].join("\n");
  const json = failureJson(log);
  assert.equal(json.check, "format");
  assert.equal(json.path, "scripts/trial-prettier-break.mjs");
  assert.equal(json.line, null);
});

test("秘密が見つからなかった、という成功の文は失敗にしない", () => {
  const log = [
    "2026-12-05T07:45:20.0000000Z 秘密の値の形は見つからなかった",
    "2026-12-05T07:45:34.8552308Z 依存の比較に失敗した: 403",
  ].join("\n");
  const json = failureJson(log);
  assert.equal(json.check, "dependency");
  assert.match(json.message, /依存の比較に失敗した: 403/);
  assert.equal(json.path, null);
});

test("インストールの行にあるprettierでは、整形の失敗と取り違えない", () => {
  const log = [
    "2026-12-05T07:45:01.5472316Z + prettier 3.6.2",
    "2026-12-05T07:45:01.5679150Z ##[group]Run pnpm format:check",
    "2026-12-05T07:45:02.0037924Z All matched files use Prettier code style!",
    "2026-12-05T07:45:34.8552308Z 依存の比較に失敗した: 403",
  ].join("\n");
  const json = failureJson(log);
  assert.equal(json.check, "dependency");
  assert.match(json.message, /依存の比較に失敗した: 403/);
});

test("通った試験の名前では、依存の失敗と取り違えない", () => {
  const log = [
    "2026-12-05T07:45:06.7466994Z ✔ 追加した依存のライセンスとhigh以上だけを落とす",
    "2026-12-05T07:45:34.8552308Z 依存の比較に失敗した: 403",
    "2026-12-05T07:45:34.8895810Z ##[error]Process completed with exit code 1.",
  ].join("\n");
  const json = failureJson(`\uFEFF${log}`);
  assert.equal(json.check, "dependency");
  assert.equal(json.layer, "static");
  assert.match(json.message, /依存の比較に失敗した: 403/);
  assert.equal(json.path, null);
  assert.equal(json.line, null);
});

test("lintの集計行より、その前の診断を理由にする", () => {
  const first = [
    "── gate: lint",
    "##[error]src/a.ts:1:1 error one",
    "##[error]src/b.ts:2:1 error two",
    "✗ FAIL: lint",
  ].join("\n");
  const second = [
    "── gate: lint",
    "##[error]src/b.ts:2:1 error two",
    "✗ FAIL: lint",
  ].join("\n");
  const one = failureJson(first);
  const two = failureJson(second);
  assert.equal(one.check, "lint");
  assert.match(one.message, /src\/a\.ts:1:1 error one/);
  assert.equal(one.path, "src/a.ts");
  assert.equal(one.line, 1);
  assert.match(two.message, /src\/b\.ts:2:1 error two/);
  assert.notEqual(one.message, two.message);
});

test("依存のライセンス違反は、パッケージごとに理由が変わる", () => {
  const exit = "##[error]Process completed with exit code 1.";
  const one = failureJson(["pkg-a: license unknown", exit].join("\n"));
  const two = failureJson(["pkg-b: license GPL-3.0-only", exit].join("\n"));
  assert.equal(one.check, "dependency");
  assert.equal(one.layer, "static");
  assert.match(one.message, /pkg-a: license unknown/);
  assert.match(two.message, /pkg-b: license GPL-3.0-only/);
  assert.notEqual(one.message, two.message);
});

test("トークンの形は理由に残さない", () => {
  const token = "gh" + "p_" + "a".repeat(20);
  const json = failureJson(`error ${token} src/example.ts:1`);
  assert.equal(json.message.includes(token), false);
  assert.match(json.message, /\[redacted\]/);
});

test("no-debuggerは、eslint --fixを理由にしない", () => {
  const log = [
    "/home/runner/work/yoin/yoin/scripts/trial-lint.mjs",
    "  1:1  error  Unexpected 'debugger' statement  no-debugger",
    "✖ 1 problem (1 error, 0 warnings)",
  ].join("\n");
  const json = failureJson(log);
  assert.equal(json.check, "lint");
  assert.equal(json.layer, "static");
  assert.equal(json.path, "scripts/trial-lint.mjs");
  assert.equal(json.line, 1);
  assert.equal(json.message.includes("pnpm exec eslint --fix"), false);
  assert.equal(
    json.message,
    "規則no-debuggerは--fixで直らない。手で直さず止まって持ち主に聞く。",
  );
});

test("直らないlintは、eslint --fixを理由にしない", () => {
  const log = [
    "src/a.ts",
    "  4:1  error  Unreachable code  no-unreachable",
    "src/b.ts",
    "  2:1  error  element types  boundaries/element-types",
  ].join("\n");
  const json = failureJson(log);
  assert.equal(json.check, "lint");
  assert.equal(json.path, "src/a.ts");
  assert.equal(json.line, 4);
  assert.equal(json.message.includes("pnpm exec eslint --fix"), false);
  assert.equal(
    json.message,
    "規則no-unreachable、boundaries/element-typesは--fixで直らない。手で直さず止まって持ち主に聞く。",
  );
});

test("lintの--fixは直せるファイルを20件まで書く", () => {
  FIXABLE_LINT_RULES.add("future-fix");
  try {
    const lines = [];
    for (let i = 0; i < 21; i += 1) {
      lines.push(`/home/runner/work/yoin/yoin/scripts/f${i}.mjs`);
      lines.push("  1:1  error  needs a fixer  future-fix");
    }
    lines.push("apps/web/src/stuck.ts");
    lines.push("  2:1  error  Unreachable code  no-unreachable");
    const json = failureJson(lines.join("\n"));
    assert.equal(json.path, "scripts/f0.mjs");
    assert.match(json.message, /直せる規則はfuture-fix。直らない規則はno-unreachable。/);
    assert.match(json.message, /pnpm exec eslint --fix 'scripts\/f0\.mjs'/);
    assert.match(json.message, /'scripts\/f19\.mjs'/);
    assert.equal(json.message.includes("scripts/f20.mjs"), false);
    assert.match(json.message, /ほか1件/);
    assert.equal(json.message.includes("apps/web/src/stuck.ts"), false);
  } finally {
    FIXABLE_LINT_RULES.delete("future-fix");
  }
});

test("lintの理由に、ログのトークンを残さない", () => {
  const token = "gh" + "p_" + "c".repeat(20);
  const described = failureJson(
    [
      "scripts/a.mjs",
      `  1:1  error  Unexpected ${token} statement  no-debugger`,
    ].join("\n"),
  );
  assert.equal(described.message.includes(token), false);
  assert.equal(described.message.includes("pnpm exec eslint --fix"), false);
  assert.equal(
    described.message,
    "規則no-debuggerは--fixで直らない。手で直さず止まって持ち主に聞く。",
  );
  const named = failureJson(
    ["scripts/a.mjs", `  1:1  error  nope  ${token}`].join("\n"),
  );
  assert.equal(named.message.includes(token), false);
  assert.match(named.message, /\[redacted\]/);
  assert.equal(named.message.includes("pnpm exec eslint --fix"), false);
});

test("動的ルートだけのlintは、そのファイルを場所にする", () => {
  const log = [
    "/home/runner/work/yoin/yoin/apps/web/src/app/[groupId]/page.tsx",
    "  8:3  error  Unexpected 'debugger' statement  no-debugger",
  ].join("\n");
  const json = failureJson(log);
  assert.equal(json.path, "apps/web/src/app/[groupId]/page.tsx");
  assert.equal(json.line, 8);
  assert.equal(json.message.includes("pnpm exec eslint --fix"), false);
});

test("動的ルートの診断を、前のファイルに付けない", () => {
  FIXABLE_LINT_RULES.add("future-fix");
  try {
    const log = [
      "src/a.ts",
      "  1:1  error  Unreachable code  no-unreachable",
      "apps/web/src/app/[groupId]/page.tsx",
      "  4:1  error  needs a fixer  future-fix",
    ].join("\n");
    const json = failureJson(log);
    assert.equal(json.path, "apps/web/src/app/[groupId]/page.tsx");
    assert.match(
      json.message,
      /eslint --fix 'apps\/web\/src\/app\/\[groupId\]\/page\.tsx'/,
    );
    assert.equal(json.message.includes("src/a.ts"), false);
  } finally {
    FIXABLE_LINT_RULES.delete("future-fix");
  }
});

test("読めない見出しの診断を、前のファイルに付けない", () => {
  FIXABLE_LINT_RULES.add("future-fix");
  try {
    const log = [
      "src/a.ts",
      "  1:1  error  needs a fixer  future-fix",
      "src/not a path [group]/oops",
      "  4:1  error  needs a fixer  future-fix",
    ].join("\n");
    const json = failureJson(log);
    assert.equal(json.path, "src/a.ts");
    assert.match(json.message, /eslint --fix 'src\/a\.ts'/);
    assert.equal(json.message.includes("'src/a.ts' '"), false);
  } finally {
    FIXABLE_LINT_RULES.delete("future-fix");
  }
});

test("許可リストは、実物のeslint --fixで消える規則だけ", () => {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const file = join(root, "scripts", `.tmp-lint-allowlist-${process.pid}.mjs`);
  try {
    writeFileSync(file, "debugger;\n");
    assert.match(runEslint(root, [file]), /no-debugger/);
    runEslint(root, ["--fix", file]);
    assert.match(readFileSync(file, "utf8"), /debugger/);
    assert.equal(FIXABLE_LINT_RULES.has("no-debugger"), false);
    assert.equal(FIXABLE_LINT_RULES.has("no-unreachable"), false);
    if (FIXABLE_LINT_RULES.size > 0) {
      assert.fail("許可リストに足した規則は、この試験で--fixを確かめる");
    }
  } finally {
    rmSync(file, { force: true });
  }
});

function runEslint(root, args) {
  try {
    return execFileSync("pnpm", ["exec", "eslint", ...args], {
      cwd: root,
      encoding: "utf8",
    });
  } catch (error) {
    return `${error.stdout || ""}${error.stderr || ""}`;
  }
}
