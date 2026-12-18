import type { Concert } from "./registration";

export const defaultConcertColor = "#C2185B";
const concertArtistColors = [
  "#C2185B", "#1565C0", "#2E7D32", "#6A1B9A", "#E65100", "#00838F",
  "#AD1457", "#283593", "#558B2F", "#4527A0", "#BF360C", "#00695C",
] as const;
const blackTextColors = new Set(["#E65100", "#00838F", "#558B2F"]);

export function artistColorForName(name: string) {
  const key = name.normalize("NFKC").toLowerCase().replace(/\s+/gu, "");
  let hash = 0x811c9dc5;
  for (const character of key) {
    hash ^= character.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193);
  }
  return concertArtistColors[(hash >>> 0) % concertArtistColors.length] ?? defaultConcertColor;
}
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

function colorChannels(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16);
  return [value >> 16, (value >> 8) & 255, value & 255];
}

function colorHex(channels: readonly [number, number, number]) {
  return `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

function luminance(hex: string) {
  const channels = colorChannels(hex).map((channel) => {
    const linear = channel / 255;
    return linear <= 0.03928 ? linear / 12.92 : Math.pow((linear + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * (channels[0] ?? 0) + 0.7152 * (channels[1] ?? 0) + 0.0722 * (channels[2] ?? 0);
}

export function contrastRatio(left: string, right: string) {
  const a = luminance(left);
  const b = luminance(right);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

export function mixHexColors(from: string, to: string, ratio: number) {
  const amount = Math.min(Math.max(ratio, 0), 1);
  const start = colorChannels(from);
  const end = colorChannels(to);
  const mixed = start.map((channel, index) => Math.round(channel + ((end[index] ?? channel) - channel) * amount));
  return colorHex([mixed[0] ?? 0, mixed[1] ?? 0, mixed[2] ?? 0]);
}

function japanDateString(now: number) {
  const shifted = new Date(now + 9 * hour);
  const month = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const date = String(shifted.getUTCDate()).padStart(2, "0");
  return `${shifted.getUTCFullYear()}-${month}-${date}`;
}

function utcDayNumber(date: string) {
  return Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) / day;
}

export function japanDaysSince(date: string, now: number) {
  return Math.max(0, utcDayNumber(japanDateString(now)) - utcDayNumber(date));
}

export function fadedTicketColors(color: string, date: string, dark: boolean, now = Date.now()) {
  const target = dark ? "#1c1c1c" : "#ece9e3";
  const ratio = Math.min(japanDaysSince(date, now) / 365, 0.7);
  const background = mixHexColors(color, target, ratio);
  const ink = contrastRatio("#FFFFFF", background) >= 4.5 ? "#FFFFFF" : "#000000";
  return { background, ink };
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

export function formatTicketDate(date: string) {
  return date.replaceAll("-", ".");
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
