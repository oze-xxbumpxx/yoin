import { normalizeArtistName } from "./domain/artist-color.ts";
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
export type ConcertDraftPayload = {
  title: string | null;
  date: string | null;
  doorsOpenAt: string | null;
  startsAt: string | null;
  officialUrl: string | null;
  venue: VenueInput | null;
  artists: ArtistInput[];
};
export type ConcertDraft = ConcertDraftPayload & { id: string; createdAt: number };

export const draftFields = ["title", "date", "doorsOpenAt", "startsAt", "officialUrl", "venue", "artists"] as const;
export const createFields = ["id", ...draftFields] as const;

function venueInput(value: unknown, mode: LimitValidation): VenueInput | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) invalid("venue");
  const record = value as Record<string, unknown>;
  if ("venueId" in record) {
    fields(record, ["venueId"]);
    if (!isUuid7(record.venueId)) invalid("venue.venueId");
    return { venueId: record.venueId };
  }
  fields(record, ["name", "nearestStation", "memo"]);
  return {
    name: requiredText(record.name, "venue.name", lengthLimit(mode, nameMaxLength)),
    nearestStation: optionalText(record.nearestStation, "venue.nearestStation", lengthLimit(mode, nameMaxLength)),
    memo: optionalText(record.memo, "venue.memo", lengthLimit(mode, memoMaxLength)),
  };
}

function artistInput(value: unknown, index: number, mode: LimitValidation): ArtistInput {
  if (value === null || typeof value !== "object" || Array.isArray(value)) invalid(`artists.${index}`);
  const record = value as Record<string, unknown>;
  if ("artistId" in record) {
    fields(record, ["artistId"]);
    if (!isUuid7(record.artistId)) invalid(`artists.${index}.artistId`);
    return { artistId: record.artistId };
  }
  fields(record, ["name"]);
  return { name: requiredText(record.name, `artists.${index}.name`, lengthLimit(mode, nameMaxLength)) };
}

function artistsInput(value: unknown, mode: LimitValidation): ArtistInput[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) invalid("artists");
  if (mode === "strict" && value.length > artistsMaxLength) invalid("artists", "too_big");
  const artists = value.map((artist, index) => artistInput(artist, index, mode));
  const keys = new Set<string>();
  for (const artist of artists) {
    const key = "artistId" in artist ? `id:${artist.artistId}` : `name:${normalizeArtistName(artist.name)}`;
    if (keys.has(key)) invalid("artists", "duplicate");
    keys.add(key);
  }
  return artists;
}

export function payloadFrom(
  input: Record<string, unknown>, base?: ConcertDraftPayload, mode: LimitValidation = "strict",
): ConcertDraftPayload {
  const useBase = base !== undefined;
  const value = <T>(key: keyof ConcertDraftPayload, read: (value: unknown, path: string) => T, fallback: T): T => {
    if (key in input) return read(input[key], key);
    return useBase ? base[key] as T : fallback;
  };
  return {
    title: value("title", (title, path) => optionalText(title, path, lengthLimit(mode, nameMaxLength)), null),
    date: value("date", validDate, null),
    doorsOpenAt: value("doorsOpenAt", validTime, null),
    startsAt: value("startsAt", validTime, null),
    officialUrl: value("officialUrl", (url, path) => validUrl(url, path, mode), null),
    venue: value("venue", (venue) => venueInput(venue, mode), null),
    artists: value("artists", (artists) => artistsInput(artists, mode), []),
  };
}

export function canonical(payload: ConcertDraftPayload): ConcertDraftPayload {
  return {
    title: payload.title,
    date: payload.date,
    doorsOpenAt: payload.doorsOpenAt,
    startsAt: payload.startsAt,
    officialUrl: payload.officialUrl,
    venue: payload.venue === null ? null : "venueId" in payload.venue ? { venueId: payload.venue.venueId } : {
      name: payload.venue.name,
      nearestStation: payload.venue.nearestStation,
      memo: payload.venue.memo,
    },
    artists: payload.artists.map((artist) => "artistId" in artist ? { artistId: artist.artistId } : { name: artist.name }),
  };
}

export function parsePayload(text: string, mode: LimitValidation = "lenient"): ConcertDraftPayload {
  const parsed: unknown = JSON.parse(text);
  return canonical(payloadFrom(fields(parsed, draftFields), undefined, mode));
}
