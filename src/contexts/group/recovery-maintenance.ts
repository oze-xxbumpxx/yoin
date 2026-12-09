import { GroupError } from "./group-access.ts";
import { isGuardFailure } from "./infrastructure/queries.ts";
import { parseRecoveryAttempts, recoveryRecordWindow } from "./recovery-attempts.ts";
import type { RecoveryDeps, RecoverySource } from "./recovery-types.ts";

type ReconciliationQueryBudget = {
  remaining: () => number;
};

export const revocationReconciliationQueryCosts = {
  pending: 18,
  completed: 11,
  aborted: 8,
} as const;

type MaintenanceHooks = {
  finalizeRecovery: (recoveryId: string, credentialId: string) => Promise<void>;
  findRecoverySource: (recoveryId: string) => Promise<RecoverySource | null>;
  completeRevocation: (recoveryId: string) => Promise<void>;
  abortRevocation: (recoveryId: string, reason: string) => Promise<void>;
  deleteOldCredentials: (userId: string, authUserId: string, recoveryId: string, passkeyId: string, sessionId: string) => ReturnType<RecoveryDeps["query"]>[];
};

export function recoveryMaintenance(deps: RecoveryDeps, hooks: MaintenanceHooks) {
  const { db, sendLogDb, now, query, guard, recoveryLinkRetention, sendLogNow } = deps;
  const { finalizeRecovery, findRecoverySource, completeRevocation, abortRevocation, deleteOldCredentials } = hooks;

  async function mainRecoveryComplete(recoveryId: string): Promise<boolean> {
    const complete = await query(`SELECT EXISTS(
        SELECT 1 FROM groups_recovery_links WHERE completed_recovery_id = ? AND used_at IS NOT NULL
      ) AS memberDone, EXISTS(
        SELECT 1 FROM groups_setup_state WHERE completed_recovery_id = ?
      ) AS ownerDone`, recoveryId, recoveryId).first<{ memberDone: number; ownerDone: number }>();
    return complete?.memberDone === 1 || complete?.ownerDone === 1;
  }

  async function rollbackCutoff() {
    try {
      const control = await sendLogDb.prepare(`SELECT paused_at AS pausedAt FROM control
        WHERE id = 1 AND paused_at IS NOT NULL AND reconciled_at IS NOT NULL`).first<{ pausedAt: number }>();
      return control?.pausedAt ?? null;
    } catch {
      return null;
    }
  }

  async function rollbackAttentionCount() {
    const cutoff = await rollbackCutoff();
    if (cutoff === null) return 0;
    const row = await sendLogDb.prepare(`SELECT count(*) AS count FROM revocations
      WHERE status = 'pending' AND created_at <= ?`).bind(cutoff).first<{ count: number }>();
    return Number(row?.count ?? 0);
  }

  async function resumePendingRevocations(limit = 25): Promise<{ completed: number; aborted: number }> {
    const rows = await sendLogDb.prepare(`SELECT id, kept_passkey_id AS keptPasskeyId, created_at AS createdAt FROM revocations
      WHERE status = 'pending' ORDER BY created_at LIMIT ?`).bind(limit)
      .all<{ id: string; keptPasskeyId: string; createdAt: number }>();
    const cutoff = await rollbackCutoff();
    let completed = 0;
    let aborted = 0;
    for (const row of rows.results) {
      const rollbackPending = cutoff !== null && row.createdAt <= cutoff;
      try {
        if (await mainRecoveryComplete(row.id)) {
          await completeRevocation(row.id);
          completed += 1;
          continue;
        }
        const source = await findRecoverySource(row.id);
        if (source === null) {
          if (rollbackPending) continue;
          await abortRevocation(row.id, "main_rejected");
          aborted += 1;
          continue;
        }
        const passkey = await query("SELECT id, credentialID, userId FROM auth_passkey WHERE id = ?", row.keptPasskeyId)
          .first<{ id: string; credentialID: string; userId: string }>();
        if (passkey === null || passkey.userId !== source.authUserId) {
          if (!rollbackPending) console.error("recovery_maintenance_failed");
          continue;
        }
        await finalizeRecovery(row.id, passkey.credentialID);
        completed += 1;
      } catch (error) {
        if (error instanceof GroupError && error.code === "recovery_unusable") {
          aborted += 1;
          continue;
        }
        if (!rollbackPending) console.error("recovery_maintenance_failed");
      }
    }
    return { completed, aborted };
  }

  function cleanupStatements(source: RecoverySource) {
    const passkeyId = source.attempt.passkeyId ?? "";
    const sessionId = source.attempt.sessionId ?? "";
    const path = `$.${source.recoveryId}`;
    const unchanged = `json_extract(je.value, '$.ticket_issued_at') = ?
      AND COALESCE(json_extract(je.value, '$.passkey_id'), '') = ?
      AND COALESCE(json_extract(je.value, '$.session_id'), '') = ?`;
    const exists = source.kind === "member" ?
      `SELECT 1 FROM groups_recovery_links rl, json_each(rl.recovery_attempts) je
        WHERE rl.id = ? AND je.key = ? AND ${unchanged}` :
      `SELECT 1 FROM groups_setup_state s, json_each(s.recovery_attempts) je WHERE je.key = ? AND ${unchanged}`;
    const guardValues = source.kind === "member" ?
      [source.recoveryLinkId, source.recoveryId, source.attempt.ticketIssuedAt, passkeyId, sessionId] :
      [source.recoveryId, source.attempt.ticketIssuedAt, passkeyId, sessionId];
    const update = source.kind === "member" ?
      query("UPDATE groups_recovery_links SET recovery_attempts = json_remove(recovery_attempts, ?) WHERE id = ?",
        path, source.recoveryLinkId) :
      query("UPDATE groups_setup_state SET recovery_attempts = json_remove(recovery_attempts, ?) WHERE id = 1", path);
    return [
      guard(exists, ...guardValues),
      query("DELETE FROM auth_passkey WHERE userId = ? AND (id = ? OR credentialID = ?)", source.authUserId, passkeyId, passkeyId),
      query("DELETE FROM auth_session WHERE userId = ? AND (id = ? OR recoveryId = ?)", source.authUserId, sessionId, source.recoveryId),
      update,
    ];
  }

  async function cleanupExpiredAttempts(limit = 50): Promise<number> {
    let sendLogTimestamp: number;
    try {
      const row = await sendLogDb.prepare(`SELECT ${sendLogNow} AS now`).first<{ now: number }>();
      if (row === null) return 0;
      sendLogTimestamp = row.now;
    } catch {
      return 0;
    }
    const cutoff = sendLogTimestamp - recoveryRecordWindow;
    const candidates: RecoverySource[] = [];
    const links = await query(`SELECT rl.id AS recoveryLinkId, rl.user_id AS userId, u.auth_user_id AS authUserId,
      rl.recovery_attempts AS recoveryAttempts FROM groups_recovery_links rl
      JOIN groups_users u ON u.id = rl.user_id`).all<{
        recoveryLinkId: string; userId: string; authUserId: string; recoveryAttempts: string;
      }>();
    for (const row of links.results) {
      for (const [recoveryId, attempt] of Object.entries(parseRecoveryAttempts(row.recoveryAttempts))) {
        if (attempt.ticketIssuedAt <= cutoff) {
          candidates.push({
            kind: "member", recoveryId, userId: row.userId, authUserId: row.authUserId,
            recoveryLinkId: row.recoveryLinkId, attempt, link: null,
          });
        }
      }
    }
    const owner = await query(`SELECT s.owner_user_id AS userId, u.auth_user_id AS authUserId,
      s.recovery_attempts AS recoveryAttempts FROM groups_setup_state s
      JOIN groups_users u ON u.id = s.owner_user_id WHERE s.id = 1`).first<{
        userId: string; authUserId: string; recoveryAttempts: string;
      }>();
    if (owner !== null) {
      for (const [recoveryId, attempt] of Object.entries(parseRecoveryAttempts(owner.recoveryAttempts))) {
        if (attempt.ticketIssuedAt <= cutoff) {
          candidates.push({
            kind: "owner", recoveryId, userId: owner.userId, authUserId: owner.authUserId,
            recoveryLinkId: null, attempt, link: null,
          });
        }
      }
    }
    let cleaned = 0;
    for (const candidate of candidates.slice(0, limit)) {
      let recorded: unknown;
      try {
        recorded = await sendLogDb.prepare("SELECT 1 FROM revocations WHERE id = ? AND status = 'pending'").bind(candidate.recoveryId).first();
      } catch {
        continue;
      }
      if (recorded !== null) continue;
      try {
        await db.batch(cleanupStatements(candidate));
        cleaned += 1;
      } catch (error) {
        if (!isGuardFailure(error)) throw error;
      }
    }
    return cleaned;
  }

  async function cleanupFinishedRecoveryLinks(limit = 50): Promise<number> {
    const cutoff = now() - recoveryLinkRetention;
    const batchSize = limit * 2;
    const targetIds: string[] = [];
    let lastCreatedAt: number | null = null;
    let lastId: string | null = null;
    while (targetIds.length < limit) {
      const position: string = lastCreatedAt === null || lastId === null ? "" :
        "AND (created_at > ? OR (created_at = ? AND id > ?))";
      const positionValues: (string | number)[] = lastCreatedAt === null || lastId === null ? [] : [lastCreatedAt, lastCreatedAt, lastId];
      const candidates: { results: { id: string; createdAt: number }[] } = await query(`SELECT id, created_at AS createdAt FROM groups_recovery_links
        WHERE NOT EXISTS (SELECT 1 FROM json_each(groups_recovery_links.recovery_attempts))
          AND (used_at <= ? OR revoked_at <= ? OR expires_at <= ?)
          ${position}
        ORDER BY created_at, id LIMIT ?`, cutoff, cutoff, cutoff, ...positionValues, batchSize)
        .all<{ id: string; createdAt: number }>();
      if (candidates.results.length === 0) break;
      const candidateIds = candidates.results.map((row) => row.id);
      const candidateHolders = candidateIds.map(() => "?").join(", ");
      let pending: { results: { id: string }[] };
      try {
        pending = await sendLogDb.prepare(`SELECT recovery_link_id AS id FROM revocations
          WHERE status = 'pending' AND recovery_link_id IN (${candidateHolders})`).bind(...candidateIds).all<{ id: string }>();
      } catch {
        return 0;
      }
      const pendingIds = new Set(pending.results.map((row) => row.id));
      for (const id of candidateIds) {
        if (!pendingIds.has(id)) targetIds.push(id);
        if (targetIds.length === limit) break;
      }
      const last = candidates.results[candidates.results.length - 1];
      lastCreatedAt = last.createdAt;
      lastId = last.id;
      if (candidates.results.length < batchSize) break;
    }
    if (targetIds.length === 0) return 0;
    const targetHolders = targetIds.map(() => "?").join(", ");
    const deleted = await query(`DELETE FROM groups_recovery_links
      WHERE id IN (${targetHolders})
        AND NOT EXISTS (SELECT 1 FROM json_each(groups_recovery_links.recovery_attempts))
        AND (used_at <= ? OR revoked_at <= ? OR expires_at <= ?)
      RETURNING id`, ...targetIds, cutoff, cutoff, cutoff).all<{ id: string }>();
    return deleted.results.length;
  }

  async function cleanupFinishedRevocations(timestamp: number, limit = 100): Promise<number> {
    const cutoff = timestamp - 90 * 24 * 60 * 60_000;
    const deleted = await sendLogDb.prepare(`DELETE FROM revocations
      WHERE id IN (
        SELECT id FROM revocations
        WHERE status <> 'pending' AND COALESCE(revoked_at, created_at) < ? LIMIT ?
      ) RETURNING id`).bind(cutoff, limit).all<{ id: string }>();
    return deleted.results.length;
  }


  type RevocationRow = {
    id: string;
    authUserId: string;
    keptPasskeyId: string;
    sessionId: string;
    recoveryLinkId: string | null;
    status: "pending" | "completed" | "aborted";
    createdAt: number;
    revokedAt: number | null;
  };

  async function revocationRows(pausedAt: number) {
    const { results } = await sendLogDb.prepare(`SELECT id, auth_user_id AS authUserId, kept_passkey_id AS keptPasskeyId,
        session_id AS sessionId, recovery_link_id AS recoveryLinkId, status, created_at AS createdAt, revoked_at AS revokedAt
      FROM revocations
      WHERE reconciled_pause_at IS NULL OR reconciled_pause_at <> ?
      ORDER BY COALESCE(revoked_at, created_at), id`).bind(pausedAt).all<RevocationRow>();
    return results;
  }

  async function markRevocationReconciled(recoveryId: string, pausedAt: number) {
    await sendLogDb.prepare("UPDATE revocations SET reconciled_pause_at = ? WHERE id = ?")
      .bind(pausedAt, recoveryId).all();
  }

  async function attemptEntryExists(row: RevocationRow) {
    if (row.recoveryLinkId !== null) {
      return await query(`SELECT 1 FROM groups_recovery_links rl, json_each(rl.recovery_attempts) attempt
        WHERE rl.id = ? AND attempt.key = ? LIMIT 1`, row.recoveryLinkId, row.id).first() !== null;
    }
    return await query(`SELECT 1 FROM groups_setup_state ss, json_each(ss.recovery_attempts) attempt
      WHERE ss.id = 1 AND attempt.key = ? LIMIT 1`, row.id).first() !== null;
  }

  async function latestCompletedOwnerRevocationId(authUserId: string) {
    const latest = await sendLogDb.prepare(`SELECT id FROM revocations
      WHERE auth_user_id = ? AND recovery_link_id IS NULL AND status = 'completed'
      ORDER BY COALESCE(revoked_at, created_at) DESC, id DESC LIMIT 1`).bind(authUserId).first<{ id: string }>();
    return latest?.id ?? null;
  }

  async function completedCredentialWorkRemaining(row: RevocationRow, appUserId: string) {
    const passkey = await query(`SELECT 1 FROM auth_passkey
      WHERE userId = ? AND id <> ?
      AND NOT EXISTS (
        SELECT 1 FROM groups_recovery_links rl, json_each(rl.recovery_attempts) attempt
        WHERE rl.user_id = ? AND attempt.key <> ?
          AND json_extract(attempt.value, '$.passkey_id') IN (auth_passkey.id, auth_passkey.credentialID)
      ) AND NOT EXISTS (
        SELECT 1 FROM groups_setup_state ss, json_each(ss.recovery_attempts) attempt
        WHERE ss.owner_user_id = ? AND attempt.key <> ?
          AND json_extract(attempt.value, '$.passkey_id') IN (auth_passkey.id, auth_passkey.credentialID)
      ) LIMIT 1`, row.authUserId, row.keptPasskeyId, appUserId, row.id, appUserId, row.id).first();
    if (passkey !== null) return true;
    const session = await query(`SELECT 1 FROM auth_session
      WHERE userId = ? AND id <> ?
      AND NOT EXISTS (
        SELECT 1 FROM groups_recovery_links rl, json_each(rl.recovery_attempts) attempt
        WHERE rl.user_id = ? AND attempt.key <> ? AND attempt.key = auth_session.recoveryId
      ) AND NOT EXISTS (
        SELECT 1 FROM groups_setup_state ss, json_each(ss.recovery_attempts) attempt
        WHERE ss.owner_user_id = ? AND attempt.key <> ? AND attempt.key = auth_session.recoveryId
      ) LIMIT 1`, row.authUserId, row.sessionId, appUserId, row.id, appUserId, row.id).first();
    return session !== null;
  }

  async function completedWorkRemaining(row: RevocationRow) {
    const appUser = await query("SELECT id FROM groups_users WHERE auth_user_id = ?", row.authUserId).first<{ id: string }>();
    if (appUser === null) return false;
    if (await attemptEntryExists(row)) return true;
    if (row.recoveryLinkId !== null) {
      const link = await query(`SELECT used_at AS usedAt, completed_recovery_id AS completedRecoveryId
        FROM groups_recovery_links WHERE id = ?`, row.recoveryLinkId)
        .first<{ usedAt: number | null; completedRecoveryId: string | null }>();
      if (link !== null && (link.usedAt === null || link.completedRecoveryId !== row.id)) return true;
    } else {
      const state = await query("SELECT completed_recovery_id AS completedRecoveryId FROM groups_setup_state WHERE id = 1")
        .first<{ completedRecoveryId: string | null }>();
      const latest = await latestCompletedOwnerRevocationId(row.authUserId);
      if (state !== null && latest !== null && state.completedRecoveryId !== latest) return true;
    }
    return await completedCredentialWorkRemaining(row, appUser.id);
  }

  async function reapplyCompletedRevocation(row: RevocationRow) {
    const appUser = await query("SELECT id FROM groups_users WHERE auth_user_id = ?", row.authUserId).first<{ id: string }>();
    if (appUser === null) return;
    const statements = deleteOldCredentials(appUser.id, row.authUserId, row.id, row.keptPasskeyId, row.sessionId);
    const path = `$.${row.id}`;
    if (row.recoveryLinkId !== null) {
      statements.push(query(`UPDATE groups_recovery_links
        SET used_at = COALESCE(used_at, ?), completed_recovery_id = ?, recovery_attempts = json_remove(recovery_attempts, ?)
        WHERE id = ?`, row.revokedAt ?? row.createdAt, row.id, path, row.recoveryLinkId));
    } else {
      const latest = await latestCompletedOwnerRevocationId(row.authUserId);
      statements.push(query(`UPDATE groups_setup_state
        SET completed_recovery_id = ?, recovery_attempts = json_remove(recovery_attempts, ?)
        WHERE id = 1`, latest ?? row.id, path));
    }
    await db.batch(statements);
  }

  async function abortedWorkRemaining(row: RevocationRow) {
    if (await attemptEntryExists(row)) return true;
    if (await query("SELECT 1 FROM auth_passkey WHERE userId = ? AND id = ? LIMIT 1", row.authUserId, row.keptPasskeyId).first() !== null) return true;
    return await query("SELECT 1 FROM auth_session WHERE userId = ? AND (id = ? OR recoveryId = ?) LIMIT 1",
      row.authUserId, row.sessionId, row.id).first() !== null;
  }

  async function cleanupAbortedRevocation(row: RevocationRow) {
    const source = await findRecoverySource(row.id);
    if (source !== null) {
      await db.batch(cleanupStatements(source));
      return;
    }
    await db.batch([
      query("DELETE FROM auth_passkey WHERE userId = ? AND id = ?", row.authUserId, row.keptPasskeyId),
      query("DELETE FROM auth_session WHERE userId = ? AND (id = ? OR recoveryId = ?)", row.authUserId, row.sessionId, row.id),
    ]);
  }

  async function reconcileRevocationsAfterRollback({ pausedAt = 0, queryBudget }: {
    pausedAt?: number;
    queryBudget?: ReconciliationQueryBudget;
  } = {}) {
    const rows = await revocationRows(pausedAt);
    let processed = 0;
    let completed = 0;
    let aborted = 0;
    let attention = 0;
    let remaining = 0;
    for (const row of rows) {
      if (queryBudget !== undefined && queryBudget.remaining() < revocationReconciliationQueryCosts[row.status]) {
        remaining += 1;
        continue;
      }
      if (row.status === "pending") {
        let rowAttention = false;
        if (await mainRecoveryComplete(row.id)) {
          await completeRevocation(row.id);
          completed += 1;
        } else {
          const source = await findRecoverySource(row.id);
          const passkey = await query("SELECT id, userId, credentialID FROM auth_passkey WHERE id = ?", row.keptPasskeyId)
            .first<{ id: string; userId: string; credentialID: string }>();
          if (source === null || passkey === null || passkey.userId !== row.authUserId) {
            rowAttention = true;
          } else {
            try {
              await finalizeRecovery(row.id, passkey.credentialID);
              completed += 1;
            } catch (error) {
              if (error instanceof GroupError && error.code === "recovery_unusable") aborted += 1;
              else rowAttention = true;
            }
          }
        }
        if (rowAttention) attention += 1;
        else processed += 1;
        await markRevocationReconciled(row.id, pausedAt);
        continue;
      }
      const work = row.status === "completed" ? await completedWorkRemaining(row) : await abortedWorkRemaining(row);
      if (work) {
        if (row.status === "completed") {
          await reapplyCompletedRevocation(row);
          completed += 1;
        } else {
          await cleanupAbortedRevocation(row);
          aborted += 1;
        }
      }
      processed += 1;
      await markRevocationReconciled(row.id, pausedAt);
    }
    if (attention > 0) console.error("recovery_reconciliation_attention", { count: attention });
    return { processed, completed, aborted, attention, remaining };
  }

  async function runMaintenance({ cleanup = true }: { cleanup?: boolean } = {}) {
    const resumed = await resumePendingRevocations();
    const cleaned = await cleanupExpiredAttempts();
    if (cleanup) {
      const attention = await rollbackAttentionCount();
      if (attention > 0) console.error("recovery_reconciliation_attention", { count: attention });
    }
    const deletedLinks = cleanup ? await cleanupFinishedRecoveryLinks() : 0;
    const deletedRevocations = cleanup ? await cleanupFinishedRevocations(now()) : 0;
    return { ...resumed, cleaned, deletedLinks, deletedRevocations };
  }

  return {
    mainRecoveryComplete, resumePendingRevocations, cleanupExpiredAttempts, cleanupFinishedRecoveryLinks, cleanupFinishedRevocations, runMaintenance, reconcileRevocationsAfterRollback,
  };
}
