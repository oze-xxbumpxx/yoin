// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { pushPermission, registerCurrentPushDevice } from "../../src/app/push-client";
import { RegistrationError } from "../../src/app/registration";

const endpoint = "https://fcm.googleapis.com/fcm/send/local-device";
let serviceWorkerRegistration: {
  pushManager: {
    getSubscription: ReturnType<typeof vi.fn>;
    subscribe: ReturnType<typeof vi.fn>;
  };
};
let browserSubscription: {
  endpoint: string;
  toJSON(): Record<string, unknown>;
  unsubscribe: ReturnType<typeof vi.fn>;
};
let notificationPermission: NotificationPermission;

function bytesToBase64Url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

async function vapidPublicKey() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
  return bytesToBase64Url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)));
}

function subscriptionJson(forEndpoint = endpoint) {
  return {
    endpoint: forEndpoint,
    expirationTime: null,
    keys: { p256dh: bytesToBase64Url(new Uint8Array(65).fill(1)), auth: bytesToBase64Url(new Uint8Array(16).fill(2)) },
  };
}

beforeEach(() => {
  browserSubscription = {
    endpoint,
    toJSON: () => subscriptionJson(),
    unsubscribe: vi.fn(async () => true),
  };
  serviceWorkerRegistration = {
    pushManager: {
      getSubscription: vi.fn(async () => browserSubscription),
      subscribe: vi.fn(async () => browserSubscription),
    },
  };
  notificationPermission = "granted";
  Object.defineProperty(window.navigator, "serviceWorker", {
    configurable: true,
    value: {
      getRegistration: vi.fn(async () => serviceWorkerRegistration),
      register: vi.fn(async () => serviceWorkerRegistration),
    },
  });
  Object.defineProperty(window, "PushManager", { configurable: true, value: function PushManager() {} });
  Object.defineProperty(window, "Notification", {
    configurable: true,
    value: {
      get permission() { return notificationPermission; },
      requestPermission: vi.fn(async () => notificationPermission),
    },
  });
});

describe("W06 push browser registration", () => {
  it("unsubscribes an overlapping browser subscription and registers the replacement", async () => {
    const replacementEndpoint = "https://fcm.googleapis.com/fcm/send/replacement-device";
    const replacement = {
      endpoint: replacementEndpoint,
      toJSON: () => subscriptionJson(replacementEndpoint),
      unsubscribe: vi.fn(async () => true),
    };
    serviceWorkerRegistration.pushManager.getSubscription.mockResolvedValue(browserSubscription);
    serviceWorkerRegistration.pushManager.subscribe.mockResolvedValue(replacement);
    const register = vi.fn()
      .mockRejectedValueOnce(new RegistrationError(409, "already_exists"))
      .mockResolvedValueOnce({});
    await expect(registerCurrentPushDevice(register, await vapidPublicKey())).resolves.toBe("registered");
    expect(browserSubscription.unsubscribe).toHaveBeenCalledTimes(1);
    expect(serviceWorkerRegistration.pushManager.subscribe).toHaveBeenCalledWith(expect.objectContaining({
      userVisibleOnly: true,
      applicationServerKey: expect.any(Uint8Array),
    }));
    expect(register).toHaveBeenNthCalledWith(1, subscriptionJson());
    expect(register).toHaveBeenNthCalledWith(2, subscriptionJson(replacementEndpoint));
  });

  it("registers the service worker when the first registration is still absent", async () => {
    const serviceWorker = window.navigator.serviceWorker as unknown as {
      getRegistration: ReturnType<typeof vi.fn>;
      register: ReturnType<typeof vi.fn>;
    };
    serviceWorker.getRegistration.mockResolvedValueOnce(undefined);
    const register = vi.fn(async () => ({}));
    await expect(registerCurrentPushDevice(register, await vapidPublicKey())).resolves.toBe("registered");
    expect(serviceWorker.register).toHaveBeenCalledWith("/service-worker.js");
    expect(register).toHaveBeenCalledWith(subscriptionJson());
  });

  it("does not subscribe when notification permission is denied", async () => {
    notificationPermission = "denied";
    const register = vi.fn();
    await expect(registerCurrentPushDevice(register, await vapidPublicKey())).resolves.toBe("denied");
    expect(serviceWorkerRegistration.pushManager.subscribe).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
  });

  it("reports browsers without service worker, push or notification support as unsupported", async () => {
    Reflect.deleteProperty(window, "PushManager");
    expect(pushPermission()).toBe("unsupported");
    await expect(registerCurrentPushDevice(vi.fn(), await vapidPublicKey())).rejects.toMatchObject({ code: "push_unsupported" });
  });

});
