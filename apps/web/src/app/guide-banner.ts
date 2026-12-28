import type { MyGroup } from "./registration";

export const guideBannerPeriodMs = 7 * 24 * 60 * 60 * 1000;

export function guideBannerStorageKey(userId: string) {
  return `yoin:guide-banner:${userId}`;
}

export function shouldShowGuideBanner(groups: Pick<MyGroup, "joinedAt">[], now = Date.now()) {
  const joinedTimes = groups.flatMap((group) => {
    if (typeof group.joinedAt !== "string") return [];
    const time = Date.parse(group.joinedAt);
    return Number.isNaN(time) ? [] : [time];
  });
  if (joinedTimes.length === 0) return false;
  const elapsed = now - Math.min(...joinedTimes);
  return elapsed >= 0 && elapsed < guideBannerPeriodMs;
}

export function isGuideBannerDismissed(storage: Storage | null, userId: string) {
  if (storage === null) return false;
  try {
    return storage.getItem(guideBannerStorageKey(userId)) !== null;
  } catch {
    return false;
  }
}

export function dismissGuideBanner(storage: Storage | null, userId: string) {
  if (storage === null) return;
  try {
    storage.setItem(guideBannerStorageKey(userId), "1");
  } catch {
  }
}

export function browserLocalStorage() {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
