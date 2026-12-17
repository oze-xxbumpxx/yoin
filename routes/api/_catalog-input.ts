import { z } from "zod";
import { artistColors } from "../../src/contexts/catalog/index.ts";
import { isUuid7 } from "../../src/contexts/group/index.ts";

export type InputSchema = {
  safeParse(input: unknown): { success: true; data: unknown } | { success: false; error: z.ZodError };
};
export type OperationInput = { body?: InputSchema; query?: InputSchema; legacyDraftPaths?: boolean };

const nameMaxLength = 200;
const memoMaxLength = 1000;
const urlMaxLength = 2048;
const artistsMaxLength = 20;
const concertsMaxLength = 50;
const setlistItemsMaxLength = 100;

function addIssue(ctx: z.RefinementCtx, code: "required" | "too_big" | "duplicate" | "invalid", path: (string | number)[] = []) {
  ctx.addIssue({ code: "custom", message: code, params: { yoinCode: code }, path });
}
function trimInput(value: unknown) {
  return typeof value === "string" ? value.trim() : value;
}
function lengthIssue(value: string, maxLength: number, ctx: z.RefinementCtx) {
  if (value !== "" && [...value].length > maxLength) addIssue(ctx, "too_big");
}
function nullableString(refine: (value: string, ctx: z.RefinementCtx) => void) {
  return z.preprocess(trimInput, z.union([z.null(), z.string().superRefine(refine)]))
    .transform((value) => value === "" ? null : value)
    .optional();
}
function nullableText(maxLength: number) {
  return nullableString((value, ctx) => lengthIssue(value, maxLength, ctx));
}
function nullableValidText(valid: (value: string) => boolean) {
  return nullableString((value, ctx) => {
    if (value !== "" && !valid(value)) addIssue(ctx, "invalid");
  });
}
function requiredText(maxLength: number) {
  return z.preprocess(trimInput, z.string().superRefine((value, ctx) => {
    if (value === "") addIssue(ctx, "required");
    else lengthIssue(value, maxLength, ctx);
  }));
}
function validDateText(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(value);
  if (match === null) return false;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}
const nullableDate = nullableValidText(validDateText);
function requiredDateWhenPresent() {
  return z.preprocess(trimInput, z.string().superRefine((value, ctx) => {
    if (value === "") addIssue(ctx, "required");
    else if (!validDateText(value)) addIssue(ctx, "invalid");
  })).optional();
}
function validTimeText(value: string) {
  return /^([01]\d|2[0-3]):[0-5]\d$/u.test(value);
}
const nullableTime = nullableValidText(validTimeText);
function nullableUrl() {
  return nullableString((value, ctx) => {
    if (value === "") return;
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      addIssue(ctx, "invalid");
      return;
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") addIssue(ctx, "invalid");
    else if ([...url.href].length > urlMaxLength) addIssue(ctx, "too_big");
  });
}

const uuid7 = z.string().superRefine((value, ctx) => {
  if (!isUuid7(value)) addIssue(ctx, "invalid");
});

const draftVenue = z.union([
  z.strictObject({ venueId: uuid7 }),
  z.strictObject({ name: requiredText(nameMaxLength), nearestStation: nullableText(nameMaxLength), memo: nullableText(memoMaxLength) }),
]);
const draftArtist = z.union([z.strictObject({ artistId: uuid7 }), z.strictObject({ name: requiredText(nameMaxLength) })]);
const draftTour = z.union([
  z.strictObject({ tourId: uuid7 }),
  z.strictObject({ name: requiredText(nameMaxLength), merchSalesInfo: nullableText(memoMaxLength), officialUrl: nullableUrl() }),
]);
const draftConcert = z.strictObject({
  title: nullableText(nameMaxLength), date: nullableDate, doorsOpenAt: nullableTime, startsAt: nullableTime,
  officialUrl: nullableUrl(), venue: z.union([z.null(), draftVenue]).optional(), artists: z.array(draftArtist).max(artistsMaxLength).optional(),
});

const draftLegacyKeys = ["title", "date", "doorsOpenAt", "startsAt", "officialUrl", "venue", "artists"] as const;

