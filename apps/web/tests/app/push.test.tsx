// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const registerCurrentPushDeviceMock = vi.hoisted(() => vi.fn());
const unsubscribeCurrentPushDeviceMock = vi.hoisted(() => vi.fn());
vi.mock("../../src/app/push-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/app/push-client")>();
  return {
    ...actual,
    registerCurrentPushDevice: registerCurrentPushDeviceMock,
    unsubscribeCurrentPushDevice: unsubscribeCurrentPushDeviceMock,
  };
});
import { AccountProvider } from "../../src/app/account-provider";
import { appQueryKeys } from "../../src/app/app-cache";
import { PushDevices } from "../../src/app/push";
import type { PushSubscription } from "../../src/app/registration";
import { createRegistrationApi, RegistrationError } from "../../src/app/registration";
import { createSessionStore } from "../../src/app/session";
import { SessionProvider } from "../../src/app/session-provider";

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
    removePushSubscription: vi.fn(async () => null),
    ...values,
  } as unknown as Api;
}

function renderPushDevices(api: Api) {
  const store = createSessionStore();
  const view = render(
    <AccountProvider store={store} api={api}>
      <SessionProvider store={store}>
        <MemoryRouter initialEntries={["/groups/g/push"]}><PushDevices /></MemoryRouter>
      </SessionProvider>
    </AccountProvider>,
  );
  return Object.assign(view, { store });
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

beforeEach(() => {
  installPushBrowser();
  registerCurrentPushDeviceMock.mockReset();
  unsubscribeCurrentPushDeviceMock.mockReset().mockResolvedValue(true);
});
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
    const view = renderPushDevices(api);
    const registerButton = await screen.findByRole("button", { name: "この端末を登録する" });
    expect(screen.getByText("通知先は、まだありません")).toBeTruthy();
    expect(screen.getByText("この端末を登録すると、チケットの期限の通知を受け取れます。")).toBeTruthy();
    expect(screen.getByText(/ロック画面に公演名と受付名が出ます/u)).toBeTruthy();
    await waitFor(() => expect(view.store.getSnapshot()).not.toBeNull());
    const session = view.store.getSnapshot()!;
    session.queryClient.setQueryData(appQueryKeys.home(session, "g"), "stale-home");
    fireEvent.click(registerButton);
    await screen.findByText("この端末");
    expect(session.queryClient.getQueryData(appQueryKeys.home(session, "g"))).toBeUndefined();
    expect(screen.queryByText("通知先は、まだありません")).toBeNull();
    await screen.findByText("iPhone Safari");
    expect(register).toHaveBeenCalledWith(subscriptionJson());
    expect(document.body.textContent).not.toContain(endpoint);
  });

  it("does not keep the old device list when the reload after registration fails", async () => {
    notificationPermission = "granted";
    let reads = 0;
    const pushSubscriptions = vi.fn(async () => {
      reads += 1;
      if (reads === 1) return [row({ label: "古い端末" })];
      throw new Error("network down");
    });
    registerCurrentPushDeviceMock.mockImplementationOnce(async (registerSubscription: (subscription: unknown) => Promise<unknown>) => {
      await registerSubscription(subscriptionJson());
      return "registered";
    });
    const api = apiWithPush({
      pushSubscriptions,
      registerPushSubscription: vi.fn(async () => row({ label: "新しい端末" })),
    });
    const view = renderPushDevices(api);
    expect(await screen.findByText("古い端末")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "この端末を登録する" }));

    expect((await screen.findByRole("alert")).textContent).toContain("通信を確かめて");
    expect(screen.queryByText("古い端末")).toBeNull();
    await waitFor(() => expect(view.store.getSnapshot()).not.toBeNull());
    const session = view.store.getSnapshot()!;
    expect(session.queryClient.getQueryData(appQueryKeys.pushSubscriptions(session))).toBeUndefined();
  });

  it("does not reload or clear the device list when permission is denied", async () => {
    notificationPermission = "denied";
    let finishRegistration!: (result: "denied") => void;
    registerCurrentPushDeviceMock.mockImplementationOnce(async () => await new Promise<"denied">((resolve) => { finishRegistration = resolve; }));
    const pushSubscriptions = vi.fn(async () => [row({ label: "iPhone" })]);
    const view = renderPushDevices(apiWithPush({ pushSubscriptions }));
    expect(await screen.findByText("iPhone")).toBeTruthy();
    const registerButton = screen.getByRole("button", { name: "この端末を登録する" });
    fireEvent.click(registerButton);
    await waitFor(() => expect((registerButton as HTMLButtonElement).disabled).toBe(true));
    finishRegistration("denied");
    await waitFor(() => expect((registerButton as HTMLButtonElement).disabled).toBe(false));

    expect(pushSubscriptions).toHaveBeenCalledTimes(1);
    expect(screen.getByText("iPhone")).toBeTruthy();
    const session = view.store.getSnapshot()!;
    expect(session.queryClient.getQueryData(appQueryKeys.pushSubscriptions(session))).toHaveLength(1);
  });

  it.each([
    {
      label: "iPhone",
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
      expected: "通知が拒否されています。iPhoneの「設定」→「通知」→「yoin」で通知を許可してから登録してください。",
    },
    {
      label: "Android",
      userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
      expected: "通知が拒否されています。端末の設定で、yoinかChromeの通知を許可してから登録してください。",
    },
    {
      label: "other",
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      expected: "通知が拒否されています。ブラウザか端末の設定で、通知を許可してから登録してください。",
    },
  ])("shows denied-permission guidance for $label on the device screen", async ({ userAgent, expected }) => {
    Object.defineProperty(window.navigator, "userAgent", { configurable: true, value: userAgent });
    try {
      notificationPermission = "denied";
      renderPushDevices(apiWithPush({}));
      expect(await screen.findByText(expected)).toBeTruthy();
    } finally {
      Reflect.deleteProperty(window.navigator, "userAgent");
    }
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

  it("shows failure time with a removal control", async () => {
    const rows = [row({ lastFailedAt: "2027-01-02T10:00:00.000+09:00" })];
    const api = apiWithPush({
      pushSubscriptions: vi.fn(async () => rows),
    });
    renderPushDevices(api);
    expect(await screen.findByText(/通知を送れませんでした/u)).toBeTruthy();
    expect(screen.getByRole("button", { name: "iPhone Safariを外す" })).toBeTruthy();
  });

  it("PW-01 confirms with the device name and the multi-device warning", async () => {
    const rows = [
      row({ id: "subscription-iphone", label: "iPhone" }),
      row({
        id: "subscription-mac",
        label: "Mac Chrome",
        endpoint: "https://fcm.googleapis.com/fcm/send/other-device",
      }),
    ];
    const removePushSubscription = vi.fn(async () => null);
    renderPushDevices(
      apiWithPush({
        pushSubscriptions: vi.fn(async () => rows),
        removePushSubscription,
      }),
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "iPhoneを外す" }),
    );

    expect(await screen.findByRole("alertdialog")).toBeTruthy();
    expect(screen.getByText("iPhoneを外しますか")).toBeTruthy();
    expect(
      screen.getByText("外した端末には、リマインドが届かなくなります。"),
    ).toBeTruthy();
    expect(screen.queryByText(/最後の1台です/u)).toBeNull();
    expect(removePushSubscription).not.toHaveBeenCalled();
  });

  it("PW-02 warns when removing the last device", async () => {
    renderPushDevices(
      apiWithPush({
        pushSubscriptions: vi.fn(async () => [row({ label: "iPhone" })]),
      }),
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "iPhoneを外す" }),
    );

    expect(await screen.findByRole("alertdialog")).toBeTruthy();
    expect(
      screen.getByText(
        "最後の1台です。外すとリマインドが届かなくなります。あとで「この端末を登録する」から登録し直せます。",
      ),
    ).toBeTruthy();
  });

  it("PW-03 closes the confirmation without DELETE when choosing to stop", async () => {
    const removePushSubscription = vi.fn(async () => null);
    renderPushDevices(
      apiWithPush({
        pushSubscriptions: vi.fn(async () => [row({ label: "iPhone" })]),
        removePushSubscription,
      }),
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "iPhoneを外す" }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "やめる" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(removePushSubscription).not.toHaveBeenCalled();
    expect(screen.getByText("iPhone")).toBeTruthy();
  });

  it("PW-04 removes the row after success, prevents duplicate submission, and shows the empty state", async () => {
    const removal = Promise.withResolvers<null>();
    const removePushSubscription = vi.fn(() => removal.promise);
    const view = renderPushDevices(
      apiWithPush({
        pushSubscriptions: vi.fn(async () => [row({ label: "iPhone" })]),
        removePushSubscription,
      }),
    );

    await screen.findByRole("button", { name: "iPhoneを外す" });
    await waitFor(() => expect(view.store.getSnapshot()).not.toBeNull());
    const session = view.store.getSnapshot()!;
    session.queryClient.setQueryData(appQueryKeys.home(session, "g"), "stale-home");
    fireEvent.click(
      screen.getByRole("button", { name: "iPhoneを外す" }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "外す" }));

    await waitFor(() =>
      expect(removePushSubscription).toHaveBeenCalledTimes(1),
    );
    expect(removePushSubscription).toHaveBeenCalledWith(row().id);
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    const confirming = screen.getByRole("button", { name: "外しています" });
    expect(confirming).toHaveProperty("disabled", true);
    fireEvent.click(confirming);
    expect(removePushSubscription).toHaveBeenCalledTimes(1);

    removal.resolve(null);
    await screen.findByText("通知先は、まだありません");
    expect(session.queryClient.getQueryData(appQueryKeys.home(session, "g"))).toBeUndefined();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.queryByText("iPhone")).toBeNull();
  });

  it("PW-05 keeps the row and dialog with a generic error when DELETE fails", async () => {
    const removePushSubscription = vi.fn(async () => {
      throw new Error("secret network detail");
    });
    renderPushDevices(
      apiWithPush({
        pushSubscriptions: vi.fn(async () => [row({ label: "iPhone" })]),
        removePushSubscription,
      }),
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "iPhoneを外す" }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "外す" }));

    expect(
      await screen.findByText("通信を確かめて、時間をおいてもう一度お試しください。"),
    ).toBeTruthy();
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    expect(screen.getByText("iPhone")).toBeTruthy();
    expect(document.body.textContent).not.toContain("secret network detail");
  });

  it("PW-06 unsubscribes only after DELETE succeeds for the current device", async () => {
    const removal = Promise.withResolvers<null>();
    const removePushSubscription = vi.fn(() => removal.promise);
    renderPushDevices(
      apiWithPush({
        pushSubscriptions: vi.fn(async () => [row({ label: "iPhone" })]),
        removePushSubscription,
      }),
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "iPhoneを外す" }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "外す" }));
    await waitFor(() =>
      expect(removePushSubscription).toHaveBeenCalledTimes(1),
    );
    expect(unsubscribeCurrentPushDeviceMock).not.toHaveBeenCalled();

    removal.resolve(null);
    await waitFor(() =>
      expect(unsubscribeCurrentPushDeviceMock).toHaveBeenCalledTimes(1),
    );
    expect(unsubscribeCurrentPushDeviceMock).toHaveBeenCalledWith(row().endpoint);
    await screen.findByText("通知先は、まだありません");
  });

  it("PW-07 does not unsubscribe when removing another device", async () => {
    const other = row({
      label: "Mac Chrome",
      endpoint: "https://fcm.googleapis.com/fcm/send/other-device",
    });
    renderPushDevices(
      apiWithPush({ pushSubscriptions: vi.fn(async () => [other]) }),
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Mac Chromeを外す" }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "外す" }));

    await screen.findByText("通知先は、まだありません");
    expect(unsubscribeCurrentPushDeviceMock).not.toHaveBeenCalled();
  });

  it("PW-08 follows the successful API result even when browser unsubscribe fails", async () => {
    const removePushSubscription = vi.fn(async () => null);
    unsubscribeCurrentPushDeviceMock.mockResolvedValue(false);
    renderPushDevices(
      apiWithPush({
        pushSubscriptions: vi.fn(async () => [row({ label: "iPhone" })]),
        removePushSubscription,
      }),
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "iPhoneを外す" }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "外す" }));

    await screen.findByText("通知先は、まだありません");
    expect(removePushSubscription).toHaveBeenCalledTimes(1);
    expect(unsubscribeCurrentPushDeviceMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("通信を確かめて、時間をおいてもう一度お試しください。")).toBeNull();
  });
});
