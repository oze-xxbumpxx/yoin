import { GroupError, isUuid7, newUuid7 } from "../group/index.ts";
import { artistColorForName, normalizeArtistName } from "./domain/artist-color.ts";
import { canonical, createFields, draftUpdateFields, parsePayload, payloadFrom } from "./draft-payload.ts";
import type { ConcertDraft, ConcertDraftConcert, ConcertDraftPayload } from "./draft-payload.ts";
import { catalogShared, doorsOpenAfterStart, fields, invalid, isForeignKeyFailure, isGuardFailure, isUniqueFailure } from "./shared.ts";
import type { CatalogServiceOptions } from "./shared.ts";

type DraftRow = {
  id: string; groupId: string; createdBy: string; payload: string; createdAt: number;
};
type ReferenceTable = "catalog_venues" | "catalog_artists" | "catalog_tours";
type NewVenue = { id: string; name: string; nearestStation: string | null; memo: string | null };
type NewArtist = { id: string; name: string; nameKey: string; color: string };
type NewTour = { id: string; name: string; merchSalesInfo: string | null; officialUrl: string | null };
type ResolvedConcert = {
  concert: ConcertDraftConcert;
  venueId: string;
  artistIds: string[];
};
type Resolution = {
  tourId: string | null;
  newTour: NewTour | null;
  newVenues: NewVenue[];
  newArtists: NewArtist[];
  concerts: ResolvedConcert[];
};
type ReferenceRows = {
  venueIds: Set<string>;
  artistIds: Set<string>;
  artistIdsByNameKey: Map<string, string>;
  tourIds: Set<string>;
};

class DraftPayloadChanged extends Error {}

function chunk<T>(values: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += size) result.push(values.slice(index, index + size));
  return result;
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

