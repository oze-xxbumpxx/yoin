import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { BrowserContext } from "@playwright/test";

export const testPushMarker = "yoin-first-slice-test-push-receiver";

export type TestPushDevice = {
  name: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  privateKey: CryptoKey;
};

export type ReceivedPush = {
  path: string;
  authorization: string;
  encoding: string | null;
  ttl: string | null;
  body: Uint8Array;
};

export type TestPushReceiver = {
  received: ReceivedPush[];
  endpointFor: (device: TestPushDevice) => string;
  close: () => Promise<void>;
};

function bytesToBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

function base64UrlToBytes(value: string): Uint8Array {
  return new Uint8Array(Buffer.from(value, "base64url"));
}

export async function createTestPushDevice(name: string): Promise<TestPushDevice> {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  return {
    name,
    endpoint: `https://fcm.googleapis.com/fcm/send/${testPushMarker}/${name}/${randomUUID()}`,
    p256dh: bytesToBase64Url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))),
    auth: bytesToBase64Url(crypto.getRandomValues(new Uint8Array(16))),
    privateKey: pair.privateKey,
  };
}

export async function installTestPush(context: BrowserContext, device: TestPushDevice): Promise<void> {
  await context.addInitScript(({ endpoint, p256dh, auth }) => {
    const bytes = (value: string) => {
      const binary = atob(value.replaceAll("-", "+").replaceAll("_", "/"));
      const result = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) result[index] = binary.charCodeAt(index);
      return result;
    };
    const json = { endpoint, expirationTime: null, keys: { p256dh, auth } };
    let current: unknown = null;
    const makeSubscription = () => ({
      endpoint,
      expirationTime: null,
      getKey: (name: string) => name === "p256dh" ? bytes(p256dh) : name === "auth" ? bytes(auth) : null,
      toJSON: () => json,
      unsubscribe: async () => {
        current = null;
        return true;
      },
    });
    current = makeSubscription();
    const registration = {
      scope: "/",
      pushManager: {
        getSubscription: async () => current,
        subscribe: async () => {
          current ??= makeSubscription();
          return current;
        },
      },
      showNotification: async () => undefined,
    };
    class TestNotification {
      static readonly permission = "granted";
      static async requestPermission() {
        return "granted";
      }
    }
    Object.defineProperty(window, "Notification", { configurable: true, value: TestNotification });
    Object.defineProperty(window, "PushManager", { configurable: true, value: class {} });
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        getRegistration: async () => registration,
        register: async () => registration,
      },
    });
  }, { endpoint: device.endpoint, p256dh: device.p256dh, auth: device.auth });
}

export async function startTestPushReceiver(): Promise<TestPushReceiver> {
  const received: ReceivedPush[] = [];
  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      received.push({
        path: request.url ?? "/",
        authorization: String(request.headers.authorization ?? ""),
        encoding: request.headers["content-encoding"] === undefined ? null : String(request.headers["content-encoding"]),
        ttl: request.headers.ttl === undefined ? null : String(request.headers.ttl),
        body: new Uint8Array(Buffer.concat(chunks)),
      });
      response.writeHead(201).end();
    });
  });
  await new Promise<void>((resolvePromise) => server.listen(0, "127.0.0.1", resolvePromise));
  const address = server.address() as AddressInfo;
  return {
    received,
    endpointFor: (device) => `http://127.0.0.1:${address.port}/${device.name}`,
    close: () => new Promise<void>((resolvePromise, reject) => {
      server.close((error) => error ? reject(error) : resolvePromise());
    }),
  };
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
    name: "HKDF",
    hash: "SHA-256",
    salt: salt as BufferSource,
    info: info as BufferSource,
  }, key, length * 8);
  return new Uint8Array(bits);
}

export async function decryptTestPush(body: Uint8Array, device: TestPushDevice): Promise<string> {
  const salt = body.slice(0, 16);
  const keyLength = body[20];
  const serverPublicKey = body.slice(21, 21 + keyLength);
  const ciphertext = body.slice(21 + keyLength);
  const userPublicKey = base64UrlToBytes(device.p256dh);
  const serverKey = await crypto.subtle.importKey(
    "raw",
    serverPublicKey as BufferSource,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const sharedSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: serverKey }, device.privateKey, 256));
  const authInfo = concatBytes(new TextEncoder().encode("WebPush: info"), new Uint8Array([0]), userPublicKey, serverPublicKey);
  const inputKeyMaterial = await hkdf(base64UrlToBytes(device.auth), sharedSecret, authInfo, 32);
  const contentKey = await hkdf(salt, inputKeyMaterial, new TextEncoder().encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, inputKeyMaterial, new TextEncoder().encode("Content-Encoding: nonce\0"), 12);
  const aesKey = await crypto.subtle.importKey("raw", contentKey as BufferSource, { name: "AES-GCM" }, false, ["decrypt"]);
  const plaintext = new Uint8Array(await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: nonce as BufferSource },
    aesKey,
    ciphertext as BufferSource,
  ));
  if (plaintext.at(-1) !== 2) throw new Error("test push payload padding is missing");
  return new TextDecoder().decode(plaintext.slice(0, -1));
}
