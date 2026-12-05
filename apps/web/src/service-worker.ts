type PushNotificationPayload = {
  notification?: {
    title?: unknown;
    body?: unknown;
    navigate?: unknown;
  };
};

type NotificationData = {
  url?: unknown;
};

type PushEventLike = {
  data: { json(): unknown } | null;
  waitUntil(promise: Promise<void>): void;
};

type NotificationEventLike = {
  notification: {
    data: unknown;
    close(): void;
  };
  waitUntil(promise: Promise<void>): void;
};

type WindowClientLike = {
  url: string;
  focus(): Promise<unknown>;
  navigate(url: string): Promise<unknown>;
};

type ServiceWorkerScope = {
  registration: {
    scope: string;
    showNotification(title: string, options: { body: string; data: { url: string } }): Promise<void>;
  };
  clients: {
    matchAll(options: { type: "window"; includeUncontrolled: boolean }): Promise<WindowClientLike[]>;
    openWindow(url: string): Promise<unknown>;
  };
  addEventListener(type: "push", listener: (event: PushEventLike) => void): void;
  addEventListener(type: "notificationclick", listener: (event: NotificationEventLike) => void): void;
};

const workerScope = self as unknown as ServiceWorkerScope;

function notificationUrl(value: unknown): string {
  const scope = workerScope.registration.scope;
  const fallback = new URL("/", scope).href;
  if (typeof value !== "string" || value === "") return fallback;
  try {
    const url = new URL(value, scope);
    return url.origin === new URL(scope).origin ? url.href : fallback;
  } catch {
    return fallback;
  }
}

workerScope.addEventListener("push", (event) => {
  const data = event.data;
  if (data === null) return;
  event.waitUntil((async () => {
    let payload: unknown;
    try {
      payload = data.json();
    } catch {
      return;
    }
    if (payload === null || typeof payload !== "object" || Array.isArray(payload)) return;
    const notification = (payload as PushNotificationPayload).notification;
    if (notification === null || notification === undefined || typeof notification !== "object" || Array.isArray(notification) ||
      typeof notification.title !== "string" || notification.title === "") return;
    const navigate = notificationUrl(notification.navigate);
    await workerScope.registration.showNotification(notification.title, {
      body: typeof notification.body === "string" ? notification.body : "",
      data: { url: navigate },
    });
  })());
});

workerScope.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data as NotificationData | undefined;
  const target = notificationUrl(data?.url);
  event.waitUntil((async () => {
    const windows = await workerScope.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if (new URL(client.url).origin !== new URL(target).origin) continue;
      await client.focus();
      if (client.url !== target) await client.navigate(target);
      return;
    }
    await workerScope.clients.openWindow(target);
  })());
});

export {};
