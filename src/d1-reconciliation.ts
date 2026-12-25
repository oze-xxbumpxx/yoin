import { groupRecovery } from "./contexts/group/index.ts";
import type { GroupDatabase } from "./contexts/group/index.ts";
import { notificationReconciliation } from "./contexts/notification/index.ts";
import type { ReminderReconciliationSummary } from "./contexts/notification/index.ts";
import { replayErasureAfterRollback } from "./erasure-restore.ts";
import type { ErasureQueueProducer, ErasureRestoreSummary } from "./erasure-restore.ts";
import { D1QueryBudget, meteredDatabase } from "./d1-query-budget.ts";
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
  erasure: ErasureRestoreSummary | null;
};

const d1ReconciliationQueryLimit = 40;

export function d1Reconciliation({ db, sendLogDb, queue, secrets, now = Date.now, queryLimit = d1ReconciliationQueryLimit }: {
  db: GroupDatabase;
  sendLogDb: GroupDatabase;
  queue?: ErasureQueueProducer;
  secrets: { auth: string; recovery: string };
  now?: () => number;
  queryLimit?: number;
}) {
  async function advance(maintenance: string | undefined): Promise<D1ReconciliationResult> {
    const timestamp = now();
    const queryBudget = new D1QueryBudget(queryLimit);
    const meteredDb = meteredDatabase(db, queryBudget);
    const meteredSendLogDb = meteredDatabase(sendLogDb, queryBudget);
    if (maintenance === "1") {
      await recordMaintenancePause(meteredSendLogDb, timestamp);
      return { state: "maintenance", recovery: null, reminders: null, erasure: null };
    }
    const control = await readMaintenanceControl(meteredSendLogDb);
    if (control === null || control.pausedAt === null || control.reconciledAt !== null) {
      return { state: "inactive", recovery: null, reminders: null, erasure: null };
    }
    const held = queryBudget.hold(1);
    const recovery = groupRecovery({ db: meteredDb, sendLogDb: meteredSendLogDb, secrets, now });
    const recoveryResult = await recovery.reconcileRevocationsAfterRollback({
      pausedAt: control.pausedAt,
      queryBudget,
    });
    const erasureResult = await replayErasureAfterRollback({
      db: meteredDb,
      sendLogDb: meteredSendLogDb,
      queue,
      now,
      pausedAt: control.pausedAt,
      queryBudget,
    });
    const reminders = notificationReconciliation({ db: meteredDb, sendLogDb: meteredSendLogDb, now });
    const reminderResult = await reminders.reconcileReminderBatch(control.pausedAt, queryBudget);
    if (held) queryBudget.release(1);
    if (recoveryResult.remaining === 0 && erasureResult.remaining === 0 && reminderResult.remaining === 0) {
      await markMaintenanceReconciled(meteredSendLogDb, timestamp);
      return { state: "reconciled", recovery: recoveryResult, reminders: reminderResult, erasure: erasureResult };
    }
    return { state: "reconciling", recovery: recoveryResult, reminders: reminderResult, erasure: erasureResult };
  }

  return { advance };
}
