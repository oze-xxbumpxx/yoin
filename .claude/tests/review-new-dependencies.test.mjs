import assert from "node:assert/strict";
import { test } from "node:test";
import {
  graphDisabled,
  licenseAllowed,
  violations,
} from "../../scripts/review-new-dependencies.mjs";

test("許可したライセンスは通り、GPLと空は落ちる", () => {
  assert.equal(licenseAllowed("MIT"), true);
  assert.equal(licenseAllowed("MIT OR Apache-2.0"), true);
  assert.equal(licenseAllowed("GPL-3.0-only"), false);
  assert.equal(licenseAllowed("GPL-3.0 OR MIT"), false);
  assert.equal(licenseAllowed(""), false);
});

test("追加した依存のライセンスとhigh以上だけを落とす", () => {
  const problems = violations([
    {
      change_type: "added",
      name: "left-pad",
      version: "1.0.0",
      license: "MIT",
      vulnerabilities: [],
    },
    {
      change_type: "added",
      name: "bad",
      version: "1.0.0",
      license: "GPL-3.0-only",
      vulnerabilities: [{ severity: "low" }],
    },
    {
      change_type: "added",
      name: "hole",
      version: "2.0.0",
      license: "ISC",
      vulnerabilities: [{ severity: "high" }],
    },
    {
      change_type: "removed",
      name: "old",
      version: "1.0.0",
      license: "GPL-3.0-only",
      vulnerabilities: [{ severity: "critical" }],
    },
  ]);
  assert.deepEqual(problems, [
    "bad@1.0.0: license GPL-3.0-only",
    "hole@2.0.0: high",
  ]);
});

test("依存関係グラフが無効な応答だけをスキップと判定する", () => {
  assert.equal(
    graphDisabled(403, "Dependency review is not supported on this repository"),
    true,
  );
  assert.equal(graphDisabled(404, "Dependency graph is disabled"), true);
  assert.equal(
    graphDisabled(403, '{"message":"Forbidden","status":"403"}'),
    true,
  );
  assert.equal(
    graphDisabled(403, "Resource not accessible by integration"),
    false,
  );
  assert.equal(
    graphDisabled(403, '{"message":"API rate limit exceeded"}'),
    false,
  );
  assert.equal(graphDisabled(401, "Bad credentials"), false);
  assert.equal(graphDisabled(500, "not supported"), false);
});
