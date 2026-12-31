import type { Concert } from "./registration";

export const defaultConcertColor = "#C2185B";
const blackTextColors = new Set(["#E65100", "#00838F", "#558B2F"]);
const hour = 60 * 60 * 1000;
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

function mixHexColors(from: string, to: string, ratio: number) {
  const amount = Math.min(Math.max(ratio, 0), 1);
  const start = colorChannels(from);
  const end = colorChannels(to);
  const mixed = start.map((channel, index) => Math.round(channel + ((end[index] ?? channel) - channel) * amount));
  return colorHex([mixed[0] ?? 0, mixed[1] ?? 0, mixed[2] ?? 0]);
}

export function artistBarColor(color: string) {
  return contrastRatio(color, "#272A37") >= 3 ? color : mixHexColors(color, "#FFFFFF", 0.35);
}

function utcDayNumber(date: string) {
  return Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) / day;
}

function japanDateString(now: number) {
  const shifted = new Date(now + 9 * hour);
  const month = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const date = String(shifted.getUTCDate()).padStart(2, "0");
  return `${shifted.getUTCFullYear()}-${month}-${date}`;
}

export function isJapanDateTodayOrBefore(date: string, now = Date.now()) {
  return date <= japanDateString(now);
}

export function isJapanDateBeforeToday(date: string, now = Date.now()) {
  return date < japanDateString(now);
}

/** 公演日から日本時間で数えた日数で、1年かけて0.7まで薄める（F-18） */
export function pastConcertFade(date: string, now = Date.now()) {
  const days = (utcDayNumber(japanDateString(now)) - utcDayNumber(date));
  return Math.min(Math.max(0, days) / 365, 0.7);
}

export function formatConcertDate(date: string) {
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))} ${concertWeekday(date)}`;
}

export function formatTicketDate(date: string) {
  return date.replaceAll("-", ".");
}

/** 日本時間で今年の日付は月日だけ、ほかの年は年も付ける */
export function formatShelfDate(date: string, now = Date.now()) {
  const full = formatTicketDate(date);
  return date.slice(0, 4) === japanDateString(now).slice(0, 4) ? full.slice(5) : full;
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
