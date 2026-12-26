type LastGroupStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function key(userId: string) {
  return `yoin:last-group:${userId}`;
}

function defaultStorage(): LastGroupStorage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readLastGroup(userId: string, storage: LastGroupStorage | null = defaultStorage()): string | null {
  if (storage === null) return null;
  try {
    const text = storage.getItem(key(userId));
    if (text === null) return null;
    const value: unknown = JSON.parse(text);
    return typeof value === "string" && value !== "" ? value : null;
  } catch {
    return null;
  }
}

export function writeLastGroup(userId: string, groupId: string, storage: LastGroupStorage | null = defaultStorage()) {
  if (storage === null) return;
  try {
    storage.setItem(key(userId), JSON.stringify(groupId));
  } catch {
  }
}

export function clearLastGroup(userId: string, storage: LastGroupStorage | null = defaultStorage()) {
  if (storage === null) return;
  try {
    storage.removeItem(key(userId));
  } catch {
  }
}
