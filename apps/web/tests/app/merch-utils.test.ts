import { afterEach, describe, expect, it, vi } from "vitest";
import type { MerchDraft } from "../../src/app/merch-api";
import {
  createMerchPreviewUrl,
  merchDraftMatchesConcert,
  merchImageLimitError,
  parseMerchPrice,
} from "../../src/app/merch-utils";
import { RegistrationError } from "../../src/app/registration";
import type { ConcertDetail } from "../../src/app/registration";

const concertId = "00000000-0000-7000-8000-000000000101";
const otherConcertId = "00000000-0000-7000-8000-000000000102";
const tourId = "00000000-0000-7000-8000-000000000201";
const otherTourId = "00000000-0000-7000-8000-000000000202";
const priceError = "価格は0〜999,999円で入力してください。";

function concert(tour: ConcertDetail["tour"]): ConcertDetail {
  return {
    id: concertId,
    title: "春の公演",
    date: "2026-04-01",
    doorsOpenAt: null,
    startsAt: null,
    officialUrl: null,
    venue: { id: "venue", name: "会場", nearestStation: null, memo: null },
    artists: [],
    tour,
    setlistCount: 0,
    blockers: { ticketApplications: 0, setlistItems: 0, attendances: 0, merchItems: 0, merchLists: 0 },
    changed: null,
    changedAt: null,
  };
}

function draft(owner: MerchDraft["owner"]): MerchDraft {
  return {
    id: "draft",
    name: "Tシャツ",
    price: 1000,
    owner,
    imageUrl: null,
    createdAt: "2026-04-01T00:00:00.000Z",
  };
}

describe("parseMerchPrice", () => {
  it("treats empty and blank input as no price", () => {
    expect(parseMerchPrice("")).toEqual({ price: null, error: null });
    expect(parseMerchPrice("   ")).toEqual({ price: null, error: null });
  });

  it("accepts 0 and the upper bound 999999", () => {
    expect(parseMerchPrice("0")).toEqual({ price: 0, error: null });
    expect(parseMerchPrice(" 5000 ")).toEqual({ price: 5000, error: null });
    expect(parseMerchPrice("999999")).toEqual({ price: 999_999, error: null });
  });

  it("rejects non-digits and values over 999999", () => {
    expect(parseMerchPrice("12a")).toEqual({ price: null, error: priceError });
    expect(parseMerchPrice("12.5")).toEqual({ price: null, error: priceError });
    expect(parseMerchPrice("-1")).toEqual({ price: null, error: priceError });
    expect(parseMerchPrice("1000000")).toEqual({ price: null, error: priceError });
  });
});

describe("merchImageLimitError", () => {
  it("matches only RegistrationError with limit_reached", () => {
    expect(merchImageLimitError(new RegistrationError(429, "limit_reached"))).toBe(true);
    expect(merchImageLimitError(new RegistrationError(404, "not_found"))).toBe(false);
    expect(merchImageLimitError(new Error("limit_reached"))).toBe(false);
  });
});

describe("merchDraftMatchesConcert", () => {
  it("matches a concert draft only to that concert", () => {
    const current = concert({ id: tourId, name: "春ツアー", merchSalesInfo: null, officialUrl: null });
    expect(merchDraftMatchesConcert(draft({ kind: "concert", id: concertId }), current)).toBe(true);
    expect(merchDraftMatchesConcert(draft({ kind: "concert", id: otherConcertId }), current)).toBe(false);
  });

  it("matches a tour draft only when the concert belongs to that tour", () => {
    const withTour = concert({ id: tourId, name: "春ツアー", merchSalesInfo: null, officialUrl: null });
    expect(merchDraftMatchesConcert(draft({ kind: "tour", id: tourId }), withTour)).toBe(true);
    expect(merchDraftMatchesConcert(draft({ kind: "tour", id: otherTourId }), withTour)).toBe(false);
    expect(merchDraftMatchesConcert(draft({ kind: "tour", id: tourId }), concert(null))).toBe(false);
  });
});

describe("createMerchPreviewUrl", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("returns the object URL when createObjectURL is available", () => {
    const blob = new Blob(["image"], { type: "image/jpeg" });
    const createObjectURL = vi.fn(() => "blob:preview");
    vi.stubGlobal("URL", { createObjectURL });
    expect(createMerchPreviewUrl(blob)).toBe("blob:preview");
    expect(createObjectURL).toHaveBeenCalledWith(blob);
  });

  it("returns null when createObjectURL is missing or throws", () => {
    const blob = new Blob(["image"], { type: "image/jpeg" });
    vi.stubGlobal("URL", {});
    expect(createMerchPreviewUrl(blob)).toBeNull();
    vi.stubGlobal("URL", {
      createObjectURL: () => {
        throw new Error("blocked");
      },
    });
    expect(createMerchPreviewUrl(blob)).toBeNull();
  });
});
