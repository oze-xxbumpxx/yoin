import type { ErasureJob, ErasurePreview, ErasureTarget } from "../../erasure-types.ts";
import type { GroupDatabase, GroupStatement } from "../group/index.ts";
import { groupQueries } from "../group/index.ts";
import { merchGroupObjectsPrefix, merchR2UsageMonth } from "./shared.ts";
import type { MerchStorage } from "./storage.ts";

type BindValue = string | number | null;
type Query = (sql: string, ...values: BindValue[]) => GroupStatement;
type Condition = { sql: string; values: BindValue[] };

export const merchObjectsChunkSize = 100;

export type MerchErasureDependencies = {
  db: GroupDatabase;
  now?: () => number;
};

export type MerchObjectsChunkDeletionInput = {
  storage: MerchStorage;
  prefix: string;
};

export type MerchObjectsChunkDeletionResult = {
  listed: number;
  deleted: number;
  truncated: boolean;
};

type CountRow = {
  merchRequests: number;
  merchDrafts: number;
  merchBuyerAssignments: number;
  merchItems: number;
};

function requireGroupId(target: ErasureTarget): string {
  if (target.groupId === null) throw new Error("merch erasure target requires a group");
  return target.groupId;
}

function requireUserId(target: ErasureTarget): string {
  if (target.userId === null) throw new Error("merch erasure target requires a user");
  return target.userId;
}

function draftCondition(target: ErasureTarget): Condition {
  if (target.kind === "withdraw") {
    return { sql: "created_by = ?", values: [requireUserId(target)] };
  }
  if (target.kind === "leave") {
    return { sql: "group_id = ? AND created_by = ?", values: [requireGroupId(target), requireUserId(target)] };
  }
  return { sql: "group_id = ?", values: [requireGroupId(target)] };
}

function confirmationCondition(target: ErasureTarget): Condition {
  if (target.kind === "withdraw") {
    return { sql: "user_id = ?", values: [requireUserId(target)] };
  }
  if (target.kind === "leave") {
    return {
      sql: "group_id = ? AND user_id = ? AND joined_at = ?",
      values: [requireGroupId(target), requireUserId(target), target.joinedAt],
    };
  }
  return { sql: "group_id = ?", values: [requireGroupId(target)] };
}

function requestCondition(target: ErasureTarget): Condition {
  if (target.kind === "withdraw") {
    return { sql: "requested_by = ?", values: [requireUserId(target)] };
  }
  if (target.kind === "leave") {
    return {
      sql: `requested_by = ? AND merch_list_id IN (SELECT id FROM merch_lists WHERE group_id = ?)`,
      values: [requireUserId(target), requireGroupId(target)],
    };
  }
  return {
    sql: "merch_list_id IN (SELECT id FROM merch_lists WHERE group_id = ?)",
    values: [requireGroupId(target)],
  };
}

function buyerCondition(target: ErasureTarget): Condition {
  if (target.kind === "withdraw") {
    return { sql: "user_id = ?", values: [requireUserId(target)] };
  }
  if (target.kind === "leave") {
    return {
      sql: `user_id = ? AND merch_list_id IN (SELECT id FROM merch_lists WHERE group_id = ?)`,
      values: [requireUserId(target), requireGroupId(target)],
    };
  }
  return {
    sql: "merch_list_id IN (SELECT id FROM merch_lists WHERE group_id = ?)",
    values: [requireGroupId(target)],
  };
}

function moveDraftImages(query: Query, target: ErasureTarget, requestedAt: number): GroupStatement {
  const condition = draftCondition(target);
  return query(
    `INSERT INTO merch_object_deletions (object_key, requested_at, attempts)
    SELECT json_extract(payload, '$.imageKey'), ?, 0
    FROM merch_drafts
    WHERE ${condition.sql}
      AND json_extract(payload, '$.imageKey') IS NOT NULL
    ON CONFLICT(object_key) DO NOTHING`,
    requestedAt,
    ...condition.values,
  );
}

function moveConfirmationImages(query: Query, target: ErasureTarget, requestedAt: number): GroupStatement {
  const condition = confirmationCondition(target);
  return query(
    `INSERT INTO merch_object_deletions (object_key, requested_at, attempts)
    SELECT object_key, ?, 0
    FROM merch_image_confirmations
    WHERE ${condition.sql}
    ON CONFLICT(object_key) DO NOTHING`,
    requestedAt,
    ...condition.values,
  );
}

function moveItemImages(query: Query, groupId: string, requestedAt: number): GroupStatement {
  return query(
    `INSERT INTO merch_object_deletions (object_key, requested_at, attempts)
    SELECT image_key, ?, 0
    FROM merch_items
    WHERE group_id = ? AND image_key IS NOT NULL
    ON CONFLICT(object_key) DO NOTHING`,
    requestedAt,
    groupId,
  );
}

