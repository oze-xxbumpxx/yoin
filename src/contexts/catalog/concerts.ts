import { GroupError, isUuid7 } from "../group/index.ts";
import type { GroupStatement } from "../group/index.ts";
import {
  artistsMaxLength,
  catalogShared,
  doorsOpenAfterStart,
  fields,
  invalid,
  isForeignKeyFailure,
  isGuardFailure,
  japanToday,
  nameMaxLength,
  optionalText,
  validDate,
  validTime,
  validUrl,
} from "./shared.ts";
import type { BindValue, CatalogServiceOptions } from "./shared.ts";

type ConcertRow = {
  id: string; groupId: string; tourId: string | null; title: string | null; date: string;
  doorsOpenAt: string | null; startsAt: string | null; officialUrl: string | null;
  venueId: string; venueName: string; nearestStation: string | null; venueMemo: string | null;
  tourName: string | null; merchSalesInfo: string | null; tourOfficialUrl: string | null;
};
type ConcertDetailRow = ConcertRow & { noticeChanged: number | null; noticeChangedAt: number | null };
export type ConcertArtist = { id: string; name: string; color: string; position: number };
export type Concert = {
  id: string; title: string; date: string; doorsOpenAt: string | null; startsAt: string | null;
  officialUrl: string | null;
  venue: { id: string; name: string; nearestStation: string | null; memo: string | null };
  artists: ConcertArtist[];
  tour: { id: string; name: string; merchSalesInfo: string | null; officialUrl: string | null } | null;
};
export type ConcertChange = "date" | "time" | "venue";
export type ConcertBlockers = {
  ticketApplications: number; setlistItems: number; attendances: number; merchItems: number; merchLists: number;
};
export type ConcertListItem = Concert & { changed: ConcertChange[] | null };
export type ConcertDetail = Concert & {
  changed: ConcertChange[] | null; changedAt: number | null; setlistCount: number; blockers: ConcertBlockers;
};

type ConcertPatch = {
  date?: string;
  doorsOpenAt?: string | null;
  startsAt?: string | null;
  officialUrl?: string | null;
  title?: string | null;
  venueId?: string;
  artists?: { artistId: string }[];
};

type NoticeRow = { concertId: string; changed: number; changedAt: number };

const concertSelect = `SELECT c.id, c.group_id AS groupId, c.tour_id AS tourId, c.title, c.date,
  c.doors_open_at AS doorsOpenAt, c.starts_at AS startsAt, c.official_url AS officialUrl,
  v.id AS venueId, v.name AS venueName, v.nearest_station AS nearestStation, v.memo AS venueMemo,
  t.name AS tourName, t.merch_sales_info AS merchSalesInfo, t.official_url AS tourOfficialUrl
  FROM catalog_concerts c
  JOIN catalog_venues v ON v.group_id = c.group_id AND v.id = c.venue_id
  LEFT JOIN catalog_tours t ON t.group_id = c.group_id AND t.id = c.tour_id`;
const patchFields = ["date", "doorsOpenAt", "startsAt", "officialUrl", "title", "venueId", "artists"] as const;

function changesFromBits(bits: number): ConcertChange[] {
  return [
    ...(bits & 1 ? ["date" as const] : []),
    ...(bits & 2 ? ["time" as const] : []),
    ...(bits & 4 ? ["venue" as const] : []),
  ];
}

function concertPatch(input: unknown): ConcertPatch {
  const data = fields(input, patchFields);
  const patch: ConcertPatch = {};
  if ("date" in data && data.date !== undefined) {
    if (data.date === null) invalid("date");
    const date = validDate(data.date, "date");
    if (date === null) invalid("date", "required");
    patch.date = date;
  }
  if ("doorsOpenAt" in data && data.doorsOpenAt !== undefined) patch.doorsOpenAt = validTime(data.doorsOpenAt, "doorsOpenAt");
  if ("startsAt" in data && data.startsAt !== undefined) patch.startsAt = validTime(data.startsAt, "startsAt");
  if ("officialUrl" in data && data.officialUrl !== undefined) {
    patch.officialUrl = validUrl(data.officialUrl, "officialUrl", "strict");
  }
  if ("title" in data && data.title !== undefined) patch.title = optionalText(data.title, "title", nameMaxLength);
  if ("venueId" in data && data.venueId !== undefined) {
    if (!isUuid7(data.venueId)) invalid("venueId");
    patch.venueId = data.venueId;
  }
  if ("artists" in data && data.artists !== undefined) {
    if (!Array.isArray(data.artists)) invalid("artists");
    if (data.artists.length > artistsMaxLength) invalid("artists", "too_big");
    const artists = data.artists.map((artist, index) => {
      if (artist === null || typeof artist !== "object" || Array.isArray(artist)) invalid(`artists.${index}`);
      const record = fields(artist, ["artistId"]);
      if (!isUuid7(record.artistId)) invalid(`artists.${index}.artistId`);
      return { artistId: record.artistId };
    });
    if (new Set(artists.map((artist) => artist.artistId)).size !== artists.length) invalid("artists", "duplicate");
    patch.artists = artists;
  }
  return patch;
}

