import { groupQueries } from "./infrastructure/queries.ts";
import type { GroupDatabase } from "./infrastructure/queries.ts";
import { recoveryConfirmation } from "./recovery-confirmation.ts";
import { recoveryLinks } from "./recovery-links.ts";
import { recoveryMaintenance } from "./recovery-maintenance.ts";
import type { RecoveryDeps } from "./recovery-types.ts";
import { day } from "./duration.ts";

export { recoveryRecordWindow } from "./recovery-attempts.ts";

const recoveryLinkRetention = 7 * day;
const sendLogNow = "CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)";

type RecoveryOptions = {
  db: GroupDatabase;
  sendLogDb: GroupDatabase;
  secrets: { auth: string; recovery: string };
  now?: () => number;
};

export function groupRecovery({ db, sendLogDb, secrets, now = Date.now }: RecoveryOptions) {
  const { query, guard, membership } = groupQueries(db);
  const deps: RecoveryDeps = {
    db, sendLogDb, secrets, now, query, guard, membership, day, recoveryLinkRetention, sendLogNow,
  };
  const links = recoveryLinks(deps);
  const confirmation = recoveryConfirmation(deps, {
    findLink: links.findLink,
    usableLink: links.usableLink,
  });
  const maintenance = recoveryMaintenance(deps, {
    finalizeRecovery: confirmation.finalizeRecovery,
    findRecoverySource: confirmation.findRecoverySource,
    completeRevocation: confirmation.completeRevocation,
    abortRevocation: confirmation.abortRevocation,
    deleteOldCredentials: confirmation.deleteOldCredentials,
  });
  return {
    issueRecoveryLink: links.issueRecoveryLink,
    readRecoveryLink: links.readRecoveryLink,
    resolveUser: confirmation.resolveUser,
    writeRegisteredCredentials: confirmation.writeRegisteredCredentials,
    finalizeRecovery: confirmation.finalizeRecovery,
    readMemberResult: confirmation.readMemberResult,
    readOwnerResult: confirmation.readOwnerResult,
    findRecoverySource: confirmation.findRecoverySource,
    runMaintenance: maintenance.runMaintenance,
    cleanupExpiredAttempts: maintenance.cleanupExpiredAttempts,
    cleanupFinishedRecoveryLinks: maintenance.cleanupFinishedRecoveryLinks,
    cleanupFinishedRevocations: maintenance.cleanupFinishedRevocations,
    resumePendingRevocations: maintenance.resumePendingRevocations,
    mainRecoveryComplete: maintenance.mainRecoveryComplete,
    reconcileRevocationsAfterRollback: maintenance.reconcileRevocationsAfterRollback,
  };
}
