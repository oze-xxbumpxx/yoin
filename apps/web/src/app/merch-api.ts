export type MerchImageContentType = "image/jpeg" | "image/png" | "image/webp" | "image/heic";
export type MerchOwner = { kind: "tour" | "concert"; id: string };
export type MerchPurchaseStatus = "bought" | "sold_out";
export type MerchBuyer = { userId: string; displayName: string };
export type MerchRequestEntry = { userId: string; displayName: string; quantity: number };

export type MerchImageUpload = { uploadKey: string };
export type MerchImage = { body: Blob; contentType: string | null };

export type MerchDraft = {
  id: string;
  name: string;
  price: number | null;
  owner: MerchOwner;
  imageUrl: string | null;
  createdAt: string;
};
export type MerchDraftCreateInput = {
  id: string;
  name: string;
  price: number | null;
  owner: MerchOwner;
  uploadKey?: string;
};
export type MerchDraftPatchInput = {
  name?: string;
  price?: number | null;
  owner?: MerchOwner;
  uploadKey?: string | null;
};

export type MerchItem = {
  id: string;
  name: string;
  price: number | null;
  imageUrl: string | null;
  owner: MerchOwner;
  position: number;
};
export type MerchItemPatchInput = {
  name?: string;
  price?: number | null;
  uploadKey?: string | null;
};
export type MerchDraftConfirmation = { item: MerchItem };
export type MerchDraftConfirmInput = { itemId: string };

export type MerchDeletionImpact = {
  impacts: {
    concertId: string;
    requests: MerchRequestEntry[];
    buyer: MerchBuyer | null;
  }[];
};
export type MerchSummary = { itemCount: number; myPurchaseCount: number };

export type MerchListItem = MerchItem & {
  totalQuantity: number;
  myQuantity: number;
  requests: MerchRequestEntry[];
  buyer: MerchBuyer | null;
  purchaseStatus: MerchPurchaseStatus | null;
};
export type MerchList = {
  tourItems: MerchListItem[];
  concertItems: MerchListItem[];
  imagesPaused: boolean;
  myDraftCount: number;
};
export type MerchRequestInput = { quantity: number };
export type MerchRequestResult = { itemId: string; quantity: number };
export type MerchBuyerInput = { userId: string };
export type MerchBuyerResult = {
  itemId: string;
  buyer: MerchBuyer | null;
  purchaseStatus: MerchPurchaseStatus | null;
};
export type MerchPurchaseStatusInput = { purchaseStatus: MerchPurchaseStatus | null };
export type MerchPurchaseStatusResult = {
  itemId: string;
  purchaseStatus: MerchPurchaseStatus | null;
};

export type MerchPurchaseItem = MerchItem & {
  totalQuantity: number;
  requests: MerchRequestEntry[];
  purchaseStatus: MerchPurchaseStatus | null;
  amount: number | null;
};
export type MerchPurchaseList = {
  items: MerchPurchaseItem[];
  total: number;
  totalExcludingSoldOut: number;
  unpricedCount: number;
};
export type MerchRequestedItem = MerchItem & {
  quantity: number;
  buyer: MerchBuyer | null;
  purchaseStatus: MerchPurchaseStatus | null;
  amount: number | null;
};
export type MerchRequestedList = {
  items: MerchRequestedItem[];
  total: number;
  unpricedCount: number;
};

function pathSegment(value: string) {
  return encodeURIComponent(value);
}

function imageKeyPath(key: string) {
  return key.split("/").map(pathSegment).join("/");
}

function groupPath(groupId: string) {
  return `/api/groups/${pathSegment(groupId)}`;
}

function concertMerchPath(groupId: string, concertId: string) {
  return `${groupPath(groupId)}/concerts/${pathSegment(concertId)}`;
}

export const merchApiPaths = {
  imageUploads: (groupId: string) => `${groupPath(groupId)}/image-uploads`,
  image: (groupId: string, key: string) => `${groupPath(groupId)}/images/${imageKeyPath(key)}`,
  drafts: (groupId: string) => `${groupPath(groupId)}/merch-drafts`,
  draft: (groupId: string, draftId: string) => `${groupPath(groupId)}/merch-drafts/${pathSegment(draftId)}`,
  confirmDraft: (groupId: string, draftId: string) =>
    `${groupPath(groupId)}/merch-drafts/${pathSegment(draftId)}/confirm`,
  item: (groupId: string, itemId: string) => `${groupPath(groupId)}/merch-items/${pathSegment(itemId)}`,
  itemDeletionImpact: (groupId: string, itemId: string) =>
    `${groupPath(groupId)}/merch-items/${pathSegment(itemId)}/deletion-impact`,
  summary: (groupId: string, concertId: string) => `${concertMerchPath(groupId, concertId)}/merch-summary`,
  list: (groupId: string, concertId: string) => `${concertMerchPath(groupId, concertId)}/merch-list`,
  request: (groupId: string, concertId: string, itemId: string) =>
    `${concertMerchPath(groupId, concertId)}/merch-list/requests/${pathSegment(itemId)}`,
  buyer: (groupId: string, concertId: string, itemId: string) =>
    `${concertMerchPath(groupId, concertId)}/merch-list/buyers/${pathSegment(itemId)}`,
  purchaseStatus: (groupId: string, concertId: string, itemId: string) =>
    `${concertMerchPath(groupId, concertId)}/merch-list/buyers/${pathSegment(itemId)}/purchase-status`,
  myPurchases: (groupId: string, concertId: string) => `${concertMerchPath(groupId, concertId)}/merch-list/my-purchases`,
  myRequests: (groupId: string, concertId: string) => `${concertMerchPath(groupId, concertId)}/merch-list/my-requests`,
};

export const merchQueryKeys = {
  list: (groupId: string, concertId: string) => ["merch-list", groupId, concertId] as const,
  myPurchases: (groupId: string, concertId: string) => ["merch-my-purchases", groupId, concertId] as const,
  myRequests: (groupId: string, concertId: string) => ["merch-my-requests", groupId, concertId] as const,
  summary: (groupId: string, concertId: string) => ["merch-summary", groupId, concertId] as const,
  drafts: (groupId: string) => ["merch-drafts", groupId] as const,
};

export function merchInvalidationKeys(groupId: string, concertId: string) {
  return [
    merchQueryKeys.list(groupId, concertId),
    merchQueryKeys.myPurchases(groupId, concertId),
    merchQueryKeys.myRequests(groupId, concertId),
    merchQueryKeys.summary(groupId, concertId),
  ] as const;
}
