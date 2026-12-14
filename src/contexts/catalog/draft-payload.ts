import {
  artistsMaxLength,
  fields,
  invalid,
  lengthLimit,
  memoMaxLength,
  nameMaxLength,
  optionalText,
  requiredText,
  validDate,
  validTime,
  validUrl,
} from "./shared.ts";
import type { LimitValidation } from "./shared.ts";
import { isUuid7 } from "../group/index.ts";

type ExistingVenueInput = { venueId: string };
type NewVenueInput = { name: string; nearestStation: string | null; memo: string | null };
export type VenueInput = ExistingVenueInput | NewVenueInput;
export type ArtistInput = { artistId: string } | { name: string };
export type ConcertDraftConcert = {
  title: string | null;
  date: string | null;
  doorsOpenAt: string | null;
  startsAt: string | null;
  officialUrl: string | null;
  venue: VenueInput | null;
  artists: ArtistInput[];
};
export type TourInput = { tourId: string } | {
  name: string;
  merchSalesInfo: string | null;
  officialUrl: string | null;
};
export type ConcertDraftPayload = {
  tour: TourInput | null;
  concerts: ConcertDraftConcert[];
};
export type ConcertDraft = ConcertDraftPayload & { id: string; createdAt: number };

export const draftFields = ["title", "date", "doorsOpenAt", "startsAt", "officialUrl", "venue", "artists"] as const;
export const createFields = ["id", "tour", "concerts", ...draftFields] as const;
export const draftUpdateFields = ["tour", "concerts", ...draftFields] as const;
export const concertsMaxLength = 50;

function objectFields(input: unknown, allowed: readonly string[], path: string): Record<string, unknown> {
  if (input === null || typeof input !== "object" || Array.isArray(input)) invalid(path);
  const record = input as Record<string, unknown>;
  if (Object.keys(record).some((key) => !allowed.includes(key))) invalid(path);
  return record;
}

function venueInput(value: unknown, mode: LimitValidation, path: string): VenueInput | null {
  if (value === undefined || value === null) return null;
  const record = objectFields(value, ["venueId", "name", "nearestStation", "memo"], path);
  if ("venueId" in record) {
    if ("name" in record || "nearestStation" in record || "memo" in record) invalid(path);
    if (!isUuid7(record.venueId)) invalid(`${path}.venueId`);
    return { venueId: record.venueId };
  }
  return {
    name: requiredText(record.name, `${path}.name`, lengthLimit(mode, nameMaxLength)),
    nearestStation: optionalText(record.nearestStation, `${path}.nearestStation`, lengthLimit(mode, nameMaxLength)),
    memo: optionalText(record.memo, `${path}.memo`, lengthLimit(mode, memoMaxLength)),
  };
}

function artistInput(value: unknown, index: number, mode: LimitValidation, path: string): ArtistInput {
  const itemPath = `${path}.${index}`;
  const record = objectFields(value, ["artistId", "name"], itemPath);
  if ("artistId" in record) {
    if ("name" in record) invalid(itemPath);
    if (!isUuid7(record.artistId)) invalid(`${itemPath}.artistId`);
    return { artistId: record.artistId };
  }
  return { name: requiredText(record.name, `${itemPath}.name`, lengthLimit(mode, nameMaxLength)) };
}

function artistsInput(value: unknown, mode: LimitValidation, path: string): ArtistInput[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) invalid(path);
  if (mode === "strict" && value.length > artistsMaxLength) invalid(path, "too_big");
  return value.map((artist, index) => artistInput(artist, index, mode, path));
}

function concertFrom(
  input: unknown,
  base: ConcertDraftConcert | undefined,
  mode: LimitValidation,
  path: string,
): ConcertDraftConcert {
  const record = objectFields(input, draftFields, path);
  const useBase = base !== undefined;
  const value = <T>(key: keyof ConcertDraftConcert, read: (value: unknown, path: string) => T, fallback: T): T => {
    if (key in record) return read(record[key], `${path}.${key}`);
    return useBase ? base[key] as T : fallback;
  };
  return {
    title: value("title", (title, itemPath) => optionalText(title, itemPath, lengthLimit(mode, nameMaxLength)), null),
    date: value("date", validDate, null),
    doorsOpenAt: value("doorsOpenAt", validTime, null),
    startsAt: value("startsAt", validTime, null),
    officialUrl: value("officialUrl", (url, itemPath) => validUrl(url, itemPath, mode), null),
    venue: value("venue", (venue, itemPath) => venueInput(venue, mode, itemPath), null),
    artists: value("artists", (artists, itemPath) => artistsInput(artists, mode, itemPath), []),
  };
}

