import type { GroupDatabase, GroupStatement } from "../group/index.ts";

type BindValue = string | number | null;
type Query = (sql: string, ...values: BindValue[]) => GroupStatement;

export type MerchConcertCounts = { merchItems: number; merchLists: number };

export async function countMerchByConcert(
  db: GroupDatabase,
  groupId: string,
  concertId: string,
): Promise<MerchConcertCounts> {
  const row = await db.prepare(
    `SELECT
      (SELECT count(*) FROM merch_items
        WHERE group_id = ? AND concert_id = ?
      ) AS merchItems,
      (SELECT count(*) FROM merch_lists l
        WHERE l.group_id = ? AND l.concert_id = ?
          AND (EXISTS (SELECT 1 FROM merch_requests r WHERE r.merch_list_id = l.id)
            OR EXISTS (SELECT 1 FROM merch_buyers b WHERE b.merch_list_id = l.id))
      ) AS merchLists`,
  ).bind(groupId, concertId, groupId, concertId).first<MerchConcertCounts>();
  return {
    merchItems: Number(row?.merchItems ?? 0),
    merchLists: Number(row?.merchLists ?? 0),
  };
}

export function concertMerchDeletionStatements(
  db: GroupDatabase,
  groupId: string,
  concertId: string,
  now: () => number = Date.now,
): GroupStatement[] {
  const query: Query = (sql, ...values) => db.prepare(sql).bind(...values);
  return [
    query(
      `INSERT INTO merch_object_deletions (object_key, requested_at, attempts)
      SELECT json_extract(payload, '$.imageKey'), ?, 0
      FROM merch_drafts
      WHERE group_id = ?
        AND json_extract(payload, '$.owner.kind') = 'concert'
        AND json_extract(payload, '$.owner.id') = ?
        AND json_extract(payload, '$.imageKey') IS NOT NULL
      ON CONFLICT(object_key) DO NOTHING`,
      now(),
      groupId,
      concertId,
    ),
    query(
      `DELETE FROM merch_drafts
      WHERE group_id = ?
        AND json_extract(payload, '$.owner.kind') = 'concert'
        AND json_extract(payload, '$.owner.id') = ?`,
      groupId,
      concertId,
    ),
    query(
      `DELETE FROM merch_lists
      WHERE group_id = ? AND concert_id = ?
        AND NOT EXISTS (SELECT 1 FROM merch_requests r WHERE r.merch_list_id = merch_lists.id)
        AND NOT EXISTS (SELECT 1 FROM merch_buyers b WHERE b.merch_list_id = merch_lists.id)`,
      groupId,
      concertId,
    ),
  ];
}
