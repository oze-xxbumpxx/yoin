import { GroupError } from "../group/index.ts";
import { catalogShared, invalid, japanToday } from "./shared.ts";
import type { CatalogServiceOptions } from "./shared.ts";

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

const concertSelect = `SELECT c.id, c.group_id AS groupId, c.tour_id AS tourId, c.title, c.date,
  c.doors_open_at AS doorsOpenAt, c.starts_at AS startsAt, c.official_url AS officialUrl,
  v.id AS venueId, v.name AS venueName, v.nearest_station AS nearestStation, v.memo AS venueMemo,
  t.name AS tourName, t.merch_sales_info AS merchSalesInfo, t.official_url AS tourOfficialUrl
  FROM catalog_concerts c
  JOIN catalog_venues v ON v.group_id = c.group_id AND v.id = c.venue_id
  LEFT JOIN catalog_tours t ON t.group_id = c.group_id AND t.id = c.tour_id`;

export function catalogConcertsModule(options: CatalogServiceOptions) {
  const now = options.now ?? Date.now;
  const { query, readGroup } = catalogShared({ ...options, now });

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
    const { results } = await query(`${concertSelect}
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
    const row = await query(`${concertSelect}
      WHERE c.group_id = ? AND c.id = ?`, groupId, concertId).first<ConcertRow>();
    if (row === null) throw new GroupError("not_found");
    return mapConcert(row, await concertArtists(concertId));
  }

  return { listConcerts, readConcert };
}
