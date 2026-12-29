import { groupQueries, isGuardFailure } from "../../group/index.ts";
import type { GroupDatabase } from "../../group/index.ts";
import { prepareVapidCredentials, sendWebPush } from "./web-push.ts";
import type { PushMessage, PushSendResult, PreparedVapidCredentials, VapidCredentials } from "./web-push.ts";

const minute = 60_000;
const reminderClaimTimeout = 10 * minute;
const reminderRetryDelay = 5 * minute;
const sendLogRetention = 90 * 24 * 60 * minute;

type ReminderClaimRow = {
  id: string;
  userId: string;
  sendAt: number;
  attempts: number;
  retryAt: number | null;
  recoverUntil: number;
  title: string;
  body: string;
  url: string | null;
  status: string;
  claimedAt: number | null;
  sentAt: number | null;
};

type SubscriptionTarget = {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
};

type DeliveryRow = {
  pushSubscriptionId: string;
  attemptNo: number;
  status: "sent" | "failed" | "gone";
  attemptedAt: number;
};

export type NotificationSendSummary = {
  claimed: number;
  attemptedDevices: number;
  completed: number;
  continued: number;
  retryScheduled: number;
  lostClaims: number;
  expiredWhileSending: number;
  sendLogFailures: number;
  deletedSendLogs: number;
  deletedExpiredSubscriptions: number;
};

function emptySummary(): NotificationSendSummary {
  return {
    claimed: 0, attemptedDevices: 0, completed: 0, continued: 0, retryScheduled: 0,
    lostClaims: 0, expiredWhileSending: 0, sendLogFailures: 0, deletedSendLogs: 0, deletedExpiredSubscriptions: 0,
  };
}

