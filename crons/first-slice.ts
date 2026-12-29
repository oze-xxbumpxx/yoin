import "../src/install-error-log-redaction.ts";
import { defineScheduled } from "void";
import { deleteAbandonedAuthUsers, groupRecovery, primaryDatabase } from "../src/contexts/group/index.ts";
import { cleanupExpiredUploads, processImageConfirmations, processImageDeletions } from "../src/contexts/merch/index.ts";
import type { MerchImageCleanupDependencies } from "../src/contexts/merch/index.ts";
import { notificationSender } from "../src/contexts/notification/index.ts";
import { d1Reconciliation } from "../src/d1-reconciliation.ts";
import { runErasureCron } from "../src/erasure-cron.ts";
import type { ErasureQueueProducer } from "../src/erasure-cron.ts";
import type { GroupDatabase } from "../src/contexts/group/index.ts";

export const cron = "* * * * *";

export default defineScheduled(async (_controller, env) => {
  const db = primaryDatabase(env.DB as GroupDatabase);
  const sendLogDb = primaryDatabase(env.SEND_LOG_DB as GroupDatabase);
  const cleanup = new Date(Date.now()).getUTCMinutes() === 0;
  const failures: string[] = [];
  async function step(label: string, run: () => Promise<unknown>) {
    try {
      await run();
    } catch {
      failures.push(label);
      console.error(label);
    }
  }

  let open = false;
  await step("d1_reconciliation_failed", async () => {
    const result = await d1Reconciliation({
      db,
      sendLogDb,
      secrets: {
        auth: env.BETTER_AUTH_SECRET as string,
        recovery: env.RECOVERY_TOKEN_SECRET as string,
      },
      queue: env.QUEUE_ERASURE as Parameters<typeof d1Reconciliation>[0]["queue"],
    }).advance(typeof env.MAINTENANCE === "string" ? env.MAINTENANCE : undefined);
    open = result.state === "inactive";
  });
  if (open) {
    await step("recovery_maintenance_failed", () => groupRecovery({
      db,
      sendLogDb,
      secrets: {
        auth: env.BETTER_AUTH_SECRET as string,
        recovery: env.RECOVERY_TOKEN_SECRET as string,
      },
    }).runMaintenance({ cleanup }));
    await step("notification_send_failed", () => notificationSender({
      db,
      sendLogDb,
      vapid: {
        privateKey: env.VAPID_PRIVATE_KEY as string,
        publicKey: env.VAPID_PUBLIC_KEY as string,
        subject: env.VAPID_SUBJECT as string,
      },
      appOrigin: env.APP_ORIGIN as string | undefined,
    }).sendDueReminders({ cleanup }));
    if (cleanup) await step("registration_cleanup_failed", () => deleteAbandonedAuthUsers(db, () => Date.now()));
    await step("merch_image_cleanup_failed", async () => {
      const storage = env.STORAGE as MerchImageCleanupDependencies["storage"];
      await processImageDeletions({ db, storage });
      await processImageConfirmations({ db, storage });
      await cleanupExpiredUploads({ db });
    });
    await step("erasure_cron_failed", () => runErasureCron({
      db,
      sendLogDb,
      storage: env.STORAGE as MerchImageCleanupDependencies["storage"],
      queue: env.QUEUE_ERASURE as ErasureQueueProducer,
      logFailedJobs: cleanup,
    }));
  }
  if (failures.length > 0) throw new Error("first_slice_cron_failed");
});
