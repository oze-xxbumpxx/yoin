import assert from "node:assert/strict";
import { test } from "node:test";

test("見本。通常のpnpm testには含めない", () => {
  assert.equal(1, 2);
});
