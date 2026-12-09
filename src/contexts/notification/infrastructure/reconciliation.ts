import type { GroupDatabase, GroupStatement } from "../../group/index.ts";

export type ReminderReconciliationSummary = {
  processed: number;
  sent: number;
  held: number;
  remaining: number;
};

type CandidateRow = {
  id: string;
  userId: string;
  sendAt: number;
  attempts: number;
};

type SendLogRow = {
  subscriptionId: string;
  attemptNo: number;
  sentAt: number;
};

type SubscriptionRow = { id: string };

type ReconciliationQueryBudget = {
  remaining: () => number;
  hold: (count: number) => boolean;
  release: (count: number) => void;
};

const reminderReconciliationQueryCost = 3;

export function notificationReconciliation({ db, sendLogDb, now = Date.now }: {
  db: GroupDatabase;
  sendLogDb: GroupDatabase;
  now?: () => number;
}) {
  async function reconcileReminder(row: CandidateRow): Promise<"sent" | "held"> {
    const { results: subscriptions } = await db.prepare(`SELECT id FROM notification_push_subscriptions
      WHERE user_id = ? AND (expires_at IS NULL OR expires_at > ?) ORDER BY created_at, id`).bind(row.userId, now())
      .all<SubscriptionRow>();
    const { results: logs } = await sendLogDb.prepare(`SELECT push_subscription_id AS subscriptionId, attempt_no AS attemptNo, sent_at AS sentAt
      FROM send_log WHERE reminder_id = ? AND send_at = ? ORDER BY sent_at, push_subscription_id`).bind(row.id, row.sendAt)
      .all<SendLogRow>();
    const subscriptionIds = new Set(subscriptions.map((subscription) => subscription.id));
    const usefulLogs = logs.filter((log) => subscriptionIds.has(log.subscriptionId));
    const deliveredIds = new Set(usefulLogs.map((log) => log.subscriptionId));
    const allDelivered = subscriptions.length === 0 || subscriptions.every((subscription) => deliveredIds.has(subscription.id));
    const status = allDelivered ? "sent" : "held";
    const sentAt = usefulLogs.length === 0 ? null : Math.min(...usefulLogs.map((log) => log.sentAt));
    const statements: GroupStatement[] = [];
    for (const log of usefulLogs) {
      statements.push(
        db.prepare(`INSERT INTO notification_reminder_deliveries
          (reminder_id, push_subscription_id, attempt_no, status, attempted_at)
          VALUES (?, ?, ?, 'sent', ?)
          ON CONFLICT (reminder_id, push_subscription_id) DO UPDATE SET
            attempt_no = excluded.attempt_no, status = 'sent', attempted_at = excluded.attempted_at`)
          .bind(row.id, log.subscriptionId, log.attemptNo, log.sentAt),
        db.prepare("UPDATE notification_push_subscriptions SET last_failed_at = NULL WHERE id = ?").bind(log.subscriptionId),
      );
    }
    statements.push(db.prepare(`UPDATE notification_reminders
      SET status = ?, sent_at = ?, retry_at = NULL, claimed_at = NULL
      WHERE id = ? AND status IN ('scheduled', 'sending') AND send_at = ?`).bind(status, sentAt, row.id, row.sendAt));
    await db.batch(statements);
    return status;
  }

  async function reconcileReminderBatch(pausedAt: number, queryBudget?: ReconciliationQueryBudget): Promise<ReminderReconciliationSummary> {
    const heldCountQuery = queryBudget?.hold(1) ?? false;
    if (queryBudget !== undefined && !heldCountQuery) return { processed: 0, sent: 0, held: 0, remaining: 1 };
    let candidates: CandidateRow[] = [];
    try {
      const available = queryBudget?.remaining() ?? Number.POSITIVE_INFINITY;
      const capacity = Math.max(0, Math.floor((available - 1) / reminderReconciliationQueryCost));
      if (queryBudget === undefined || capacity > 0) {
        const limit = queryBudget === undefined ? -1 : capacity;
        const rows = await db.prepare(`SELECT id, user_id AS userId, send_at AS sendAt, attempts
          FROM notification_reminders
          WHERE status IN ('scheduled', 'sending') AND send_at <= ?
          ORDER BY send_at, id LIMIT ?`).bind(pausedAt, limit).all<CandidateRow>();
        candidates = rows.results;
      }
    } finally {
      if (heldCountQuery) queryBudget?.release(1);
    }
    let sent = 0;
    let held = 0;
    for (const candidate of candidates) {
      const result = await reconcileReminder(candidate);
      if (result === "sent") sent += 1;
      else held += 1;
    }
    const count = await db.prepare(`SELECT count(*) AS count FROM notification_reminders
      WHERE status IN ('scheduled', 'sending') AND send_at <= ?`).bind(pausedAt).first<{ count: number }>();
    return { processed: candidates.length, sent, held, remaining: Number(count?.count ?? 0) };
  }

  async function countDueReminderWork(pausedAt: number) {
    const count = await db.prepare(`SELECT count(*) AS count FROM notification_reminders
      WHERE status IN ('scheduled', 'sending') AND send_at <= ?`).bind(pausedAt).first<{ count: number }>();
    return Number(count?.count ?? 0);
  }

  return { reconcileReminderBatch, countDueReminderWork };
}

