import { GroupError, groupAccess, groupQueries, isGuardFailure, newUuid7 } from "../../group/index.ts";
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
  expiresAt: number | null;
};

type PushSubscriptionInput = {
  endpoint: string;
  p256dh: string;
  auth: string;
  expiresAt: number | null;
};

const subscriptionColumns = `id, user_id AS userId, endpoint, p256dh, auth, label, created_at AS createdAt,
  last_failed_at AS lastFailedAt, expires_at AS expiresAt`;
const subscriptionLimit = 10;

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

function normalizedAllowedPushEndpoint(endpoint: string): string | null {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return null;
  }
  const authority = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/iu.exec(endpoint)?.[1] ?? "";
  if (endpoint.trim() !== endpoint || url.protocol !== "https:" || endpoint.length > 2048 || url.href.length > 2048 ||
    url.username !== "" || url.password !== "" || url.hash !== "" || authority.includes(":")) return null;
  const host = url.hostname.toLowerCase();
  if (host !== "web.push.apple.com" && host !== "fcm.googleapis.com" &&
    host !== "updates.push.services.mozilla.com" &&
    !(host.endsWith(".notify.windows.com") && host.length > ".notify.windows.com".length)) return null;
  return url.href;
}

async function parseInput(value: unknown): Promise<PushSubscriptionInput> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) invalid();
  const object = value as Record<string, unknown>;
  const allowed = ["endpoint", "keys", "expirationTime"];
  if (Object.keys(object).some((key) => !allowed.includes(key))) invalid();
  if (typeof object.endpoint !== "string") invalid();
  const endpoint = normalizedAllowedPushEndpoint(object.endpoint);
  if (endpoint === null) invalid();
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
  if (object.expirationTime !== undefined && object.expirationTime !== null &&
    (typeof object.expirationTime !== "number" || !Number.isFinite(object.expirationTime) || object.expirationTime < 0)) invalid();
  return {
    endpoint,
    p256dh: keys.p256dh,
    auth: keys.auth,
    expiresAt: typeof object.expirationTime === "number" ? object.expirationTime : null,
  };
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

function pushSubscriptionLabel(userAgent: string | null): string {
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

  async function findByEndpoint(endpoint: string) {
    return query(`SELECT ${subscriptionColumns} FROM notification_push_subscriptions WHERE endpoint = ?`, endpoint)
      .first<PushSubscriptionRow>();
  }

  async function listSubscriptions(authUserId: string | null): Promise<PushSubscriptionRow[]> {
    const actor = await access.requireUser(authUserId);
    const rows = await query(`SELECT ${subscriptionColumns} FROM notification_push_subscriptions
      WHERE user_id = ? AND (expires_at IS NULL OR expires_at > ?) ORDER BY created_at, id`, actor.id, now())
      .all<PushSubscriptionRow>();
    return rows.results;
  }

  async function updateExisting(existing: PushSubscriptionRow, parsed: PushSubscriptionInput, userAgent: string | null, actorId: string) {
    const label = pushSubscriptionLabel(userAgent);
    try {
      await db.batch([
        guard("SELECT 1 FROM groups_users WHERE id = ? AND status = 'active'", actorId),
        query(`UPDATE notification_push_subscriptions SET p256dh = ?, auth = ?, label = ?, expires_at = ?
          WHERE id = ? AND user_id = ?`, parsed.p256dh, parsed.auth, label, parsed.expiresAt, existing.id, actorId),
      ]);
    } catch (error) {
      if (isGuardFailure(error)) throw new GroupError("account_closing");
      throw error;
    }
    return {
      subscription: { ...existing, p256dh: parsed.p256dh, auth: parsed.auth, label, expiresAt: parsed.expiresAt },
      status: 200 as const,
    };
  }

  async function removePushSubscription(authUserId: string | null, subscriptionId: string): Promise<void> {
    const actor = await access.requireUser(authUserId);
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

  async function registerSubscription(authUserId: string | null, input: unknown, userAgent: string | null) {
    const actor = await access.requireUser(authUserId);
    const parsed = await parseInput(input);
    const existing = await findByEndpoint(parsed.endpoint);
    if (existing !== null) {
      if (existing.userId !== actor.id) throw new GroupError("already_exists");
      return await updateExisting(existing, parsed, userAgent, actor.id);
    }
    const count = await query(`SELECT COUNT(*) AS count FROM notification_push_subscriptions
      WHERE user_id = ? AND endpoint <> ?`, actor.id, parsed.endpoint).first<{ count: number }>();
    if ((count?.count ?? 0) >= subscriptionLimit) invalid();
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
      expiresAt: parsed.expiresAt,
    };
    try {
      await db.batch([
        guard("SELECT 1 FROM groups_users WHERE id = ? AND status = 'active'", actor.id),
        guard(`SELECT 1 WHERE (SELECT COUNT(*) FROM notification_push_subscriptions
          WHERE user_id = ? AND endpoint <> ?) < ${subscriptionLimit}`, actor.id, parsed.endpoint),
        query(`INSERT INTO notification_push_subscriptions (id, user_id, endpoint, p256dh, auth, label, created_at, last_failed_at, expires_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`, subscription.id, subscription.userId, subscription.endpoint,
          subscription.p256dh, subscription.auth, subscription.label, subscription.createdAt, subscription.expiresAt),
      ]);
    } catch (error) {
      if (isGuardFailure(error)) {
        const user = await query("SELECT status FROM groups_users WHERE id = ?", actor.id).first<{ status: string }>();
        if (user?.status !== "active") throw new GroupError("account_closing");
        invalid();
      }
      if (error instanceof Error && error.message.includes("UNIQUE")) {
        const raced = await findByEndpoint(parsed.endpoint);
        if (raced?.userId === actor.id) return await updateExisting(raced, parsed, userAgent, actor.id);
        throw new GroupError("already_exists");
      }
      throw error;
    }
    return { subscription, status: 201 as const };
  }

  return { listSubscriptions, registerSubscription, removePushSubscription };
}
