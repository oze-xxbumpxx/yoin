import { GroupError } from "../group/index.ts";
import {
  catalogShared,
  fields,
  invalid,
  isGuardFailure,
  memoMaxLength,
  nameMaxLength,
  optionalText,
  requiredText,
  validUrl,
} from "./shared.ts";
import type { BindValue, CatalogServiceOptions } from "./shared.ts";

type TourRow = {
  id: string;
  groupId: string;
  name: string;
  merchSalesInfo: string | null;
  officialUrl: string | null;
};

const tourFields = ["name", "merchSalesInfo", "officialUrl"] as const;

function mapTour(row: TourRow) {
  return {
    id: row.id,
    name: row.name,
    merchSalesInfo: row.merchSalesInfo,
    officialUrl: row.officialUrl,
  };
}

export function catalogToursModule(options: CatalogServiceOptions) {
  const db = options.db;
  const now = options.now ?? Date.now;
  const { access, query, readGroup, checkGuardFailure } = catalogShared({
    ...options,
    now,
  });

  async function tourInGroup(groupId: string, tourId: string) {
    return query(
      `SELECT id, group_id AS groupId, name, merch_sales_info AS merchSalesInfo, official_url AS officialUrl
      FROM catalog_tours WHERE group_id = ? AND id = ?`,
      groupId,
      tourId,
    ).first<TourRow>();
  }

  function tourGuard(groupId: string, tourId: string) {
    return query(
      `INSERT INTO write_guards (ok) SELECT 0 WHERE NOT EXISTS (
      SELECT 1 FROM catalog_tours WHERE group_id = ? AND id = ?
    )`,
      groupId,
      tourId,
    );
  }

  async function handleTourGuardFailure(
    error: unknown,
    authUserId: string | null,
    groupId: string,
    tourId: string,
  ): Promise<never> {
    if (!isGuardFailure(error)) throw error;
    await checkGuardFailure(error, authUserId, groupId);
    if ((await tourInGroup(groupId, tourId)) === null)
      throw new GroupError("not_found");
    throw error;
  }

  async function listTours(authUserId: string | null, groupId: string) {
    await readGroup(authUserId, groupId);
    const { results } = await query(
      `SELECT id, group_id AS groupId, name,
      merch_sales_info AS merchSalesInfo, official_url AS officialUrl
      FROM catalog_tours WHERE group_id = ? ORDER BY name, id`,
      groupId,
    ).all<TourRow>();
    return results.map(mapTour);
  }

  async function updateTour(
    authUserId: string | null,
    groupId: string,
    tourId: string,
    input: unknown,
  ) {
    const { actor } = await readGroup(authUserId, groupId, true);
    const current = await tourInGroup(groupId, tourId);
    if (current === null) throw new GroupError("not_found");
    const data = fields(input, tourFields);
    const sets: string[] = [];
    const values: BindValue[] = [];
    if (data.name !== undefined) {
      sets.push("name = ?");
      values.push(requiredText(data.name, "name", nameMaxLength));
    }
    if (data.merchSalesInfo !== undefined) {
      sets.push("merch_sales_info = ?");
      values.push(
        optionalText(data.merchSalesInfo, "merchSalesInfo", memoMaxLength),
      );
    }
    if (data.officialUrl !== undefined) {
      if (data.officialUrl !== null && typeof data.officialUrl !== "string")
        invalid("officialUrl");
      sets.push("official_url = ?");
      values.push(validUrl(data.officialUrl, "officialUrl", "strict"));
    }
    if (sets.length === 0) return mapTour(current);
    try {
      await db.batch([
        access.membershipGuard(actor.id, groupId),
        tourGuard(groupId, tourId),
        query(
          `UPDATE catalog_tours SET ${sets.join(", ")} WHERE group_id = ? AND id = ?`,
          ...values,
          groupId,
          tourId,
        ),
      ]);
    } catch (error) {
      if (isGuardFailure(error))
        await handleTourGuardFailure(error, authUserId, groupId, tourId);
      throw error;
    }
    const updated = await tourInGroup(groupId, tourId);
    if (updated === null) throw new GroupError("not_found");
    return mapTour(updated);
  }

  return { listTours, updateTour };
}
