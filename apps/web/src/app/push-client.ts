import { RegistrationError } from "./registration";

function base64UrlToBytes(value: string): Uint8Array {
  const padded = value + "=".repeat((4 - value.length % 4) % 4);
  const binary = atob(padded.replaceAll("-", "+").replaceAll("_", "/"));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function pushSupported(): boolean {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

export function pushPermission(): NotificationPermission | "unsupported" {
  return pushSupported() ? Notification.permission : "unsupported";
}

async function pushRegistration(): Promise<ServiceWorkerRegistration> {
  return await navigator.serviceWorker.getRegistration() ?? await navigator.serviceWorker.register("/service-worker.js");
}

export async function currentPushEndpoint(): Promise<string | null> {
  if (!pushSupported()) return null;
  const registration = await pushRegistration();
  const subscription = await registration.pushManager.getSubscription();
  return subscription?.endpoint ?? null;
}

async function subscribe(registration: ServiceWorkerRegistration, vapidPublicKey: string): Promise<PushSubscription> {
  const key = base64UrlToBytes(vapidPublicKey);
  if (key.length !== 65 || key[0] !== 4) throw new RegistrationError(0, "push_unconfigured");
  return await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: key as BufferSource,
  });
}

/** ブラウザの今の購読が`endpoint`と同じときだけ取り消す。別のタブで登録し直した購読は残す。 */
export async function unsubscribeCurrentPushDevice(endpoint: string): Promise<boolean> {
  if (!pushSupported()) return false;
  try {
    const registration = await pushRegistration();
    const subscription = await registration.pushManager.getSubscription();
    if (subscription === null || subscription.endpoint !== endpoint) return false;
    return await subscription.unsubscribe();
  } catch {
    return false;
  }
}

export async function registerCurrentPushDevice(register: (subscription: unknown) => Promise<unknown>, vapidPublicKey = __YOIN_VAPID_PUBLIC_KEY__): Promise<"registered" | "denied"> {
  if (!pushSupported()) throw new RegistrationError(0, "push_unsupported");
  const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
  if (permission !== "granted") return "denied";
  const registration = await pushRegistration();
  let subscription = await registration.pushManager.getSubscription();
  subscription ??= await subscribe(registration, vapidPublicKey);
  try {
    await register(subscription.toJSON());
  } catch (error) {
    if (!(error instanceof RegistrationError) || error.code !== "already_exists") throw error;
    await subscription.unsubscribe();
    subscription = await subscribe(registration, vapidPublicKey);
    await register(subscription.toJSON());
  }
  return "registered";
}