function tourInput(value: unknown, mode: LimitValidation): TourInput | null {
  if (value === undefined || value === null) return null;
  const record = objectFields(value, ["tourId", "name", "merchSalesInfo", "officialUrl"], "tour");
  if ("tourId" in record) {
    if ("name" in record || "merchSalesInfo" in record || "officialUrl" in record) invalid("tour");
    if (!isUuid7(record.tourId)) invalid("tour.tourId");
    return { tourId: record.tourId };
  }
  return {
    name: requiredText(record.name, "tour.name", lengthLimit(mode, nameMaxLength)),
    merchSalesInfo: optionalText(record.merchSalesInfo, "tour.merchSalesInfo", lengthLimit(mode, memoMaxLength)),
    officialUrl: validUrl(record.officialUrl, "tour.officialUrl", mode),
  };
}

function concertsInput(value: unknown, mode: LimitValidation): ConcertDraftConcert[] {
  if (!Array.isArray(value)) invalid("concerts");
  if (value.length === 0) invalid("concerts", "required");
  if (value.length > concertsMaxLength) invalid("concerts", "too_big");
  return value.map((concert, index) => concertFrom(concert, undefined, mode, `concerts.${index}`));
}

function legacyInput(input: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(draftFields.filter((key) => key in input).map((key) => [key, input[key]]));
}

export function payloadFrom(
  input: Record<string, unknown>, base?: ConcertDraftPayload, mode: LimitValidation = "strict",
): ConcertDraftPayload {
  const usesNewShape = "concerts" in input || "tour" in input;
  if (usesNewShape) {
    if (draftFields.some((key) => key in input)) invalid("");
    if (!("concerts" in input) && base === undefined) invalid("concerts", "required");
    return {
      tour: "tour" in input ? tourInput(input.tour, mode) : base?.tour ?? null,
      concerts: "concerts" in input ? concertsInput(input.concerts, mode) : base?.concerts ?? [],
    };
  }

  const record = legacyInput(input);
  const baseConcert = base !== undefined && base.tour === null && base.concerts.length === 1 ? base.concerts[0] : undefined;
  if (base !== undefined && Object.keys(record).length > 0 && baseConcert === undefined) invalid("");
  return {
    tour: null,
    concerts: [concertFrom(record, baseConcert, mode, "concerts.0")],
  };
}

function canonicalConcert(concert: ConcertDraftConcert): ConcertDraftConcert {
  return {
    title: concert.title,
    date: concert.date,
    doorsOpenAt: concert.doorsOpenAt,
    startsAt: concert.startsAt,
    officialUrl: concert.officialUrl,
    venue: concert.venue === null ? null : "venueId" in concert.venue ? { venueId: concert.venue.venueId } : {
      name: concert.venue.name,
      nearestStation: concert.venue.nearestStation,
      memo: concert.venue.memo,
    },
    artists: concert.artists.map((artist) => "artistId" in artist ? { artistId: artist.artistId } : { name: artist.name }),
  };
}

export function canonical(payload: ConcertDraftPayload): ConcertDraftPayload {
  return {
    tour: payload.tour === null ? null : "tourId" in payload.tour ? { tourId: payload.tour.tourId } : {
      name: payload.tour.name,
      merchSalesInfo: payload.tour.merchSalesInfo,
      officialUrl: payload.tour.officialUrl,
    },
    concerts: payload.concerts.map(canonicalConcert),
  };
}

export function parsePayload(text: string, mode: LimitValidation = "lenient"): ConcertDraftPayload {
  const parsed: unknown = JSON.parse(text);
  return canonical(payloadFrom(fields(parsed, ["tour", "concerts", ...draftFields]), undefined, mode));
}
