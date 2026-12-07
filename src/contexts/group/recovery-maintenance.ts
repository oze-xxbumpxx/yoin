import { GroupError } from "./group-access.ts";
import { isGuardFailure } from "./infrastructure/queries.ts";
import { parseRecoveryAttempts, recoveryRecordWindow } from "./recovery-attempts.ts";
import type { RecoveryDeps, RecoverySource } from "./recovery-types.ts";

type MaintenanceHooks = {
  finalizeRecovery: (recoveryId: string, credentialId: string) => Promise<void>;
  findRecoverySource: (recoveryId: string) => Promise<RecoverySource | null>;
  completeRevocation: (recoveryId: string) => Promise<void>;
  abortRevocation: (recoveryId: string, reason: string) => Promise<void>;
};

export function recoveryMaintenance(deps: RecoveryDeps, hooks: MaintenanceHooks) {
  const { db, sendLogDb, now, query, guard, recoveryLinkRetention, sendLogNow } = deps;
  const { finalizeRecovery, findRecoverySource, completeRevocation, abortRevocation } = hooks;

  async function mainRecoveryComplete(recoveryId: string): Promise<boolean> {
    const member = await query(`SELECT 1 FROM groups_recovery_links
      WHERE completed_recovery_id = ? AND used_at IS NOT NULL LIMIT 1`, recoveryId).first();
    if (member !== null) return true;
    const owner = await query("SELECT 1 FROM groups_setup_state WHERE completed_recovery_id = ? LIMIT 1", recoveryId).first();
    return owner !== null;
  }

  async function resumePendingRevocations(limit = 25): Promise<{ completed: number; aborted: number }> {
    const rows = await sendLogDb.prepare(`SELECT id, kept_passkey_id AS keptPasskeyId FROM revocations
      WHERE status = 'pending' ORDER BY created_at LIMIT ?`).bind(limit)
      .all<{ id: string; keptPasskeyId: string }>();
    let completed = 0;
    let aborted = 0;
    for (const row of rows.results) {
      try {
        if (await mainRecoveryComplete(row.id)) {
          await completeRevocation(row.id);
          completed += 1;
          continue;
        }
        const source = await findRecoverySource(row.id);
        if (source === null) {
          await abortRevocation(row.id, "main_rejected");
          aborted += 1;
          continue;
        }
        const passkey = await query("SELECT id, credentialID, userId FROM auth_passkey WHERE id = ?", row.keptPasskeyId)
          .first<{ id: string; credentialID: string; userId: string }>();
        if (passkey === null || passkey.userId !== source.authUserId) {
          console.error("recovery_maintenance_failed");
          continue;
        }
        await finalizeRecovery(row.id, passkey.credentialID);
        completed += 1;
      } catch (error) {
        if (error instanceof GroupError && error.code === "recovery_unusable") {
          aborted += 1;
          continue;
        }
        console.error("recovery_maintenance_failed");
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
    const candidates = await query(`SELECT id FROM groups_recovery_links
      WHERE NOT EXISTS (SELECT 1 FROM json_each(groups_recovery_links.recovery_attempts))
        AND (used_at <= ? OR revoked_at <= ? OR expires_at <= ?)
      ORDER BY created_at, id LIMIT ?`, cutoff, cutoff, cutoff, limit * 2).all<{ id: string }>();
    if (candidates.results.length === 0) return 0;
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
    const targetIds = candidateIds.filter((id) => !pendingIds.has(id)).slice(0, limit);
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

  async function runMaintenance({ cleanup = true }: { cleanup?: boolean } = {}) {
    const resumed = await resumePendingRevocations();
    const cleaned = await cleanupExpiredAttempts();
    const deletedLinks = cleanup ? await cleanupFinishedRecoveryLinks() : 0;
    const deletedRevocations = cleanup ? await cleanupFinishedRevocations(now()) : 0;
    return { ...resumed, cleaned, deletedLinks, deletedRevocations };
  }

  return {
    mainRecoveryComplete, resumePendingRevocations, cleanupExpiredAttempts, cleanupFinishedRecoveryLinks, cleanupFinishedRevocations, runMaintenance,
  };
}
