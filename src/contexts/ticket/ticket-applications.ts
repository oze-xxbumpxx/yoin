import { notificationReminderService } from "../notification/index.ts";
import { GroupError, groupAccess, isUuid7 } from "../group/index.ts";
import type { GroupDatabase, GroupStatement } from "../group/index.ts";
import {
  canTransitionTicketStatus, displayTicketStatus, isTicketStatus, pickupAvailable,
} from "./domain/ticket-application.ts";
import type { TicketStatus } from "./domain/ticket-application.ts";

type BindValue = string | number | null;
type Query = (sql: string, ...values: BindValue[]) => GroupStatement;

export type TicketApplicationInput = {
  saleName: string | null;
  quantity: number;
  pickupMethod: "convenience" | "smart";
  resultAnnouncedAt: number | null;
  paymentDeadline: number | null;
  pickupStartsAt: number | null;
  seatOrEntryNumber: string | null;
};
export type TicketDistribution = {
  seq: number;
  userId: string | null;
  displayName: string | null;
  guestName: string | null;
  distributedAt: number | null;
};
export type TicketApplication = TicketApplicationInput & {
  id: string;
  concertId: string;
  applicantUserId: string;
  status: TicketStatus;
  displayStatus: TicketStatus | "expired";
  pickupAvailable: boolean;
  concertTitle: string;
  concertDate: string;
  applicantDisplayName: string;
  createdAt: number;
  updatedAt: number;
  myDistributionCount?: number;
  removedDistributions?: number;
};
export type TicketApplicationDetail = TicketApplication & {
  distributions?: TicketDistribution[];
  reminders?: { kind: string; sendAt: number; status: string; sentToAnyDevice: boolean }[];
};

type ApplicationRow = {
  id: string; groupId: string; concertId: string; applicantUserId: string; saleName: string | null;
  quantity: number; pickupMethod: "convenience" | "smart"; status: TicketStatus;
  resultAnnouncedAt: number | null; paymentDeadline: number | null; pickupStartsAt: number | null;
  seatOrEntryNumber: string | null; createdAt: number; updatedAt: number;
};
type JoinedApplicationRow = ApplicationRow & {
  concertTitle: string; concertDate: string; applicantDisplayName: string; myDistributionCount?: number;
};
type DistributionRow = {
  seq: number; userId: string | null; displayName: string | null; guestName: string | null; distributedAt: number | null;
};
type DistributionItemInput = {
  seq: number; userId: string | null; guestName: string | null; distributed: boolean;
};

const createFields = [
  "id", "concertId", "saleName", "quantity", "pickupMethod", "status", "resultAnnouncedAt", "paymentDeadline",
  "pickupStartsAt", "seatOrEntryNumber",
] as const;
const patchFields = [
  "saleName", "quantity", "pickupMethod", "resultAnnouncedAt", "paymentDeadline", "pickupStartsAt", "seatOrEntryNumber",
] as const;
const patchRequestFields = [...patchFields, "updatedAt"] as const;
const timestampPattern = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/u;
const pickupMethods = ["convenience", "smart"] as const;

function invalid(path: string, code = "invalid"): never {
  throw new GroupError("invalid_input", { errors: [{ path, code }] });
}

function objectFields(input: unknown, allowed: readonly string[]) {
  if (input === null || typeof input !== "object" || Array.isArray(input) ||
    Object.keys(input).some((key) => !allowed.includes(key))) invalid("");
  return input as Record<string, unknown>;
}

function textLength(value: string) {
  return Array.from(value).length;
}

function optionalText(value: unknown, path: string, maximum: number): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") invalid(path);
  const trimmed = value.trim();
  if (trimmed === "") return null;
  if (textLength(trimmed) > maximum) invalid(path, "too_long");
  return trimmed;
}

function timestamp(value: unknown, path: string): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") invalid(path);
  const trimmed = value.trim();
  if (trimmed === "") return null;
  const match = timestampPattern.exec(trimmed);
  if (match === null) invalid(path);
  const [, yearText, monthText, dayText, hourText, minuteText, secondText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = secondText === undefined ? 0 : Number(secondText);
  const calendar = new Date(Date.UTC(year, month - 1, day));
  if (month < 1 || month > 12 || calendar.getUTCFullYear() !== year || calendar.getUTCMonth() !== month - 1 ||
    calendar.getUTCDate() !== day || hour > 23 || minute > 59 || second > 59) invalid(path);
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) invalid(path);
  return parsed;
}

