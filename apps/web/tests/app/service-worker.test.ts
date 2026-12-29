// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Listener = (event: unknown) => void;
let listeners: Record<string, Listener>;
let showNotification: ReturnType<typeof vi.fn>;
let openWindow: ReturnType<typeof vi.fn>;
let matchAll: ReturnType<typeof vi.fn>;

async function loadServiceWorker() {
  vi.resetModules();
  await import("../../src/service-worker.ts");
}

beforeEach(async () => {
  listeners = {};
  showNotification = vi.fn(async () => undefined);
  openWindow = vi.fn(async () => undefined);
  matchAll = vi.fn(async () => []);
  vi.spyOn(window, "addEventListener").mockImplementation((type: string, listener: EventListenerOrEventListenerObject) => {
    listeners[type] = listener as Listener;
  });
  Object.defineProperty(window, "registration", {
    configurable: true,
    value: { scope: `${window.location.origin}/`, showNotification },
  });
  Object.defineProperty(window, "clients", {
    configurable: true,
    value: { matchAll, openWindow },
  });
  await loadServiceWorker();
});

describe("W06 service worker notification fallback", () => {
  it("shows the declarative payload content when the platform does not display it", async () => {
    const waits: Promise<void>[] = [];
    listeners.push({
      data: {
        json: () => ({
          web_push: 8030,
          notification: {
            title: "結果発表は1/5 12:00です",
            body: "Spring Live / FC先行",
            navigate: "/groups/g/ticket-applications/application",
          },
        }),
      },
      waitUntil: (promise: Promise<void>) => waits.push(promise),
    });
    expect(waits).toHaveLength(1);
    await waits[0];
    expect(showNotification).toHaveBeenCalledWith("結果発表は1/5 12:00です", {
      body: "Spring Live / FC先行",
      data: { url: `${window.location.origin}/groups/g/ticket-applications/application` },
    });
  });

  it("keeps a same-origin absolute destination in the notification data", async () => {
    const target = `${window.location.origin}/groups/g/ticket-applications/application?from=push#top`;
    const waits: Promise<void>[] = [];
    listeners.push({
      data: {
        json: () => ({
          web_push: 8030,
          notification: { title: "結果発表は1/5 12:00です", body: "Spring Live / FC先行", navigate: target },
        }),
      },
      waitUntil: (promise: Promise<void>) => waits.push(promise),
    });
    await waits[0];
    expect(showNotification).toHaveBeenCalledWith("結果発表は1/5 12:00です", {
      body: "Spring Live / FC先行",
      data: { url: target },
    });
  });

  it("uses the application root for an external absolute destination in the payload", async () => {
    const waits: Promise<void>[] = [];
    listeners.push({
      data: {
        json: () => ({
          web_push: 8030,
          notification: {
            title: "結果発表は1/5 12:00です",
            body: "Spring Live / FC先行",
            navigate: "https://external.example/groups/g/ticket-applications/application",
          },
        }),
      },
      waitUntil: (promise: Promise<void>) => waits.push(promise),
    });
    await waits[0];
    expect(showNotification).toHaveBeenCalledWith("結果発表は1/5 12:00です", {
      body: "Spring Live / FC先行",
      data: { url: `${window.location.origin}/` },
    });
  });

  it("ignores malformed push payloads without showing a notification", async () => {
    const waits: Promise<void>[] = [];
    for (const value of [null, { notification: null }, { notification: "bad" }]) {
      listeners.push({ data: { json: () => value }, waitUntil: (promise: Promise<void>) => waits.push(promise) });
    }
    expect(waits).toHaveLength(3);
    await Promise.all(waits);
    expect(showNotification).not.toHaveBeenCalled();
  });

  it("opens the same-origin application URL and focuses an existing window", async () => {
    const client = {
      url: `${window.location.origin}/groups/g`,
      focus: vi.fn(async () => undefined),
      navigate: vi.fn(async () => undefined),
    };
    matchAll.mockResolvedValue([client]);
    const close = vi.fn();
    const waits: Promise<void>[] = [];
    listeners.notificationclick({
      notification: { close, data: { url: `${window.location.origin}/groups/g/ticket-applications/application` } },
      waitUntil: (promise: Promise<void>) => waits.push(promise),
    });
    expect(close).toHaveBeenCalledTimes(1);
    await waits[0];
    expect(client.focus).toHaveBeenCalledTimes(1);
    expect(client.navigate).toHaveBeenCalledWith(`${window.location.origin}/groups/g/ticket-applications/application`);
    expect(openWindow).not.toHaveBeenCalled();
  });

  it("does not navigate to an external notification destination", async () => {
    const close = vi.fn();
    const waits: Promise<void>[] = [];
    matchAll.mockResolvedValue([]);
    listeners.notificationclick({
      notification: { close, data: { url: "https://external.example/groups/g/ticket-applications/application" } },
      waitUntil: (promise: Promise<void>) => waits.push(promise),
    });
    await waits[0];
    expect(openWindow).toHaveBeenCalledWith(`${window.location.origin}/`);
  });

  it("falls back to the application root for a malformed notification destination", async () => {
    const close = vi.fn();
    const waits: Promise<void>[] = [];
    matchAll.mockResolvedValue([]);
    listeners.notificationclick({
      notification: { close, data: { url: "https://" } },
      waitUntil: (promise: Promise<void>) => waits.push(promise),
    });
    await waits[0];
    expect(openWindow).toHaveBeenCalledWith(`${window.location.origin}/`);
  });

  it("has no fetch caching path for invitation, recovery or authenticated responses", () => {
    const source = readFileSync(join(import.meta.dirname, "../../src/service-worker.ts"), "utf8");
    expect(source).not.toContain('addEventListener("fetch"');
    expect(source).not.toContain("caches");
  });
});