export function catalogDraftsModule(options: CatalogServiceOptions) {
  const db = options.db;
  const now = options.now ?? Date.now;
  const { access, query, readGroup, checkGuardFailure, handleGuardFailure } = catalogShared({ ...options, now });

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

  function referenceValues(payload: ConcertDraftPayload) {
    const venueIds = new Set<string>();
    const artistIds = new Set<string>();
    const artistNameKeys = new Set<string>();
    const tourIds = new Set<string>();
    if (payload.tour !== null && "tourId" in payload.tour) tourIds.add(payload.tour.tourId);
    for (const concert of payload.concerts) {
      if (concert.venue !== null && "venueId" in concert.venue) venueIds.add(concert.venue.venueId);
      for (const artist of concert.artists) {
        if ("artistId" in artist) artistIds.add(artist.artistId);
        else artistNameKeys.add(normalizeArtistName(artist.name));
      }
    }
    return {
      venueIds: [...venueIds],
      artistIds: [...artistIds],
      artistNameKeys: [...artistNameKeys],
      tourIds: [...tourIds],
    };
  }

  async function selectExistingIds(table: ReferenceTable, groupId: string, ids: string[]) {
    const found = new Set<string>();
    for (const values of chunk(unique(ids), 99)) {
      if (values.length === 0) continue;
      const placeholders = values.map(() => "?").join(", ");
      const { results } = await query(`SELECT id FROM ${table} WHERE group_id = ? AND id IN (${placeholders})`, groupId, ...values)
        .all<{ id: string }>();
      for (const row of results) found.add(row.id);
    }
    return found;
  }

  async function selectArtistsByNameKey(groupId: string, nameKeys: string[]) {
    const found = new Map<string, string>();
    for (const values of chunk(unique(nameKeys), 99)) {
      if (values.length === 0) continue;
      const placeholders = values.map(() => "?").join(", ");
      const { results } = await query(`SELECT id, name_key AS nameKey FROM catalog_artists
        WHERE group_id = ? AND name_key IN (${placeholders})`, groupId, ...values)
        .all<{ id: string; nameKey: string }>();
      for (const row of results) found.set(row.nameKey, row.id);
    }
    return found;
  }

  async function readReferenceRows(groupId: string, payload: ConcertDraftPayload): Promise<ReferenceRows> {
    const values = referenceValues(payload);
    const venueIds = await selectExistingIds("catalog_venues", groupId, values.venueIds);
    const artistIds = await selectExistingIds("catalog_artists", groupId, values.artistIds);
    const artistIdsByNameKey = await selectArtistsByNameKey(groupId, values.artistNameKeys);
    const tourIds = await selectExistingIds("catalog_tours", groupId, values.tourIds);
    return { venueIds, artistIds, artistIdsByNameKey, tourIds };
  }

  function assertReferencesExist(payload: ConcertDraftPayload, rows: ReferenceRows) {
    const values = referenceValues(payload);
    if (values.venueIds.some((id) => !rows.venueIds.has(id))) throw new GroupError("not_found");
    if (values.artistIds.some((id) => !rows.artistIds.has(id))) throw new GroupError("not_found");
    if (values.tourIds.some((id) => !rows.tourIds.has(id))) throw new GroupError("not_found");
  }

  async function validateReferences(groupId: string, payload: ConcertDraftPayload) {
    assertReferencesExist(payload, await readReferenceRows(groupId, payload));
  }

  function resolvePayload(payload: ConcertDraftPayload, rows: ReferenceRows, confirmTourId: string | null): Resolution {
    assertReferencesExist(payload, rows);
    let tourId: string | null = null;
    let newTour: NewTour | null = null;
    if (payload.tour !== null) {
      if ("tourId" in payload.tour) {
        tourId = payload.tour.tourId;
      } else {
        if (confirmTourId === null) invalid("tourId", "required");
        tourId = confirmTourId;
        newTour = {
          id: confirmTourId,
          name: payload.tour.name,
          merchSalesInfo: payload.tour.merchSalesInfo,
          officialUrl: payload.tour.officialUrl,
        };
      }
    }

    const newVenues = new Map<string, NewVenue>();
    const newArtists = new Map<string, NewArtist>();
    const concerts = payload.concerts.map((concert, concertIndex) => {
      if (concert.venue === null) invalid(`concerts.${concertIndex}.venue`, "required");
      let venueId: string;
      if ("venueId" in concert.venue) {
        venueId = concert.venue.venueId;
      } else {
        const key = JSON.stringify([concert.venue.name, concert.venue.nearestStation, concert.venue.memo]);
        let venue = newVenues.get(key);
        if (venue === undefined) {
          venue = {
            id: newUuid7(now()),
            name: concert.venue.name,
            nearestStation: concert.venue.nearestStation,
            memo: concert.venue.memo,
          };
          newVenues.set(key, venue);
        }
        venueId = venue.id;
      }

      const artistIds = concert.artists.map((artist) => {
        if ("artistId" in artist) return artist.artistId;
        const nameKey = normalizeArtistName(artist.name);
        const existing = rows.artistIdsByNameKey.get(nameKey);
        if (existing !== undefined) return existing;
        let created = newArtists.get(nameKey);
        if (created === undefined) {
          created = {
            id: newUuid7(now()),
            name: artist.name,
            nameKey,
            color: artistColorForName(artist.name),
          };
          newArtists.set(nameKey, created);
        }
        return created.id;
      });
      if (new Set(artistIds).size !== artistIds.length) invalid(`concerts.${concertIndex}.artists`, "duplicate");
      return { concert, venueId, artistIds };
    });

    return {
      tourId,
      newTour,
      newVenues: [...newVenues.values()],
      newArtists: [...newArtists.values()],
      concerts,
    };
  }

  function insertTourStatements(groupId: string, tour: NewTour | null) {
    if (tour === null) return [];
    return [query(`INSERT INTO catalog_tours (id, group_id, name, merch_sales_info, official_url)
      VALUES (?, ?, ?, ?, ?)`, tour.id, groupId, tour.name, tour.merchSalesInfo, tour.officialUrl)];
  }

  function insertVenueStatements(groupId: string, venues: NewVenue[]) {
    return chunk(venues, 20).map((values) => query(`INSERT INTO catalog_venues (id, group_id, name, nearest_station, memo)
      VALUES ${values.map(() => "(?, ?, ?, ?, ?)").join(", ")}`,
      ...values.flatMap((venue) => [venue.id, groupId, venue.name, venue.nearestStation, venue.memo])));
  }

  function insertArtistStatements(groupId: string, artists: NewArtist[]) {
    return chunk(artists, 20).map((values) => query(`INSERT INTO catalog_artists (id, group_id, name, name_key, color)
      VALUES ${values.map(() => "(?, ?, ?, ?, ?)").join(", ")}`,
      ...values.flatMap((artist) => [artist.id, groupId, artist.name, artist.nameKey, artist.color])));
  }

  function insertConcertArtistStatements(performers: { concertId: string; artistId: string; position: number }[]) {
    return chunk(performers, 33).map((values) => query(`INSERT INTO catalog_concert_artists (concert_id, artist_id, position)
      VALUES ${values.map(() => "(?, ?, ?)").join(", ")}`,
      ...values.flatMap((performer) => [performer.concertId, performer.artistId, performer.position])));
  }

  async function createDraft(authUserId: string | null, groupId: string, input: unknown) {
    const { actor } = await readGroup(authUserId, groupId, true);
    const data = fields(input, createFields);
    if (!isUuid7(data.id)) invalid("id");
    const payloadInput = Object.fromEntries(Object.entries(data).filter(([key]) => key !== "id"));
    const payload = canonical(payloadFrom(payloadInput));
    const stored = JSON.stringify(payload);
    const existing = await draftById(data.id);
    if (existing !== null) {
      if (existing.groupId !== groupId || existing.createdBy !== actor.id || JSON.stringify(parsePayload(existing.payload)) !== stored) {
        throw new GroupError("id_conflict");
      }
      return { draft: mapDraft(existing), status: 200 };
    }
    await validateReferences(groupId, payload);
    const timestamp = now();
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
    if (row === null || row.groupId !== groupId || row.createdBy !== actor.id || JSON.stringify(parsePayload(row.payload)) !== stored) {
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

  async function updateDraft(authUserId: string | null, groupId: string, draftId: string, input: unknown) {
    const { actor } = await draftForWrite(authUserId, groupId, draftId);
    const data = fields(input, draftUpdateFields);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const row = await draftById(draftId);
      if (row === null || row.groupId !== groupId || row.createdBy !== actor.id) throw new GroupError("not_found");
      const current = parsePayload(row.payload);
      if (Object.keys(data).length === 0) return mapDraft(row);
      const payload = canonical(payloadFrom(data, current));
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

  async function confirmedConcertsWithoutDraft(groupId: string, draftId: string, concertIds: string[]) {
    const rows: { id: string; sourceDraftId: string | null }[] = [];
    for (const values of chunk(concertIds, 99)) {
      if (values.length === 0) continue;
      const placeholders = values.map(() => "?").join(", ");
      const { results } = await query(`SELECT id, source_draft_id AS sourceDraftId FROM catalog_concerts
        WHERE group_id = ? AND id IN (${placeholders})`, groupId, ...values)
        .all<{ id: string; sourceDraftId: string | null }>();
      rows.push(...results);
    }
    if (rows.length !== concertIds.length) throw new GroupError("not_found");
    if (rows.some((row) => row.sourceDraftId !== null && row.sourceDraftId !== draftId)) {
      throw new GroupError("id_conflict");
    }
    if (rows.some((row) => row.sourceDraftId === null)) throw new GroupError("not_found");
    return { concertIds, status: 200 as const };
  }

  function validateConfirmInput(input: unknown) {
    const data = fields(input, ["tourId", "concertIds"]);
    let tourId: string | null = null;
    if ("tourId" in data) {
      if (!isUuid7(data.tourId)) invalid("tourId");
      tourId = data.tourId;
    }
    if (!Array.isArray(data.concertIds)) invalid("concertIds");
    if (data.concertIds.length === 0) invalid("concertIds", "required");
    if (data.concertIds.length > 50) invalid("concertIds", "too_big");
    if (data.concertIds.some((concertId) => !isUuid7(concertId))) invalid("concertIds");
    return { tourId, concertIds: data.concertIds as string[] };
  }

  function validateCompleteRows(payload: ConcertDraftPayload) {
    const errors = payload.concerts.flatMap((concert, index) => [
      ...(concert.venue === null ? [{ path: `concerts.${index}.venue`, code: "required" }] : []),
      ...(concert.date === null ? [{ path: `concerts.${index}.date`, code: "required" }] : []),
      ...(payload.tour === null && concert.title === null ? [{ path: `concerts.${index}.title`, code: "required" }] : []),
      ...(doorsOpenAfterStart(concert.doorsOpenAt, concert.startsAt)
        ? [{ path: `concerts.${index}.doorsOpenAt`, code: "invalid" }]
        : []),
    ]);
    if (errors.length) throw new GroupError("invalid_input", { errors });
  }

  async function missingReferences(groupId: string, payload: ConcertDraftPayload) {
    try {
      await validateReferences(groupId, payload);
      return false;
    } catch (error) {
      if (error instanceof GroupError && error.code === "not_found") return true;
      throw error;
    }
  }

  async function confirmOnce(
    authUserId: string | null,
    groupId: string,
    draftId: string,
    confirm: { tourId: string | null; concertIds: string[] },
  ) {
    const { actor, row } = await draftForWrite(authUserId, groupId, draftId);
    const payload = parsePayload(row.payload, "strict");
    if (confirm.concertIds.length !== payload.concerts.length) invalid("concertIds");
    validateCompleteRows(payload);
    const references = await readReferenceRows(groupId, payload);
    const resolution = resolvePayload(payload, references, confirm.tourId);
    const performers = resolution.concerts.flatMap((resolved, concertIndex) => {
      const concertId = confirm.concertIds[concertIndex];
      if (concertId === undefined) throw new GroupError("invalid_input");
      return resolved.artistIds.map((artistId, artistIndex) => ({
        concertId,
        artistId,
        position: artistIndex + 1,
      }));
    });
    try {
      await db.batch([
        access.membershipGuard(actor.id, groupId),
        draftPayloadGuard(groupId, draftId, actor.id, row.payload),
        ...insertTourStatements(groupId, resolution.newTour),
        ...insertVenueStatements(groupId, resolution.newVenues),
        ...insertArtistStatements(groupId, resolution.newArtists),
        ...resolution.concerts.map((resolved, concertIndex) => {
          const concertId = confirm.concertIds[concertIndex];
          if (concertId === undefined) throw new GroupError("invalid_input");
          return query(`INSERT INTO catalog_concerts
            (id, group_id, tour_id, venue_id, title, date, doors_open_at, starts_at, official_url, source_draft_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            concertId, groupId, resolution.tourId, resolved.venueId, resolved.concert.title, resolved.concert.date,
            resolved.concert.doorsOpenAt, resolved.concert.startsAt, resolved.concert.officialUrl, draftId);
        }),
        ...insertConcertArtistStatements(performers),
        query("DELETE FROM catalog_drafts WHERE id = ? AND group_id = ?", draftId, groupId),
      ]);
      return { concertIds: confirm.concertIds, status: 201 };
    } catch (error) {
      if (isGuardFailure(error)) {
        await checkGuardFailure(error, authUserId, groupId);
        const latest = await draftById(draftId);
        if (latest === null) return confirmedConcertsWithoutDraft(groupId, draftId, confirm.concertIds);
        if (latest.groupId !== groupId || latest.createdBy !== actor.id) throw new GroupError("not_found");
        if (latest.payload !== row.payload) throw new DraftPayloadChanged();
        throw new GroupError("not_found");
      }
      if (isUniqueFailure(error, "catalog_concerts.id")) throw new GroupError("id_conflict");
      if (isUniqueFailure(error, "catalog_tours.id")) throw new GroupError("id_conflict");
      if (isForeignKeyFailure(error) && await missingReferences(groupId, payload)) throw new GroupError("not_found");
      throw error;
    }
  }

  async function confirmDraft(authUserId: string | null, groupId: string, draftId: string, input: unknown) {
    const confirm = validateConfirmInput(input);
    const existing = await draftById(draftId);
    if (existing === null || existing.groupId !== groupId) {
      await readGroup(authUserId, groupId, true);
      return confirmedConcertsWithoutDraft(groupId, draftId, confirm.concertIds);
    }
    let artistConflicts = 0;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await confirmOnce(authUserId, groupId, draftId, confirm);
      } catch (error) {
        if (error instanceof DraftPayloadChanged) continue;
        if (isUniqueFailure(error, "catalog_artists")) {
          artistConflicts += 1;
          if (artistConflicts < 3) continue;
          throw new GroupError("id_conflict");
        }
        throw error;
      }
    }
    throw new GroupError("id_conflict");
  }

  return {
    createDraft, listDrafts, updateDraft, deleteDraft, confirmDraft,
  };
}
