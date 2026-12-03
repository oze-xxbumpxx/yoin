import type { GroupDatabase, GroupStatement } from "./infrastructure/queries.ts";
import type { RecoveryAttempt } from "./recovery-attempts.ts";

type SqlValue = string | number | null;

export type RecoveryPasskeyRow = {
  id: string;
  name: string | null;
  publicKey: string;
  userId: string;
  credentialID: string;
  counter: number;
  deviceType: string;
  backedUp: boolean;
  transports: string | null;
  createdAt: number | null;
  aaguid: string | null;
};

export type RecoverySessionRow = {
  id: string;
  expiresAt: number;
  token: string;
  createdAt: number;
  updatedAt: number;
  ipAddress: string | null;
  userAgent: string | null;
  userId: string;
  registrationTicketId: string | null;
  recoveryId: string;
};

export type LinkRow = {
  id: string; userId: string; groupId: string; createdBy: string; expiresAt: number;
  usedAt: number | null; revokedAt: number | null; recoveryAttempts: string; completedRecoveryId: string | null;
  displayName: string; authUserId: string; userStatus: string; groupStatus: string; groupOwnerUserId: string;
  targetMemberStatus: string | null; ownerMemberStatus: string | null; ownerUserStatus: string | null;
  setupOwnerUserId: string | null;
};

export type RecoverySource = {
  kind: "member" | "owner";
  recoveryId: string;
  userId: string;
  authUserId: string;
  recoveryLinkId: string | null;
  attempt: RecoveryAttempt;
  link: LinkRow | null;
};

export type RecoveryDeps = {
  db: GroupDatabase;
  sendLogDb: GroupDatabase;
  secrets: { auth: string; recovery: string };
  now: () => number;
  query: (sql: string, ...values: SqlValue[]) => GroupStatement;
  guard: (condition: string, ...values: SqlValue[]) => GroupStatement;
  membership: string;
  day: number;
  recoveryLinkRetention: number;
  sendLogNow: string;
};
