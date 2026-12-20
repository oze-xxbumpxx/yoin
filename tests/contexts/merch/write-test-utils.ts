import type { DatabaseSync } from "node:sqlite";
import type { MerchDraftPayload } from "../../../src/contexts/merch/index.ts";

export function insertUser(
  sqlite: DatabaseSync,
  { id, authUserId, displayName, status = "active", createdAt = 0 }: {
    id: string;
    authUserId: string;
    displayName: string;
    status?: "active" | "withdrawing";
    createdAt?: number;
  },
) {
  sqlite.prepare("INSERT INTO groups_users (id, auth_user_id, display_name, status, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(id, authUserId, displayName, status, createdAt);
}

export function insertGroup(
  sqlite: DatabaseSync,
  { id, name, ownerUserId, kind = "shared", status = "active", createdAt = 0 }: {
    id: string;
    name: string;
    ownerUserId: string;
    kind?: "shared" | "personal";
    status?: "active" | "disbanding";
    createdAt?: number;
  },
) {
  sqlite.prepare("INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(id, name, ownerUserId, kind, status, createdAt);
}

export function insertMember(
  sqlite: DatabaseSync,
  { groupId, userId, joinedAt = 0, status = "active" }: {
    groupId: string;
    userId: string;
    joinedAt?: number;
    status?: "active" | "leaving";
  },
) {
  sqlite.prepare("INSERT INTO groups_members (group_id, user_id, joined_at, status) VALUES (?, ?, ?, ?)")
    .run(groupId, userId, joinedAt, status);
}

export function insertVenue(
  sqlite: DatabaseSync,
  { id, groupId, name, nearestStation = null, memo = null }: {
    id: string;
    groupId: string;
    name: string;
    nearestStation?: string | null;
    memo?: string | null;
  },
) {
  sqlite.prepare("INSERT INTO catalog_venues (id, group_id, name, nearest_station, memo) VALUES (?, ?, ?, ?, ?)")
    .run(id, groupId, name, nearestStation, memo);
}

export function insertTour(
  sqlite: DatabaseSync,
  { id, groupId, name, merchSalesInfo = null, officialUrl = null }: {
    id: string;
    groupId: string;
    name: string;
    merchSalesInfo?: string | null;
    officialUrl?: string | null;
  },
) {
  sqlite.prepare("INSERT INTO catalog_tours (id, group_id, name, merch_sales_info, official_url) VALUES (?, ?, ?, ?, ?)")
    .run(id, groupId, name, merchSalesInfo, officialUrl);
}

export function insertConcert(
  sqlite: DatabaseSync,
  { id, groupId, venueId, title = "Concert", date, tourId = null, doorsOpenAt = null, startsAt = null, officialUrl = null }: {
    id: string;
    groupId: string;
    venueId: string;
    title?: string | null;
    date: string;
    tourId?: string | null;
    doorsOpenAt?: string | null;
    startsAt?: string | null;
    officialUrl?: string | null;
  },
) {
  sqlite.prepare(`INSERT INTO catalog_concerts (id, group_id, tour_id, venue_id, title, date, doors_open_at, starts_at, official_url)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, groupId, tourId, venueId, title, date, doorsOpenAt, startsAt, officialUrl);
}

export function insertMerchItem(
  sqlite: DatabaseSync,
  { id, groupId, tourId = null, concertId = null, name, price = null, imageKey = null, position }: {
    id: string;
    groupId: string;
    tourId?: string | null;
    concertId?: string | null;
    name: string;
    price?: number | null;
    imageKey?: string | null;
    position: number;
  },
) {
  sqlite.prepare(`INSERT INTO merch_items (id, group_id, tour_id, concert_id, name, price, image_key, position)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, groupId, tourId, concertId, name, price, imageKey, position);
}

export function insertMerchList(
  sqlite: DatabaseSync,
  { id, groupId, concertId }: { id: string; groupId: string; concertId: string },
) {
  sqlite.prepare("INSERT INTO merch_lists (id, group_id, concert_id) VALUES (?, ?, ?)").run(id, groupId, concertId);
}

export function insertMerchBuyer(
  sqlite: DatabaseSync,
  { merchListId, merchItemId, userId, purchaseStatus = null }: {
    merchListId: string;
    merchItemId: string;
    userId: string;
    purchaseStatus?: "bought" | "sold_out" | null;
  },
) {
  sqlite.prepare("INSERT INTO merch_buyers (merch_list_id, merch_item_id, user_id, purchase_status) VALUES (?, ?, ?, ?)")
    .run(merchListId, merchItemId, userId, purchaseStatus);
}

export function insertMerchRequest(
  sqlite: DatabaseSync,
  { id, merchListId, merchItemId, requestedBy, quantity }: {
    id: string;
    merchListId: string;
    merchItemId: string;
    requestedBy: string;
    quantity: number;
  },
) {
  sqlite.prepare(`INSERT INTO merch_requests (id, merch_list_id, merch_item_id, requested_by, quantity)
    VALUES (?, ?, ?, ?, ?)`)
    .run(id, merchListId, merchItemId, requestedBy, quantity);
}

export function insertMerchDraft(
  sqlite: DatabaseSync,
  { id, groupId, createdBy, source = "manual", payload, createdAt = 0 }: {
    id: string;
    groupId: string;
    createdBy: string;
    source?: "manual" | "autofill";
    payload: MerchDraftPayload | string;
    createdAt?: number;
  },
) {
  sqlite.prepare("INSERT INTO merch_drafts (id, group_id, created_by, source, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(id, groupId, createdBy, source, typeof payload === "string" ? payload : JSON.stringify(payload), createdAt);
}

export function insertMerchObjectDeletion(
  sqlite: DatabaseSync,
  { objectKey, requestedAt = 0, attempts = 0 }: { objectKey: string; requestedAt?: number; attempts?: number },
) {
  sqlite.prepare("INSERT INTO merch_object_deletions (object_key, requested_at, attempts) VALUES (?, ?, ?)")
    .run(objectKey, requestedAt, attempts);
}

export function insertMerchImageConfirmation(
  sqlite: DatabaseSync,
  { objectKey, groupId, userId, joinedAt = 0, startedAt = 0 }: {
    objectKey: string;
    groupId: string;
    userId: string;
    joinedAt?: number;
    startedAt?: number;
  },
) {
  sqlite.prepare(`INSERT INTO merch_image_confirmations (object_key, group_id, user_id, joined_at, started_at)
    VALUES (?, ?, ?, ?, ?)`)
    .run(objectKey, groupId, userId, joinedAt, startedAt);
}

export function insertMerchUploadGrant(
  sqlite: DatabaseSync,
  { objectKey, expiresAt = 0 }: { objectKey: string; expiresAt?: number },
) {
  sqlite.prepare("INSERT INTO merch_upload_grants (object_key, expires_at) VALUES (?, ?)").run(objectKey, expiresAt);
}

export function insertMerchR2Usage(
  sqlite: DatabaseSync,
  { month, classA = 0, classB = 0 }: { month: string; classA?: number; classB?: number },
) {
  sqlite.prepare("INSERT INTO merch_r2_usage (month, class_a, class_b) VALUES (?, ?, ?)").run(month, classA, classB);
}

export function insertMerchPrefixSweep(
  sqlite: DatabaseSync,
  { prefix, sweepAt = 0 }: { prefix: string; sweepAt?: number },
) {
  sqlite.prepare("INSERT INTO merch_prefix_sweeps (prefix, sweep_at) VALUES (?, ?)").run(prefix, sweepAt);
}
