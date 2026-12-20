export const merchImageMaxBytes = 2 * 1024 * 1024;
export const merchItemsPerOwnerMax = 200;
export const merchR2ObjectLimit = 4_000;
export const merchR2ClassAMonthlyLimit = 800_000;
export const merchR2ClassBMonthlyLimit = 8_000_000;

export type MerchOwner = { kind: "tour" | "concert"; id: string };
export type MerchDraftPayload = {
  name: string;
  price: number | null;
  owner: MerchOwner;
  imageKey: string | null;
};

export function merchR2UsageMonth(atMilliseconds: number): string {
  return new Date(atMilliseconds).toISOString().slice(0, 7);
}

export function merchUploadObjectKey(groupId: string, userId: string, uploadId: string): string {
  return `uploads/${groupId}/${userId}/${uploadId}`;
}

export function merchDraftObjectKey(
  groupId: string,
  userId: string,
  joinedAt: number,
  draftId: string,
  uploadId: string,
): string {
  return `groups/${groupId}/drafts/${userId}/${joinedAt}/${draftId}/${uploadId}`;
}

export function merchItemObjectKey(groupId: string, itemId: string, uploadId: string): string {
  return `groups/${groupId}/items/${itemId}/${uploadId}`;
}

export function merchGroupObjectsPrefix(groupId: string): string {
  return `groups/${groupId}/`;
}

export function merchDraftObjectsPrefix(groupId: string, userId: string, joinedAt: number): string {
  return `groups/${groupId}/drafts/${userId}/${joinedAt}/`;
}

export const merchImageObjectCountSql = `SELECT (
  (SELECT count(*) FROM merch_items WHERE image_key IS NOT NULL) +
  (SELECT count(*) FROM merch_drafts WHERE json_extract(payload, '$.imageKey') IS NOT NULL) +
  (SELECT count(*) FROM merch_upload_grants) +
  (SELECT count(*) FROM merch_image_confirmations) +
  (SELECT count(*) FROM merch_object_deletions)
) AS objectCount`;
