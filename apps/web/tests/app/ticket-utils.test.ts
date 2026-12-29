import { describe, expect, it } from "vitest";
import { concertDaysRemaining, validateTicketDates } from "../../src/app/ticket-utils";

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


const hour = 60 * 60_000;
const day = 24 * hour;

function iso(timestamp: number) {
  return new Date(timestamp).toISOString();
}

function japanDateText(timestamp: number) {
  return new Date(timestamp + 9 * hour).toISOString().slice(0, 10);
}

function nextDateText(date: string) {
  const [year, month, dayOfMonth] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, dayOfMonth + 1)).toISOString().slice(0, 10);
}

describe("validateTicketDates", () => {
  it("rejects the exact current time and earlier times, and accepts future or empty values", () => {
    const now = Date.now();
    const concertDate = japanDateText(now + 30 * day);
    const values = {
      resultAnnouncedAt: null,
      paymentDeadline: iso(now),
      pickupStartsAt: iso(now - 1),
    };
    expect(validateTicketDates(values, { concertDate, now })).toEqual([
      { path: "paymentDeadline", reason: "past" },
      { path: "pickupStartsAt", reason: "past" },
    ]);
    expect(validateTicketDates({
      resultAnnouncedAt: null,
      paymentDeadline: iso(now + 1),
      pickupStartsAt: null,
    }, { concertDate, now })).toEqual([]);
  });

  it("keeps the concert day and result time as boundaries", () => {
    const now = Date.now();
    const concertDate = japanDateText(now + 30 * day);
    expect(validateTicketDates({
      resultAnnouncedAt: null,
      paymentDeadline: `${concertDate}T23:59:59+09:00`,
      pickupStartsAt: null,
    }, { concertDate, now })).toEqual([]);
    expect(validateTicketDates({
      resultAnnouncedAt: null,
      paymentDeadline: `${nextDateText(concertDate)}T00:00:00+09:00`,
      pickupStartsAt: null,
    }, { concertDate, now })).toEqual([{ path: "paymentDeadline", reason: "after_concert" }]);

    const resultAt = now + 5 * day;
    expect(validateTicketDates({
      resultAnnouncedAt: iso(resultAt),
      paymentDeadline: iso(resultAt),
      pickupStartsAt: iso(resultAt),
    }, { concertDate, now })).toEqual([]);
    expect(validateTicketDates({
      resultAnnouncedAt: iso(resultAt),
      paymentDeadline: iso(resultAt - 1),
      pickupStartsAt: null,
    }, { concertDate, now })).toEqual([{ path: "paymentDeadline", reason: "before_result" }]);
  });

  it("checks only changed values when editing, except for before_result pairs", () => {
    const now = Date.now();
    const concertDate = japanDateText(now - day);
    const initial = {
      resultAnnouncedAt: iso(now + 2 * day),
      paymentDeadline: iso(now + 3 * day),
      pickupStartsAt: iso(now - hour),
    };
    expect(validateTicketDates(initial, { concertDate, now, initial })).toEqual([]);
    expect(validateTicketDates({ ...initial, paymentDeadline: iso(now + 3 * day + 1) }, { concertDate, now, initial }))
      .toEqual([{ path: "paymentDeadline", reason: "after_concert" }]);
    expect(validateTicketDates({ ...initial, pickupStartsAt: iso(now - 2 * hour) }, { concertDate, now, initial }))
      .toEqual(expect.arrayContaining([{ path: "pickupStartsAt", reason: "past" }]));

    const movedResult = { ...initial, resultAnnouncedAt: iso(now + 4 * day) };
    expect(validateTicketDates(movedResult, { concertDate: japanDateText(now + 30 * day), now, initial }))
      .toEqual([
        { path: "paymentDeadline", reason: "before_result" },
        { path: "pickupStartsAt", reason: "before_result" },
      ]);
  });
});
