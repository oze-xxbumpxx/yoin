const hour = 60 * 60_000;
const day = 24 * hour;
const jstOffset = 9 * hour;

function shifted(timestamp: number): Date {
  return new Date(timestamp + jstOffset);
}

export function japanDateInput(daysAhead: number, from = Date.now()): string {
  const today = shifted(from);
  const date = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + daysAhead));
  return date.toISOString().slice(0, 10);
}

export function japanDateTimeInput(offsetMilliseconds: number, from = Date.now()): string {
  const value = shifted(from + offsetMilliseconds);
  const year = value.getUTCFullYear();
  const month = String(value.getUTCMonth() + 1).padStart(2, "0");
  const date = String(value.getUTCDate()).padStart(2, "0");
  const hours = String(value.getUTCHours()).padStart(2, "0");
  const minutes = String(value.getUTCMinutes()).padStart(2, "0");
  return `${year}-${month}-${date}T${hours}:${minutes}`;
}

export function japanMonthDayTime(timestamp: number): string {
  const value = shifted(timestamp);
  return `${value.getUTCMonth() + 1}/${value.getUTCDate()} ${String(value.getUTCHours()).padStart(2, "0")}:${String(value.getUTCMinutes()).padStart(2, "0")}`;
}

export function japanTimestampFromInput(value: string): number {
  return Date.parse(`${value.length === 16 ? `${value}:00` : value}+09:00`);
}

export const e2eHour = hour;
export const e2eDay = day;