function japanDate(timestamp: number) {
  return new Date(timestamp + 9 * 60 * 60_000).toISOString().slice(0, 10);
}

type TicketDateError = {
  path: "paymentDeadline" | "pickupStartsAt";
  code: "past" | "after_concert" | "before_result";
};

function validateTicketDates(
  values: TicketApplicationInput,
  concertDate: string,
  timestamp: number,
  base?: TicketApplicationInput,
  options: { skipPast?: boolean } = {},
): TicketDateError[] {
  const errors: TicketDateError[] = [];
  const resultChanged = base === undefined || values.resultAnnouncedAt !== base.resultAnnouncedAt;
  for (const path of ["paymentDeadline", "pickupStartsAt"] as const) {
    const value = values[path];
    if (value === null) continue;
    const changed = base === undefined || value !== base[path];
    if (changed && options.skipPast !== true && value <= timestamp) errors.push({ path, code: "past" });
    if (changed && japanDate(value) > concertDate) errors.push({ path, code: "after_concert" });
    if ((changed || resultChanged) && values.resultAnnouncedAt !== null && value < values.resultAnnouncedAt) {
      errors.push({ path, code: "before_result" });
    }
  }
  return errors;
}

function throwTicketDateErrors(errors: TicketDateError[]) {
  if (errors.length > 0) throw new GroupError("invalid_input", { errors });
}

function quantity(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 99) invalid("quantity");
  return value;
}

function pickupMethod(value: unknown): "convenience" | "smart" {
  if (typeof value !== "string" || !(pickupMethods as readonly string[]).includes(value)) invalid("pickupMethod");
  return value as "convenience" | "smart";
}

function distributionUserId(value: unknown, path: string): string | null {
  if (value === null) return null;
  if (typeof value !== "string") invalid(path);
  return value;
}

function distributionGuestName(value: unknown, path: string): string | null {
  if (value === null) return null;
  if (typeof value !== "string") invalid(path);
  const trimmed = value.trim();
  if (trimmed === "") invalid(path);
  if (trimmed.includes("\0")) invalid(path);
  if (textLength(trimmed) > 50) invalid(path, "too_long");
  return trimmed;
}

function distributionInput(input: unknown, maximumSeq: number, currentUpdatedAt: number): { clientUpdatedAt: number; items: DistributionItemInput[] } {
  const data = objectFields(input, ["updatedAt", "items"]);
  if (!("updatedAt" in data)) invalid("updatedAt", "required");
  const clientUpdatedAt = timestamp(data.updatedAt, "updatedAt");
  if (clientUpdatedAt === null) invalid("updatedAt");
  if (clientUpdatedAt !== currentUpdatedAt) throw new GroupError("stale_version");
  if (!("items" in data)) invalid("items", "required");
  if (!Array.isArray(data.items)) invalid("items");
  const seen = new Set<number>();
  const items = data.items.map((entry, index): DistributionItemInput => {
    const path = `items.${index}`;
    const item = objectFields(entry, ["seq", "userId", "guestName", "distributed"]);
    for (const key of ["seq", "userId", "guestName", "distributed"] as const) {
      if (!(key in item)) invalid(`${path}.${key}`, "required");
    }
    if (typeof item.seq !== "number" || !Number.isInteger(item.seq) || item.seq < 1 || item.seq > maximumSeq) {
      invalid(`${path}.seq`);
    }
    if (seen.has(item.seq)) invalid(`${path}.seq`, "duplicate");
    seen.add(item.seq);
    const userId = distributionUserId(item.userId, `${path}.userId`);
    const guestName = distributionGuestName(item.guestName, `${path}.guestName`);
    if (userId !== null && guestName !== null) invalid(path);
    if (typeof item.distributed !== "boolean") invalid(`${path}.distributed`);
    return { seq: item.seq, userId, guestName, distributed: item.distributed };
  });
  return { clientUpdatedAt, items };
}

