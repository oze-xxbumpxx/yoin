import { GroupError, groupAccess, groupQueries, isGuardFailure, isUuid7, newUuid7 } from "../../group/index.ts";
import type { GroupDatabase } from "../../group/index.ts";
import { base64UrlToBytes } from "./web-push.ts";

export type PushSubscriptionRow = {
  id: string;
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  label: string;
  createdAt: number;
  lastFailedAt: number | null;
};

type PushSubscriptionInput = {
  endpoint: string;
  p256dh: string;
  auth: string;
};

function invalid(): never {
  throw new GroupError("invalid_input");
}

function base64UrlBytes(value: unknown, length: number): Uint8Array {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/u.test(value)) invalid();
  try {
    const bytes = base64UrlToBytes(value);
    if (bytes.length !== length) invalid();
    return bytes;
  } catch {
    invalid();
  }
}

export function allowedPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (endpoint.trim() !== endpoint || url.protocol !== "https:" || endpoint.length > 2048 || url.username !== "" || url.password !== "" || url.hash !== "") return false;
  const host = url.hostname.toLowerCase();
  return host === "web.push.apple.com" || host === "fcm.googleapis.com" ||
    host === "updates.push.services.mozilla.com" ||
    (host.endsWith(".notify.windows.com") && host.length > ".notify.windows.com".length);
}

async function parseInput(value: unknown): Promise<PushSubscriptionInput> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) invalid();
  const object = value as Record<string, unknown>;
  const allowed = ["endpoint", "keys", "expirationTime"];
  if (Object.keys(object).some((key) => !allowed.includes(key))) invalid();
  if (typeof object.endpoint !== "string" || !allowedPushEndpoint(object.endpoint)) invalid();
  if (object.keys === null || typeof object.keys !== "object" || Array.isArray(object.keys)) invalid();
  const keys = object.keys as Record<string, unknown>;
  if (Object.keys(keys).some((key) => key !== "p256dh" && key !== "auth")) invalid();
  if (typeof keys.p256dh !== "string" || typeof keys.auth !== "string") invalid();
  const p256dh = base64UrlBytes(keys.p256dh, 65);
  try {
    await crypto.subtle.importKey("raw", p256dh as BufferSource, { name: "ECDH", namedCurve: "P-256" }, false, []);
  } catch {
    invalid();
  }
  base64UrlBytes(keys.auth, 16);
  if (object.expirationTime !== undefined && object.expirationTime !== null && typeof object.expirationTime !== "number") invalid();
  return { endpoint: object.endpoint, p256dh: keys.p256dh, auth: keys.auth };
}

function deviceKind(userAgent: string): string {
  if (/iPhone/iu.test(userAgent)) return "iPhone";
  if (/iPad/iu.test(userAgent)) return "iPad";
  if (/Android/iu.test(userAgent)) return "Android";
  if (/Windows/iu.test(userAgent)) return "Windows";
  if (/Macintosh|Mac OS X/iu.test(userAgent)) return "Mac";
  if (/Linux/iu.test(userAgent)) return "Linux";
  return "端末";
}

function browserKind(userAgent: string): string {
  if (/Edg\//u.test(userAgent)) return "Edge";
  if (/Firefox\//u.test(userAgent)) return "Firefox";
  if (/Chrome\//u.test(userAgent) && !/Chromium/u.test(userAgent)) return "Chrome";
  if (/Safari\//u.test(userAgent) && !/Chrome\//u.test(userAgent)) return "Safari";
  return "ブラウザ";
}

export function pushSubscriptionLabel(userAgent: string | null): string {
  if (userAgent === null || userAgent.trim() === "") return "この端末";
  return `${deviceKind(userAgent)} ${browserKind(userAgent)}`;
}

export function pushSubscriptionService({ db, now = () => Date.now(), newId = newUuid7 }: {
  db: GroupDatabase;
  now?: () => number;
  newId?: (timestamp: number) => string;
}) {
  const access = groupAccess(db);
  const { query, guard } = groupQueries(db);

  async function listSubscriptions(authUserId: string | null): Promise<PushSubscriptionRow[]> {
    const actor = await access.requireUser(authUserId);
    const rows = await query(`SELECT id, user_id AS userId, endpoint, p256dh, auth, label, created_at AS createdAt,
      last_failed_at AS lastFailedAt FROM notification_push_subscriptions WHERE user_id = ? ORDER BY created_at, id`, actor.id)
      .all<PushSubscriptionRow>();
    return rows.results;
  }

  async function registerSubscription(authUserId: string | null, input: unknown, userAgent: string | null) {
    const actor = await access.requireUser(authUserId);
    const parsed = await parseInput(input);
    const existing = await query(`SELECT id, user_id AS userId, endpoint, p256dh, auth, label, created_at AS createdAt,
      last_failed_at AS lastFailedAt FROM notification_push_subscriptions WHERE endpoint = ?`, parsed.endpoint)
      .first<PushSubscriptionRow>();
    if (existing !== null) {
      if (existing.userId !== actor.id) throw new GroupError("already_exists");
      return { subscription: existing, status: 200 as const };
    }
    const createdAt = now();
    const subscription: PushSubscriptionRow = {
      id: newId(createdAt),
      userId: actor.id,
      endpoint: parsed.endpoint,
      p256dh: parsed.p256dh,
      auth: parsed.auth,
      label: pushSubscriptionLabel(userAgent),
      createdAt,
      lastFailedAt: null,
    };
    try {
      await db.batch([
        guard("SELECT 1 FROM groups_users WHERE id = ? AND status = 'active'", actor.id),
        query(`INSERT INTO notification_push_subscriptions (id, user_id, endpoint, p256dh, auth, label, created_at, last_failed_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`, subscription.id, subscription.userId, subscription.endpoint,
          subscription.p256dh, subscription.auth, subscription.label, subscription.createdAt),
      ]);
    } catch (error) {
      if (isGuardFailure(error)) throw new GroupError("account_closing");
      if (error instanceof Error && error.message.includes("UNIQUE")) {
        const raced = await query(`SELECT id, user_id AS userId, endpoint, p256dh, auth, label, created_at AS createdAt,
          last_failed_at AS lastFailedAt FROM notification_push_subscriptions WHERE endpoint = ?`, parsed.endpoint)
          .first<PushSubscriptionRow>();
        if (raced?.userId === actor.id) return { subscription: raced, status: 200 as const };
        throw new GroupError("already_exists");
      }
      throw error;
    }
    return { subscription, status: 201 as const };
  }

  async function deleteSubscription(authUserId: string | null, subscriptionId: string): Promise<void> {
    const actor = await access.requireUser(authUserId);
    if (!isUuid7(subscriptionId)) return;
    try {
      await db.batch([
        guard("SELECT 1 FROM groups_users WHERE id = ? AND status = 'active'", actor.id),
        query("DELETE FROM notification_push_subscriptions WHERE id = ? AND user_id = ?", subscriptionId, actor.id),
      ]);
    } catch (error) {
      if (isGuardFailure(error)) throw new GroupError("account_closing");
      throw error;
    }
  }

  return { listSubscriptions, registerSubscription, deleteSubscription };
}
