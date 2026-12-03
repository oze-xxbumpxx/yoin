import { GroupError, groupAccess, isUuid7, newUuid7 } from "../group/index.ts";
import type { GroupDatabase, GroupStatement } from "../group/index.ts";
import { artistColorForName, normalizeArtistName } from "./domain/artist-color.ts";

type BindValue = string | number | null;
type Query = (sql: string, ...values: BindValue[]) => GroupStatement;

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
type DraftRow = {
  id: string; groupId: string; createdBy: string; payload: string; createdAt: number;
};
type ConcertRow = {
  id: string; groupId: string; tourId: string | null; title: string | null; date: string;
  doorsOpenAt: string | null; startsAt: string | null; officialUrl: string | null;
  venueId: string; venueName: string; nearestStation: string | null; venueMemo: string | null;
  tourName: string | null; merchSalesInfo: string | null; tourOfficialUrl: string | null;
};
export type ConcertArtist = { id: string; name: string; color: string; position: number };
export type Concert = {
  id: string; title: string; date: string; doorsOpenAt: string | null; startsAt: string | null;
  officialUrl: string | null;
  venue: { id: string; name: string; nearestStation: string | null; memo: string | null };
  artists: ConcertArtist[];
  tour: { id: string; name: string; merchSalesInfo: string | null; officialUrl: string | null } | null;
};

const draftFields = ["title", "date", "doorsOpenAt", "startsAt", "officialUrl", "venue", "artists"] as const;
const createFields = ["id", ...draftFields] as const;
const japanDate = /^(\d{4})-(\d{2})-(\d{2})$/u;
const japanTime = /^([01]\d|2[0-3]):[0-5]\d$/u;
const nameMaxLength = 200;
const memoMaxLength = 1000;
const urlMaxLength = 2048;
const artistsMaxLength = 20;
type LimitValidation = "strict" | "lenient";

function invalid(path: string, code = "invalid"): never {
  throw new GroupError("invalid_input", { errors: [{ path, code }] });
}

function fields(input: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (input === null || typeof input !== "object" || Array.isArray(input) ||
    Object.keys(input).some((key) => !allowed.includes(key))) invalid("");
  return input as Record<string, unknown>;
}

function lengthLimit(mode: LimitValidation, maxLength: number): number | null {
  return mode === "strict" ? maxLength : null;
}

function optionalText(value: unknown, path: string, maxLength: number | null = null): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") invalid(path);
  const trimmed = value.trim();
  if (maxLength !== null && [...trimmed].length > maxLength) invalid(path, "too_big");
  return trimmed === "" ? null : trimmed;
}

function requiredText(value: unknown, path: string, maxLength: number | null = null): string {
  const text = optionalText(value, path, maxLength);
  if (text === null) invalid(path, "required");
  return text;
}

function validDate(value: unknown, path: string): string | null {
  const text = optionalText(value, path);
  if (text === null) return null;
  const match = japanDate.exec(text);
  if (match === null) invalid(path);
  const [, year, month, day] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (date.getUTCFullYear() !== Number(year) || date.getUTCMonth() !== Number(month) - 1 ||
    date.getUTCDate() !== Number(day)) invalid(path);
  return text;
}

function validTime(value: unknown, path: string): string | null {
  const text = optionalText(value, path);
  if (text !== null && !japanTime.test(text)) invalid(path);
  return text;
}

function validUrl(value: unknown, path: string, mode: LimitValidation): string | null {
  const text = optionalText(value, path, lengthLimit(mode, urlMaxLength));
  if (text === null) return null;
  try {
    const url = new URL(text);
    if (url.protocol !== "https:" && url.protocol !== "http:") invalid(path);
    return url.href;
  } catch {
    invalid(path);
  }
}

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

