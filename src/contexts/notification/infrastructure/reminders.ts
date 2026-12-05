import { GroupError, newUuid7 } from "../../group/index.ts";
import type { GroupDatabase, GroupStatement } from "../../group/index.ts";
import type { DesiredReminder, ReminderKind, TicketReminderSnapshot } from "../domain/reminders.ts";
import { reminderDedupeKey, reminderKinds, ticketReminderAlignmentPlan } from "../domain/reminders.ts";

export type ReminderRow = {
  id: string;
  userId: string;
  dedupeKey: string;
  sendAt: number;
  recoverUntil: number;
  title: string;
  body: string;
  url: string | null;
  status: "scheduled" | "sending" | "sent" | "canceled" | "held";
  sentAt: number | null;
};
export type ReminderAlignment = {
  statements: GroupStatement[];
  racedRows: { id: string; dedupeKey: string; sendAt: number; status: ReminderRow["status"] }[];
  desired: DesiredReminder[];
  existing: ReminderRow[];
};

const mutableStatuses = ["scheduled", "held"];
type BindValue = string | number | null;

function isMutable(status: ReminderRow["status"]) {
  return mutableStatuses.includes(status);
}

function reminderKindFromKey(applicationId: string, key: string): ReminderKind | null {
  for (const kind of reminderKinds) {
    if (reminderDedupeKey(applicationId, kind) === key) return kind;
  }
  return null;
}

export function reminderDisplay(row: ReminderRow, now: number) {
  const status = row.status === "sent" || ((row.status === "scheduled" || row.status === "sending") && now >= row.recoverUntil)
    ? "sent"
    : row.status === "sending" || row.status === "held" ? "scheduled"
    : row.status;
  return { status, sentToAnyDevice: row.sentAt !== null };
}

export function notificationReminderService({ db, now = Date.now }: { db: GroupDatabase; now?: () => number }) {
  function query(sql: string, ...values: BindValue[]) {
    return db.prepare(sql).bind(...values);
  }

  async function activeRows(applicationId: string, userId: string) {
    const keys = reminderKinds.map((kind) => reminderDedupeKey(applicationId, kind));
    const { results } = await query(`SELECT id, user_id AS userId, dedupe_key AS dedupeKey, send_at AS sendAt,
        recover_until AS recoverUntil, title, body, url, status, sent_at AS sentAt
      FROM notification_reminders
      WHERE user_id = ? AND dedupe_key IN (${keys.map(() => "?").join(",")})`, userId, ...keys)
      .all<ReminderRow>();
    return results;
  }

  async function alignTicketReminders(snapshot: TicketReminderSnapshot | null): Promise<ReminderAlignment> {
    if (snapshot === null) throw new GroupError("invalid_input");
    const plan = ticketReminderAlignmentPlan(snapshot, now());
    return alignForApplication(snapshot.applicationId, snapshot.applicantUserId, plan.desired, plan.insertableDedupeKeys);
  }

  async function alignForApplication(
    applicationId: string, userId: string, desired: DesiredReminder[], insertableDedupeKeys: ReadonlySet<string> = new Set(desired.map((reminder) => reminder.dedupeKey)),
  ): Promise<ReminderAlignment> {
    const existing = await activeRows(applicationId, userId);
    const timestamp = now();
    const statements: GroupStatement[] = [];
    const racedRows: ReminderAlignment["racedRows"] = [];
    const desiredByKey = new Map(desired.map((reminder) => [reminder.dedupeKey, reminder]));
    const existingByKey = new Map(existing.map((reminder) => [reminder.dedupeKey, reminder]));
    const rowGuard = (row: ReminderRow) => {
      const statusCondition = isMutable(row.status) ? " AND status = ?" : "";
      const values: BindValue[] = [row.id, row.dedupeKey, row.sendAt, ...(isMutable(row.status) ? [row.status] : [])];
      return query(`INSERT INTO write_guards (ok) SELECT 0 WHERE NOT EXISTS (
        SELECT 1 FROM notification_reminders
        WHERE id = ? AND dedupe_key = ? AND send_at = ?${statusCondition}
      )`, ...values);
    };
    const watchRow = (row: ReminderRow) => {
      racedRows.push({ id: row.id, dedupeKey: row.dedupeKey, sendAt: row.sendAt, status: row.status });
      return rowGuard(row);
    };

    for (const row of existing) {
      const next = desiredByKey.get(row.dedupeKey);
      const kind = reminderKindFromKey(applicationId, row.dedupeKey);
      if (kind === null) continue;
      const unchanged = next !== undefined && row.sendAt === next.sendAt &&
        row.recoverUntil === next.recoverUntil && row.title === next.title;
      if (row.status === "sending" && !unchanged) throw new GroupError("reminder_conflict");
      if (next !== undefined && isMutable(row.status)) {
        if (!unchanged) {
          statements.push(
            watchRow(row),
            query(`UPDATE notification_reminders
              SET send_at = ?, recover_until = ?, title = ?, body = ?, url = ?
              WHERE id = ? AND dedupe_key = ? AND status IN ('scheduled', 'held')`,
              next.sendAt, next.recoverUntil, next.title, next.body, next.url, row.id, row.dedupeKey),
          );
        }
        continue;
      }
      if (next !== undefined && !isMutable(row.status) && unchanged) continue;
      statements.push(
        watchRow(row),
        query(`UPDATE notification_reminders
          SET dedupe_key = ?, status = CASE WHEN status IN ('scheduled', 'held') THEN 'canceled' ELSE status END
          WHERE id = ? AND dedupe_key = ?`, `history:${row.id}`, row.id, row.dedupeKey),
      );
      if (next !== undefined && insertableDedupeKeys.has(next.dedupeKey)) {
        statements.push(insertReminder(userId, next, timestamp));
      }
    }

    for (const next of desired) {
      if (!existingByKey.has(next.dedupeKey) && insertableDedupeKeys.has(next.dedupeKey)) statements.push(insertReminder(userId, next, timestamp));
    }
    return { statements, racedRows, desired, existing };
  }

  function insertReminder(userId: string, reminder: DesiredReminder, timestamp: number) {
    return query(`INSERT INTO notification_reminders
      (id, user_id, dedupe_key, send_at, attempts, retry_at, recover_until, title, body, url, status, claimed_at, sent_at)
      VALUES (?, ?, ?, ?, 0, NULL, ?, ?, ?, ?, 'scheduled', NULL, NULL)`,
      newUuid7(timestamp), userId, reminder.dedupeKey, reminder.sendAt, reminder.recoverUntil,
      reminder.title, reminder.body, reminder.url);
  }

  async function remindersForApplication(applicationId: string, userId: string) {
    const rows = await activeRows(applicationId, userId);
    const timestamp = now();
    return rows.flatMap((row) => {
      const kind = reminderKindFromKey(applicationId, row.dedupeKey);
      if (kind === null) return [];
      return [{ kind, sendAt: row.sendAt, ...reminderDisplay(row, timestamp) }];
    });
  }

  return { alignTicketReminders, alignForApplication, remindersForApplication };
}
