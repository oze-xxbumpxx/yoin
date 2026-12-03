import { defineScheduled } from "void";
import { deleteAbandonedAuthUsers, groupRecovery, primaryDatabase } from "../src/contexts/group/index.ts";
import type { GroupDatabase } from "../src/contexts/group/index.ts";

export const cron = "* * * * *";

export default defineScheduled(async (_controller, env) => {
  const db = primaryDatabase(env.DB as GroupDatabase);
  await groupRecovery({
    db,
    sendLogDb: primaryDatabase(env.SEND_LOG_DB as GroupDatabase),
    secrets: {
      auth: env.BETTER_AUTH_SECRET as string,
      recovery: env.RECOVERY_TOKEN_SECRET as string,
    },
  }).runMaintenance();
  await deleteAbandonedAuthUsers(db, () => Date.now());
});
