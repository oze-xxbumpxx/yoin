import type { Concert } from "./registration";

export const defaultConcertColor = "#C2185B";
const blackTextColors = new Set(["#E65100", "#00838F", "#558B2F"]);
const second = 1000;
const minute = 60 * second;
const hour = 60 * minute;
const day = 24 * hour;

export function shade(hex: string, amount: number) {
  const value = Number.parseInt(hex.slice(1), 16);
  const channels = [value >> 16, (value >> 8) & 255, value & 255].map((channel) =>
    Math.round(amount > 0 ? channel + (255 - channel) * amount : channel * (1 + amount))
  );
  return `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

export function concertColor(concert: Pick<Concert, "artists">) {
  return concert.artists[0]?.color ?? defaultConcertColor;
}

export function ticketTextColor(color: string, dark: boolean) {
  return !dark && blackTextColors.has(color) ? "#000000" : "#FFFFFF";
}

export function countdownTarget(concert: Pick<Concert, "date" | "doorsOpenAt" | "startsAt">) {
  const time = concert.startsAt ?? concert.doorsOpenAt ?? "00:00";
  return Date.parse(`${concert.date}T${time}:00+09:00`);
}

export function countdownParts(target: number, now: number) {
  const remaining = target - now;
  if (remaining <= 0 || remaining >= 7 * day) return null;
  const days = Math.floor(remaining / day);
  const hours = Math.floor((remaining % day) / hour);
  const minutes = Math.floor((remaining % hour) / minute);
  const seconds = Math.floor((remaining % minute) / second);
  return { days, hours, minutes, seconds, ticks: days };
}

export function formatConcertDate(date: string) {
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))} ${concertWeekday(date)}`;
}

export function formatCompactDate(date: string) {
  return `${Number(date.slice(0, 4))}.${Number(date.slice(5, 7))}.${Number(date.slice(8, 10))}`;
}

export function ticketSerial(id: string, date: string) {
  const monthDay = `${date.slice(5, 7)}${date.slice(8, 10)}`;
  const suffix = (Number.parseInt(id.replaceAll("-", "").slice(-4), 16) % 10_000).toString().padStart(4, "0");
  return `${monthDay}-${suffix}`;
}

export function concertWeekday(date: string) {
  const parsed = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))));
  return ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"][parsed.getUTCDay()];
}
