import type { ErasureLostCounts, ErasureTarget } from "../../erasure-types.ts";
import type { GroupDatabase, GroupStatement } from "../group/index.ts";

export type CatalogErasurePreview = Pick<
  ErasureLostCounts,
  "catalogDrafts" | "changeNotices" | "concerts"
>;

type ErasureScope = {
  draftWhere: string;
  noticeWhere: string;
  values: string[];
};

function scope(target: ErasureTarget): ErasureScope {
  if (target.kind === "disband") {
    return {
      draftWhere: "group_id = ?",
      noticeWhere: "group_id = ?",
      values: [target.groupId],
    };
  }
  if (target.kind === "leave") {
    return {
      draftWhere: "group_id = ? AND created_by = ?",
      noticeWhere: "group_id = ? AND user_id = ?",
      values: [target.groupId, target.userId],
    };
  }
  return {
    draftWhere: "created_by = ?",
    noticeWhere: "user_id = ?",
    values: [target.userId],
  };
}

export function catalogErasure({ db }: { db: GroupDatabase }) {
  /**
   * catalog文脈の段の文を返す。冪等: 消す対象は「残っている行だけ」なので、同じ文を2回流しても結果は同じ。
   * 解散ではRESTRICTに守られる参照を先に消し、連鎖に任せられる表も決めた順に明示して消す。
   */
  function statements(target: ErasureTarget): GroupStatement[] {
    const targetScope = scope(target);
    if (target.kind === "disband") {
      const groupConcerts =
        "SELECT id FROM catalog_concerts WHERE group_id = ?";
      return [
        db
          .prepare(
            `DELETE FROM catalog_concert_change_notices WHERE ${targetScope.noticeWhere}`,
          )
          .bind(...targetScope.values),
        db
          .prepare(`DELETE FROM catalog_drafts WHERE ${targetScope.draftWhere}`)
          .bind(...targetScope.values),
        db
          .prepare(
            `DELETE FROM catalog_setlist_items WHERE concert_id IN (${groupConcerts})`,
          )
          .bind(target.groupId),
        db
          .prepare(
            `DELETE FROM catalog_setlists WHERE concert_id IN (${groupConcerts})`,
          )
          .bind(target.groupId),
        db
          .prepare(
            `DELETE FROM catalog_concert_artists WHERE concert_id IN (${groupConcerts})`,
          )
          .bind(target.groupId),
        db
          .prepare("DELETE FROM catalog_concerts WHERE group_id = ?")
          .bind(target.groupId),
        db
          .prepare("DELETE FROM catalog_tours WHERE group_id = ?")
          .bind(target.groupId),
        db
          .prepare("DELETE FROM catalog_venues WHERE group_id = ?")
          .bind(target.groupId),
        db
          .prepare("DELETE FROM catalog_artists WHERE group_id = ?")
          .bind(target.groupId),
      ];
    }
    if (target.kind === "leave") {
      return [
        db
          .prepare(
            `DELETE FROM catalog_concert_change_notices WHERE ${targetScope.noticeWhere}`,
          )
          .bind(...targetScope.values),
        db
          .prepare(`DELETE FROM catalog_drafts WHERE ${targetScope.draftWhere}`)
          .bind(...targetScope.values),
      ];
    }
    return [
      db
        .prepare(
          `DELETE FROM catalog_concert_change_notices WHERE ${targetScope.noticeWhere}`,
        )
        .bind(...targetScope.values),
      db
        .prepare(`DELETE FROM catalog_drafts WHERE ${targetScope.draftWhere}`)
        .bind(...targetScope.values),
      db
        .prepare(
          "UPDATE catalog_setlists SET updated_by = NULL WHERE updated_by = ?",
        )
        .bind(target.userId),
    ];
  }

  async function count(
    table:
      | "catalog_drafts"
      | "catalog_concert_change_notices"
      | "catalog_concerts",
    where: string,
    values: string[],
  ) {
    const row = await db
      .prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE ${where}`)
      .bind(...values)
      .first<{ count: number }>();
    return row?.count ?? 0;
  }

  /**
   * 片づけで消える下書きと印、解散では公演の件数を返す。条件は statements と同じ scope。
   */
  async function preview(
    target: ErasureTarget,
  ): Promise<CatalogErasurePreview> {
    const targetScope = scope(target);
    const [catalogDrafts, changeNotices] = await Promise.all([
      count("catalog_drafts", targetScope.draftWhere, targetScope.values),
      count(
        "catalog_concert_change_notices",
        targetScope.noticeWhere,
        targetScope.values,
      ),
    ]);
    const concerts =
      target.kind === "disband"
        ? await count("catalog_concerts", "group_id = ?", [target.groupId])
        : 0;
    return { catalogDrafts, changeNotices, concerts };
  }

  return { statements, preview };
}