function inputFrom(record: Record<string, unknown>, base?: TicketApplicationInput): TicketApplicationInput {
  const useBase = base !== undefined;
  const value = <T>(key: keyof TicketApplicationInput, read: (value: unknown, path: string) => T): T => {
    if (key in record) return read(record[key], key);
    if (useBase) return base[key] as T;
    invalid(key, "required");
  };
  return {
    saleName: value("saleName", (input, path) => optionalText(input, path, 100)),
    quantity: value("quantity", (input) => quantity(input)),
    pickupMethod: value("pickupMethod", (input) => pickupMethod(input)),
    resultAnnouncedAt: value("resultAnnouncedAt", timestamp),
    paymentDeadline: value("paymentDeadline", timestamp),
    pickupStartsAt: value("pickupStartsAt", timestamp),
    seatOrEntryNumber: value("seatOrEntryNumber", (input, path) => optionalText(input, path, 200)),
  };
}

function sameInput(left: TicketApplicationInput, right: TicketApplicationInput) {
  return left.saleName === right.saleName && left.quantity === right.quantity &&
    left.pickupMethod === right.pickupMethod && left.resultAnnouncedAt === right.resultAnnouncedAt &&
    left.paymentDeadline === right.paymentDeadline && left.pickupStartsAt === right.pickupStartsAt &&
    left.seatOrEntryNumber === right.seatOrEntryNumber;
}

function errorIs(error: unknown, fragment: string) {
  return error instanceof Error && (error.message.includes(fragment) ||
    (error.cause instanceof Error && error.cause.message.includes(fragment)));
}

function isGuardFailure(error: unknown) {
  return errorIs(error, "CHECK constraint failed: write_guard");
}

function isTicketUniqueFailure(error: unknown) {
  return errorIs(error, "UNIQUE constraint failed") && errorIs(error, "ticket_ticket_applications.id");
}

function isForeignKeyFailure(error: unknown) {
  return errorIs(error, "FOREIGN KEY constraint failed");
}

/** 認証とグループの確認は呼び出し側で済ませる。件数だけを返し、行の中身は返さない。 */
export async function countTicketApplicationsByConcert(
  db: GroupDatabase, groupId: string, concertId: string,
): Promise<number> {
  const row = await db.prepare(`SELECT count(*) AS applicationCount FROM ticket_ticket_applications
    WHERE group_id = ? AND concert_id = ?`).bind(groupId, concertId)
    .first<{ applicationCount: number }>();
  return Number(row?.applicationCount ?? 0);
}

