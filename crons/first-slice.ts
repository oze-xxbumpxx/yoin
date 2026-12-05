import { defineScheduled } from "void";
import { deleteAbandonedAuthUsers, groupRecovery, primaryDatabase } from "../src/contexts/group/index.ts";
import { notificationSender } from "../src/contexts/notification/index.ts";
import type { GroupDatabase } from "../src/contexts/group/index.ts";

export const cron = "* * * * *";

export default defineScheduled(async (_controller, env) => {
  const db = primaryDatabase(env.DB as GroupDatabase);
  const cleanup = new Date(Date.now()).getUTCMinutes() === 0;
  await notificationSender({
    db,
    sendLogDb: primaryDatabase(env.SEND_LOG_DB as GroupDatabase),
    vapid: {
      privateKey: env.VAPID_PRIVATE_KEY as string,
      subject: env.VAPID_SUBJECT as string,
    },
  }).sendDueReminders({ cleanup });
  await groupRecovery({
    db,
    sendLogDb: primaryDatabase(env.SEND_LOG_DB as GroupDatabase),
    secrets: {
      auth: env.BETTER_AUTH_SECRET as string,
      recovery: env.RECOVERY_TOKEN_SECRET as string,
    },
  }).runMaintenance({ cleanup });
  if (cleanup) await deleteAbandonedAuthUsers(db, () => Date.now());
});
