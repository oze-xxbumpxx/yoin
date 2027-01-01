type AttendanceRecordDraftStorage = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem" | "key" | "length"
>;

export type AttendanceRecordDraftCompanion =
  | { kind: "member"; userId: string; label: string }
  | { kind: "name"; name: string; label: string };

export type AttendanceRecordDraft = {
  seat: string | null;
  comment: string | null;
  companions: AttendanceRecordDraftCompanion[] | null;
  companionName: string | null;
};

export type RestoredAttendanceRecordDraft = AttendanceRecordDraft;

const draftVersion = 1;
const keyPrefix = "yoin:attendance-record-draft";
export const seatMaxLength = 100;
export const commentMaxLength = 1000;
export const companionLimit = 20;
export const companionNameMaxLength = 50;

export function attendanceRecordDraftKey(userId: string, attendanceId: string) {
  return `${keyPrefix}:${userId}:${attendanceId}`;
}

function userKeyPrefix(userId: string) {
  return `${keyPrefix}:${userId}:`;
}

function defaultStorage(): AttendanceRecordDraftStorage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function codePointLength(value: string) {
  return [...value].length;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]) {
  const actual = Object.keys(value);
  return (
    actual.length === keys.length && keys.every((key) => actual.includes(key))
  );
}

function validCompanion(value: unknown): AttendanceRecordDraftCompanion | null {
  if (
    !isRecord(value) ||
    typeof value.kind !== "string" ||
    typeof value.label !== "string" ||
    value.label === ""
  )
    return null;
  if (value.kind === "member") {
    if (!hasExactKeys(value, ["kind", "userId", "label"])) return null;
    return typeof value.userId === "string" && value.userId !== ""
      ? { kind: "member", userId: value.userId, label: value.label }
      : null;
  }
  if (value.kind === "name") {
    if (!hasExactKeys(value, ["kind", "name", "label"])) return null;
    return typeof value.name === "string" && value.name.trim() !== ""
      ? { kind: "name", name: value.name, label: value.label }
      : null;
  }
  return null;
}

function validStoredDraft(value: unknown): AttendanceRecordDraft | null {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, [
      "version",
      "seat",
      "comment",
      "companions",
      "companionName",
    ])
  )
    return null;
  if (value.version !== draftVersion) return null;
  const { seat, comment, companionName } = value;
  const storedCompanions = value.companions;
  if (
    (typeof seat !== "string" && seat !== null) ||
    (typeof comment !== "string" && comment !== null) ||
    (typeof companionName !== "string" && companionName !== null) ||
    (storedCompanions !== null && !Array.isArray(storedCompanions))
  )
    return null;
  let companions: AttendanceRecordDraftCompanion[] | null = null;
  if (storedCompanions !== null) {
    companions = [];
    for (const item of storedCompanions) {
      const companion = validCompanion(item);
      if (companion === null) return null;
      companions.push(companion);
    }
  }
  return {
    seat,
    comment,
    companions,
    companionName,
  };
}

function restoreWithinLimits(
  draft: AttendanceRecordDraft,
): RestoredAttendanceRecordDraft | null {
  const restored: RestoredAttendanceRecordDraft = {
    seat: null,
    comment: null,
    companions: null,
    companionName: null,
  };
  if (draft.seat !== null && codePointLength(draft.seat) <= seatMaxLength) restored.seat = draft.seat;
  if (draft.comment !== null && codePointLength(draft.comment) <= commentMaxLength)
    restored.comment = draft.comment;
  if (draft.companions !== null && draft.companions.length <= companionLimit) {
    restored.companions = draft.companions.filter(
      (companion) =>
        companion.kind === "member" ||
        codePointLength(companion.name) <= companionNameMaxLength,
    );
  }
  if (draft.companionName !== null && codePointLength(draft.companionName) <= companionNameMaxLength)
    restored.companionName = draft.companionName;
  return restored.seat === null && restored.comment === null && restored.companions === null && restored.companionName === null ? null : restored;
}

export function readAttendanceRecordDraft(
  userId: string,
  attendanceId: string,
  storage: AttendanceRecordDraftStorage | null = defaultStorage(),
): RestoredAttendanceRecordDraft | null {
  if (storage === null) return null;
  const itemKey = attendanceRecordDraftKey(userId, attendanceId);
  try {
    const text = storage.getItem(itemKey);
    if (text === null) return null;
    const stored = validStoredDraft(JSON.parse(text));
    const restored = stored === null ? null : restoreWithinLimits(stored);
    if (restored === null) storage.removeItem(itemKey);
    return restored;
  } catch {
    try {
      storage.removeItem(itemKey);
    } catch {}
    return null;
  }
}

export function writeAttendanceRecordDraft(
  userId: string,
  attendanceId: string,
  draft: AttendanceRecordDraft,
  storage: AttendanceRecordDraftStorage | null = defaultStorage(),
) {
  if (storage === null) return;
  try {
    storage.setItem(
      attendanceRecordDraftKey(userId, attendanceId),
      JSON.stringify({ version: draftVersion, ...draft }),
    );
  } catch {}
}

export function clearAttendanceRecordDraft(
  userId: string,
  attendanceId: string,
  storage: AttendanceRecordDraftStorage | null = defaultStorage(),
) {
  if (storage === null) return;
  try {
    storage.removeItem(attendanceRecordDraftKey(userId, attendanceId));
  } catch {}
}

export function clearAttendanceRecordDrafts(
  userId: string,
  storage: AttendanceRecordDraftStorage | null = defaultStorage(),
) {
  if (storage === null) return;
  try {
    const prefix = userKeyPrefix(userId);
    for (let index = storage.length - 1; index >= 0; index -= 1) {
      const itemKey = storage.key(index);
      if (itemKey !== null && itemKey.startsWith(prefix))
        storage.removeItem(itemKey);
    }
  } catch {}
}
