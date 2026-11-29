import { defineEnv, string } from "void/env";

export const secretSchema = {
  BETTER_AUTH_SECRET: string(),
  INVITE_TOKEN_SECRET: string(),
  RECOVERY_TOKEN_SECRET: string(),
  SETUP_PASSPHRASE: string(),
  VAPID_PRIVATE_KEY: string(),
  VAPID_SUBJECT: string(),
  MAINTENANCE: string(),
};

export default defineEnv(secretSchema);
