import { describe, expect, it } from "vitest";
import { errorKind, installErrorLogRedaction, redactConsoleErrorArgs } from "../src/error-log-redaction.ts";

function targetConsole() {
  const calls: unknown[][] = [];
  return {
    calls,
    target: {
      error: (...args: unknown[]) => {
        calls.push(args);
      },
    },
  };
}

describe("error log redaction", () => {
  it("replaces an Error with its classification and keeps values out of the output", () => {
    const secret = "secret-marker-in-error";
    const error = new Error(secret);
    error.cause = { params: [secret] };

    expect(redactConsoleErrorArgs([error])).toEqual(["unhandled_error:Error"]);
    expect(JSON.stringify(redactConsoleErrorArgs([error]))).not.toContain(secret);
  });

  it("keeps fixed classification labels unchanged", () => {
    expect(redactConsoleErrorArgs(["erasure_queue_send_failed"])).toEqual(["erasure_queue_send_failed"]);
    expect(redactConsoleErrorArgs(["recovery_reconciliation_attention", { count: 2 }])).toEqual([
      "recovery_reconciliation_attention",
      { count: 2 },
    ]);
  });

  it("redacts error-like objects passed after a fixed label", () => {
    const secret = "secret-marker-in-queue-error";
    expect(redactConsoleErrorArgs(["[void] queue failed", new TypeError(secret)])).toEqual([
      "[void] queue failed",
      "unhandled_error:TypeError",
    ]);
  });

  it("installs the redaction once on a console-like object", () => {
    const { calls, target } = targetConsole();
    installErrorLogRedaction(target);
    installErrorLogRedaction(target);
    target.error(new Error("secret-marker-in-console"));

    expect(calls).toEqual([["unhandled_error:Error"]]);
  });

  it("uses a known class name when the instance name stays generic", () => {
    class DrizzleQueryError extends Error {}
    expect(errorKind(new DrizzleQueryError("secret-marker-in-class"))).toBe("DrizzleQueryError");
  });

  it("uses a generic classification for a custom or unsafe error name", () => {
    const error = new Error("secret-marker-in-name");
    error.name = "secretMarkerName";

    expect(errorKind(error)).toBe("Error");
  });
});