export function catalogConcertsModule(options: CatalogServiceOptions) {
  const db = options.db;
  const now = options.now ?? Date.now;
  const countTicketApplications = options.countTicketApplications ?? (async () => 0);
  const countAttendances = options.countAttendances ?? (async () => 0);
  const countMerchByConcert = options.countMerchByConcert ?? (async () => ({ merchItems: 0, merchLists: 0 }));
  const concertMerchDeletionStatements = options.concertMerchDeletionStatements ?? (() => []);
  const { access, query, readGroup, checkGuardFailure } = catalogShared({ ...options, now });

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

  async function setlistItemCount(concertId: string) {
    const row = await query("SELECT count(*) AS itemCount FROM catalog_setlist_items WHERE concert_id = ?", concertId)
      .first<{ itemCount: number }>();
    return Number(row?.itemCount ?? 0);
  }

  async function blockers(groupId: string, concertId: string): Promise<ConcertBlockers> {
    const [ticketApplicationCount, itemCount, attendanceCount, merchCounts] = await Promise.all([
      countTicketApplications(groupId, concertId),
      setlistItemCount(concertId),
      countAttendances(groupId, concertId),
      countMerchByConcert(groupId, concertId),
    ]);
    return {
      ticketApplications: ticketApplicationCount,
      setlistItems: itemCount,
      attendances: attendanceCount,
      merchItems: merchCounts.merchItems,
      merchLists: merchCounts.merchLists,
    };
  }

  async function detailFrom(row: ConcertRow, artists: ConcertArtist[], notice: NoticeRow | null): Promise<ConcertDetail> {
    const [itemCount, ticketApplicationCount, attendanceCount, merchCounts] = await Promise.all([
      setlistItemCount(row.id),
      countTicketApplications(row.groupId, row.id),
      countAttendances(row.groupId, row.id),
      countMerchByConcert(row.groupId, row.id),
    ]);
    return {
      ...mapConcert(row, artists),
      changed: notice === null ? null : changesFromBits(notice.changed),
      changedAt: notice?.changedAt ?? null,
      setlistCount: itemCount,
      blockers: {
        ticketApplications: ticketApplicationCount,
        setlistItems: itemCount,
        attendances: attendanceCount,
        merchItems: merchCounts.merchItems,
        merchLists: merchCounts.merchLists,
      },
    };
  }

  async function concertDetailRow(groupId: string, concertId: string, userId: string) {
    return query(`SELECT base.*, n.changed AS noticeChanged, n.changed_at AS noticeChangedAt
      FROM (${concertSelect}) base
      LEFT JOIN catalog_concert_change_notices n ON n.concert_id = base.id AND n.group_id = base.groupId AND n.user_id = ?
      WHERE base.groupId = ? AND base.id = ?`, userId, groupId, concertId).first<ConcertDetailRow>();
  }

  function embeddedNotice(row: ConcertDetailRow): NoticeRow | null {
    if (row.noticeChanged === null || row.noticeChangedAt === null) return null;
    return { concertId: row.id, changed: row.noticeChanged, changedAt: row.noticeChangedAt };
  }

  function concertGuard(groupId: string, concertId: string) {
    return query(`INSERT INTO write_guards (ok) SELECT 0 WHERE NOT EXISTS (
      SELECT 1 FROM catalog_concerts WHERE id = ? AND group_id = ?
    )`, concertId, groupId);
  }

  function timeOrderGuard(groupId: string, concertId: string, patch: ConcertPatch) {
    if (patch.doorsOpenAt === undefined && patch.startsAt === undefined) return null;
    const doorsOpenExpression = patch.doorsOpenAt !== undefined ? "?" : "doors_open_at";
    const startsAtExpression = patch.startsAt !== undefined ? "?" : "starts_at";
    const values: BindValue[] = [concertId, groupId];
    if (patch.doorsOpenAt !== undefined) values.push(patch.doorsOpenAt);
    if (patch.startsAt !== undefined) values.push(patch.startsAt);
    if (patch.doorsOpenAt !== undefined) values.push(patch.doorsOpenAt);
    if (patch.startsAt !== undefined) values.push(patch.startsAt);
    return query(`INSERT INTO write_guards (ok) SELECT 0 WHERE EXISTS (
      SELECT 1 FROM catalog_concerts
      WHERE id = ? AND group_id = ?
        AND ${doorsOpenExpression} IS NOT NULL
        AND ${startsAtExpression} IS NOT NULL
        AND ${doorsOpenExpression} > ${startsAtExpression}
    )`, ...values);
  }

  function artistReferencesGuard(groupId: string, artistIds: string[]) { return query(`INSERT INTO write_guards (ok) SELECT 0 WHERE (SELECT count(*) FROM catalog_artists WHERE group_id = ? AND id IN (${artistIds.map(() => "?").join(", ")})) <> ?`, groupId, ...artistIds, artistIds.length); }

  async function concertExists(groupId: string, concertId: string) {
    const row = await query("SELECT id FROM catalog_concerts WHERE id = ? AND group_id = ?", concertId, groupId)
      .first<{ id: string }>();
    return row !== null;
  }

  async function listConcerts(
    authUserId: string | null, groupId: string, input: { when?: string | null; year?: string | null },
  ): Promise<ConcertListItem[]> {
    const { actor } = await readGroup(authUserId, groupId);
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
    const { results: noticeRows } = await query(`SELECT n.concert_id AS concertId, n.changed, n.changed_at AS changedAt
      FROM catalog_concert_change_notices n
      JOIN catalog_concerts c ON c.id = n.concert_id
      WHERE c.group_id = ? AND c.date ${comparison} ? ${yearFilter} AND n.user_id = ?`, ...values, actor.id)
      .all<NoticeRow>();
    const noticesByConcert = new Map(noticeRows.map((row) => [row.concertId, row]));
    return results.map((row) => {
      const notice = noticesByConcert.get(row.id);
      return {
        ...mapConcert(row, artistsByConcert.get(row.id) ?? []),
        changed: notice === undefined ? null : changesFromBits(notice.changed),
      };
    });
  }

  async function readConcert(authUserId: string | null, groupId: string, concertId: string): Promise<ConcertDetail> {
    const { actor } = await readGroup(authUserId, groupId);
    const row = await concertDetailRow(groupId, concertId, actor.id);
    if (row === null) throw new GroupError("not_found");
    return detailFrom(row, await concertArtists(concertId), embeddedNotice(row));
  }

  async function validateReferences(groupId: string, patch: ConcertPatch) {
    if (patch.venueId !== undefined) {
      const venue = await query("SELECT id FROM catalog_venues WHERE group_id = ? AND id = ?", groupId, patch.venueId)
        .first<{ id: string }>();
      if (venue === null) throw new GroupError("not_found");
    }
    for (const artist of patch.artists ?? []) {
      const row = await query("SELECT id FROM catalog_artists WHERE group_id = ? AND id = ?", groupId, artist.artistId)
        .first<{ id: string }>();
      if (row === null) throw new GroupError("not_found");
    }
  }

  async function referencesStillExist(groupId: string, concertId: string, patch: ConcertPatch) {
    if (!await concertExists(groupId, concertId)) return false;
    if (patch.venueId !== undefined) {
      const venue = await query("SELECT id FROM catalog_venues WHERE group_id = ? AND id = ?", groupId, patch.venueId)
        .first<{ id: string }>();
      if (venue === null) return false;
    }
    for (const artist of patch.artists ?? []) {
      const row = await query("SELECT id FROM catalog_artists WHERE group_id = ? AND id = ?", groupId, artist.artistId)
        .first<{ id: string }>();
      if (row === null) return false;
    }
    return true;
  }

  async function timeOrderInvalidAfterFailure(groupId: string, concertId: string, patch: ConcertPatch) {
    if (patch.doorsOpenAt === undefined && patch.startsAt === undefined) return false;
    const row = await query(`SELECT doors_open_at AS doorsOpenAt, starts_at AS startsAt
      FROM catalog_concerts WHERE id = ? AND group_id = ?`, concertId, groupId)
      .first<{ doorsOpenAt: string | null; startsAt: string | null }>();
    if (row === null) return false;
    const nextDoorsOpenAt = patch.doorsOpenAt !== undefined ? patch.doorsOpenAt : row.doorsOpenAt;
    const nextStartsAt = patch.startsAt !== undefined ? patch.startsAt : row.startsAt;
    return doorsOpenAfterStart(nextDoorsOpenAt, nextStartsAt);
  }

  async function handleUpdateFailure(
    error: unknown, authUserId: string | null, groupId: string, concertId: string, patch: ConcertPatch,
  ): Promise<never> {
    if (isGuardFailure(error)) {
      await checkGuardFailure(error, authUserId, groupId);
      if (!await concertExists(groupId, concertId)) throw new GroupError("not_found");
      if (!await referencesStillExist(groupId, concertId, patch)) throw new GroupError("not_found");
      if (await timeOrderInvalidAfterFailure(groupId, concertId, patch)) invalid("doorsOpenAt");
    }
    if (isForeignKeyFailure(error) && !await referencesStillExist(groupId, concertId, patch)) {
      throw new GroupError("not_found");
    }
    throw error;
  }

  function noticeStatement(groupId: string, concertId: string, actorId: string, patch: ConcertPatch, timestamp: number) {
    const comparisons: { sql: string; values: BindValue[]; bit: number }[] = [];
    if (patch.date !== undefined) comparisons.push({ sql: "before.date IS NOT ?", values: [patch.date], bit: 1 });
    const timeComparisons: string[] = [];
    const timeValues: BindValue[] = [];
    if (patch.doorsOpenAt !== undefined) {
      timeComparisons.push("before.doors_open_at IS NOT ?");
      timeValues.push(patch.doorsOpenAt);
    }
    if (patch.startsAt !== undefined) {
      timeComparisons.push("before.starts_at IS NOT ?");
      timeValues.push(patch.startsAt);
    }
    if (timeComparisons.length > 0) {
      comparisons.push({ sql: `(${timeComparisons.join(" OR ")})`, values: timeValues, bit: 2 });
    }
    if (patch.venueId !== undefined) comparisons.push({ sql: "before.venue_id IS NOT ?", values: [patch.venueId], bit: 4 });
    if (comparisons.length === 0) return null;

    const selection = access.activeMembersSelection(groupId, actorId);
    const bitExpression = comparisons
      .map((comparison) => `(CASE WHEN ${comparison.sql} THEN ${comparison.bit} ELSE 0 END)`).join(" + ");
    const changedCondition = comparisons.map((comparison) => comparison.sql).join(" OR ");
    const comparisonValues = comparisons.flatMap((comparison) => comparison.values);
    return query(`WITH active_members AS (${selection.sql}), before AS (
      SELECT date, doors_open_at, starts_at, venue_id FROM catalog_concerts WHERE id = ? AND group_id = ?
    )
      INSERT INTO catalog_concert_change_notices (concert_id, user_id, group_id, changed, changed_at)
      SELECT ?, userId, groupId, ${bitExpression}, ? FROM active_members CROSS JOIN before WHERE true AND (${changedCondition})
      ON CONFLICT(concert_id, user_id) DO UPDATE SET
        changed = changed | excluded.changed,
        changed_at = max(changed_at + 1, excluded.changed_at)`,
    ...selection.values, concertId, groupId, concertId, ...comparisonValues, timestamp, ...comparisonValues);
  }

  async function updateConcert(
    authUserId: string | null, groupId: string, concertId: string, input: unknown,
  ): Promise<ConcertDetail> {
    const { actor } = await readGroup(authUserId, groupId, true);
    const patch = concertPatch(input);
    const row = await concertDetailRow(groupId, concertId, actor.id);
    if (row === null) throw new GroupError("not_found");
    if (Object.keys(patch).length === 0) return detailFrom(row, await concertArtists(concertId), embeddedNotice(row));
    if (patch.title === null && row.tourId === null) invalid("title");
    const timePatched = patch.doorsOpenAt !== undefined || patch.startsAt !== undefined;
    const nextDoorsOpenAt = patch.doorsOpenAt !== undefined ? patch.doorsOpenAt : row.doorsOpenAt;
    const nextStartsAt = patch.startsAt !== undefined ? patch.startsAt : row.startsAt;
    if (timePatched && doorsOpenAfterStart(nextDoorsOpenAt, nextStartsAt)) invalid("doorsOpenAt");
    await validateReferences(groupId, patch);

    const assignments: string[] = [];
    const values: BindValue[] = [];
    const columns = {
      date: "date",
      doorsOpenAt: "doors_open_at",
      startsAt: "starts_at",
      officialUrl: "official_url",
      title: "title",
      venueId: "venue_id",
    } as const;
    for (const key of ["date", "doorsOpenAt", "startsAt", "officialUrl", "title", "venueId"] as const) {
      if (patch[key] === undefined) continue;
      assignments.push(`${columns[key]} = ?`);
      values.push(patch[key]);
    }
    const notice = noticeStatement(groupId, concertId, actor.id, patch, now());
    const timeOrder = timeOrderGuard(groupId, concertId, patch);
    const statements: GroupStatement[] = [
      access.membershipGuard(actor.id, groupId),
      concertGuard(groupId, concertId),
    ];
    if (timeOrder !== null) statements.push(timeOrder);
    if (notice !== null) statements.push(notice);
    if (assignments.length > 0) {
      statements.push(query(`UPDATE catalog_concerts SET ${assignments.join(", ")} WHERE id = ? AND group_id = ?`,
        ...values, concertId, groupId));
    }
    if (patch.artists !== undefined) {
      const nextArtistIds = patch.artists.map((artist) => artist.artistId);
      const keptArtists = nextArtistIds.length === 0 ? "" :
        `AND artist_id NOT IN (${nextArtistIds.map(() => "?").join(", ")})`;
      if (nextArtistIds.length > 0) statements.push(artistReferencesGuard(groupId, nextArtistIds));
      statements.push(query(`UPDATE catalog_setlists SET version = version + 1 WHERE concert_id = ? AND EXISTS (SELECT 1 FROM catalog_setlist_items item WHERE item.concert_id = ? AND item.artist_id IN (SELECT artist_id FROM catalog_concert_artists WHERE concert_id = ?) ${keptArtists})`, concertId, concertId, concertId, ...nextArtistIds));
      statements.push(query(`UPDATE catalog_setlist_items SET artist_id = NULL
        WHERE concert_id = ? AND artist_id IN (
          SELECT artist_id FROM catalog_concert_artists WHERE concert_id = ?
        ) ${keptArtists}`, concertId, concertId, ...nextArtistIds));
      statements.push(query("DELETE FROM catalog_concert_artists WHERE concert_id = ?", concertId));
      statements.push(...patch.artists.map((artist, index) => query(`INSERT INTO catalog_concert_artists (concert_id, artist_id, position)
        VALUES (?, ?, ?)`, concertId, artist.artistId, index + 1)));
    }
    try {
      await db.batch(statements);
    } catch (error) {
      await handleUpdateFailure(error, authUserId, groupId, concertId, patch);
    }
    return readConcert(authUserId, groupId, concertId);
  }

  async function handleDeleteFailure(error: unknown, authUserId: string | null, groupId: string, concertId: string): Promise<never> {
    if (isGuardFailure(error)) {
      await checkGuardFailure(error, authUserId, groupId);
      if (!await concertExists(groupId, concertId)) throw new GroupError("not_found");
      const counts = await blockers(groupId, concertId);
      if (counts.setlistItems > 0 || counts.attendances > 0 || counts.merchItems > 0 || counts.merchLists > 0) {
        throw new GroupError("in_use", { blockers: counts });
      }
    }
    if (isForeignKeyFailure(error)) {
      throw new GroupError("in_use", { blockers: await blockers(groupId, concertId) });
    }
    throw error;
  }

  async function deleteConcert(authUserId: string | null, groupId: string, concertId: string) {
    const { actor } = await readGroup(authUserId, groupId, true);
    if (!await concertExists(groupId, concertId)) throw new GroupError("not_found");
    const merchDeletionStatements = concertMerchDeletionStatements(groupId, concertId);
    try {
      await db.batch([
        access.membershipGuard(actor.id, groupId),
        concertGuard(groupId, concertId),
        query(`INSERT INTO write_guards (ok) SELECT 0 WHERE EXISTS (
          SELECT 1 FROM catalog_setlist_items WHERE concert_id = ?
        )`, concertId),
        ...merchDeletionStatements,
        query("DELETE FROM catalog_setlists WHERE concert_id = ?", concertId),
        query("DELETE FROM catalog_concerts WHERE id = ? AND group_id = ?", concertId, groupId),
      ]);
    } catch (error) {
      await handleDeleteFailure(error, authUserId, groupId, concertId);
    }
  }

  return { listConcerts, readConcert, updateConcert, deleteConcert };
}
