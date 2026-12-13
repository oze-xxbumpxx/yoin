import { GroupError, isUuid7, newUuid7 } from "../group/index.ts";
import {
  artistsMaxLength, catalogShared, fields, invalid, isGuardFailure, memoMaxLength, nameMaxLength, optionalText, requiredText,
} from "./shared.ts";
import type { CatalogServiceOptions } from "./shared.ts";

export type SetlistItem = {
  id: string;
  position: number;
  title: string;
  artistId: string | null;
  note: string | null;
};
export type Setlist = {
  version: number;
  items: SetlistItem[];
  updatedBy: string | null;
  updatedAt: number | null;
};

type SetlistInputItem = { title: string; artistId: string | null; note: string | null };
type SetlistInput = { version: number; items: SetlistInputItem[] };
type SetlistRecord = Setlist & { updatedById: string | null };
type SetlistHeadRow = {
  version: number;
  updatedById: string | null;
  updatedBy: string | null;
  updatedAt: number;
};
type SetlistJoinedRow = SetlistHeadRow & {
  itemId: string | null;
  position: number | null;
  title: string | null;
  artistId: string | null;
  note: string | null;
};

const itemFields = ["title", "note", "artistId"] as const;
const setlistFields = ["version", "items"] as const;

export function catalogSetlistsModule(options: CatalogServiceOptions) {
  const now = options.now ?? Date.now;
  const { access, query, readGroup } = catalogShared({ ...options, now });

  function parseInput(input: unknown): SetlistInput {
    const data = fields(input, setlistFields);
    if (typeof data.version !== "number" || !Number.isInteger(data.version) || data.version < 0) invalid("version");
    if (!Array.isArray(data.items)) invalid("items");
    if (data.items.length > 100) invalid("items", "too_big");
    const items = data.items.map((value, index): SetlistInputItem => {
      const item = fields(value, itemFields);
      const title = requiredText(item.title, `items.${index}.title`, nameMaxLength);
      const note = optionalText(item.note, `items.${index}.note`, memoMaxLength);
      let artistId: string | null = null;
      if (item.artistId !== undefined && item.artistId !== null) {
        if (!isUuid7(item.artistId)) invalid(`items.${index}.artistId`);
        artistId = item.artistId;
      }
      return { title, artistId, note };
    });
    const artistIds = new Set(items.flatMap((item) => item.artistId === null ? [] : [item.artistId]));
    if (artistIds.size > artistsMaxLength) invalid("items", "too_big");
    return { version: data.version, items };
  }

  function distinctArtistIds(items: SetlistInputItem[]) {
    return [...new Set(items.flatMap((item) => item.artistId === null ? [] : [item.artistId]))];
  }

  async function requireConcert(groupId: string, concertId: string) {
    const concert = await query("SELECT id FROM catalog_concerts WHERE group_id = ? AND id = ?", groupId, concertId)
      .first<{ id: string }>();
    if (concert === null) throw new GroupError("not_found");
    return concert;
  }

  async function currentSetlist(concertId: string): Promise<SetlistRecord> {
    const { results } = await query(`SELECT s.version, s.updated_by AS updatedById, u.display_name AS updatedBy,
      s.updated_at AS updatedAt, i.id AS itemId, i.position, i.title, i.artist_id AS artistId, i.note
      FROM catalog_setlists s
      LEFT JOIN groups_users u ON u.id = s.updated_by
      LEFT JOIN catalog_setlist_items i ON i.concert_id = s.concert_id
      WHERE s.concert_id = ?
      ORDER BY i.position, i.id`, concertId).all<SetlistJoinedRow>();
    const head = results[0];
    if (head === undefined) return { version: 0, items: [], updatedBy: null, updatedAt: null, updatedById: null };
    const items = results.flatMap((row): SetlistItem[] => {
      if (row.itemId === null || row.position === null || row.title === null) return [];
      return [{ id: row.itemId, position: row.position, title: row.title, artistId: row.artistId, note: row.note }];
    });
    return {
      version: head.version,
      items,
      updatedBy: head.updatedBy,
      updatedAt: head.updatedAt,
      updatedById: head.updatedById,
    };
  }

  function publicSetlist(record: SetlistRecord): Setlist {
    return {
      version: record.version,
      items: record.items,
      updatedBy: record.updatedBy,
      updatedAt: record.updatedAt,
    };
  }

  function validArtistSelection() {
    return `SELECT count(DISTINCT ca.artist_id) AS validCount
      FROM catalog_concert_artists ca
      JOIN catalog_concerts c ON c.id = ca.concert_id
      JOIN catalog_artists a ON a.id = ca.artist_id
      WHERE ca.concert_id = ? AND c.group_id = ? AND a.group_id = c.group_id`;
  }

  async function artistsAreValid(groupId: string, concertId: string, artistIds: string[]) {
    if (artistIds.length === 0) return true;
    const placeholders = artistIds.map(() => "?").join(", ");
    const row = await query(`${validArtistSelection()} AND ca.artist_id IN (${placeholders})`,
      concertId, groupId, ...artistIds).first<{ validCount: number }>();
    return row !== null && row.validCount === artistIds.length;
  }

  function artistsGuard(groupId: string, concertId: string, artistIds: string[]) {
    const placeholders = artistIds.map(() => "?").join(", ");
    return query(`INSERT INTO write_guards (ok) SELECT 0 WHERE (
      ${validArtistSelection()} AND ca.artist_id IN (${placeholders})
    ) <> ?`, concertId, groupId, ...artistIds, artistIds.length);
  }

  function concertGuard(groupId: string, concertId: string) {
    return query(`INSERT INTO write_guards (ok) SELECT 0 WHERE NOT EXISTS (
      SELECT 1 FROM catalog_concerts WHERE group_id = ? AND id = ?
    )`, groupId, concertId);
  }

  function versionGuard(concertId: string, version: number) {
    if (version === 0) {
      return query(`INSERT INTO write_guards (ok) SELECT 0 WHERE EXISTS (
        SELECT 1 FROM catalog_setlists WHERE concert_id = ?
      )`, concertId);
    }
    return query(`INSERT INTO write_guards (ok) SELECT 0 WHERE NOT EXISTS (
      SELECT 1 FROM catalog_setlists WHERE concert_id = ? AND version = ?
    )`, concertId, version);
  }

  function sameItems(input: SetlistInputItem[], current: SetlistItem[]) {
    return input.length === current.length && input.every((item, index) => {
      const existing = current[index];
      return existing !== undefined && existing.title === item.title && existing.artistId === item.artistId && existing.note === item.note;
    });
  }

  function retrySetlist(input: SetlistInput, current: SetlistRecord, actorId: string): Setlist | null {
    if (current.version !== input.version + 1 || current.updatedById !== actorId || !sameItems(input.items, current.items)) return null;
    return publicSetlist(current);
  }

  function staleError(current: SetlistRecord) {
    return new GroupError("stale_version", {
      current: { version: current.version, items: current.items },
    });
  }

  async function readSetlist(authUserId: string | null, groupId: string, concertId: string): Promise<Setlist> {
    await readGroup(authUserId, groupId);
    await requireConcert(groupId, concertId);
    return publicSetlist(await currentSetlist(concertId));
  }

  async function handleGuardFailure(
    error: unknown, authUserId: string | null, groupId: string, concertId: string, input: SetlistInput, artistIds: string[],
  ): Promise<Setlist> {
    const { actor } = await readGroup(authUserId, groupId, true);
    await requireConcert(groupId, concertId);
    if (!await artistsAreValid(groupId, concertId, artistIds)) invalid("items");
    const current = await currentSetlist(concertId);
    const retry = retrySetlist(input, current, actor.id);
    if (retry !== null) return retry;
    if (current.version !== input.version) throw staleError(current);
    throw error;
  }

  async function saveSetlist(
    authUserId: string | null, groupId: string, concertId: string, rawInput: unknown,
  ): Promise<Setlist> {
    const { actor } = await readGroup(authUserId, groupId, true);
    const input = parseInput(rawInput);
    await requireConcert(groupId, concertId);
    const artistIds = distinctArtistIds(input.items);
    if (!await artistsAreValid(groupId, concertId, artistIds)) invalid("items");
    const current = await currentSetlist(concertId);
    if (current.version !== input.version) {
      const retry = retrySetlist(input, current, actor.id);
      if (retry !== null) return retry;
      throw staleError(current);
    }

    const timestamp = now();
    const items = input.items.map((item, index): SetlistItem => ({
      id: newUuid7(timestamp),
      position: index + 1,
      title: item.title,
      artistId: item.artistId,
      note: item.note,
    }));
    const writeHead = input.version === 0
      ? query(`INSERT INTO catalog_setlists (concert_id, version, updated_by, updated_at)
        VALUES (?, 1, ?, ?)`, concertId, actor.id, timestamp)
      : query(`UPDATE catalog_setlists SET version = version + 1, updated_by = ?, updated_at = ?
        WHERE concert_id = ? AND version = ?`, actor.id, timestamp, concertId, input.version);
    const statements = [
      access.membershipGuard(actor.id, groupId),
      concertGuard(groupId, concertId),
      ...(artistIds.length === 0 ? [] : [artistsGuard(groupId, concertId, artistIds)]),
      versionGuard(concertId, input.version),
      query("DELETE FROM catalog_setlist_items WHERE concert_id = ?", concertId),
      writeHead,
      ...items.map((item) => query(`INSERT INTO catalog_setlist_items (id, concert_id, position, title, artist_id, note)
        VALUES (?, ?, ?, ?, ?, ?)`, item.id, concertId, item.position, item.title, item.artistId, item.note)),
    ];
    try {
      await options.db.batch(statements);
    } catch (error) {
      if (!isGuardFailure(error)) throw error;
      return handleGuardFailure(error, authUserId, groupId, concertId, input, artistIds);
    }
    return {
      version: input.version + 1,
      items,
      updatedBy: actor.displayName,
      updatedAt: timestamp,
    };
  }

  return { readSetlist, saveSetlist };
}
