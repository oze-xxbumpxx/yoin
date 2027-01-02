import type { TicketApplication } from "./registration";

const hour = 60 * 60_000;
const day = 24 * hour;
const jstOffset = 9 * hour;
const weekdays = ["日", "月", "火", "水", "木", "金", "土"] as const;

export const ticketStatusLabels: Record<TicketApplication["displayStatus"], string> = {
  applied: "申込済み",
  won: "当選",
  lost: "落選",
  paid: "入金済み",
  expired: "期限切れ",
  picked_up: "受取済み",
};

export function formTicketDisplayStatus(status: TicketApplication["status"], paymentDeadline: string | null, now: number): TicketApplication["displayStatus"] {
  return status === "won" && paymentDeadline !== null && now >= Date.parse(paymentDeadline) ? "expired" : status;
}

export type NextTicketAction = {
  application: TicketApplication;
  kind: "result" | "payment" | "pickup";
  label: "結果発表" | "入金期限" | "受取開始";
  at: string;
  timestamp: number;
};

export type NextTicketActionsOptions = {
  keepOverdueUntilConcertEnd: boolean;
};

function timestamp(value: string) {
  return Date.parse(value);
}

function jstParts(value: string | number) {
  const shifted = new Date((typeof value === "string" ? timestamp(value) : value) + jstOffset);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    weekday: weekdays[shifted.getUTCDay()],
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

export function formatJapanDateTime(value: string) {
  const parts = jstParts(value);
  return `${parts.month}/${parts.day}（${parts.weekday}） ${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`;
}

export function formatJapanShortDateTime(value: string) {
  const parts = jstParts(value);
  return `${parts.month}/${parts.day} ${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`;
}

export function japanInputValue(value: string | null) {
  if (value === null) return "";
  const parts = jstParts(value);
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}T${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`;
}

export function japanInputToIso(value: string) {
  if (value === "") return null;
  return `${value.length === 16 ? `${value}:00` : value}+09:00`;
}

export type TicketDateField = "paymentDeadline" | "pickupStartsAt";
export type TicketDateReason = "past" | "after_concert" | "before_result";
export type TicketDateError = { path: TicketDateField; reason: TicketDateReason };
export type TicketDateValues = {
  resultAnnouncedAt: string | null;
  paymentDeadline: string | null;
  pickupStartsAt: string | null;
};

function timestampOrNull(value: string | null) {
  if (value === null) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function sameTimestamp(left: string | null, right: string | null) {
  if (left === null || right === null) return left === right;
  const leftTimestamp = timestampOrNull(left);
  const rightTimestamp = timestampOrNull(right);
  return leftTimestamp !== null && rightTimestamp !== null && leftTimestamp === rightTimestamp;
}

function japanDateText(timestamp: number) {
  return new Date(timestamp + jstOffset).toISOString().slice(0, 10);
}

export function validateTicketDates(values: TicketDateValues, options: {
  concertDate: string;
  now: number;
  initial?: TicketDateValues;
}): TicketDateError[] {
  const errors: TicketDateError[] = [];
  const resultTimestamp = timestampOrNull(values.resultAnnouncedAt);
  const resultChanged = options.initial === undefined || !sameTimestamp(values.resultAnnouncedAt, options.initial.resultAnnouncedAt);
  for (const path of ["paymentDeadline", "pickupStartsAt"] as const) {
    const value = timestampOrNull(values[path]);
    if (value === null) continue;
    const changed = options.initial === undefined || !sameTimestamp(values[path], options.initial[path]);
    if (changed && value <= options.now) errors.push({ path, reason: "past" });
    if (changed && japanDateText(value) > options.concertDate) errors.push({ path, reason: "after_concert" });
    if ((changed || resultChanged) && resultTimestamp !== null && value < resultTimestamp) {
      errors.push({ path, reason: "before_result" });
    }
  }
  return errors;
}

export function ticketDateErrorText(error: TicketDateError) {
  const label = error.path === "paymentDeadline" ? "入金期限" : "受取開始日時";
  if (error.reason === "past") return `${label}は、今の時刻より後の日時を入れてください。`;
  if (error.reason === "after_concert") return `${label}は、公演日までの日時を入れてください。`;
  return `${label}は、結果発表日時と同じか後の日時を入れてください。`;
}

export function ticketDateErrorMessage(errors: TicketDateError[]) {
  return Array.from(new Set(errors.map(ticketDateErrorText))).join(" ");
}

function japanConcertEndTimestamp(date: string) {
  return Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) - jstOffset + day;
}

export function nextTicketActions(
  applications: TicketApplication[],
  now: number,
  options: NextTicketActionsOptions | null = null,
): NextTicketAction[] {
  const keepOverdueUntilConcertEnd = options !== null && options.keepOverdueUntilConcertEnd;
  const actions: NextTicketAction[] = [];
  for (const application of applications) {
    const candidate = application.status === "applied" && application.resultAnnouncedAt !== null
      ? { kind: "result" as const, label: "結果発表" as const, at: application.resultAnnouncedAt }
      : application.status === "won" && application.paymentDeadline !== null
      ? { kind: "payment" as const, label: "入金期限" as const, at: application.paymentDeadline }
      : application.status === "paid" && application.pickupStartsAt !== null
      ? { kind: "pickup" as const, label: "受取開始" as const, at: application.pickupStartsAt }
      : null;
    if (candidate === null) continue;
    const time = timestamp(candidate.at);
    if (time <= now) {
      const concertEnd = japanConcertEndTimestamp(application.concertDate);
      if (!keepOverdueUntilConcertEnd || !Number.isFinite(concertEnd) || now >= concertEnd) continue;
    }
    actions.push({ application, ...candidate, timestamp: time });
  }
  return actions.sort((left, right) => left.timestamp - right.timestamp ||
    left.application.createdAt.localeCompare(right.application.createdAt) ||
    left.application.id.localeCompare(right.application.id));
}

export function selectSeatApplication(applications: TicketApplication[], userId: string) {
  return applications
    .filter((application) => application.applicantUserId === userId &&
      (application.status === "paid" || application.status === "picked_up") &&
      application.seatOrEntryNumber !== null && application.seatOrEntryNumber !== "")
    .sort((left, right) => {
      if (left.status !== right.status) return left.status === "picked_up" ? -1 : 1;
      const created = right.createdAt.localeCompare(left.createdAt);
      return created !== 0 ? created : left.id.localeCompare(right.id);
    })[0] ?? null;
}


export function concertDaysRemaining(date: string, now: number) {
  const concertDay = Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));
  const shifted = new Date(now + jstOffset);
  const today = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate());
  return Math.round((concertDay - today) / day);
}
