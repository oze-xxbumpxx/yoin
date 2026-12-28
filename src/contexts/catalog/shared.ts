import { GroupError, groupAccess } from "../group/index.ts";
import type { GroupDatabase, GroupStatement } from "../group/index.ts";

export type BindValue = string | number | null;
export type Query = (sql: string, ...values: BindValue[]) => GroupStatement;
export type LimitValidation = "strict" | "lenient";
export type CountTicketApplications = (groupId: string, concertId: string) => Promise<number>;
export type CountAttendances = (groupId: string, concertId: string) => Promise<number>;
export type MerchConcertCounts = { merchItems: number; merchLists: number };
export type CountMerchByConcert = (groupId: string, concertId: string) => Promise<MerchConcertCounts>;
export type ConcertMerchDeletionStatements = (groupId: string, concertId: string) => GroupStatement[];
export type CatalogServiceOptions = {
  db: GroupDatabase;
  now?: () => number;
  countTicketApplications?: CountTicketApplications;
  countAttendances?: CountAttendances;
  countMerchByConcert?: CountMerchByConcert;
  concertMerchDeletionStatements?: ConcertMerchDeletionStatements;
};

export const nameMaxLength = 200;
export const memoMaxLength = 1000;
export const urlMaxLength = 2048;
export const artistsMaxLength = 20;

export function invalid(path: string, code = "invalid"): never {
  throw new GroupError("invalid_input", { errors: [{ path, code }] });
}

export function fields(input: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (input === null || typeof input !== "object" || Array.isArray(input) ||
    Object.keys(input).some((key) => !allowed.includes(key))) invalid("");
  return input as Record<string, unknown>;
}

export function lengthLimit(mode: LimitValidation, maxLength: number): number | null {
  return mode === "strict" ? maxLength : null;
}

export function optionalText(value: unknown, path: string, maxLength: number | null = null): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") invalid(path);
  const trimmed = value.trim();
  if (maxLength !== null && [...trimmed].length > maxLength) invalid(path, "too_big");
  return trimmed === "" ? null : trimmed;
}

export function requiredText(value: unknown, path: string, maxLength: number | null = null): string {
  const text = optionalText(value, path, maxLength);
  if (text === null) invalid(path, "required");
  return text;
}

const japanDate = /^(\d{4})-(\d{2})-(\d{2})$/u;
const japanTime = /^([01]\d|2[0-3]):[0-5]\d$/u;

export function validDate(value: unknown, path: string): string | null {
  const text = optionalText(value, path);
  if (text === null) return null;
  const match = japanDate.exec(text);
  if (match === null) invalid(path);
  const [, year, month, day] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (date.getUTCFullYear() !== Number(year) || date.getUTCMonth() !== Number(month) - 1 ||
    date.getUTCDate() !== Number(day)) invalid(path);
  return text;
}

export function validTime(value: unknown, path: string): string | null {
  const text = optionalText(value, path);
  if (text !== null && !japanTime.test(text)) invalid(path);
  return text;
}

export function doorsOpenAfterStart(doorsOpenAt: string | null, startsAt: string | null) {
  return doorsOpenAt !== null && startsAt !== null && doorsOpenAt > startsAt;
}

export function validUrl(value: unknown, path: string, mode: LimitValidation): string | null {
  const text = optionalText(value, path);
  if (text === null) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    invalid(path);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") invalid(path);
  if (mode === "strict" && [...url.href].length > urlMaxLength) invalid(path, "too_big");
  return url.href;
}

export function errorIs(error: unknown, fragment: string) {
  return error instanceof Error && (error.message.includes(fragment) ||
    (error.cause instanceof Error && error.cause.message.includes(fragment)));
}

export function isGuardFailure(error: unknown) {
  return errorIs(error, "CHECK constraint failed: write_guard");
}

export function isUniqueFailure(error: unknown, fragment: string) {
  return errorIs(error, "UNIQUE constraint failed") && errorIs(error, fragment);
}

export function isForeignKeyFailure(error: unknown) {
  return errorIs(error, "FOREIGN KEY constraint failed");
}

export function japanToday(now: number) {
  return new Date(now + 9 * 60 * 60_000).toISOString().slice(0, 10);
}

export function catalogShared({ db, now = Date.now }: CatalogServiceOptions) {
  const query: Query = (sql, ...values) => db.prepare(sql).bind(...values);
  const access = groupAccess(db);

  async function readGroup(authUserId: string | null, groupId: string, write = false) {
    const result = await access.requireGroup(authUserId, groupId);
    if (write && result.group.status !== "active") throw new GroupError("group_closing");
    return result;
  }

  async function checkGuardFailure(error: unknown, authUserId: string | null, groupId: string) {
    if (!isGuardFailure(error)) throw error;
    const { group } = await access.requireGroup(authUserId, groupId);
    if (group.status !== "active") throw new GroupError("group_closing");
  }

  async function handleGuardFailure(error: unknown, authUserId: string | null, groupId: string): Promise<never> {
    await checkGuardFailure(error, authUserId, groupId);
    throw error;
  }

  return { access, query, readGroup, checkGuardFailure, handleGuardFailure, now };
}
