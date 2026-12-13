import { GroupError, isUuid7, newUuid7 } from "../group/index.ts";
import { artistColorForName, normalizeArtistName } from "./domain/artist-color.ts";
import { canonical, createFields, draftFields, parsePayload, payloadFrom } from "./draft-payload.ts";
import type { ArtistInput, ConcertDraft, ConcertDraftPayload, VenueInput } from "./draft-payload.ts";
import { catalogShared, fields, invalid, isGuardFailure, isUniqueFailure } from "./shared.ts";
import type { CatalogServiceOptions } from "./shared.ts";

type DraftRow = {
  id: string; groupId: string; createdBy: string; payload: string; createdAt: number;
};

class DraftPayloadChanged extends Error {}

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
    createDraft, listDrafts, updateDraft, deleteDraft, confirmDraft,
  };
}