function draftSchema(create: boolean) {
  return z.strictObject({
    ...(create ? { id: uuid7 } : {}),
    tour: z.union([z.null(), draftTour]).optional(), concerts: z.array(draftConcert).min(1).max(concertsMaxLength).optional(),
    title: nullableText(nameMaxLength), date: nullableDate, doorsOpenAt: nullableTime, startsAt: nullableTime,
    officialUrl: nullableUrl(), venue: z.union([z.null(), draftVenue]).optional(), artists: z.array(draftArtist).max(artistsMaxLength).optional(),
  }).superRefine((value, ctx) => {
    const usesNewShape = "tour" in value || "concerts" in value;
    const usesLegacyShape = draftLegacyKeys.some((key) => key in value);
    if (usesNewShape && usesLegacyShape) addIssue(ctx, "invalid");
    if (create && usesNewShape && !("concerts" in value)) addIssue(ctx, "required", ["concerts"]);
  });
}

const confirmDraftSchema = z.strictObject({
  tourId: uuid7.optional(),
  concertIds: z.array(z.unknown()).min(1).max(concertsMaxLength).superRefine((values, ctx) => {
    if (values.some((value) => typeof value !== "string" || !isUuid7(value))) addIssue(ctx, "invalid");
  }),
});
const concertsQuerySchema = z.strictObject({ when: z.enum(["upcoming", "past"]).optional(), year: z.string().regex(/^\d{4}$/u).optional() });
const updateConcertSchema = z.strictObject({
  date: requiredDateWhenPresent(), doorsOpenAt: nullableTime, startsAt: nullableTime, officialUrl: nullableUrl(),
  title: nullableText(nameMaxLength), venueId: uuid7.optional(), artists: z.array(z.strictObject({ artistId: uuid7 })).max(artistsMaxLength).optional(),
});

const timestampPattern = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/u;

function validTimestamp(value: string) {
  const match = timestampPattern.exec(value);
  if (match === null) return false;
  const [year, month, day, hour, minute, second] = match.slice(1).map((part) => part === undefined ? 0 : Number(part));
  const calendar = new Date(Date.UTC(year, month - 1, day));
  return month >= 1 && month <= 12 && calendar.getUTCFullYear() === year && calendar.getUTCMonth() === month - 1 &&
    calendar.getUTCDate() === day && hour <= 23 && minute <= 59 && second <= 59 && Number.isFinite(Date.parse(value));
}
const clearChangeNoticeQuerySchema = z.strictObject({
  seenAt: z.string().superRefine((value, ctx) => {
    if (!validTimestamp(value)) addIssue(ctx, "invalid");
  }),
});

const createArtistSchema = z.strictObject({ id: uuid7, name: requiredText(nameMaxLength) });
const updateArtistSchema = z.strictObject({
  name: requiredText(nameMaxLength).optional(),
  color: z.string().superRefine((value, ctx) => {
    if (!(artistColors as readonly string[]).includes(value)) addIssue(ctx, "invalid");
  }).optional(),
});
const createVenueSchema = z.strictObject({
  id: uuid7, name: requiredText(nameMaxLength), nearestStation: nullableText(nameMaxLength), memo: nullableText(memoMaxLength),
});
const updateVenueSchema = z.strictObject({
  name: requiredText(nameMaxLength).optional(), nearestStation: nullableText(nameMaxLength), memo: nullableText(memoMaxLength),
});
const updateTourSchema = z.strictObject({
  name: requiredText(nameMaxLength).optional(), merchSalesInfo: nullableText(memoMaxLength), officialUrl: nullableUrl(),
});

const setlistItemSchema = z.strictObject({
  title: requiredText(nameMaxLength), artistId: z.union([z.null(), uuid7]).optional(), note: nullableText(memoMaxLength),
});
const saveSetlistSchema = z.strictObject({
  version: z.number().int().superRefine((value, ctx) => {
    if (value < 0) addIssue(ctx, "invalid");
  }),
  items: z.array(setlistItemSchema).max(setlistItemsMaxLength).superRefine((items, ctx) => {
    const artistIds = new Set(items.flatMap((item) => item.artistId == null ? [] : [item.artistId]));
    if (artistIds.size > artistsMaxLength) addIssue(ctx, "too_big");
  }),
});

