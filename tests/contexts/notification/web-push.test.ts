import { afterEach, describe, expect, it, vi } from "vitest";
import { base64UrlToBytes, bytesToBase64Url, encryptPushPayload } from "../../../src/contexts/notification/index.ts";

const plaintext = "When I grow up, I want to be a watermelon";
const userPublicKey = "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4";
const authSecret = "BTBZMqHH6r4Tts7J_aSIgg";
const serverPrivateKey = "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw";
const serverPublicKey = "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8";
const salt = "DGv6ra1nlYgDCS1FRnbzlw";
const expectedBody = "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml" +
  "mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT" +
  "pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("RFC 8291 push payload encryption", () => {
  it("matches the appendix A known-answer ciphertext", async () => {
    const publicBytes = base64UrlToBytes(serverPublicKey);
    const x = bytesToBase64Url(publicBytes.slice(1, 33));
    const y = bytesToBase64Url(publicBytes.slice(33, 65));
    const publicKey = await crypto.subtle.importKey("raw", publicBytes as BufferSource, { name: "ECDH", namedCurve: "P-256" }, true, []);
    const privateKey = await crypto.subtle.importKey("jwk", {
      kty: "EC", crv: "P-256", x, y, d: serverPrivateKey,
    }, { name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
    vi.spyOn(crypto.subtle, "generateKey").mockResolvedValue({ publicKey, privateKey } as CryptoKeyPair);
    vi.spyOn(crypto, "getRandomValues").mockImplementation(<T extends ArrayBufferView>(array: T): T => {
      new Uint8Array(array.buffer, array.byteOffset, array.byteLength).set(base64UrlToBytes(salt));
      return array;
    });
    const encrypted = await encryptPushPayload({ endpoint: "https://push.invalid/vector", p256dh: userPublicKey, auth: authSecret }, plaintext);
    expect(bytesToBase64Url(encrypted)).toBe(expectedBody);
  });
});
