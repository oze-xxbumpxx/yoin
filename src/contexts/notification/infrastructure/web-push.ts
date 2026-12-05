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
  subject: string;
};

export type PreparedVapidCredentials = VapidCredentials & {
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

type EcPoint = { x: bigint; y: bigint; z: bigint };

const fieldPrime = BigInt("0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff");
const groupOrder = BigInt("0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551");
const generatorX = BigInt("0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296");
const generatorY = BigInt("0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5");
const infinityPoint: EcPoint = { x: 0n, y: 1n, z: 0n };

function mod(value: bigint): bigint {
  const result = value % fieldPrime;
  return result >= 0n ? result : result + fieldPrime;
}

function modInverse(value: bigint): bigint {
  let base = mod(value);
  let exponent = fieldPrime - 2n;
  let result = 1n;
  while (exponent > 0n) {
    if ((exponent & 1n) === 1n) result = mod(result * base);
    base = mod(base * base);
    exponent >>= 1n;
  }
  return result;
}

function doublePoint(point: EcPoint): EcPoint {
  if (point.z === 0n || point.y === 0n) return infinityPoint;
  const delta = mod(point.z * point.z);
  const gamma = mod(point.y * point.y);
  const beta = mod(point.x * gamma);
  const alpha = mod(3n * mod(point.x - delta) * mod(point.x + delta));
  const x = mod(alpha * alpha - 8n * beta);
  const z = mod((point.y + point.z) * (point.y + point.z) - gamma - delta);
  const y = mod(alpha * (4n * beta - x) - 8n * gamma * gamma);
  return { x, y, z };
}

function addPoints(left: EcPoint, right: EcPoint): EcPoint {
  if (left.z === 0n) return right;
  if (right.z === 0n) return left;
  const leftZSquared = mod(left.z * left.z);
  const rightZSquared = mod(right.z * right.z);
  const u1 = mod(left.x * rightZSquared);
  const u2 = mod(right.x * leftZSquared);
  const s1 = mod(left.y * right.z * rightZSquared);
  const s2 = mod(right.y * left.z * leftZSquared);
  if (u1 === u2) return s1 === s2 ? doublePoint(left) : infinityPoint;
  const h = mod(u2 - u1);
  const i = mod(4n * h * h);
  const j = mod(h * i);
  const r = mod(2n * (s2 - s1));
  const v = mod(u1 * i);
  const x = mod(r * r - j - 2n * v);
  const y = mod(r * (v - x) - 2n * s1 * j);
  const z = mod(((left.z + right.z) * (left.z + right.z) - leftZSquared - rightZSquared) * h);
  return { x, y, z };
}

function bigIntTo32Bytes(value: bigint): Uint8Array {
  const bytes = new Uint8Array(32);
  let current = value;
  for (let index = 31; index >= 0; index -= 1) {
    bytes[index] = Number(current & 0xffn);
    current >>= 8n;
  }
  return bytes;
}

function p256PublicKeyFromPrivate(privateScalar: Uint8Array): Uint8Array {
  const scalarBytes = privateScalar.length === 32 ? privateScalar : privateScalar.slice(-32);
  let scalar = 0n;
  for (const byte of scalarBytes) scalar = (scalar << 8n) + BigInt(byte);
  if (scalar <= 0n || scalar >= groupOrder) throw new Error("invalid VAPID private key");
  let result = infinityPoint;
  let addend: EcPoint = { x: generatorX, y: generatorY, z: 1n };
  while (scalar > 0n) {
    if ((scalar & 1n) === 1n) result = addPoints(result, addend);
    addend = doublePoint(addend);
    scalar >>= 1n;
  }
  const inverseZ = modInverse(result.z);
  const inverseZSquared = mod(inverseZ * inverseZ);
  const x = mod(result.x * inverseZSquared);
  const y = mod(result.y * inverseZSquared * inverseZ);
  return concatBytes(new Uint8Array([4]), bigIntTo32Bytes(x), bigIntTo32Bytes(y));
}

async function importVapidPrivateKey(privateKey: string): Promise<{ key: CryptoKey; publicKey: Uint8Array }> {
  const scalar = base64UrlToBytes(privateKey);
  if (scalar.length !== 32) throw new Error("invalid VAPID private key");
  const publicKey = p256PublicKeyFromPrivate(scalar);
  const x = bytesToBase64Url(publicKey.slice(1, 33));
  const y = bytesToBase64Url(publicKey.slice(33, 65));
  const key = await crypto.subtle.importKey("jwk", {
    kty: "EC", crv: "P-256", x, y, d: privateKey, ext: true,
  }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  return { key, publicKey };
}

export async function prepareVapidCredentials(credentials: VapidCredentials): Promise<PreparedVapidCredentials> {
  if (!/^(?:mailto:|https:)/u.test(credentials.subject)) throw new Error("invalid VAPID subject");
  const { key, publicKey } = await importVapidPrivateKey(credentials.privateKey);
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

export function pushPayload(message: PushMessage): string {
  return JSON.stringify({
    web_push: 8030,
    notification: {
      title: message.title,
      body: message.body,
      navigate: message.url ?? "/",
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
): Promise<PushSendResult> {
  const body = await encryptPushPayload(subscription, pushPayload(message));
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