const createAttendanceSchema = z.strictObject({ id: uuid7 });
const attendanceCompanionSchema = z.union([
  z.strictObject({ userId: uuid7 }),
  z.strictObject({ name: z.string() }),
]);
const saveAttendanceRecordSchema = z.strictObject({
  seat: z.union([z.null(), z.string()]),
  comment: z.union([z.null(), z.string()]),
  companions: z.array(attendanceCompanionSchema),
});
const myAttendancesQuerySchema = z.strictObject({
  when: z.enum(["upcoming", "past"]).optional(),
  year: z.string().regex(/^\d{4}$/u).optional(),
  groupId: uuid7.optional(),
});

export const attendanceInputSchemas: Partial<Record<string, OperationInput>> = {
  createAttendance: { body: createAttendanceSchema },
  saveAttendanceRecord: { body: saveAttendanceRecordSchema },
  myAttendances: { query: myAttendancesQuerySchema },
};

export const catalogInputSchemas: Partial<Record<string, OperationInput>> = {
  createConcertDraft: { body: draftSchema(true), legacyDraftPaths: true },
  updateConcertDraft: { body: draftSchema(false), legacyDraftPaths: true },
  confirmConcertDraft: { body: confirmDraftSchema },
  concerts: { query: concertsQuerySchema },
  updateConcert: { body: updateConcertSchema },
  clearChangeNotice: { query: clearChangeNoticeQuerySchema },
  createArtist: { body: createArtistSchema },
  updateArtist: { body: updateArtistSchema },
  createVenue: { body: createVenueSchema },
  updateVenue: { body: updateVenueSchema },
  updateTour: { body: updateTourSchema },
  saveSetlist: { body: saveSetlistSchema },
};

function valueAtPath(input: unknown, path: PropertyKey[]) {
  let current = input;
  for (const key of path) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<PropertyKey, unknown>)[key];
  }
  return current;
}
function formatPath(path: PropertyKey[]) {
  return path.flatMap((part) => typeof part === "string" || typeof part === "number" ? [String(part)] : []).join(".");
}
function customCode(params: unknown) {
  if (params === null || typeof params !== "object" || !("yoinCode" in params)) return null;
  const code = params.yoinCode;
  return code === "required" || code === "too_big" || code === "duplicate" || code === "invalid" ? code : null;
}
function usesLegacyDraftShape(input: unknown) {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return false;
  const record = input as Record<string, unknown>;
  return !("tour" in record) && !("concerts" in record) && draftLegacyKeys.some((key) => key in record);
}
function issuePath(input: unknown, path: PropertyKey[], legacyDraftPaths: boolean) {
  if (!legacyDraftPaths || !usesLegacyDraftShape(input) || path.length === 0) return path;
  const first = path[0];
  return typeof first === "string" && (draftLegacyKeys as readonly string[]).includes(first) ? ["concerts", 0, ...path] : path;
}

type ZodIssue = z.ZodError["issues"][number];
type IssueError = { path: string; code: string };

function unionBranch(issue: ZodIssue & { code: "invalid_union" }, input: unknown) {
  const value = valueAtPath(input, issue.path);
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const usesReference = ["venueId", "artistId", "tourId"].some((key) => key in value);
  const branch = issue.errors[usesReference ? 0 : Math.min(1, issue.errors.length - 1)];
  return branch !== undefined && branch.length > 0 ? branch : undefined;
}
function issueErrors(issue: ZodIssue, input: unknown, legacyDraftPaths: boolean, path: PropertyKey[]): IssueError[] {
  if (issue.code === "invalid_union") {
    const branch = unionBranch(issue, input);
    if (branch !== undefined) return branch.flatMap((nested) => issueErrors(nested, input, legacyDraftPaths, [...path, ...nested.path]));
  }
  const outputPath = issuePath(input, path, legacyDraftPaths);
  let code = "invalid";
  if (issue.code === "custom") code = customCode(issue.params) ?? "invalid";
  else if (issue.code === "too_big") code = "too_big";
  else if (issue.code === "too_small") code = "required";
  else if (issue.code === "invalid_type" && valueAtPath(input, path) === undefined) code = "required";
  return [{ path: formatPath(outputPath), code }];
}

export function zodIssueErrors(error: z.ZodError, input: unknown, legacyDraftPaths = false) {
  const errors = error.issues.flatMap((issue) => issueErrors(issue, input, legacyDraftPaths, issue.path));
  return errors.length === 0 ? [{ path: "", code: "invalid" }] : errors;
}
