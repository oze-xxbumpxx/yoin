import { describe, expect, it } from "vitest";
import { concertDaysRemaining } from "../../src/app/ticket-utils";

describe("concertDaysRemaining", () => {
  it("counts Japan-local calendar dates across the midnight boundary", () => {
    expect(concertDaysRemaining("2027-01-18", Date.parse("2027-01-17T23:59:59.999+09:00"))).toBe(1);
    expect(concertDaysRemaining("2027-01-18", Date.parse("2027-01-18T00:00:00+09:00"))).toBe(0);
    expect(concertDaysRemaining("2027-01-18", Date.parse("2027-01-18T23:59:59.999+09:00"))).toBe(0);
    expect(concertDaysRemaining("2027-01-18", Date.parse("2027-01-19T00:00:00+09:00"))).toBe(-1);
  });

  it("keeps seven days as an ordinary count and counts previous days as negative", () => {
    expect(concertDaysRemaining("2027-01-18", Date.parse("2027-01-11T00:00:00+09:00"))).toBe(7);
    expect(concertDaysRemaining("2027-01-18", Date.parse("2027-01-10T23:59:59.999+09:00"))).toBe(8);
    expect(concertDaysRemaining("2027-01-18", Date.parse("2027-01-20T12:00:00+09:00"))).toBe(-2);
  });
});
