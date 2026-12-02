import { defineScheduled } from "void";
import { groupRecovery, primaryDatabase } from "../src/contexts/group/index.ts";
import type { GroupDatabase } from "../src/contexts/group/index.ts";

export const cron = "* * * * *";

export default defineScheduled(async (_controller, env) => {
  await groupRecovery({
    db: primaryDatabase(env.DB as GroupDatabase),
    sendLogDb: primaryDatabase(env.SEND_LOG_DB as GroupDatabase),
    secrets: {
      auth: env.BETTER_AUTH_SECRET as string,
      recovery: env.RECOVERY_TOKEN_SECRET as string,
    },
  }).runMaintenance();
});
