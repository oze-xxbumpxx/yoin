import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { Linter } from "eslint";
import tsParser from "@typescript-eslint/parser";
import config, {
  MAX_SOURCE_LINES,
  grandfatheredLongFiles,
} from "../../eslint.config.mjs";

function countedOverLimit(filePath) {
  const linter = new Linter({ configType: "flat" });
  const limited = config.find((block) => Array.isArray(block.rules?.["max-lines"]));
  const messages = linter.verify(
    readFileSync(filePath, "utf8"),
    [
      {
        files: ["**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"],
        languageOptions: {
          parser: tsParser,
          parserOptions: {
            ecmaVersion: "latest",
            sourceType: "module",
            ecmaFeatures: { jsx: true },
          },
        },
        rules: { "max-lines": limited.rules["max-lines"] },
      },
    ],
    { filename: filePath },
  );
  return messages.some((message) => message.ruleId === "max-lines");
}

test("既存超過の一覧は、今も上限を超えるファイルだけ", () => {
  assert.equal(MAX_SOURCE_LINES, 400);
  assert.equal(
    new Set(grandfatheredLongFiles).size,
    grandfatheredLongFiles.length,
  );

  const limited = config.find((block) => Array.isArray(block.rules?.["max-lines"]));
  const exempt = config.find((block) => block.rules?.["max-lines"] === "off");
  assert.ok(limited);
  assert.ok(exempt);
  assert.ok(config.indexOf(exempt) > config.indexOf(limited));
  assert.deepEqual(limited.rules["max-lines"], [
    "error",
    { max: 400, skipBlankLines: true, skipComments: true },
  ]);
  assert.deepEqual(exempt.files, grandfatheredLongFiles);

  const missing = grandfatheredLongFiles.filter((filePath) => !existsSync(filePath));
  assert.deepEqual(missing, [], "無いファイルは一覧から外す");
  const stale = grandfatheredLongFiles.filter(
    (filePath) => !countedOverLimit(filePath),
  );
  assert.deepEqual(
    stale,
    [],
    "上限以下になったファイルは、一覧から外す",
  );
});
