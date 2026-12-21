import { newUuid7 } from "../group/index.ts";
import type { GroupDatabase } from "../group/index.ts";

export const merchObjectDeletionClaimDuration = 20 * 60_000;

export type MerchObjectDeletionClaim = {
  objectKey: string;
  claimToken: string;
  claimExpiresAt: number;
};

type BindValue = string | number | null;

function placeholders(count: number): string {
  return Array.from({ length: count }, () => "?").join(", ");
}

function claimMatches(claims: MerchObjectDeletionClaim[]): string {
  return claims.map(() => "(object_key = ? AND claim_token = ?)").join(" OR ");
}

function claimValues(claims: MerchObjectDeletionClaim[]): BindValue[] {
  return claims.flatMap((claim): BindValue[] => [claim.objectKey, claim.claimToken]);
}

/** 選んだ削除待ちを1つの原子的な更新で引き受け、引き受けられた行だけを返す。 */
export async function claimMerchObjectDeletions(
  db: GroupDatabase,
  objectKeys: string[],
  now: () => number,
  claimDuration = merchObjectDeletionClaimDuration,
): Promise<MerchObjectDeletionClaim[]> {
  if (objectKeys.length === 0) return [];
  const timestamp = now();
  const expiresAt = timestamp + claimDuration;
  const tokenValues = objectKeys.flatMap((objectKey): BindValue[] => [objectKey, newUuid7(timestamp)]);
  const rows = await db.prepare(`UPDATE merch_object_deletions SET
      claim_token = CASE object_key ${objectKeys.map(() => "WHEN ? THEN ?").join(" ")} ELSE claim_token END,
      claim_expires_at = ?
    WHERE object_key IN (${placeholders(objectKeys.length)})
      AND (claim_token IS NULL OR claim_expires_at <= ?)
    RETURNING object_key AS objectKey, claim_token AS claimToken, claim_expires_at AS claimExpiresAt`)
    .bind(...tokenValues, expiresAt, ...objectKeys, timestamp)
    .all<MerchObjectDeletionClaim>();
  return rows.results;
}

/** 削除に成功した行を、まだ有効な担当に一致するときだけ消す。 */
export async function completeMerchObjectDeletionClaims(
  db: GroupDatabase,
  claims: MerchObjectDeletionClaim[],
  now: () => number,
): Promise<string[]> {
  if (claims.length === 0) return [];
  const rows = await db.prepare(`DELETE FROM merch_object_deletions
    WHERE claim_expires_at > ? AND (${claimMatches(claims)})
    RETURNING object_key AS objectKey`)
    .bind(now(), ...claimValues(claims))
    .all<{ objectKey: string }>();
  return rows.results.map((row) => row.objectKey);
}

/** 削除に失敗した行を、まだ有効な担当に一致するときだけ未引受へ戻して試行回数を足す。 */
export async function releaseMerchObjectDeletionClaims(
  db: GroupDatabase,
  claims: MerchObjectDeletionClaim[],
  now: () => number,
): Promise<string[]> {
  if (claims.length === 0) return [];
  const rows = await db.prepare(`UPDATE merch_object_deletions SET
      attempts = attempts + 1,
      claim_token = NULL,
      claim_expires_at = NULL
    WHERE claim_expires_at > ? AND (${claimMatches(claims)})
    RETURNING object_key AS objectKey`)
    .bind(now(), ...claimValues(claims))
    .all<{ objectKey: string }>();
  return rows.results.map((row) => row.objectKey);
}
