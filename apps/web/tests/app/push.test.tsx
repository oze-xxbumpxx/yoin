// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const registerCurrentPushDeviceMock = vi.hoisted(() => vi.fn());
vi.mock("../../src/app/push-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/app/push-client")>();
  return { ...actual, registerCurrentPushDevice: registerCurrentPushDeviceMock };
});
import { AccountProvider } from "../../src/app/account-provider";
import { FirstRun } from "../../src/app/join";
import { PushDevices } from "../../src/app/push";
import type { PushSubscription } from "../../src/app/registration";
import { createRegistrationApi, RegistrationError } from "../../src/app/registration";
import { createSessionStore } from "../../src/app/session";

type Api = ReturnType<typeof createRegistrationApi>;
type SubscriptionJson = { endpoint: string; expirationTime: null; keys: { p256dh: string; auth: string } };

const endpoint = "https://fcm.googleapis.com/fcm/send/local-device";
let serviceWorkerRegistration: {
  pushManager: {
    getSubscription: ReturnType<typeof vi.fn>;
    subscribe: ReturnType<typeof vi.fn>;
  };
};
let browserSubscription: {
  endpoint: string;
  toJSON(): SubscriptionJson;
  unsubscribe: ReturnType<typeof vi.fn>;
};
let notificationPermission: NotificationPermission;

function bytesToBase64Url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function subscriptionJson(forEndpoint = endpoint): SubscriptionJson {
  return {
    endpoint: forEndpoint,
    expirationTime: null,
    keys: { p256dh: bytesToBase64Url(new Uint8Array(65).fill(1)), auth: bytesToBase64Url(new Uint8Array(16).fill(2)) },
  };
}

function installPushBrowser() {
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
  notificationPermission = "default";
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
}

function apiWithPush(values: Partial<Api>): Api {
  return {
    readAccount: vi.fn(async () => ({
      kind: "registered",
      user: { userId: "user-b", displayName: "Ben", personalGroupId: "personal", canIssueRecoveryLinks: false },
    })),
    signIn: vi.fn(async () => null),
    signOut: vi.fn(async () => undefined),
    pushSubscriptions: vi.fn(async () => []),
    ...values,
  } as unknown as Api;
}

function renderPushDevices(api: Api) {
  const store = createSessionStore();
  return render(
    <AccountProvider store={store} api={api}>
      <MemoryRouter initialEntries={["/groups/g/push"]}><PushDevices /></MemoryRouter>
    </AccountProvider>,
  );
}

function row(overrides: Partial<PushSubscription> = {}): PushSubscription {
  return {
    id: "01936a5c-7c00-7000-8000-000000000301",
    label: "iPhone Safari",
    createdAt: "2027-01-01T09:00:00.000+09:00",
    lastFailedAt: null,
    endpoint,
    ...overrides,
  };
}

beforeEach(installPushBrowser);
afterEach(cleanup);

describe("W06 push device screen", () => {
  it("asks for permission, registers this device and shows it without exposing its endpoint", async () => {
    notificationPermission = "granted";
    let rows: PushSubscription[] = [];
    const register = vi.fn(async () => {
      rows = [row()];
      return rows[0];
    });
    registerCurrentPushDeviceMock.mockImplementationOnce(async (registerSubscription: (subscription: unknown) => Promise<unknown>) => {
      await registerSubscription(subscriptionJson());
      return "registered";
    });
    const api = apiWithPush({
      pushSubscriptions: vi.fn(async () => rows),
      registerPushSubscription: register,
    });
    renderPushDevices(api);
    const registerButton = await screen.findByRole("button", { name: "この端末を登録する" });
    expect(screen.getByText("通知先がありません")).toBeTruthy();
    expect(screen.getByText(/ロック画面に公演名と受付名が出ます/u)).toBeTruthy();
    fireEvent.click(registerButton);
    await screen.findByText("この端末");
    expect(screen.queryByText("通知先がありません")).toBeNull();
    await screen.findByText("iPhone Safari");
    expect(register).toHaveBeenCalledWith(subscriptionJson());
    expect(document.body.textContent).not.toContain(endpoint);
  });

  it("keeps denied-permission guidance on the device screen", async () => {
    notificationPermission = "denied";
    renderPushDevices(apiWithPush({}));
    expect(await screen.findByText(/通知が拒否されています/u)).toBeTruthy();
    expect(screen.getByText(/iPhoneの「設定」→「通知」→「yoin」/u)).toBeTruthy();
  });

  it("keeps registration available when the initial device list load fails", async () => {
    notificationPermission = "granted";
    const pushSubscriptions = vi.fn()
      .mockRejectedValueOnce(new RegistrationError(500, "internal"))
      .mockResolvedValue([row()]);
    const register = vi.fn(async () => row());
    registerCurrentPushDeviceMock.mockImplementationOnce(async (registerSubscription: (subscription: unknown) => Promise<unknown>) => {
      await registerSubscription(subscriptionJson());
      return "registered";
    });
    const api = apiWithPush({ pushSubscriptions, registerPushSubscription: register });
    renderPushDevices(api);
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "この端末を登録する" }));
    await screen.findByText("この端末");
    expect(pushSubscriptions).toHaveBeenCalledTimes(2);
  });

  it("shows failure time without a removal control", async () => {
    const rows = [row({ lastFailedAt: "2027-01-02T10:00:00.000+09:00" })];
    const api = apiWithPush({
      pushSubscriptions: vi.fn(async () => rows),
    });
    renderPushDevices(api);
    expect(await screen.findByText(/最後に送れなかった時刻/u)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "外す" })).toBeNull();
  });

});
