import { defineScheduled } from "void";
import { deleteAbandonedAuthUsers, groupRecovery, primaryDatabase } from "../src/contexts/group/index.ts";
import { notificationSender } from "../src/contexts/notification/index.ts";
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
  }).sendDueReminders({ cleanup }));
  if (cleanup) await step("registration_cleanup_failed", () => deleteAbandonedAuthUsers(db, () => Date.now()));
  if (failures.length > 0) throw new Error("first_slice_cron_failed");
});
