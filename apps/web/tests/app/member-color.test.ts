import { describe, expect, it } from "vitest";
import { memberColor, memberColors, memberRingGradient } from "../../src/app/member-color";

const firstId = "018f0c1a-0000-7000-8000-000000000001";
const secondId = "018f0c1a-0000-7000-8000-000000000002";
const laterId = "018f0c1a-0001-7000-8000-000000000001";

describe("memberColor", () => {
  it("returns the same member color for the same user ID", () => {
    expect(memberColor(firstId)).toBe(memberColor(firstId));
    expect(memberColors).toContain(memberColor(firstId));
    expect(memberColors).toContain(memberColor("018f0c2e-72e0-7000-9000-0123456789ab"));
  });

  it("hashes the whole UTF-8 string instead of reading only the UUID suffix", () => {
    expect(memberColor(firstId)).toBe("#283593");
    expect(memberColor(secondId)).toBe("#AD1457");
    expect(memberColor(laterId)).toBe("#2E7D32");
    expect(memberColor(firstId)).not.toBe(memberColor(laterId));
  });
});

describe("memberRingGradient", () => {
  it("lays out member colors in the received order with equal angles", () => {
    expect(memberRingGradient([firstId, secondId, laterId])).toBe(
      "conic-gradient(#283593 0deg 120deg, #AD1457 120deg 240deg, #2E7D32 240deg 360deg)",
    );
    expect(memberRingGradient([secondId, firstId, laterId])).toBe(
      "conic-gradient(#AD1457 0deg 120deg, #283593 120deg 240deg, #2E7D32 240deg 360deg)",
    );
  });

  it("returns a transparent ring for no members", () => {
    expect(memberRingGradient([])).toBe("conic-gradient(transparent 0deg 360deg)");
  });
});
