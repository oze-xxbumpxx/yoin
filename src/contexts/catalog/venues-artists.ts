import { GroupError, isUuid7 } from "../group/index.ts";
import {
  artistColorForName,
  artistColors,
  normalizeArtistName,
} from "./domain/artist-color.ts";
import {
  catalogShared,
  fields,
  invalid,
  isForeignKeyFailure,
  isGuardFailure,
  isUniqueFailure,
  memoMaxLength,
  nameMaxLength,
  optionalText,
  requiredText,
} from "./shared.ts";
import type { BindValue, CatalogServiceOptions } from "./shared.ts";

type ArtistRow = {
  id: string;
  groupId: string;
  name: string;
  nameKey: string;
  color: string;
  inUse: 0 | 1;
};
type VenueRow = {
  id: string;
  groupId: string;
  name: string;
  nearestStation: string | null;
  memo: string | null;
  inUse: 0 | 1;
};
type ArtistValues = {
  id: string;
  name: string;
  nameKey: string;
  color: string;
};
type VenueValues = {
  id: string;
  name: string;
  nearestStation: string | null;
  memo: string | null;
};

const artistFields = ["name", "color"] as const;
const venueFields = ["name", "nearestStation", "memo"] as const;

function mapArtist(row: ArtistRow) {
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    inUse: row.inUse === 1,
  };
}

function mapVenue(row: VenueRow) {
  return {
    id: row.id,
    name: row.name,
    nearestStation: row.nearestStation,
    memo: row.memo,
    inUse: row.inUse === 1,
  };
}