function emptyPreview(): ErasurePreview {
  return {
    lost: {
      attendances: 0,
      companions: 0,
      ticketApplications: 0,
      ticketDistributions: 0,
      merchRequests: 0,
      merchDrafts: 0,
      merchBuyerAssignments: 0,
      catalogDrafts: 0,
      changeNotices: 0,
      concerts: 0,
      merchItems: 0,
      members: 0,
      reminders: 0,
      pushSubscriptions: 0,
    },
    kept: { attendances: 0 },
    activeTickets: [],
  };
}

function incrementClassA(query: Query, month: string, amount: number): GroupStatement {
  return query(
    `INSERT INTO merch_r2_usage (month, class_a, class_b) VALUES (?, ?, 0)
    ON CONFLICT(month) DO UPDATE SET class_a = class_a + ?`,
    month,
    amount,
    amount,
  );
}

/** merchの段の文と、画像の置き場を少しずつ消す口を作る。 */
export function merchErasure(dependencies: MerchErasureDependencies) {
  const { db } = dependencies;
  const now = dependencies.now ?? Date.now;
  const { query } = groupQueries(db);

  return {
    /** 対象の行だけを消す文を返す。画像キーの削除待ちへの移動を同じ並びの先に置く。 */
    statements(target: ErasureTarget): GroupStatement[] {
      const requestedAt = now();
      const drafts = draftCondition(target);
      const confirmations = confirmationCondition(target);
      const requests = requestCondition(target);
      const buyers = buyerCondition(target);
      const statements: GroupStatement[] = [
        moveDraftImages(query, target, requestedAt),
        moveConfirmationImages(query, target, requestedAt),
        query(`DELETE FROM merch_image_confirmations WHERE ${confirmations.sql}`, ...confirmations.values),
        query(`DELETE FROM merch_drafts WHERE ${drafts.sql}`, ...drafts.values),
        query(`DELETE FROM merch_requests WHERE ${requests.sql}`, ...requests.values),
        query(`DELETE FROM merch_buyers WHERE ${buyers.sql}`, ...buyers.values),
      ];
      if (target.kind === "disband") {
        const groupId = requireGroupId(target);
        statements.unshift(moveItemImages(query, groupId, requestedAt));
        statements.push(
          query("DELETE FROM merch_lists WHERE group_id = ?", groupId),
          query("DELETE FROM merch_items WHERE group_id = ?", groupId),
        );
      }
      return statements;
    },

    /** 消える頼まれ物・下書き・担当なしに戻る品目と、解散で消える品目を削除と同じ条件で数える。 */
    async preview(target: ErasureTarget): Promise<ErasurePreview> {
      const requests = requestCondition(target);
      const drafts = draftCondition(target);
      const buyers = buyerCondition(target);
      const itemCount = target.kind === "disband"
        ? "(SELECT count(*) FROM merch_items WHERE group_id = ?)"
        : "0";
      const itemValues = target.kind === "disband" ? [requireGroupId(target)] : [];
      const row = await query(
        `SELECT
          (SELECT count(*) FROM merch_requests WHERE ${requests.sql}) AS merchRequests,
          (SELECT count(*) FROM merch_drafts WHERE ${drafts.sql}) AS merchDrafts,
          (SELECT count(*) FROM merch_buyers WHERE ${buyers.sql}) AS merchBuyerAssignments,
          ${itemCount} AS merchItems`,
        ...requests.values,
        ...drafts.values,
        ...buyers.values,
        ...itemValues,
      ).first<CountRow>();
      const preview = emptyPreview();
      preview.lost.merchRequests = Number(row?.merchRequests ?? 0);
      preview.lost.merchDrafts = Number(row?.merchDrafts ?? 0);
      preview.lost.merchBuyerAssignments = Number(row?.merchBuyerAssignments ?? 0);
      preview.lost.merchItems = Number(row?.merchItems ?? 0);
      return preview;
    },

    /** R2で消す置き場を返す。`draftsPrefixes`には参加した回ごとの下書きの置き場が入っている。 */
    objectPrefixes(job: ErasureJob): string[] {
      if (job.kind === "disband") {
        return job.groupId === null ? [] : [merchGroupObjectsPrefix(job.groupId)];
      }
      return [...new Set(job.draftsPrefixes ?? [])];
    },

    /** 置き場の先頭100件までを一覧して消す。cursorを使わず、listedが0になるまで同じprefixで繰り返す。一覧1回と削除1件ごとをclass Aとして数える。 */
    async deleteObjectsChunk(input: MerchObjectsChunkDeletionInput): Promise<MerchObjectsChunkDeletionResult> {
      const listed = await input.storage.list({ prefix: input.prefix, limit: merchObjectsChunkSize });
      const keys = listed.objects.map((object) => object.key).slice(0, merchObjectsChunkSize);
      const timestamp = now();
      await db.batch([
        incrementClassA(query, merchR2UsageMonth(timestamp), 1 + keys.length),
      ]);
      if (keys.length > 0) await input.storage.delete(keys);
      return {
        listed: keys.length,
        deleted: keys.length,
        truncated: listed.truncated || listed.objects.length > keys.length,
      };
    },
  };
}
