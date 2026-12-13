import { catalogShared } from "./shared.ts";
import type { CatalogServiceOptions } from "./shared.ts";

export function catalogVenuesArtistsModule(options: CatalogServiceOptions) {
  const now = options.now ?? Date.now;
  const { query, readGroup } = catalogShared({ ...options, now });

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

  return { listArtists, listVenues };
}
