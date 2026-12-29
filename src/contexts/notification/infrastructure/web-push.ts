const textEncoder = new TextEncoder();

export type PushSubscriptionKeys = {
  endpoint: string;
  p256dh: string;
  auth: string;
};

export type PushMessage = {
  title: string;
  body: string;
  url: string | null;
};

export type VapidCredentials = {
  privateKey: string;
  publicKey: string;
  subject: string;
};

export type PreparedVapidCredentials = Omit<VapidCredentials, "publicKey"> & {
  key: CryptoKey;
  publicKey: Uint8Array;
};

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

export function base64UrlToBytes(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/u.test(value)) throw new Error("invalid base64url");
  const padded = value + "=".repeat((4 - value.length % 4) % 4);
  const binary = atob(padded.replaceAll("-", "+").replaceAll("_", "/"));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const bytes = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

async function hkdf(salt: Uint8Array, inputKeyMaterial: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", inputKeyMaterial as BufferSource, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({
    name: "HKDF", hash: "SHA-256", salt: salt as BufferSource, info: info as BufferSource,
  }, key, length * 8);
  return new Uint8Array(bits);
}

function invalidVapidConfiguration(): never {
  throw new Error("invalid VAPID configuration");
}

async function importVapidKeyPair(privateKey: string, publicKey: string): Promise<{ key: CryptoKey; publicKey: Uint8Array }> {
  try {
    const publicBytes = base64UrlToBytes(publicKey);
    if (publicBytes.length !== 65 || publicBytes[0] !== 4) invalidVapidConfiguration();
    const x = bytesToBase64Url(publicBytes.slice(1, 33));
    const y = bytesToBase64Url(publicBytes.slice(33, 65));
    const key = await crypto.subtle.importKey("jwk", {
      kty: "EC", crv: "P-256", x, y, d: privateKey,
    }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
    const verifyKey = await crypto.subtle.importKey("raw", publicBytes as BufferSource, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const probe = textEncoder.encode("yoin/vapid-key-check");
    const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, probe as BufferSource);
    if (!await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, verifyKey, signature, probe as BufferSource)) {
      invalidVapidConfiguration();
    }
    return { key, publicKey: publicBytes };
  } catch {
    invalidVapidConfiguration();
  }
}

export async function prepareVapidCredentials(credentials: VapidCredentials): Promise<PreparedVapidCredentials> {
  if (!/^(?:mailto:|https:)/u.test(credentials.subject)) invalidVapidConfiguration();
  const { key, publicKey } = await importVapidKeyPair(credentials.privateKey, credentials.publicKey);
  return { ...credentials, key, publicKey };
}

async function vapidAuthorization(endpoint: string, credentials: PreparedVapidCredentials, now: number): Promise<string> {
  const { key, publicKey } = credentials;
  const header = bytesToBase64Url(textEncoder.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = bytesToBase64Url(textEncoder.encode(JSON.stringify({
    aud: new URL(endpoint).origin,
    exp: Math.floor(now / 1000) + 12 * 60 * 60,
    sub: credentials.subject,
  })));
  const input = textEncoder.encode(`${header}.${claims}`);
  const signature = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, input as BufferSource));
  return `vapid t=${header}.${claims}.${bytesToBase64Url(signature)}, k=${bytesToBase64Url(publicKey)}`;
}

const productionAppOrigin = "https://yoin.yoin-live.workers.dev";

function validAppOrigin(value: string | undefined): string {
  if (value !== undefined) {
    try {
      const url = new URL(value);
      const isOrigin = url.username === "" && url.password === "" && url.pathname === "/" && url.search === "" && url.hash === "";
      if ((url.protocol === "https:" || url.protocol === "http:") && isOrigin) return url.origin;
    } catch {
      return productionAppOrigin;
    }
  }
  return productionAppOrigin;
}

function notificationNavigate(url: string | null, appOrigin: string | undefined): string {
  const origin = validAppOrigin(appOrigin);
  const fallback = `${origin}/`;
  if (url === null) return fallback;
  try {
    const destination = new URL(url, fallback);
    return destination.origin === origin ? destination.href : fallback;
  } catch {
    return fallback;
  }
}

export function pushPayload(message: PushMessage, appOrigin?: string): string {
  return JSON.stringify({
    web_push: 8030,
    notification: {
      title: message.title,
      body: message.body,
      navigate: notificationNavigate(message.url, appOrigin),
    },
  });
}

export async function encryptPushPayload(subscription: PushSubscriptionKeys, payload: string): Promise<Uint8Array> {
  const userPublicKey = base64UrlToBytes(subscription.p256dh);
  const authSecret = base64UrlToBytes(subscription.auth);
  if (userPublicKey.length !== 65 || userPublicKey[0] !== 4 || authSecret.length !== 16) throw new Error("invalid subscription keys");
  const userKey = await crypto.subtle.importKey("raw", userPublicKey as BufferSource, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ephemeral = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const sharedSecret = new Uint8Array(await crypto.subtle.deriveBits(
    { name: "ECDH", public: userKey }, ephemeral.privateKey, 256,
  ));
  const ephemeralPublicKey = new Uint8Array(await crypto.subtle.exportKey("raw", ephemeral.publicKey));
  const authInfo = concatBytes(textEncoder.encode("WebPush: info"), new Uint8Array([0]), userPublicKey, ephemeralPublicKey);
  const inputKeyMaterial = await hkdf(authSecret, sharedSecret, authInfo, 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const contentKey = await hkdf(salt, inputKeyMaterial, textEncoder.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, inputKeyMaterial, textEncoder.encode("Content-Encoding: nonce\0"), 12);
  const aesKey = await crypto.subtle.importKey("raw", contentKey as BufferSource, { name: "AES-GCM" }, false, ["encrypt"]);
  const plaintext = concatBytes(textEncoder.encode(payload), new Uint8Array([2]));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce as BufferSource }, aesKey, plaintext as BufferSource));
  const recordSize = new Uint8Array(4);
  new DataView(recordSize.buffer).setUint32(0, 4096);
  return concatBytes(salt, recordSize, new Uint8Array([ephemeralPublicKey.length]), ephemeralPublicKey, ciphertext);
}

export type PushSendResult = "sent" | "failed" | "gone";

export async function sendWebPush(
  subscription: PushSubscriptionKeys,
  message: PushMessage,
  credentials: PreparedVapidCredentials,
  now: number,
  ttlSeconds: number,
  fetchImplementation: typeof fetch = fetch,
  appOrigin?: string,
): Promise<PushSendResult> {
  const body = await encryptPushPayload(subscription, pushPayload(message, appOrigin));
  const authorization = await vapidAuthorization(subscription.endpoint, credentials, now);
  let response: Response;
  try {
    response = await fetchImplementation(subscription.endpoint, {
      method: "POST",
      headers: {
        Authorization: authorization,
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: String(Math.max(0, Math.ceil(ttlSeconds))),
      },
      body: body as unknown as BodyInit,
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    return "failed";
  }
  if (response.status === 404 || response.status === 410) return "gone";
  return response.status >= 200 && response.status < 300 ? "sent" : "failed";
}