function payloadFrom(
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

function canonical(payload: ConcertDraftPayload): ConcertDraftPayload {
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

function parsePayload(text: string, mode: LimitValidation = "lenient"): ConcertDraftPayload {
  const parsed: unknown = JSON.parse(text);
  return canonical(payloadFrom(fields(parsed, draftFields), undefined, mode));
}

function errorIs(error: unknown, fragment: string) {
  return error instanceof Error && (error.message.includes(fragment) ||
    (error.cause instanceof Error && error.cause.message.includes(fragment)));
}

function isGuardFailure(error: unknown) {
  return errorIs(error, "CHECK constraint failed: write_guard");
}

function isUniqueFailure(error: unknown, fragment: string) {
  return errorIs(error, "UNIQUE constraint failed") && errorIs(error, fragment);
}

function japanToday(now: number) {
  return new Date(now + 9 * 60 * 60_000).toISOString().slice(0, 10);
}

class DraftPayloadChanged extends Error {}

export function catalogConcerts({ db, now = Date.now }: { db: GroupDatabase; now?: () => number }) {
  const query: Query = (sql, ...values) => db.prepare(sql).bind(...values);
  const access = groupAccess(db);

  async function readGroup(authUserId: string | null, groupId: string, write = false) {
    const result = await access.requireGroup(authUserId, groupId);
    if (write && result.group.status !== "active") throw new GroupError("group_closing");
    return result;
  }

  async function checkGuardFailure(error: unknown, authUserId: string | null, groupId: string) {
    if (!isGuardFailure(error)) throw error;
    const { group } = await access.requireGroup(authUserId, groupId);
    if (group.status !== "active") throw new GroupError("group_closing");
  }

  async function handleGuardFailure(error: unknown, authUserId: string | null, groupId: string): Promise<never> {
    await checkGuardFailure(error, authUserId, groupId);
    throw error;
  }

  function mapDraft(row: DraftRow): ConcertDraft {
    return { id: row.id, createdAt: row.createdAt, ...parsePayload(row.payload) };
  }

  async function draftById(id: string) {
    return query(`SELECT id, group_id AS groupId, created_by AS createdBy, payload, created_at AS createdAt
      FROM catalog_drafts WHERE id = ?`, id).first<DraftRow>();
  }

  async function draftForWrite(authUserId: string | null, groupId: string, draftId: string) {
    const result = await readGroup(authUserId, groupId, true);
    const row = await draftById(draftId);
    if (row === null || row.groupId !== groupId || row.createdBy !== result.actor.id) throw new GroupError("not_found");
    return { ...result, row };
  }

  function draftGuard(groupId: string, draftId: string, createdBy: string) {
    return query(`INSERT INTO write_guards (ok) SELECT 0 WHERE NOT EXISTS (
      SELECT 1 FROM catalog_drafts WHERE id = ? AND group_id = ? AND created_by = ?
    )`, draftId, groupId, createdBy);
  }

  function draftPayloadGuard(groupId: string, draftId: string, createdBy: string, payload: string) {
    return query(`INSERT INTO write_guards (ok) SELECT 0 WHERE NOT EXISTS (
      SELECT 1 FROM catalog_drafts WHERE id = ? AND group_id = ? AND created_by = ? AND payload = ?
    )`, draftId, groupId, createdBy, payload);
  }

  async function handleDraftGuardFailure(error: unknown, authUserId: string | null, groupId: string) {
    await checkGuardFailure(error, authUserId, groupId);
    throw new GroupError("not_found");
  }

  async function validateReferences(groupId: string, payload: ConcertDraftPayload) {
    if (payload.venue !== null && "venueId" in payload.venue) {
      const venue = await query("SELECT id FROM catalog_venues WHERE id = ? AND group_id = ?", payload.venue.venueId, groupId)
        .first<{ id: string }>();
      if (venue === null) throw new GroupError("not_found");
    }
    for (const artist of payload.artists) {
      if (!("artistId" in artist)) continue;
      const row = await query("SELECT id FROM catalog_artists WHERE id = ? AND group_id = ?", artist.artistId, groupId)
        .first<{ id: string }>();
      if (row === null) throw new GroupError("not_found");
    }
  }

  async function createDraft(authUserId: string | null, groupId: string, input: unknown) {
    const { actor } = await readGroup(authUserId, groupId, true);
    const data = fields(input, createFields);
    if (!isUuid7(data.id)) invalid("id");
    const payload = canonical(payloadFrom(data));
    await validateReferences(groupId, payload);
    const timestamp = now();
    const stored = JSON.stringify(payload);
    let inserted = false;
    try {
      const result = await db.batch<{ id: string }>([
        access.membershipGuard(actor.id, groupId),
        query(`INSERT INTO catalog_drafts (id, group_id, created_by, source, payload, created_at)
          VALUES (?, ?, ?, 'manual', ?, ?) ON CONFLICT(id) DO NOTHING RETURNING id`,
          data.id, groupId, actor.id, stored, timestamp),
      ]);
      inserted = result[1].results.length === 1;
    } catch (error) {
      await handleGuardFailure(error, authUserId, groupId);
    }
    const row = await draftById(data.id);
    if (row === null || row.groupId !== groupId || row.createdBy !== actor.id || row.payload !== stored) {
      throw new GroupError("id_conflict");
    }
    return { draft: mapDraft(row), status: inserted ? 201 : 200 };
  }

  async function listDrafts(authUserId: string | null, groupId: string) {
    const { actor } = await readGroup(authUserId, groupId);
    const { results } = await query(`SELECT id, group_id AS groupId, created_by AS createdBy, payload, created_at AS createdAt
      FROM catalog_drafts WHERE group_id = ? AND created_by = ? ORDER BY created_at DESC, id`, groupId, actor.id)
      .all<DraftRow>();
    return results.map(mapDraft);
  }

  async function readDraft(authUserId: string | null, groupId: string, draftId: string) {
    const { actor } = await readGroup(authUserId, groupId);
    const row = await draftById(draftId);
    if (row === null || row.groupId !== groupId || row.createdBy !== actor.id) throw new GroupError("not_found");
    return mapDraft(row);
  }

  async function updateDraft(authUserId: string | null, groupId: string, draftId: string, input: unknown) {
    const { actor } = await draftForWrite(authUserId, groupId, draftId);
    const data = fields(input, draftFields);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const row = await draftById(draftId);
      if (row === null || row.groupId !== groupId || row.createdBy !== actor.id) throw new GroupError("not_found");
      const payload = canonical(payloadFrom(data, parsePayload(row.payload)));
      await validateReferences(groupId, payload);
      const stored = JSON.stringify(payload);
      try {
        const result = await db.batch<{ id: string }>([
          access.membershipGuard(actor.id, groupId),
          draftGuard(groupId, draftId, actor.id),
          query(`UPDATE catalog_drafts SET payload = ? WHERE id = ? AND group_id = ? AND payload = ? RETURNING id`,
            stored, draftId, groupId, row.payload),
        ]);
        if (result[2].results.length === 1) {
          const updated = await draftById(draftId);
          if (updated === null) throw new GroupError("not_found");
          return mapDraft(updated);
        }
      } catch (error) {
        if (isGuardFailure(error)) await handleDraftGuardFailure(error, authUserId, groupId);
        throw error;
      }
    }
    throw new GroupError("id_conflict");
  }

  async function deleteDraft(authUserId: string | null, groupId: string, draftId: string) {
    const { actor } = await draftForWrite(authUserId, groupId, draftId);
    try {
      await db.batch([
        access.membershipGuard(actor.id, groupId),
        draftGuard(groupId, draftId, actor.id),
        query("DELETE FROM catalog_drafts WHERE id = ? AND group_id = ?", draftId, groupId),
      ]);
    } catch (error) {
      if (isGuardFailure(error)) await handleDraftGuardFailure(error, authUserId, groupId);
      throw error;
    }
  }

  async function listArtists(authUserId: string | null, groupId: string) {
    await readGroup(authUserId, groupId);
    const { results } = await query(`SELECT a.id, a.name, a.color,
      EXISTS(SELECT 1 FROM catalog_concert_artists ca WHERE ca.artist_id = a.id) AS inUse
      FROM catalog_artists a WHERE a.group_id = ? ORDER BY a.name, a.id`, groupId)
      .all<{ id: string; name: string; color: string; inUse: 0 | 1 }>();
    return results.map((row) => ({ ...row, inUse: row.inUse === 1 }));
  }

  async function listVenues(authUserId: string | null, groupId: string) {
    await readGroup(authUserId, groupId);
    const { results } = await query(`SELECT v.id, v.name, v.nearest_station AS nearestStation, v.memo,
      EXISTS(SELECT 1 FROM catalog_concerts c WHERE c.group_id = v.group_id AND c.venue_id = v.id) AS inUse
      FROM catalog_venues v WHERE v.group_id = ? ORDER BY v.name, v.id`, groupId)
      .all<{ id: string; name: string; nearestStation: string | null; memo: string | null; inUse: 0 | 1 }>();
    return results.map((row) => ({ ...row, inUse: row.inUse === 1 }));
  }

  async function concertArtists(concertId: string) {
    const { results } = await query(`SELECT a.id, a.name, a.color, ca.position
      FROM catalog_concert_artists ca JOIN catalog_artists a ON a.id = ca.artist_id
      WHERE ca.concert_id = ? ORDER BY ca.position, a.id`, concertId).all<ConcertArtist>();
    return results;
  }

  function mapConcert(row: ConcertRow, artists: ConcertArtist[]): Concert {
    const tour = row.tourId === null || row.tourName === null ? null : {
      id: row.tourId, name: row.tourName, merchSalesInfo: row.merchSalesInfo, officialUrl: row.tourOfficialUrl,
    };
    const title = row.title ?? row.tourName;
    if (title === null) throw new Error("Concert title missing");
    return {
      id: row.id, title, date: row.date, doorsOpenAt: row.doorsOpenAt, startsAt: row.startsAt,
      officialUrl: row.officialUrl,
      venue: { id: row.venueId, name: row.venueName, nearestStation: row.nearestStation, memo: row.venueMemo },
      artists, tour,
    };
  }

  async function listConcerts(authUserId: string | null, groupId: string, input: { when?: string | null; year?: string | null }) {
    await readGroup(authUserId, groupId);
    const when = input.when ?? "upcoming";
    if (when !== "upcoming" && when !== "past") invalid("when");
    if (input.year !== null && input.year !== undefined && !/^\d{4}$/u.test(input.year)) invalid("year");
    const today = japanToday(now());
    const direction = when === "upcoming" ? "ASC" : "DESC";
    const comparison = when === "upcoming" ? ">=" : "<";
    const yearFilter = input.year === null || input.year === undefined ? "" : "AND substr(c.date, 1, 4) = ?";
    const values = input.year === null || input.year === undefined ? [groupId, today] : [groupId, today, input.year];
    const { results } = await query(`SELECT c.id, c.group_id AS groupId, c.tour_id AS tourId, c.title, c.date,
      c.doors_open_at AS doorsOpenAt, c.starts_at AS startsAt, c.official_url AS officialUrl,
      v.id AS venueId, v.name AS venueName, v.nearest_station AS nearestStation, v.memo AS venueMemo,
      t.name AS tourName, t.merch_sales_info AS merchSalesInfo, t.official_url AS tourOfficialUrl
      FROM catalog_concerts c
      JOIN catalog_venues v ON v.group_id = c.group_id AND v.id = c.venue_id
      LEFT JOIN catalog_tours t ON t.group_id = c.group_id AND t.id = c.tour_id
      WHERE c.group_id = ? AND c.date ${comparison} ? ${yearFilter}
      ORDER BY c.date ${direction}, c.id`, ...values).all<ConcertRow>();
    if (results.length === 0) return [];
    const { results: artistRows } = await query(`SELECT ca.concert_id AS concertId, a.id, a.name, a.color, ca.position
      FROM catalog_concert_artists ca
      JOIN catalog_artists a ON a.id = ca.artist_id
      JOIN catalog_concerts c ON c.id = ca.concert_id
      WHERE c.group_id = ? AND c.date ${comparison} ? ${yearFilter}
      ORDER BY ca.concert_id, ca.position, a.id`, ...values).all<ConcertArtist & { concertId: string }>();
    const artistsByConcert = new Map<string, ConcertArtist[]>();
    for (const row of artistRows) {
      const { concertId, ...artist } = row;
      artistsByConcert.set(concertId, [...artistsByConcert.get(concertId) ?? [], artist]);
    }
    return results.map((row) => mapConcert(row, artistsByConcert.get(row.id) ?? []));
  }

  async function readConcert(authUserId: string | null, groupId: string, concertId: string) {
    await readGroup(authUserId, groupId);
    const row = await query(`SELECT c.id, c.group_id AS groupId, c.tour_id AS tourId, c.title, c.date,
      c.doors_open_at AS doorsOpenAt, c.starts_at AS startsAt, c.official_url AS officialUrl,
      v.id AS venueId, v.name AS venueName, v.nearest_station AS nearestStation, v.memo AS venueMemo,
      t.name AS tourName, t.merch_sales_info AS merchSalesInfo, t.official_url AS tourOfficialUrl
      FROM catalog_concerts c
      JOIN catalog_venues v ON v.group_id = c.group_id AND v.id = c.venue_id
      LEFT JOIN catalog_tours t ON t.group_id = c.group_id AND t.id = c.tour_id
      WHERE c.group_id = ? AND c.id = ?`, groupId, concertId).first<ConcertRow>();
    if (row === null) throw new GroupError("not_found");
    return mapConcert(row, await concertArtists(concertId));
  }

  async function concertsExist(groupId: string, concertIds: string[]) {
    for (const concertId of concertIds) {
      const row = await query("SELECT id FROM catalog_concerts WHERE group_id = ? AND id = ?", groupId, concertId)
        .first<{ id: string }>();
      if (row === null) return false;
    }
    return true;
  }

  async function resolveVenue(groupId: string, input: VenueInput) {
    if ("venueId" in input) {
      const row = await query("SELECT id FROM catalog_venues WHERE group_id = ? AND id = ?", groupId, input.venueId)
        .first<{ id: string }>();
      if (row === null) throw new GroupError("not_found");
      return { id: input.venueId, insert: null };
    }
    const id = newUuid7(now());
    return {
      id,
      insert: query(`INSERT INTO catalog_venues (id, group_id, name, nearest_station, memo)
        VALUES (?, ?, ?, ?, ?)`, id, groupId, input.name, input.nearestStation, input.memo),
    };
  }

  async function resolveArtist(groupId: string, input: ArtistInput) {
    if ("artistId" in input) {
      const row = await query("SELECT id FROM catalog_artists WHERE group_id = ? AND id = ?", groupId, input.artistId)
        .first<{ id: string }>();
      if (row === null) throw new GroupError("not_found");
      return { id: input.artistId, insert: null };
    }
    const nameKey = normalizeArtistName(input.name);
    const existing = await query("SELECT id FROM catalog_artists WHERE group_id = ? AND name_key = ?", groupId, nameKey)
      .first<{ id: string }>();
    if (existing !== null) return { id: existing.id, insert: null };
    const id = newUuid7(now());
    return {
      id,
      insert: query(`INSERT INTO catalog_artists (id, group_id, name, name_key, color)
        VALUES (?, ?, ?, ?, ?)`, id, groupId, input.name, nameKey, artistColorForName(input.name)),
    };
  }

  async function confirmOnce(authUserId: string | null, groupId: string, draftId: string, concertIds: string[]) {
    const { actor, row } = await draftForWrite(authUserId, groupId, draftId);
    const payload = parsePayload(row.payload, "strict");
    const errors = [
      ...(payload.title === null ? [{ path: "title", code: "required" }] : []),
      ...(payload.date === null ? [{ path: "date", code: "required" }] : []),
      ...(payload.venue === null ? [{ path: "venue", code: "required" }] : []),
    ];
    if (errors.length) throw new GroupError("invalid_input", { errors });
    if (payload.title === null || payload.date === null || payload.venue === null) throw new GroupError("invalid_input");
    const venue = await resolveVenue(groupId, payload.venue);
    const artists = [];
    for (const input of payload.artists) artists.push(await resolveArtist(groupId, input));
    if (new Set(artists.map((artist) => artist.id)).size !== artists.length) invalid("artists", "duplicate");
    const [concertId] = concertIds;
    if (concertId === undefined) throw new GroupError("invalid_input");
    try {
      await db.batch([
        access.membershipGuard(actor.id, groupId),
        draftPayloadGuard(groupId, draftId, actor.id, row.payload),
        ...(venue.insert === null ? [] : [venue.insert]),
        ...artists.flatMap((artist) => artist.insert === null ? [] : [artist.insert]),
        query(`INSERT INTO catalog_concerts
          (id, group_id, tour_id, venue_id, title, date, doors_open_at, starts_at, official_url)
          VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?)`,
          concertId, groupId, venue.id, payload.title, payload.date, payload.doorsOpenAt, payload.startsAt, payload.officialUrl),
        ...artists.map((artist, index) => query(`INSERT INTO catalog_concert_artists (concert_id, artist_id, position)
          VALUES (?, ?, ?)`, concertId, artist.id, index + 1)),
        query("DELETE FROM catalog_drafts WHERE id = ? AND group_id = ?", draftId, groupId),
      ]);
      return { concertIds, status: 201 };
    } catch (error) {
      if (isGuardFailure(error)) {
        await checkGuardFailure(error, authUserId, groupId);
        if (await concertsExist(groupId, concertIds)) return { concertIds, status: 200 };
        const latest = await draftById(draftId);
        if (latest === null || latest.groupId !== groupId || latest.createdBy !== actor.id) throw new GroupError("not_found");
        if (latest.payload !== row.payload) throw new DraftPayloadChanged();
        throw new GroupError("not_found");
      }
      if (isUniqueFailure(error, "catalog_concerts.id")) throw new GroupError("id_conflict");
      throw error;
    }
  }

  async function confirmDraft(authUserId: string | null, groupId: string, draftId: string, input: unknown) {
    const data = fields(input, ["concertIds"]);
    if (!Array.isArray(data.concertIds) || data.concertIds.length !== 1 ||
      data.concertIds.some((id) => !isUuid7(id))) invalid("concertIds");
    const concertIds = data.concertIds as string[];
    const existing = await draftById(draftId);
    if (existing === null || existing.groupId !== groupId) {
      await readGroup(authUserId, groupId, true);
      if (await concertsExist(groupId, concertIds)) return { concertIds, status: 200 };
      throw new GroupError("not_found");
    }
    let retriedArtistConflict = false;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await confirmOnce(authUserId, groupId, draftId, concertIds);
      } catch (error) {
        if (error instanceof DraftPayloadChanged) continue;
        if (!retriedArtistConflict && isUniqueFailure(error, "catalog_artists")) {
          retriedArtistConflict = true;
          continue;
        }
        throw error;
      }
    }
    throw new GroupError("id_conflict");
  }

  return {
    createDraft, listDrafts, readDraft, updateDraft, deleteDraft, confirmDraft,
    listArtists, listVenues, listConcerts, readConcert,
  };
}
