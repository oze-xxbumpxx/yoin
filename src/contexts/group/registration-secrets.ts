const encoder = new TextEncoder();
export const ticketLifetime = 10 * 60_000;
const setupTarget = "initial";
const uuid7Pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const noncePattern = /^[0-9a-f-]{36}$/u;
const toHex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

export type Entrance = { kind: "setup" } | { kind: "invite"; inviteId: string } | { kind: "recovery"; recoveryId: string };

export function isUuid7(value: unknown): value is string {
  return typeof value === "string" && value.length === 36 && uuid7Pattern.test(value);
}

export function newUuid7(now: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  for (let index = 5; index >= 0; index--) {
    bytes[index] = now % 256;
    now = Math.floor(now / 256);
  }
  bytes[6] = (bytes[6] & 15) | 112;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = toHex(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function hmac(key: BufferSource): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

async function sha256(text: string): Promise<ArrayBuffer> {
  return crypto.subtle.digest("SHA-256", encoder.encode(text));
}

export async function matchesPassphrase(secret: string, supplied: string): Promise<boolean> {
  const [expected, actual] = await Promise.all([sha256(secret), sha256(supplied)]);
  const [expectedKey, actualKey] = await Promise.all([hmac(expected), hmac(actual)]);
  const challenge = encoder.encode("yoin/setup/passphrase/v1");
  const signature = await crypto.subtle.sign("HMAC", actualKey, challenge);
  return crypto.subtle.verify("HMAC", expectedKey, signature, challenge);
}

export async function makeInviteToken(secret: string, inviteId: string): Promise<string> {
  const key = await hmac(encoder.encode(secret));
  return toHex(new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(inviteId))));
}

export async function hashInviteToken(token: string): Promise<string | null> {
  if (token.length !== 64 || !/^[0-9a-f]+$/u.test(token)) return null;
  return toHex(new Uint8Array(await sha256(token)));
}

async function ticketKey(secret: string): Promise<CryptoKey> {
  const key = await hmac(encoder.encode(secret));
  return hmac(await crypto.subtle.sign("HMAC", key, encoder.encode("yoin/registration-ticket/v1")));
}

/** The ticket is sent only in the registration entrance's HttpOnly cookie. */
export async function issueRegistrationTicket(secret: string, entrance: Entrance, now: number): Promise<string> {
  const target = entrance.kind === "setup" ? setupTarget : entrance.kind === "invite" ? entrance.inviteId : entrance.recoveryId;
  const payload = [entrance.kind, target, now + ticketLifetime, crypto.randomUUID()].join(".");
  const signature = await crypto.subtle.sign("HMAC", await ticketKey(secret), encoder.encode(payload));
  return `${payload}.${toHex(new Uint8Array(signature))}`;
}

export async function verifyRegistrationTicket(secret: string, value: string | null, now: number) {
  if (!value || value.length > 192) return null;
  const [kind, target, timestamp, ticketId, signature, extra] = value.split(".");
  if (extra !== undefined || !timestamp || !ticketId || !signature ||
    !noncePattern.test(ticketId) || signature.length !== 64 || !/^[0-9a-f]+$/u.test(signature)) return null;
  const expiresAt = Number(timestamp);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now || expiresAt > now + ticketLifetime) return null;
  const entrance: Entrance | null = kind === "setup" && target === setupTarget ? { kind } :
    kind === "invite" && isUuid7(target) ? { kind, inviteId: target } :
      kind === "recovery" && isUuid7(target) ? { kind, recoveryId: target } : null;
  if (entrance === null || !await crypto.subtle.verify("HMAC", await ticketKey(secret),
    Uint8Array.from(signature.match(/../gu) ?? [], (byte) => Number.parseInt(byte, 16)),
    encoder.encode([kind, target, timestamp, ticketId].join(".")))) return null;
  return { entrance, ticketId, expiresAt };
}