export function notificationSender({ db, sendLogDb, vapid, now = () => Date.now(), fetchImplementation = fetch,
  claimLimit = 3, deviceLimit = 5, appOrigin }: {
  db: GroupDatabase;
  sendLogDb: GroupDatabase;
  vapid: VapidCredentials;
  now?: () => number;
  fetchImplementation?: typeof fetch;
  claimLimit?: number;
  deviceLimit?: number;
  appOrigin?: string;
}) {
  const { query, guard } = groupQueries(db);

  async function candidates(timestamp: number): Promise<ReminderClaimRow[]> {
    const rows = await query(`SELECT id, user_id AS userId, send_at AS sendAt, attempts, retry_at AS retryAt,
      recover_until AS recoverUntil, title, body, url, status, claimed_at AS claimedAt, sent_at AS sentAt
      FROM notification_reminders
      WHERE
        (status = 'scheduled' AND recover_until > ? AND send_at <= ? AND attempts < 4) OR
        (status = 'sending' AND (
          (claimed_at IS NULL AND retry_at IS NULL) OR
          (claimed_at IS NULL AND retry_at <= ? AND attempts < 4) OR
          (claimed_at IS NOT NULL AND claimed_at < ?) OR
          (claimed_at IS NULL AND recover_until <= ?)
        ))
      ORDER BY send_at, id LIMIT 25`, timestamp, timestamp, timestamp, timestamp - reminderClaimTimeout, timestamp)
      .all<ReminderClaimRow>();
    return rows.results;
  }

  async function claim(id: string, timestamp: number): Promise<ReminderClaimRow | null> {
    return query(`UPDATE notification_reminders SET
        status = 'sending', claimed_at = ?, retry_at = NULL,
        attempts = CASE WHEN status = 'scheduled' OR (claimed_at IS NULL AND retry_at IS NOT NULL AND recover_until > ?)
          THEN attempts + 1 ELSE attempts END
      WHERE id = ? AND (
        (status = 'scheduled' AND recover_until > ? AND send_at <= ? AND attempts < 4) OR
        (status = 'sending' AND (
          (claimed_at IS NULL AND retry_at IS NULL) OR
          (claimed_at IS NULL AND retry_at <= ? AND attempts < 4) OR
          (claimed_at IS NOT NULL AND claimed_at < ?) OR
          (claimed_at IS NULL AND recover_until <= ?)
        ))
      )
      RETURNING id, user_id AS userId, send_at AS sendAt, attempts, retry_at AS retryAt,
        recover_until AS recoverUntil, title, body, url, status, claimed_at AS claimedAt, sent_at AS sentAt`,
      timestamp, timestamp, id, timestamp, timestamp, timestamp, timestamp - reminderClaimTimeout, timestamp)
      .first<ReminderClaimRow>();
  }

  async function targets(reminder: ReminderClaimRow): Promise<SubscriptionTarget[]> {
    const subscriptions = await query(`SELECT id, endpoint, p256dh, auth FROM notification_push_subscriptions
      WHERE user_id = ? AND (expires_at IS NULL OR expires_at > ?) ORDER BY created_at, id`, reminder.userId, now())
      .all<SubscriptionTarget>();
    if (subscriptions.results.length === 0) return [];
    const deliveries = await query(`SELECT push_subscription_id AS pushSubscriptionId, attempt_no AS attemptNo, status, attempted_at AS attemptedAt
      FROM notification_reminder_deliveries WHERE reminder_id = ?`, reminder.id).all<DeliveryRow>();
    const sentLogRows = await sendLogDb.prepare(`SELECT push_subscription_id AS pushSubscriptionId FROM send_log
      WHERE reminder_id = ? AND send_at = ?`).bind(reminder.id, reminder.sendAt).all<{ pushSubscriptionId: string }>();
    const terminal = new Set<string>();
    const failedThisAttempt = new Set<string>();
    for (const row of deliveries.results) {
      if (row.status === "sent" || row.status === "gone") terminal.add(row.pushSubscriptionId);
      if (row.status === "failed" && row.attemptNo === reminder.attempts) failedThisAttempt.add(row.pushSubscriptionId);
    }
    const alreadyLogged = new Set(sentLogRows.results.map((row) => row.pushSubscriptionId));
    return subscriptions.results.filter((subscription) =>
      !terminal.has(subscription.id) && !failedThisAttempt.has(subscription.id) && !alreadyLogged.has(subscription.id));
  }

  async function stillOwned(reminder: ReminderClaimRow, timestamp: number): Promise<"owned" | "lost" | "expired"> {
    const row = await query(`SELECT status, claimed_at AS claimedAt, recover_until AS recoverUntil FROM notification_reminders WHERE id = ?`, reminder.id)
      .first<{ status: string; claimedAt: number | null; recoverUntil: number }>();
    if (row === null || row.status !== "sending" || row.claimedAt !== reminder.claimedAt) return "lost";
    return row.recoverUntil > timestamp ? "owned" : "expired";
  }

  function deliveryUpsert(reminder: ReminderClaimRow, subscriptionId: string, result: PushSendResult, attemptedAt: number) {
    return query(`INSERT INTO notification_reminder_deliveries
        (reminder_id, push_subscription_id, attempt_no, status, attempted_at)
      SELECT ?, ?, ?, ?, ?
      WHERE EXISTS (SELECT 1 FROM notification_push_subscriptions WHERE id = ?)
      ON CONFLICT (reminder_id, push_subscription_id)
      DO UPDATE SET status = excluded.status, attempt_no = excluded.attempt_no, attempted_at = excluded.attempted_at`,
      reminder.id, subscriptionId, reminder.attempts, result, attemptedAt, subscriptionId);
  }

  function ownershipGuard(reminder: ReminderClaimRow) {
    return guard("SELECT 1 FROM notification_reminders WHERE id = ? AND status = 'sending' AND claimed_at = ?", reminder.id, reminder.claimedAt);
  }

  async function stillClaimed(reminder: ReminderClaimRow): Promise<boolean> {
    const row = await query("SELECT status, claimed_at AS claimedAt FROM notification_reminders WHERE id = ?", reminder.id)
      .first<{ status: string; claimedAt: number | null }>();
    return row !== null && row.status === "sending" && row.claimedAt === reminder.claimedAt;
  }

  async function recordSuccess(reminder: ReminderClaimRow, subscription: SubscriptionTarget, attemptedAt: number): Promise<"recorded" | "send_log_failed" | "lost"> {
    try {
      await sendLogDb.prepare(`INSERT OR IGNORE INTO send_log (reminder_id, push_subscription_id, attempt_no, sent_at, send_at)
        VALUES (?, ?, ?, ?, ?)`).bind(reminder.id, subscription.id, reminder.attempts, attemptedAt, reminder.sendAt).all();
    } catch {
      return "send_log_failed";
    }
    try {
      await db.batch([
        ownershipGuard(reminder),
        deliveryUpsert(reminder, subscription.id, "sent", attemptedAt),
        query("UPDATE notification_push_subscriptions SET last_failed_at = NULL WHERE id = ?", subscription.id),
      ]);
      return "recorded";
    } catch (error) {
      if (isGuardFailure(error)) return "lost";
      throw error;
    }
  }

  async function recordFailure(reminder: ReminderClaimRow, subscription: SubscriptionTarget, result: "failed" | "gone", attemptedAt: number): Promise<boolean> {
    const statements = [
      ownershipGuard(reminder),
      deliveryUpsert(reminder, subscription.id, result, attemptedAt),
    ];
    if (result === "gone") {
      statements.push(query("DELETE FROM notification_push_subscriptions WHERE id = ?", subscription.id));
    }
    try {
      await db.batch(statements);
      return true;
    } catch (error) {
      if (isGuardFailure(error)) return false;
      throw error;
    }
  }

  async function releaseForContinuation(reminder: ReminderClaimRow, timestamp: number): Promise<boolean> {
    const updated = await query(`UPDATE notification_reminders SET claimed_at = NULL
      WHERE id = ? AND status = 'sending' AND claimed_at = ? AND recover_until > ? RETURNING id`,
      reminder.id, reminder.claimedAt, timestamp).first<{ id: string }>();
    return updated !== null;
  }

  async function finishRound(reminder: ReminderClaimRow, timestamp: number, stopSending = false): Promise<"retry" | "completed" | "continued" | "lost"> {
    if (!await stillClaimed(reminder)) return "lost";
    const remaining = await targets(reminder);
    if (remaining.length > 0 && !stopSending && reminder.recoverUntil > timestamp) {
      return await releaseForContinuation(reminder, timestamp) ? "continued" : "lost";
    }
    const rows = await query(`SELECT push_subscription_id AS pushSubscriptionId, attempt_no AS attemptNo, status, attempted_at AS attemptedAt
      FROM notification_reminder_deliveries WHERE reminder_id = ?`, reminder.id).all<DeliveryRow>();
    const latestBySubscription = new Map<string, DeliveryRow>();
    for (const row of rows.results) {
      const current = latestBySubscription.get(row.pushSubscriptionId);
      if (current === undefined || row.attemptNo > current.attemptNo) latestBySubscription.set(row.pushSubscriptionId, row);
    }
    const failed = [...latestBySubscription.values()].filter((row) => row.status === "failed");
    const failedThisAttempt = rows.results.filter((row) => row.status === "failed" && row.attemptNo === reminder.attempts);
    if (failedThisAttempt.length > 0 && reminder.attempts < 4 && timestamp + reminderRetryDelay < reminder.recoverUntil) {
      const updated = await query(`UPDATE notification_reminders SET retry_at = ?, claimed_at = NULL
        WHERE id = ? AND status = 'sending' AND claimed_at = ? RETURNING id`, timestamp + reminderRetryDelay, reminder.id, reminder.claimedAt)
        .first<{ id: string }>();
      return updated === null ? "lost" : "retry";
    }
    const loggedTimes = await sendLogDb.prepare(`SELECT sent_at AS sentAt FROM send_log
      WHERE reminder_id = ? AND send_at = ?`).bind(reminder.id, reminder.sendAt).all<{ sentAt: number }>();
    const sentTimes = [
      ...rows.results.filter((row) => row.status === "sent").map((row) => row.attemptedAt),
      ...loggedTimes.results.map((row) => row.sentAt),
    ];
    const sentAt = sentTimes.length === 0 ? null : Math.min(...sentTimes);
    const statements = [
      ownershipGuard(reminder),
      query(`UPDATE notification_reminders SET status = 'sent', sent_at = ?, retry_at = NULL, claimed_at = NULL
        WHERE id = ?`, sentAt, reminder.id),
      ...failed.map((row) => query("UPDATE notification_push_subscriptions SET last_failed_at = ? WHERE id = ?", row.attemptedAt, row.pushSubscriptionId)),
    ];
    try {
      await db.batch(statements);
      return "completed";
    } catch (error) {
      if (isGuardFailure(error)) return "lost";
      throw error;
    }
  }

  async function recordLoggedSuccesses(reminder: ReminderClaimRow): Promise<boolean> {
    const rows = await sendLogDb.prepare(`SELECT push_subscription_id AS pushSubscriptionId, attempt_no AS attemptNo, sent_at AS sentAt
      FROM send_log WHERE reminder_id = ? AND send_at = ? ORDER BY attempt_no`).bind(reminder.id, reminder.sendAt)
      .all<{ pushSubscriptionId: string; attemptNo: number; sentAt: number }>();
    for (const row of rows.results) {
      const existing = await query(`SELECT status FROM notification_reminder_deliveries
        WHERE reminder_id = ? AND push_subscription_id = ?`, reminder.id, row.pushSubscriptionId)
        .first<{ status: string }>();
      if (existing?.status === "sent") continue;
      const subscription = await query("SELECT 1 FROM notification_push_subscriptions WHERE id = ?", row.pushSubscriptionId).first();
      if (subscription === null) continue;
      try {
        await db.batch([
          ownershipGuard(reminder),
          query(`INSERT INTO notification_reminder_deliveries
              (reminder_id, push_subscription_id, attempt_no, status, attempted_at)
            SELECT ?, ?, ?, 'sent', ?
            WHERE EXISTS (SELECT 1 FROM notification_push_subscriptions WHERE id = ?)
            ON CONFLICT (reminder_id, push_subscription_id)
            DO UPDATE SET status = 'sent', attempt_no = excluded.attempt_no, attempted_at = excluded.attempted_at`,
            reminder.id, row.pushSubscriptionId, row.attemptNo, row.sentAt, row.pushSubscriptionId),
          query("UPDATE notification_push_subscriptions SET last_failed_at = NULL WHERE id = ?", row.pushSubscriptionId),
        ]);
      } catch (error) {
        if (isGuardFailure(error)) return false;
        throw error;
      }
    }
    return true;
  }

  async function processReminder(reminder: ReminderClaimRow, remainingDeviceSlots: number, summary: NotificationSendSummary,
    preparedVapid: PreparedVapidCredentials): Promise<number> {
    if (!await recordLoggedSuccesses(reminder)) {
      summary.lostClaims += 1;
      return 0;
    }
    const eligible = await targets(reminder);
    const selected = eligible.slice(0, remainingDeviceSlots);
    let attempted = 0;
    for (const subscription of selected) {
      const timestamp = now();
      const ownership = await stillOwned(reminder, timestamp);
      if (ownership === "lost") {
        summary.lostClaims += 1;
        return attempted;
      }
      if (ownership === "expired") {
        summary.expiredWhileSending += 1;
        const outcome = await finishRound(reminder, now(), true);
        if (outcome === "completed") summary.completed += 1;
        if (outcome === "lost") summary.lostClaims += 1;
        return attempted;
      }
      const existingSubscription = await query("SELECT 1 FROM notification_push_subscriptions WHERE id = ?", subscription.id).first();
      if (existingSubscription === null) continue;
      let result: PushSendResult;
      try {
        result = await sendWebPush(subscription, {
          title: reminder.title, body: reminder.body, url: reminder.url,
        } satisfies PushMessage, preparedVapid, timestamp, (reminder.recoverUntil - timestamp) / 1000, fetchImplementation, appOrigin);
      } catch {
        result = "failed";
      }
      attempted += 1;
      summary.attemptedDevices += 1;
      const attemptedAt = now();
      if (result === "sent") {
        const recorded = await recordSuccess(reminder, subscription, attemptedAt);
        if (recorded === "send_log_failed") {
          summary.sendLogFailures += 1;
          return attempted;
        }
        if (recorded === "lost") {
          summary.lostClaims += 1;
          return attempted;
        }
      } else if (!await recordFailure(reminder, subscription, result, attemptedAt)) {
        summary.lostClaims += 1;
        return attempted;
      }
    }
    const outcome = await finishRound(reminder, now());
    if (outcome === "completed") summary.completed += 1;
    if (outcome === "continued") summary.continued += 1;
    if (outcome === "retry") summary.retryScheduled += 1;
    if (outcome === "lost") summary.lostClaims += 1;
    return attempted;
  }

  async function cleanupNotificationRecords(timestamp: number): Promise<{ sendLogs: number; expiredSubscriptions: number }> {
    const cutoff = timestamp - sendLogRetention;
    const sendLogs = await sendLogDb.prepare("DELETE FROM send_log WHERE sent_at < ? RETURNING reminder_id")
      .bind(cutoff).all<{ reminder_id: string }>();
    const expiredSubscriptions = await query(`DELETE FROM notification_push_subscriptions
      WHERE expires_at IS NOT NULL AND expires_at <= ? RETURNING id`, timestamp).all<{ id: string }>();
    return { sendLogs: sendLogs.results.length, expiredSubscriptions: expiredSubscriptions.results.length };
  }

  async function sendDueReminders({ cleanup = true }: { cleanup?: boolean } = {}): Promise<NotificationSendSummary> {
    const summary = emptySummary();
    const control = await sendLogDb.prepare("SELECT paused_at AS pausedAt, reconciled_at AS reconciledAt FROM control WHERE id = 1")
      .first<{ pausedAt: number | null; reconciledAt: number | null }>();
    if (control?.pausedAt != null && control.reconciledAt === null) return summary;
    let preparedVapid: PreparedVapidCredentials | null = null;
    while (summary.claimed < claimLimit && summary.attemptedDevices < deviceLimit) {
      const timestamp = now();
      const candidateRows = await candidates(timestamp);
      if (candidateRows.length === 0) break;
      preparedVapid ??= await prepareVapidCredentials(vapid);
      let claimed: ReminderClaimRow | null = null;
      for (const candidate of candidateRows) {
        claimed = await claim(candidate.id, timestamp);
        if (claimed !== null) break;
      }
      if (claimed === null) break;
      summary.claimed += 1;
      await processReminder(claimed, deviceLimit - summary.attemptedDevices, summary, preparedVapid);
    }
    if (cleanup) {
      const deleted = await cleanupNotificationRecords(now());
      summary.deletedSendLogs = deleted.sendLogs;
      summary.deletedExpiredSubscriptions = deleted.expiredSubscriptions;
    }
    return summary;
  }

  return { sendDueReminders };
}
