import { describe, expect, it } from "vitest";
import { newRequestId } from "../../../apps/web/src/app/registration-screen.tsx";
import { isUuid7, newUuid7 } from "../../../src/contexts/group/registration-secrets.ts";

describe("request ids", () => {
  it("accepts both the screen id and the server id as uuid7", () => {
    const now = 1_700_000_000_000;
    expect(isUuid7(newRequestId(now))).toBe(true);
    expect(isUuid7(newUuid7(now))).toBe(true);
    expect(isUuid7(newRequestId())).toBe(true);
    expect(isUuid7(newUuid7(Date.now()))).toBe(true);
    for (let index = 0; index < 8; index += 1) {
      expect(isUuid7(newRequestId(now + index))).toBe(true);
      expect(isUuid7(newUuid7(now + index))).toBe(true);
    }
  });

  it("rejects an id whose version or variant bits are not uuid7", () => {
    expect(isUuid7("01936a5c-7c00-7000-8000-000000000000")).toBe(true);
    expect(isUuid7("01936a5c-7c00-4000-8000-000000000000")).toBe(false);
    expect(isUuid7("01936a5c-7c00-7000-7000-000000000000")).toBe(false);
    expect(isUuid7("not-a-uuid")).toBe(false);
  });
});