export function catalogVenuesArtistsModule(options: CatalogServiceOptions) {
  const db = options.db;
  const now = options.now ?? Date.now;
  const { access, query, readGroup, checkGuardFailure } = catalogShared({
    ...options,
    now,
  });

  async function artistById(id: string) {
    return query(
      `SELECT a.id, a.group_id AS groupId, a.name, a.name_key AS nameKey, a.color,
      EXISTS(SELECT 1 FROM catalog_concert_artists ca WHERE ca.artist_id = a.id) AS inUse
      FROM catalog_artists a WHERE a.id = ?`,
      id,
    ).first<ArtistRow>();
  }

  async function artistInGroup(groupId: string, id: string) {
    return query(
      `SELECT a.id, a.group_id AS groupId, a.name, a.name_key AS nameKey, a.color,
      EXISTS(SELECT 1 FROM catalog_concert_artists ca WHERE ca.artist_id = a.id) AS inUse
      FROM catalog_artists a WHERE a.group_id = ? AND a.id = ?`,
      groupId,
      id,
    ).first<ArtistRow>();
  }

  async function venueById(id: string) {
    return query(
      `SELECT v.id, v.group_id AS groupId, v.name, v.nearest_station AS nearestStation, v.memo,
      EXISTS(SELECT 1 FROM catalog_concerts c WHERE c.group_id = v.group_id AND c.venue_id = v.id) AS inUse
      FROM catalog_venues v WHERE v.id = ?`,
      id,
    ).first<VenueRow>();
  }

  async function venueInGroup(groupId: string, id: string) {
    return query(
      `SELECT v.id, v.group_id AS groupId, v.name, v.nearest_station AS nearestStation, v.memo,
      EXISTS(SELECT 1 FROM catalog_concerts c WHERE c.group_id = v.group_id AND c.venue_id = v.id) AS inUse
      FROM catalog_venues v WHERE v.group_id = ? AND v.id = ?`,
      groupId,
      id,
    ).first<VenueRow>();
  }

  function artistGuard(groupId: string, artistId: string) {
    return query(
      `INSERT INTO write_guards (ok) SELECT 0 WHERE NOT EXISTS (
      SELECT 1 FROM catalog_artists WHERE group_id = ? AND id = ?
    )`,
      groupId,
      artistId,
    );
  }

  function venueGuard(groupId: string, venueId: string) {
    return query(
      `INSERT INTO write_guards (ok) SELECT 0 WHERE NOT EXISTS (
      SELECT 1 FROM catalog_venues WHERE group_id = ? AND id = ?
    )`,
      groupId,
      venueId,
    );
  }

  function artistUnusedGuard(artistId: string) {
    return query(
      `INSERT INTO write_guards (ok) SELECT 0 WHERE EXISTS (
      SELECT 1 FROM catalog_concert_artists WHERE artist_id = ?
    )`,
      artistId,
    );
  }

  function venueUnusedGuard(groupId: string, venueId: string) {
    return query(
      `INSERT INTO write_guards (ok) SELECT 0 WHERE EXISTS (
      SELECT 1 FROM catalog_concerts WHERE group_id = ? AND venue_id = ?
    )`,
      groupId,
      venueId,
    );
  }

  async function artistIsUsed(artistId: string) {
    return (
      (await query(
        "SELECT 1 AS used FROM catalog_concert_artists WHERE artist_id = ?",
        artistId,
      ).first<{ used: 1 }>()) !== null
    );
  }

  async function venueIsUsed(groupId: string, venueId: string) {
    return (
      (await query(
        "SELECT 1 AS used FROM catalog_concerts WHERE group_id = ? AND venue_id = ?",
        groupId,
        venueId,
      ).first<{ used: 1 }>()) !== null
    );
  }

  function createArtistValues(input: unknown): ArtistValues {
    const data = fields(input, ["id", "name"]);
    if (!isUuid7(data.id)) invalid("id");
    const name = requiredText(data.name, "name", nameMaxLength);
    return {
      id: data.id,
      name,
      nameKey: normalizeArtistName(name),
      color: artistColorForName(name),
    };
  }

  function createVenueValues(input: unknown): VenueValues {
    const data = fields(input, ["id", "name", "nearestStation", "memo"]);
    if (!isUuid7(data.id)) invalid("id");
    return {
      id: data.id,
      name: requiredText(data.name, "name", nameMaxLength),
      nearestStation: optionalText(
        data.nearestStation,
        "nearestStation",
        nameMaxLength,
      ),
      memo: optionalText(data.memo, "memo", memoMaxLength),
    };
  }

  function sameArtistInput(
    row: ArtistRow,
    groupId: string,
    values: ArtistValues,
  ) {
    return (
      row.groupId === groupId &&
      row.name === values.name &&
      row.nameKey === values.nameKey
    );
  }

  function sameVenueInput(row: VenueRow, groupId: string, values: VenueValues) {
    return (
      row.groupId === groupId &&
      row.name === values.name &&
      row.nearestStation === values.nearestStation &&
      row.memo === values.memo
    );
  }

  async function duplicateArtist(
    groupId: string,
    nameKey: string,
    excludeId: string | null = null,
  ) {
    const values: BindValue[] =
      excludeId === null ? [groupId, nameKey] : [groupId, nameKey, excludeId];
    return query(
      `SELECT id FROM catalog_artists
      WHERE group_id = ? AND name_key = ? ${excludeId === null ? "" : "AND id <> ?"}`,
      ...values,
    ).first<{ id: string }>();
  }

  async function handleArtistGuardFailure(
    error: unknown,
    authUserId: string | null,
    groupId: string,
    artistId: string,
    deleting = false,
  ): Promise<never> {
    if (!isGuardFailure(error)) throw error;
    await checkGuardFailure(error, authUserId, groupId);
    if ((await artistInGroup(groupId, artistId)) === null)
      throw new GroupError("not_found");
    if (deleting && (await artistIsUsed(artistId)))
      throw new GroupError("in_use");
    throw error;
  }

  async function handleVenueGuardFailure(
    error: unknown,
    authUserId: string | null,
    groupId: string,
    venueId: string,
    deleting = false,
  ): Promise<never> {
    if (!isGuardFailure(error)) throw error;
    await checkGuardFailure(error, authUserId, groupId);
    if ((await venueInGroup(groupId, venueId)) === null)
      throw new GroupError("not_found");
    if (deleting && (await venueIsUsed(groupId, venueId)))
      throw new GroupError("in_use");
    throw error;
  }

  async function listArtists(authUserId: string | null, groupId: string) {
    await readGroup(authUserId, groupId);
    const { results } = await query(
      `SELECT a.id, a.group_id AS groupId, a.name, a.name_key AS nameKey, a.color,
      EXISTS(SELECT 1 FROM catalog_concert_artists ca WHERE ca.artist_id = a.id) AS inUse
      FROM catalog_artists a WHERE a.group_id = ? ORDER BY a.name, a.id`,
      groupId,
    ).all<ArtistRow>();
    return results.map(mapArtist);
  }

  async function createArtist(
    authUserId: string | null,
    groupId: string,
    input: unknown,
  ) {
    const { actor } = await readGroup(authUserId, groupId, true);
    const values = createArtistValues(input);
    let inserted = false;
    try {
      const result = await db.batch<{ id: string }>([
        access.membershipGuard(actor.id, groupId),
        query(
          `INSERT INTO catalog_artists (id, group_id, name, name_key, color)
          VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING id`,
          values.id,
          groupId,
          values.name,
          values.nameKey,
          values.color,
        ),
      ]);
      inserted = result[1].results.length === 1;
    } catch (error) {
      if (isGuardFailure(error))
        await handleArtistGuardFailure(error, authUserId, groupId, values.id);
      throw error;
    }
    const row = await artistById(values.id);
    if (row !== null) {
      if (row.groupId !== groupId || !sameArtistInput(row, groupId, values)) {
        throw new GroupError("id_conflict");
      }
      return { artist: mapArtist(row), status: inserted ? 201 : 200 };
    }
    const existing = await duplicateArtist(groupId, values.nameKey);
    if (existing !== null)
      throw new GroupError("already_exists", { existingId: existing.id });
    throw new GroupError("id_conflict");
  }

  async function updateArtist(
    authUserId: string | null,
    groupId: string,
    artistId: string,
    input: unknown,
  ) {
    const { actor } = await readGroup(authUserId, groupId, true);
    const current = await artistInGroup(groupId, artistId);
    if (current === null) throw new GroupError("not_found");
    const data = fields(input, artistFields);
    const sets: string[] = [];
    const values: BindValue[] = [];
    let nameKey: string | null = null;
    if (data.name !== undefined) {
      const name = requiredText(data.name, "name", nameMaxLength);
      nameKey = normalizeArtistName(name);
      const duplicate = await duplicateArtist(groupId, nameKey, artistId);
      if (duplicate !== null)
        throw new GroupError("already_exists", { existingId: duplicate.id });
      sets.push("name = ?", "name_key = ?");
      values.push(name, nameKey);
    }
    if (data.color !== undefined) {
      if (
        typeof data.color !== "string" ||
        !(artistColors as readonly string[]).includes(data.color)
      )
        invalid("color");
      sets.push("color = ?");
      values.push(data.color);
    }
    if (sets.length === 0) return mapArtist(current);
    try {
      await db.batch([
        access.membershipGuard(actor.id, groupId),
        artistGuard(groupId, artistId),
        query(
          `UPDATE catalog_artists SET ${sets.join(", ")} WHERE group_id = ? AND id = ?`,
          ...values,
          groupId,
          artistId,
        ),
      ]);
    } catch (error) {
      if (isGuardFailure(error))
        await handleArtistGuardFailure(error, authUserId, groupId, artistId);
      if (nameKey !== null && isUniqueFailure(error, "catalog_artists")) {
        const existing = await duplicateArtist(groupId, nameKey, artistId);
        if (existing !== null)
          throw new GroupError("already_exists", { existingId: existing.id });
      }
      throw error;
    }
    const updated = await artistInGroup(groupId, artistId);
    if (updated === null) throw new GroupError("not_found");
    return mapArtist(updated);
  }

  async function deleteArtist(
    authUserId: string | null,
    groupId: string,
    artistId: string,
  ) {
    const { actor } = await readGroup(authUserId, groupId, true);
    if ((await artistInGroup(groupId, artistId)) === null)
      throw new GroupError("not_found");
    try {
      await db.batch([
        access.membershipGuard(actor.id, groupId),
        artistGuard(groupId, artistId),
        artistUnusedGuard(artistId),
        query(
          "DELETE FROM catalog_artists WHERE group_id = ? AND id = ?",
          groupId,
          artistId,
        ),
      ]);
    } catch (error) {
      if (isGuardFailure(error))
        await handleArtistGuardFailure(
          error,
          authUserId,
          groupId,
          artistId,
          true,
        );
      if (isForeignKeyFailure(error)) throw new GroupError("in_use");
      throw error;
    }
  }

  async function listVenues(authUserId: string | null, groupId: string) {
    await readGroup(authUserId, groupId);
    const { results } = await query(
      `SELECT v.id, v.group_id AS groupId, v.name, v.nearest_station AS nearestStation, v.memo,
      EXISTS(SELECT 1 FROM catalog_concerts c WHERE c.group_id = v.group_id AND c.venue_id = v.id) AS inUse
      FROM catalog_venues v WHERE v.group_id = ? ORDER BY v.name, v.id`,
      groupId,
    ).all<VenueRow>();
    return results.map(mapVenue);
  }

  async function createVenue(
    authUserId: string | null,
    groupId: string,
    input: unknown,
  ) {
    const { actor } = await readGroup(authUserId, groupId, true);
    const values = createVenueValues(input);
    let inserted = false;
    try {
      const result = await db.batch<{ id: string }>([
        access.membershipGuard(actor.id, groupId),
        query(
          `INSERT INTO catalog_venues (id, group_id, name, nearest_station, memo)
          VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING id`,
          values.id,
          groupId,
          values.name,
          values.nearestStation,
          values.memo,
        ),
      ]);
      inserted = result[1].results.length === 1;
    } catch (error) {
      if (isGuardFailure(error))
        await handleVenueGuardFailure(error, authUserId, groupId, values.id);
      throw error;
    }
    const row = await venueById(values.id);
    if (
      row === null ||
      row.groupId !== groupId ||
      !sameVenueInput(row, groupId, values)
    ) {
      throw new GroupError("id_conflict");
    }
    return { venue: mapVenue(row), status: inserted ? 201 : 200 };
  }

  async function updateVenue(
    authUserId: string | null,
    groupId: string,
    venueId: string,
    input: unknown,
  ) {
    const { actor } = await readGroup(authUserId, groupId, true);
    const current = await venueInGroup(groupId, venueId);
    if (current === null) throw new GroupError("not_found");
    const data = fields(input, venueFields);
    const sets: string[] = [];
    const values: BindValue[] = [];
    if (data.name !== undefined) {
      sets.push("name = ?");
      values.push(requiredText(data.name, "name", nameMaxLength));
    }
    if (data.nearestStation !== undefined) {
      sets.push("nearest_station = ?");
      values.push(
        optionalText(data.nearestStation, "nearestStation", nameMaxLength),
      );
    }
    if (data.memo !== undefined) {
      sets.push("memo = ?");
      values.push(optionalText(data.memo, "memo", memoMaxLength));
    }
    if (sets.length === 0) return mapVenue(current);
    try {
      await db.batch([
        access.membershipGuard(actor.id, groupId),
        venueGuard(groupId, venueId),
        query(
          `UPDATE catalog_venues SET ${sets.join(", ")} WHERE group_id = ? AND id = ?`,
          ...values,
          groupId,
          venueId,
        ),
      ]);
    } catch (error) {
      if (isGuardFailure(error))
        await handleVenueGuardFailure(error, authUserId, groupId, venueId);
      throw error;
    }
    const updated = await venueInGroup(groupId, venueId);
    if (updated === null) throw new GroupError("not_found");
    return mapVenue(updated);
  }

  async function deleteVenue(
    authUserId: string | null,
    groupId: string,
    venueId: string,
  ) {
    const { actor } = await readGroup(authUserId, groupId, true);
    if ((await venueInGroup(groupId, venueId)) === null)
      throw new GroupError("not_found");
    try {
      await db.batch([
        access.membershipGuard(actor.id, groupId),
        venueGuard(groupId, venueId),
        venueUnusedGuard(groupId, venueId),
        query(
          "DELETE FROM catalog_venues WHERE group_id = ? AND id = ?",
          groupId,
          venueId,
        ),
      ]);
    } catch (error) {
      if (isGuardFailure(error))
        await handleVenueGuardFailure(
          error,
          authUserId,
          groupId,
          venueId,
          true,
        );
      if (isForeignKeyFailure(error)) throw new GroupError("in_use");
      throw error;
    }
  }

  return {
    listArtists,
    createArtist,
    updateArtist,
    deleteArtist,
    listVenues,
    createVenue,
    updateVenue,
    deleteVenue,
  };
}
