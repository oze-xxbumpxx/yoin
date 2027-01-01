// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import {
  attendanceRecordDraftKey,
  clearAttendanceRecordDraft,
  clearAttendanceRecordDrafts,
  readAttendanceRecordDraft,
  writeAttendanceRecordDraft,
} from "../../src/app/attendance-record-draft";

const userId = "user-a";
const attendanceId = "attendance-a";

function writeStored(value: unknown, user = userId, attendance = attendanceId) {
  window.localStorage.setItem(attendanceRecordDraftKey(user, attendance), JSON.stringify(value));
}

afterEach(() => {
  window.localStorage.clear();
});

describe("attendance record draft storage", () => {
  it("round-trips a draft scoped to the user and attendance", () => {
    writeAttendanceRecordDraft(userId, attendanceId, {
      seat: "アリーナA1",
      comment: "最高でした",
      companions: [
        { kind: "member", userId: "member-a", label: "Aya" },
        { kind: "name", name: "母", label: "母" },
      ],
      companionName: "父",
    });

    expect(readAttendanceRecordDraft(userId, attendanceId)).toEqual({
      seat: "アリーナA1",
      comment: "最高でした",
      companions: [
        { kind: "member", userId: "member-a", label: "Aya" },
        { kind: "name", name: "母", label: "母" },
      ],
      companionName: "父",
    });
    expect(readAttendanceRecordDraft("user-b", attendanceId)).toBeNull();
    expect(readAttendanceRecordDraft(userId, "attendance-b")).toBeNull();
  });

  it("round-trips only the fields that differ from the saved record", () => {
    writeAttendanceRecordDraft(userId, attendanceId, {
      seat: null,
      comment: "ひとことだけ書きかけ",
      companions: null,
      companionName: null,
    });

    expect(readAttendanceRecordDraft(userId, attendanceId)).toEqual({
      seat: null,
      comment: "ひとことだけ書きかけ",
      companions: null,
      companionName: null,
    });
  });

  it("discards malformed json and shape mismatches", () => {
    const key = attendanceRecordDraftKey(userId, attendanceId);
    window.localStorage.setItem(key, "not-json");
    expect(readAttendanceRecordDraft(userId, attendanceId)).toBeNull();
    expect(window.localStorage.getItem(key)).toBeNull();

    writeStored({
      version: 1,
      seat: "A-1",
      comment: "comment",
      companions: [{ kind: "member", userId: "member-a" }],
      companionName: "",
    });
    expect(readAttendanceRecordDraft(userId, attendanceId)).toBeNull();
    expect(window.localStorage.getItem(key)).toBeNull();
  });

  it("does not restore values over the field limits", () => {
    writeStored({
      version: 1,
      seat: "🎵".repeat(101),
      comment: "🎵".repeat(1001),
      companions: [
        { kind: "name", name: "𠮷".repeat(51), label: "long" },
        { kind: "name", name: "母", label: "母" },
      ],
      companionName: "𠮷".repeat(51),
    });

    expect(readAttendanceRecordDraft(userId, attendanceId)).toEqual({
      seat: null,
      comment: null,
      companions: [{ kind: "name", name: "母", label: "母" }],
      companionName: null,
    });
  });

  it("does not restore a companions value over twenty entries", () => {
    writeStored({
      version: 1,
      seat: "A-1",
      comment: "",
      companions: Array.from({ length: 21 }, (_, index) => ({ kind: "name", name: `同行者${index + 1}`, label: `同行者${index + 1}` })),
      companionName: "",
    });

    expect(readAttendanceRecordDraft(userId, attendanceId)).toEqual({ seat: "A-1", comment: "", companions: null, companionName: "" });
  });

  it("clears one draft and clears all drafts for only the given user", () => {
    writeAttendanceRecordDraft(userId, attendanceId, { seat: "A-1", comment: "", companions: [], companionName: "" });
    writeAttendanceRecordDraft(userId, "attendance-b", { seat: "B-1", comment: "", companions: [], companionName: "" });
    writeAttendanceRecordDraft("user-b", attendanceId, { seat: "C-1", comment: "", companions: [], companionName: "" });
    window.localStorage.setItem("unrelated", "value");

    clearAttendanceRecordDraft(userId, attendanceId);
    expect(readAttendanceRecordDraft(userId, attendanceId)).toBeNull();
    expect(readAttendanceRecordDraft(userId, "attendance-b")).not.toBeNull();

    clearAttendanceRecordDrafts(userId);
    expect(readAttendanceRecordDraft(userId, "attendance-b")).toBeNull();
    expect(readAttendanceRecordDraft("user-b", attendanceId)).not.toBeNull();
    expect(window.localStorage.getItem("unrelated")).toBe("value");
  });

  it("keeps the screen usable when storage operations throw", () => {
    const storage = {
      getItem: () => { throw new Error("denied"); },
      setItem: () => { throw new Error("denied"); },
      removeItem: () => { throw new Error("denied"); },
      key: () => { throw new Error("denied"); },
      length: 1,
    };

    expect(readAttendanceRecordDraft(userId, attendanceId, storage)).toBeNull();
    expect(() => writeAttendanceRecordDraft(userId, attendanceId, { seat: "A-1", comment: "", companions: [], companionName: "" }, storage)).not.toThrow();
    expect(() => clearAttendanceRecordDraft(userId, attendanceId, storage)).not.toThrow();
    expect(() => clearAttendanceRecordDrafts(userId, storage)).not.toThrow();
  });
});
