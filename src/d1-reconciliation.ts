import { groupRecovery } from "./contexts/group/index.ts";
import type { GroupDatabase } from "./contexts/group/index.ts";
import { notificationReconciliation } from "./contexts/notification/index.ts";
import type { ReminderReconciliationSummary } from "./contexts/notification/index.ts";
import { markMaintenanceReconciled, readMaintenanceControl, recordMaintenancePause } from "./maintenance-control.ts";

export type D1ReconciliationState = "inactive" | "maintenance" | "reconciling" | "reconciled";

export type D1ReconciliationResult = {
  state: D1ReconciliationState;
  recovery: {
    processed: number;
    completed: number;
    aborted: number;
    attention: number;
    remaining: number;
  } | null;
  reminders: ReminderReconciliationSummary | null;
};

export function d1Reconciliation({ db, sendLogDb, secrets, now = Date.now, batchLimit = 20 }: {
  db: GroupDatabase;
  sendLogDb: GroupDatabase;
  secrets: { auth: string; recovery: string };
  now?: () => number;
  batchLimit?: number;
}) {
  async function advance(maintenance: string | undefined): Promise<D1ReconciliationResult> {
    const timestamp = now();
    if (maintenance === "1") {
      await recordMaintenancePause(sendLogDb, timestamp);
      return { state: "maintenance", recovery: null, reminders: null };
    }
    const control = await readMaintenanceControl(sendLogDb);
    if (control === null || control.pausedAt === null || control.reconciledAt !== null) {
      return { state: "inactive", recovery: null, reminders: null };
    }
    const recovery = groupRecovery({ db, sendLogDb, secrets, now });
    const recoveryResult = await recovery.reconcileRevocationsAfterRollback(batchLimit);
    const reminderLimit = Math.max(0, batchLimit - recoveryResult.processed);
    const reminders = notificationReconciliation({ db, sendLogDb, now });
    const reminderResult = await reminders.reconcileReminderBatch(control.pausedAt, reminderLimit);
    if (recoveryResult.remaining === 0 && reminderResult.remaining === 0) {
      await markMaintenanceReconciled(sendLogDb, timestamp);
      return { state: "reconciled", recovery: recoveryResult, reminders: reminderResult };
    }
    return { state: "reconciling", recovery: recoveryResult, reminders: reminderResult };
  }

  return { advance };
}