export type HeldReminder = {
  id: string;
  applicantDisplayName: string;
  kind: string;
  sendAt: number;
  concertTitle: string;
};

export type HeldReminderDecision = {
  id: string;
  status: "scheduled" | "sending" | "sent" | "canceled" | "held";
  recoverUntil: number;
};

const reminderKinds = ["result", "payment:eve", "payment:3h", "pickup"] as const;

function kindFromDedupeKey(applicationId: string, dedupeKey: string) {
  for (const kind of reminderKinds) {
    if (dedupeKey === `ticket:${applicationId}:${kind}`) return kind;
  }
  return "unknown";
}

export function heldReminderService({ db, now = Date.now }: { db: GroupDatabase; now?: () => number }) {
  async function listHeldReminders(groupId: string): Promise<HeldReminder[]> {
    const { results } = await db.prepare(`SELECT r.id, r.user_id AS userId, r.dedupe_key AS dedupeKey,
        r.send_at AS sendAt, u.display_name AS applicantDisplayName, a.id AS applicationId, c.title AS concertTitle
      FROM notification_reminders r
      JOIN ticket_ticket_applications a ON r.url = '/groups/' || a.group_id || '/ticket-applications/' || a.id
      JOIN catalog_concerts c ON c.id = a.concert_id
      JOIN groups_users u ON u.id = r.user_id
      WHERE a.group_id = ? AND r.status = 'held'
      ORDER BY r.send_at, r.id`).bind(groupId)
      .all<HeldReminder & { userId: string; dedupeKey: string; applicationId: string }>();
    return results.map((row) => ({
      id: row.id,
      applicantDisplayName: row.applicantDisplayName,
      kind: kindFromDedupeKey(row.applicationId, row.dedupeKey),
      sendAt: row.sendAt,
      concertTitle: row.concertTitle,
    }));
  }

  type StoredHeldRow = {
    id: string;
    userId: string;
    dedupeKey: string;
    status: HeldReminderDecision["status"];
    attempts: number;
    recoverUntil: number;
    groupId: string;
  };

  async function readReminder(groupId: string, reminderId: string) {
    return await db.prepare(`SELECT r.id, r.user_id AS userId, r.dedupe_key AS dedupeKey, r.status, r.attempts,
        r.recover_until AS recoverUntil, a.group_id AS groupId
      FROM notification_reminders r
      JOIN ticket_ticket_applications a ON r.url = '/groups/' || a.group_id || '/ticket-applications/' || a.id
      WHERE a.group_id = ? AND r.id = ?`).bind(groupId, reminderId).first<StoredHeldRow>();
  }

  async function decideHeldReminder({ groupId, reminderId, decision, ownerUserId }: {
    groupId: string;
    reminderId: string;
    decision: "send" | "cancel";
    ownerUserId: string;
  }): Promise<HeldReminderDecision | null> {
    const row = await readReminder(groupId, reminderId);
    if (row === null) return null;
    if (row.status !== "held") return { id: row.id, status: row.status, recoverUntil: row.recoverUntil };
    const send = decision === "send" && !row.dedupeKey.startsWith("history:");
    const nextStatus = send ? row.attempts === 0 ? "scheduled" : "sending" : "canceled";
    const nextRecoverUntil = send ? now() + 60 * 60_000 : row.recoverUntil;
    await db.batch([
      db.prepare(`INSERT INTO write_guards (ok) SELECT 0 WHERE NOT EXISTS (
        SELECT 1 FROM groups_groups g
        JOIN groups_members m ON m.group_id = g.id AND m.user_id = ? AND m.status = 'active'
        JOIN groups_users u ON u.id = m.user_id AND u.status = 'active'
        WHERE g.id = ? AND g.status = 'active' AND g.owner_user_id = ?
      )`).bind(ownerUserId, groupId, ownerUserId),
      db.prepare(`UPDATE notification_reminders
        SET status = ?, recover_until = ?, retry_at = NULL, claimed_at = NULL
        WHERE id = ? AND status = 'held'`).bind(nextStatus, nextRecoverUntil, reminderId),
    ]);
    const updated = await readReminder(groupId, reminderId);
    if (updated === null) return null;
    return { id: updated.id, status: updated.status, recoverUntil: updated.recoverUntil };
  }

  return { listHeldReminders, decideHeldReminder };
}
