import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { queryOrMissing } from "../../src/app/app-cache";

function read(path: string) {
  return readFileSync(path, "utf8");
}

describe("screens drop missing cached data and keep failure guidance", () => {
  it("turns a missing result into null and rethrows other failures", async () => {
    await expect(queryOrMissing(async () => "kept", () => false)).resolves.toBe("kept");
    await expect(queryOrMissing(async () => {
      throw new Error("missing");
    }, () => true)).resolves.toBeNull();
    await expect(queryOrMissing(async () => {
      throw new Error("network");
    }, () => false)).rejects.toThrow("network");
  });

  it("loads home, concert list, and concert detail through queryOrMissing", () => {
    expect(read("apps/web/src/app/home.tsx")).toContain("queryOrMissing");
    expect(read("apps/web/src/app/concert-list.tsx")).toContain("queryOrMissing");
    expect(read("apps/web/src/app/concert-detail.tsx")).toContain("queryOrMissing");
  });

  it("keeps the tests that a later failure does not restore data hidden by not_found", () => {
    expect(read("apps/web/tests/ticket-home.test.tsx"))
      .toContain("does not bring back the cached home when a failure follows not_found");
    expect(read("apps/web/tests/app/concert-list.test.tsx"))
      .toContain("does not bring back a cached list when a failure follows not_found");
    expect(read("apps/web/tests/app/concert-detail.test.tsx"))
      .toContain("does not bring back a cached concert when a failure follows not_found");
  });

  it("keeps recovery errors on the screen state and clears them after leaving", () => {
    const source = read("apps/web/src/app/recovery.tsx");
    expect(source).toContain("type RecoveryProgress = { token: string }");
    expect(source).toContain("const [message, setMessage] = useState<string | null>(null)");
    expect(read("apps/web/tests/app/registration-screens.test.tsx"))
      .toContain("clears a cancellation message after leaving and reopening the recovery link");
    expect(read("apps/web/tests/app/registration-screens.test.tsx"))
      .toContain("moves to login without reregistering when groups cannot load after recovery");
  });

  it("keeps the merch edit back button disabled while the item save is pending", () => {
    expect(read("apps/web/src/app/merch-list.tsx"))
      .toContain('disabled={pending && pendingAction === "item"}');
    expect(read("apps/web/tests/app/merch-list.test.tsx")).toContain("backButton.disabled).toBe(true)");
  });
});