export function ticketApplicationService({ db, now = Date.now }: { db: GroupDatabase; now?: () => number }) {
  const query: Query = (sql, ...values) => db.prepare(sql).bind(...values);
  const access = groupAccess(db);
  const reminders = notificationReminderService({ db, now });

  async function readGroup(authUserId: string | null, groupId: string, write = false) {
    const result = await access.requireGroup(authUserId, groupId);
    if (write && result.group.status !== "active") throw new GroupError("group_closing");
    return result;
  }

  async function applicationRow(id: string) {
    return query(`SELECT id, group_id AS groupId, concert_id AS concertId, applicant_user_id AS applicantUserId,
        sale_name AS saleName, quantity, pickup_method AS pickupMethod, status,
        result_announced_at AS resultAnnouncedAt, payment_deadline AS paymentDeadline,
        pickup_starts_at AS pickupStartsAt, seat_or_entry_number AS seatOrEntryNumber,
        created_at AS createdAt, updated_at AS updatedAt
      FROM ticket_ticket_applications WHERE id = ?`, id).first<ApplicationRow>();
  }

  async function concertRow(groupId: string, concertId: string) {
    return query(`SELECT c.id, COALESCE(c.title, t.name) AS title, c.date
      FROM catalog_concerts c LEFT JOIN catalog_tours t ON t.id = c.tour_id
      WHERE c.id = ? AND c.group_id = ?`, concertId, groupId)
      .first<{ id: string; title: string | null; date: string }>();
  }

  async function requireConcert(groupId: string, concertId: string) {
    const concert = await concertRow(groupId, concertId);
    if (concert === null || concert.title === null) throw new GroupError("not_found");
    return { ...concert, title: concert.title };
  }

  async function applicationForRead(authUserId: string | null, groupId: string, applicationId: string) {
    const { actor } = await readGroup(authUserId, groupId);
    const row = await query(`SELECT a.id, a.group_id AS groupId, a.concert_id AS concertId,
        a.applicant_user_id AS applicantUserId, a.sale_name AS saleName, a.quantity,
        a.pickup_method AS pickupMethod, a.status, a.result_announced_at AS resultAnnouncedAt,
        a.payment_deadline AS paymentDeadline, a.pickup_starts_at AS pickupStartsAt,
        a.seat_or_entry_number AS seatOrEntryNumber, a.created_at AS createdAt, a.updated_at AS updatedAt,
        COALESCE(c.title, t.name) AS concertTitle, c.date AS concertDate, u.display_name AS applicantDisplayName
      FROM ticket_ticket_applications a
      JOIN catalog_concerts c ON c.id = a.concert_id
      LEFT JOIN catalog_tours t ON t.id = c.tour_id
      JOIN groups_users u ON u.id = a.applicant_user_id
      WHERE a.id = ? AND a.group_id = ?`, applicationId, groupId).first<JoinedApplicationRow>();
    if (row === null || row.concertTitle === null) throw new GroupError("not_found");
    return { actor, row: { ...row, concertTitle: row.concertTitle } };
  }

  async function distributionsForApplication(applicationId: string): Promise<TicketDistribution[]> {
    const { results } = await query(`SELECT d.seq, d.user_id AS userId, u.display_name AS displayName,
        d.guest_name AS guestName, d.distributed_at AS distributedAt
      FROM ticket_distributions d LEFT JOIN groups_users u ON u.id = d.user_id
      WHERE d.ticket_application_id = ? ORDER BY d.seq`, applicationId).all<DistributionRow>();
    return results.map((row) => ({
      seq: row.seq,
      userId: row.userId,
      displayName: row.displayName,
      guestName: row.guestName,
      distributedAt: row.distributedAt,
    }));
  }

  function mapApplication(row: JoinedApplicationRow): TicketApplication {
    const timestamp = now();
    return {
      id: row.id,
      concertId: row.concertId,
      applicantUserId: row.applicantUserId,
      saleName: row.saleName,
      quantity: row.quantity,
      pickupMethod: row.pickupMethod,
      status: row.status,
      displayStatus: displayTicketStatus(row.status, row.paymentDeadline, timestamp),
      pickupAvailable: pickupAvailable(row.pickupStartsAt, timestamp),
      resultAnnouncedAt: row.resultAnnouncedAt,
      paymentDeadline: row.paymentDeadline,
      pickupStartsAt: row.pickupStartsAt,
      seatOrEntryNumber: row.seatOrEntryNumber,
      concertTitle: row.concertTitle,
      concertDate: row.concertDate,
      applicantDisplayName: row.applicantDisplayName,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  function snapshot(row: ApplicationRow, concertTitle: string) {
    return {
      applicationId: row.id,
      groupId: row.groupId,
      applicantUserId: row.applicantUserId,
      status: row.status,
      concertTitle,
      saleName: row.saleName,
      resultAnnouncedAt: row.resultAnnouncedAt,
      paymentDeadline: row.paymentDeadline,
      pickupStartsAt: row.pickupStartsAt,
    };
  }

  function applicationVersionGuard(row: ApplicationRow, expectedUpdatedAt = row.updatedAt) {
    return query(`INSERT INTO write_guards (ok) SELECT 0 WHERE NOT EXISTS (
      SELECT 1 FROM ticket_ticket_applications WHERE id = ? AND updated_at = ?
    )`, row.id, expectedUpdatedAt);
  }

  async function checkGuardFailure(error: unknown, authUserId: string | null, groupId: string) {
    if (!isGuardFailure(error)) throw error;
    const { group } = await access.requireGroup(authUserId, groupId);
    if (group.status !== "active") throw new GroupError("group_closing");
  }

  async function handleMutationGuardFailure(
    error: unknown, authUserId: string | null, groupId: string, row: ApplicationRow,
    racedRows: { id: string; dedupeKey: string; sendAt: number; status: string }[],
    clientUpdatedAt?: number,
  ): Promise<never> {
    await checkGuardFailure(error, authUserId, groupId);
    const latest = await applicationRow(row.id);
    if (latest === null || latest.updatedAt !== row.updatedAt) {
      throw new GroupError(clientUpdatedAt === undefined ? "id_conflict" : "stale_version");
    }
    if (clientUpdatedAt !== undefined && clientUpdatedAt !== row.updatedAt) throw new GroupError("stale_version");
    for (const before of racedRows) {
      const reminder = await query(`SELECT dedupe_key AS dedupeKey, status, send_at AS sendAt FROM notification_reminders
        WHERE id = ?`, before.id)
        .first<{ dedupeKey: string; status: string; sendAt: number }>();
      if (reminder === null || reminder.dedupeKey !== before.dedupeKey || reminder.sendAt !== before.sendAt ||
        reminder.status !== before.status) {
        throw new GroupError("reminder_conflict");
      }
    }
    throw error;
  }

  async function listApplications(authUserId: string | null, groupId: string, filter: { concertId?: unknown; applicant?: unknown }) {
    const { actor } = await readGroup(authUserId, groupId);
    const conditions = ["a.group_id = ?"];
    const values: BindValue[] = [groupId];
    if (filter.concertId !== undefined && filter.concertId !== null) {
      if (!isUuid7(filter.concertId)) invalid("concertId");
      await requireConcert(groupId, filter.concertId);
      conditions.push("a.concert_id = ?");
      values.push(filter.concertId);
    }
    if (filter.applicant !== undefined && filter.applicant !== null) {
      if (filter.applicant !== "me") invalid("applicant");
      conditions.push("a.applicant_user_id = ?");
      values.push(actor.id);
    }
    const { results } = await query(`SELECT a.id, a.group_id AS groupId, a.concert_id AS concertId,
        a.applicant_user_id AS applicantUserId, a.sale_name AS saleName, a.quantity,
        a.pickup_method AS pickupMethod, a.status, a.result_announced_at AS resultAnnouncedAt,
        a.payment_deadline AS paymentDeadline, a.pickup_starts_at AS pickupStartsAt,
        a.seat_or_entry_number AS seatOrEntryNumber, a.created_at AS createdAt, a.updated_at AS updatedAt,
        COALESCE(c.title, t.name) AS concertTitle, c.date AS concertDate, u.display_name AS applicantDisplayName,
        count(d.seq) AS myDistributionCount
      FROM ticket_ticket_applications a
      JOIN catalog_concerts c ON c.id = a.concert_id
      LEFT JOIN catalog_tours t ON t.id = c.tour_id
      JOIN groups_users u ON u.id = a.applicant_user_id
      LEFT JOIN ticket_distributions d ON d.ticket_application_id = a.id AND d.user_id = ?
      WHERE ${conditions.join(" AND ")}
      GROUP BY a.id
      ORDER BY a.created_at, a.id`, actor.id, ...values).all<JoinedApplicationRow>();
    return results.flatMap((row) => row.concertTitle === null ? [] : [{
      ...mapApplication({ ...row, concertTitle: row.concertTitle }),
      myDistributionCount: Number(row.myDistributionCount ?? 0),
    }]);
  }

  async function readApplication(authUserId: string | null, groupId: string, applicationId: string): Promise<TicketApplicationDetail> {
    if (!isUuid7(applicationId)) throw new GroupError("not_found");
    const { actor, row } = await applicationForRead(authUserId, groupId, applicationId);
    const application: TicketApplicationDetail = {
      ...mapApplication(row),
      distributions: await distributionsForApplication(applicationId),
    };
    if (row.applicantUserId !== actor.id) return application;
    return { ...application, reminders: await reminders.remindersForApplication(applicationId, actor.id) };
  }

  async function throwOriginalUnlessConcertMissing(error: unknown, groupId: string, concertId: string): Promise<never> {
    await requireConcert(groupId, concertId);
    throw error;
  }

  async function createApplication(authUserId: string | null, groupId: string, input: unknown) {
    const { actor } = await readGroup(authUserId, groupId, true);
    const data = objectFields(input, createFields);
    if (!isUuid7(data.id)) invalid("id");
    if (!isUuid7(data.concertId)) invalid("concertId");
    if (data.status !== "applied" && data.status !== "won") invalid("status");
    const values = inputFrom(data);
    const concert = await requireConcert(groupId, data.concertId);
    const currentTimestamp = now();
    const existingBeforeCreate = await applicationRow(data.id);
    const exactReplay = existingBeforeCreate !== null && existingBeforeCreate.groupId === groupId &&
      existingBeforeCreate.concertId === data.concertId && existingBeforeCreate.applicantUserId === actor.id &&
      existingBeforeCreate.status === data.status && sameInput(existingBeforeCreate, values);
    throwTicketDateErrors(validateTicketDates(values, concert.date, currentTimestamp, undefined, { skipPast: exactReplay }));
    if (exactReplay) {
      const { row: joined } = await applicationForRead(authUserId, groupId, data.id);
      return { application: mapApplication(joined), status: 200 };
    }
    const row: ApplicationRow = {
      id: data.id,
      groupId,
      concertId: data.concertId,
      applicantUserId: actor.id,
      saleName: values.saleName,
      quantity: values.quantity,
      pickupMethod: values.pickupMethod,
      status: data.status,
      resultAnnouncedAt: values.resultAnnouncedAt,
      paymentDeadline: values.paymentDeadline,
      pickupStartsAt: values.pickupStartsAt,
      seatOrEntryNumber: values.seatOrEntryNumber,
      createdAt: currentTimestamp,
      updatedAt: currentTimestamp,
    };
    const createAlignment = await reminders.alignTicketReminders(snapshot(row, concert.title));
    let inserted = false;
    try {
      await db.batch([
        access.membershipGuard(actor.id, groupId),
        query(`INSERT INTO write_guards (ok) SELECT 0 WHERE NOT EXISTS (
          SELECT 1 FROM catalog_concerts WHERE id = ? AND group_id = ?
        )`, row.concertId, groupId),
        query(`INSERT INTO ticket_ticket_applications
          (id, group_id, concert_id, applicant_user_id, sale_name, quantity, pickup_method, status,
            result_announced_at, payment_deadline, pickup_starts_at, seat_or_entry_number, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          row.id, groupId, row.concertId, actor.id, row.saleName, row.quantity, row.pickupMethod, row.status,
          row.resultAnnouncedAt, row.paymentDeadline, row.pickupStartsAt, row.seatOrEntryNumber, row.createdAt, row.updatedAt),
        ...createAlignment.statements,
      ]);
      inserted = true;
    } catch (error) {
      if (isGuardFailure(error)) {
        await checkGuardFailure(error, authUserId, groupId);
        await throwOriginalUnlessConcertMissing(error, groupId, row.concertId);
      }
      if (isForeignKeyFailure(error)) {
        await throwOriginalUnlessConcertMissing(error, groupId, row.concertId);
      }
      if (!isTicketUniqueFailure(error)) throw error;
    }
    const existing = await applicationRow(row.id);
    if (existing === null || existing.groupId !== groupId || existing.concertId !== row.concertId ||
      existing.applicantUserId !== actor.id || existing.status !== row.status || !sameInput(existing, values)) {
      throw new GroupError("id_conflict");
    }
    const { row: joined } = await applicationForRead(authUserId, groupId, row.id);
    return { application: mapApplication(joined), status: inserted ? 201 : 200 };
  }

  async function applicationForWrite(authUserId: string | null, groupId: string, applicationId: string) {
    const { actor } = await readGroup(authUserId, groupId, true);
    const row = await applicationRow(applicationId);
    if (row === null || row.groupId !== groupId) throw new GroupError("not_found");
    if (row.applicantUserId !== actor.id) throw new GroupError("forbidden");
    const concert = await requireConcert(groupId, row.concertId);
    return { actor, row, concert };
  }

  async function updateApplication(authUserId: string | null, groupId: string, applicationId: string, input: unknown) {
    const { actor, row, concert } = await applicationForWrite(authUserId, groupId, applicationId);
    const data = objectFields(input, patchRequestFields);
    if (!("updatedAt" in data)) invalid("updatedAt", "required");
    const clientUpdatedAt = timestamp(data.updatedAt, "updatedAt");
    if (clientUpdatedAt === null) invalid("updatedAt");
    if (clientUpdatedAt !== row.updatedAt) throw new GroupError("stale_version");
    const values = inputFrom(data, row);
    const currentTimestamp = now();
    throwTicketDateErrors(validateTicketDates(values, concert.date, currentTimestamp, row));
    const next: ApplicationRow = { ...row, ...values };
    const alignment = await reminders.alignTicketReminders(snapshot(next, concert.title));
    const assignments: string[] = [];
    const parameters: BindValue[] = [];
    const columns: Record<keyof TicketApplicationInput, string> = {
      saleName: "sale_name",
      quantity: "quantity",
      pickupMethod: "pickup_method",
      resultAnnouncedAt: "result_announced_at",
      paymentDeadline: "payment_deadline",
      pickupStartsAt: "pickup_starts_at",
      seatOrEntryNumber: "seat_or_entry_number",
    };
    for (const key of patchFields) {
      if (!(key in data)) continue;
      assignments.push(`${columns[key]} = ?`);
      parameters.push(values[key]);
    }
    assignments.push("updated_at = max(?, updated_at + 1)");
    parameters.push(currentTimestamp);
    const removeAllDistributions = next.pickupMethod === "convenience";
    const removeOverflowDistributions = !removeAllDistributions && next.quantity < row.quantity;
    const removalValues: BindValue[] = removeAllDistributions
      ? [row.id]
      : removeOverflowDistributions ? [row.id, next.quantity] : [];
    const removalWhere = removeAllDistributions
      ? "ticket_application_id = ?"
      : removeOverflowDistributions ? "ticket_application_id = ? AND seq > ?" : "0";
    const removalCount = query(`SELECT count(*) AS removalCount FROM ticket_distributions WHERE ${removalWhere}`, ...removalValues);
    const statements: GroupStatement[] = [
      access.membershipGuard(actor.id, groupId),
      applicationVersionGuard(row, clientUpdatedAt),
      removalCount,
    ];
    if (removeAllDistributions || removeOverflowDistributions) {
      statements.push(query(`DELETE FROM ticket_distributions WHERE ${removalWhere}`, ...removalValues));
    }
    statements.push(
      query(`UPDATE ticket_ticket_applications SET ${assignments.join(", ")} WHERE id = ?`, ...parameters, row.id),
      ...alignment.statements,
    );
    let batchResults: { results: unknown[] }[] = [];
    try {
      batchResults = await db.batch(statements);
    } catch (error) {
      await handleMutationGuardFailure(error, authUserId, groupId, row, alignment.racedRows, clientUpdatedAt);
    }
    const removalRow = batchResults[2]?.results[0] as { removalCount?: number } | undefined;
    const application = await readApplication(authUserId, groupId, applicationId);
    return { ...application, removedDistributions: Number(removalRow?.removalCount ?? 0) };
  }

  async function changeStatus(authUserId: string | null, groupId: string, applicationId: string, input: unknown) {
    const { actor, row, concert } = await applicationForWrite(authUserId, groupId, applicationId);
    const data = objectFields(input, ["status"]);
    if (!isTicketStatus(data.status)) invalid("status");
    const target = data.status;
    if (!canTransitionTicketStatus(row.status, target)) throw new GroupError("invalid_transition");
    const next: ApplicationRow = { ...row, status: target };
    const alignment = await reminders.alignTicketReminders(snapshot(next, concert.title));
    const statements: GroupStatement[] = [
      access.membershipGuard(actor.id, groupId),
      applicationVersionGuard(row),
    ];
    if (target !== row.status) {
      statements.push(query("UPDATE ticket_ticket_applications SET status = ?, updated_at = max(?, updated_at + 1) WHERE id = ?",
        target, now(), row.id));
    }
    statements.push(...alignment.statements);
    try {
      await db.batch(statements);
    } catch (error) {
      await handleMutationGuardFailure(error, authUserId, groupId, row, alignment.racedRows);
    }
    return readApplication(authUserId, groupId, applicationId);
  }

  function saveDistributionsGuard(
    row: ApplicationRow, actorId: string, groupId: string, clientUpdatedAt: number, recipientIds: string[],
  ) {
    const uniqueRecipientIds = [...new Set(recipientIds)];
    const memberCheck = `(? = 0 OR (SELECT count(DISTINCT recipient_member.user_id)
      FROM groups_members recipient_member
      JOIN groups_users recipient_user ON recipient_user.id = recipient_member.user_id
      WHERE recipient_member.group_id = a.group_id AND recipient_member.status = 'active'
        AND recipient_user.status = 'active'
        AND recipient_member.user_id IN (SELECT value FROM json_each(?))
    ) = ?)`;
    const values: BindValue[] = [
      actorId, row.id, groupId, actorId, clientUpdatedAt,
      uniqueRecipientIds.length, JSON.stringify(uniqueRecipientIds), uniqueRecipientIds.length,
    ];
    return query(`INSERT INTO write_guards (ok) SELECT 0 WHERE NOT EXISTS (
      SELECT 1
      FROM ticket_ticket_applications a
      JOIN groups_groups g ON g.id = a.group_id AND g.status = 'active'
      JOIN groups_members actor_member ON actor_member.group_id = a.group_id
        AND actor_member.user_id = ? AND actor_member.status = 'active'
      JOIN groups_users actor_user ON actor_user.id = actor_member.user_id AND actor_user.status = 'active'
      WHERE a.id = ? AND a.group_id = ? AND a.applicant_user_id = ? AND a.updated_at = ?
        AND a.pickup_method = 'smart' AND a.status IN ('won', 'paid', 'picked_up') AND ${memberCheck}
    )`, ...values);
  }

  async function handleSaveDistributionsGuardFailure(
    error: unknown, authUserId: string | null, groupId: string, row: ApplicationRow,
    clientUpdatedAt: number, recipientIds: string[],
  ): Promise<never> {
    await checkGuardFailure(error, authUserId, groupId);
    const latest = await applicationRow(row.id);
    if (latest === null || latest.groupId !== groupId) throw new GroupError("not_found");
    if (latest.updatedAt !== clientUpdatedAt) throw new GroupError("stale_version");
    if (latest.pickupMethod !== "smart") invalid("pickupMethod");
    if (latest.status !== "won" && latest.status !== "paid" && latest.status !== "picked_up") invalid("status");
    if (recipientIds.length > 0) {
      const uniqueRecipientIds = [...new Set(recipientIds)];
      const { results } = await query(`SELECT recipient_member.user_id AS userId
        FROM groups_members recipient_member
        JOIN groups_users recipient_user ON recipient_user.id = recipient_member.user_id
        WHERE recipient_member.group_id = ? AND recipient_member.status = 'active'
          AND recipient_user.status = 'active'
          AND recipient_member.user_id IN (${uniqueRecipientIds.map(() => "?").join(",")})`,
        groupId, ...uniqueRecipientIds).all<{ userId: string }>();
      if (new Set(results.map((result) => result.userId)).size !== uniqueRecipientIds.length) {
        throw new GroupError("not_found");
      }
    }
    throw error;
  }

  async function saveTicketDistributions(authUserId: string | null, groupId: string, applicationId: string, input: unknown) {
    const { actor, row } = await applicationForWrite(authUserId, groupId, applicationId);
    const data = distributionInput(input, row.quantity, row.updatedAt);
    const existing = await distributionsForApplication(row.id);
    const distributedAtBySeq = new Map(existing.map((distribution) => [distribution.seq, distribution.distributedAt]));
    const timestamp = now();
    const rows = data.items.flatMap((item) => {
      if (!item.distributed && item.userId === null && item.guestName === null) return [];
      const distributedAt = item.distributed ? distributedAtBySeq.get(item.seq) ?? timestamp : null;
      return [{ seq: item.seq, userId: item.userId, guestName: item.guestName, distributedAt }];
    });
    const recipientIds = data.items.flatMap((item) => item.userId === null ? [] : [item.userId]);
    try {
      await db.batch([
        saveDistributionsGuard(row, actor.id, groupId, data.clientUpdatedAt, recipientIds),
        query("DELETE FROM ticket_distributions WHERE ticket_application_id = ?", row.id),
        ...rows.map((distribution) => query(`INSERT INTO ticket_distributions
          (ticket_application_id, seq, user_id, guest_name, distributed_at) VALUES (?, ?, ?, ?, ?)`,
          row.id, distribution.seq, distribution.userId, distribution.guestName, distribution.distributedAt)),
        query("UPDATE ticket_ticket_applications SET updated_at = max(?, updated_at + 1) WHERE id = ?", timestamp, row.id),
      ]);
    } catch (error) {
      await handleSaveDistributionsGuardFailure(error, authUserId, groupId, row, data.clientUpdatedAt, recipientIds);
    }
    return readApplication(authUserId, groupId, applicationId);
  }

  async function deleteApplication(authUserId: string | null, groupId: string, applicationId: string) {
    const { actor, row } = await applicationForWrite(authUserId, groupId, applicationId);
    const alignment = await reminders.alignForApplication(row.id, actor.id, []);
    try {
      await db.batch([
        access.membershipGuard(actor.id, groupId),
        applicationVersionGuard(row),
        query("DELETE FROM ticket_ticket_applications WHERE id = ?", row.id),
        ...alignment.statements,
      ]);
    } catch (error) {
      await handleMutationGuardFailure(error, authUserId, groupId, row, alignment.racedRows);
    }
  }

  return { listApplications, readApplication, createApplication, updateApplication, changeStatus, deleteApplication, saveTicketDistributions };
}
