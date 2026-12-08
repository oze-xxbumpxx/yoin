import { GroupError } from "./group-access.ts";
import { isGuardFailure } from "./infrastructure/queries.ts";
import { encodeRecoveryAttempt, parseRecoveryAttempt, parseRecoveryAttempts, recoveryRecordWindow } from "./recovery-attempts.ts";
import type { RecoveryAttempt } from "./recovery-attempts.ts";
import type { LinkRow, RecoveryDeps, RecoveryPasskeyRow, RecoverySessionRow, RecoverySource } from "./recovery-types.ts";
import { verifyRegistrationTicket } from "./registration-secrets.ts";

type Revocation = {
  id: string; authUserId: string; keptPasskeyId: string; sessionId: string; recoveryLinkId: string | null;
  status: "pending" | "completed" | "aborted";
};

type LinkLookup = {
  findLink: (token: string) => Promise<LinkRow | null>;
  usableLink: (row: LinkRow, timestamp: number) => boolean;
};

function recoveryUnusable(): never {
  throw new GroupError("recovery_unusable");
}

function internal(): never {
  throw new Error("Recovery state inconsistent");
}

function parseSourceAttempt(value: string): RecoveryAttempt {
  const attempt = parseRecoveryAttempt(value);
  if (attempt === null) internal();
  return attempt;
}

export function recoveryConfirmation(deps: RecoveryDeps, links: LinkLookup) {
  const { db, sendLogDb, secrets, now, query, guard, sendLogNow } = deps;
  const { findLink, usableLink } = links;

  async function findRecoverySource(recoveryId: string): Promise<RecoverySource | null> {
    const member = await query(`SELECT rl.id AS linkId, rl.user_id AS userId, u.auth_user_id AS authUserId,
      je.value AS attemptValue,
      rl.group_id AS groupId, rl.created_by AS createdBy, rl.expires_at AS expiresAt, rl.used_at AS usedAt,
      rl.revoked_at AS revokedAt, rl.recovery_attempts AS recoveryAttempts, rl.completed_recovery_id AS completedRecoveryId,
      u.display_name AS displayName, u.status AS userStatus, g.status AS groupStatus, g.owner_user_id AS groupOwnerUserId,
      tm.status AS targetMemberStatus, om.status AS ownerMemberStatus, ou.status AS ownerUserStatus,
      ss.owner_user_id AS setupOwnerUserId
      FROM groups_recovery_links rl
      JOIN groups_users u ON u.id = rl.user_id
      JOIN groups_groups g ON g.id = rl.group_id
      LEFT JOIN groups_members tm ON tm.group_id = rl.group_id AND tm.user_id = rl.user_id
      LEFT JOIN groups_members om ON om.group_id = rl.group_id AND om.user_id = rl.created_by
      LEFT JOIN groups_users ou ON ou.id = rl.created_by
      LEFT JOIN groups_setup_state ss ON ss.id = 1,
      json_each(rl.recovery_attempts) je
      WHERE je.key = ?`, recoveryId)
      .first<LinkRow & { linkId: string; userId: string; authUserId: string; attemptValue: string }>();
    if (member !== null) {
      return {
        kind: "member", recoveryId, userId: member.userId, authUserId: member.authUserId, recoveryLinkId: member.linkId,
        attempt: parseSourceAttempt(member.attemptValue),
        link: { ...member, id: member.linkId, authUserId: member.authUserId },
      };
    }
    const owner = await query(`SELECT s.owner_user_id AS userId, u.auth_user_id AS authUserId, u.status AS userStatus, je.value AS attemptValue
      FROM groups_setup_state s JOIN groups_users u ON u.id = s.owner_user_id, json_each(s.recovery_attempts) je
      WHERE je.key = ?`, recoveryId)
      .first<{ userId: string; authUserId: string; userStatus: string; attemptValue: string }>();
    if (owner === null) return null;
    return {
      kind: "owner", recoveryId, userId: owner.userId, authUserId: owner.authUserId, recoveryLinkId: null,
      attempt: parseSourceAttempt(owner.attemptValue), link: null,
    };
  }

  async function resolveUser(recoveryId: string) {
    const source = await findRecoverySource(recoveryId);
    if (source === null) return null;
    if (source.kind === "member" && (source.link === null || !usableLink(source.link, now()))) return null;
    if (source.kind === "owner") {
      const owner = await query("SELECT status FROM groups_users WHERE id = ?", source.userId).first<{ status: string }>();
      if (owner?.status !== "active") return null;
    }
    return { authUserId: source.authUserId };
  }

  async function writeRegisteredCredentials(passkey: RecoveryPasskeyRow, session: RecoverySessionRow) {
    if (passkey.userId !== session.userId) internal();
    const source = await findRecoverySource(session.recoveryId);
    if (source === null || source.authUserId !== passkey.userId) throw new GroupError("forbidden");
    const linkedAttempt = encodeRecoveryAttempt({ ...source.attempt, passkeyId: passkey.id, sessionId: session.id });
    const member = source.kind === "member";
    const condition = member ?
      `SELECT 1 FROM groups_recovery_links rl
        JOIN groups_users u ON u.id = rl.user_id
        JOIN groups_setup_state ss ON ss.id = 1 AND ss.owner_user_id = rl.created_by,
        json_each(rl.recovery_attempts) je
        WHERE rl.id = ? AND je.key = ? AND u.auth_user_id = ? AND u.status = 'active'
        AND json_extract(je.value, '$.passkey_id') IS NULL AND json_extract(je.value, '$.session_id') IS NULL` :
      `SELECT 1 FROM groups_setup_state s
        JOIN groups_users u ON u.id = s.owner_user_id, json_each(s.recovery_attempts) je
        WHERE s.id = 1 AND je.key = ? AND u.auth_user_id = ? AND u.status = 'active'
        AND json_extract(je.value, '$.passkey_id') IS NULL AND json_extract(je.value, '$.session_id') IS NULL`;
    const values = member ? [source.recoveryLinkId, source.recoveryId, passkey.userId] : [source.recoveryId, passkey.userId];
    const path = `$.${source.recoveryId}`;
    const update = member ?
      query("UPDATE groups_recovery_links SET recovery_attempts = json_set(recovery_attempts, ?, json(?)) WHERE id = ?",
        path, linkedAttempt, source.recoveryLinkId) :
      query("UPDATE groups_setup_state SET recovery_attempts = json_set(recovery_attempts, ?, json(?)) WHERE id = 1",
        path, linkedAttempt);
    try {
      await db.batch([
        guard(condition, ...values),
        query(`INSERT INTO auth_passkey (id, name, publicKey, userId, credentialID, counter, deviceType, backedUp, transports, createdAt, aaguid)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          passkey.id, passkey.name, passkey.publicKey, passkey.userId, passkey.credentialID, passkey.counter,
          passkey.deviceType, passkey.backedUp ? 1 : 0, passkey.transports, passkey.createdAt, passkey.aaguid),
        query(`INSERT INTO auth_session (id, expiresAt, token, createdAt, updatedAt, ipAddress, userAgent, userId, registrationTicketId, recoveryId)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          session.id, session.expiresAt, session.token, session.createdAt, session.updatedAt,
          session.ipAddress, session.userAgent, session.userId, session.registrationTicketId, session.recoveryId),
        update,
      ]);
    } catch (error) {
      if (isGuardFailure(error)) throw new GroupError("forbidden");
      throw error;
    }
  }

  async function ensurePendingRevocation(source: RecoverySource, passkeyId: string, sessionId: string): Promise<Revocation> {
    const existing = await sendLogDb.prepare(`SELECT id, auth_user_id AS authUserId, kept_passkey_id AS keptPasskeyId,
      session_id AS sessionId, recovery_link_id AS recoveryLinkId, status FROM revocations WHERE id = ?`)
      .bind(source.recoveryId).first<Revocation>();
    if (existing !== null) {
      if (existing.authUserId !== source.authUserId || existing.keptPasskeyId !== passkeyId ||
        existing.sessionId !== sessionId || existing.recoveryLinkId !== source.recoveryLinkId) internal();
      if (existing.status === "aborted") recoveryUnusable();
      return existing;
    }
    const deadline = source.attempt.ticketIssuedAt + recoveryRecordWindow;
    const inserted = await sendLogDb.prepare(`INSERT INTO revocations
      (id, auth_user_id, kept_passkey_id, session_id, recovery_link_id, status, created_at, revoked_at, abort_reason)
      SELECT ?, ?, ?, ?, ?, 'pending', ${sendLogNow}, NULL, NULL
      WHERE ${sendLogNow} < ? AND NOT EXISTS (
        SELECT 1 FROM revocations WHERE auth_user_id = ? AND status = 'pending'
      ) ON CONFLICT DO NOTHING RETURNING id`)
      .bind(source.recoveryId, source.authUserId, passkeyId, sessionId, source.recoveryLinkId, deadline, source.authUserId)
      .first<{ id: string }>();
    if (inserted !== null) {
      return {
        id: source.recoveryId, authUserId: source.authUserId, keptPasskeyId: passkeyId, sessionId,
        recoveryLinkId: source.recoveryLinkId, status: "pending",
      };
    }
    const current = await sendLogDb.prepare(`SELECT id, auth_user_id AS authUserId, kept_passkey_id AS keptPasskeyId,
      session_id AS sessionId, recovery_link_id AS recoveryLinkId, status FROM revocations WHERE id = ?`)
      .bind(source.recoveryId).first<Revocation>();
    if (current !== null) {
      if (current.authUserId !== source.authUserId || current.keptPasskeyId !== passkeyId ||
        current.sessionId !== sessionId || current.recoveryLinkId !== source.recoveryLinkId) internal();
      if (current.status === "aborted") recoveryUnusable();
      return current;
    }
    recoveryUnusable();
  }

  function deleteOldCredentials(userId: string, authUserId: string, recoveryId: string, passkeyId: string, sessionId: string) {
    return [
      query(`DELETE FROM auth_passkey WHERE userId = ? AND id <> ?
        AND NOT EXISTS (
          SELECT 1 FROM groups_recovery_links rl, json_each(rl.recovery_attempts) je
          WHERE rl.user_id = ? AND je.key <> ? AND json_extract(je.value, '$.passkey_id') IN (auth_passkey.id, auth_passkey.credentialID)
        ) AND NOT EXISTS (
          SELECT 1 FROM groups_setup_state s, json_each(s.recovery_attempts) je
          WHERE s.owner_user_id = ? AND je.key <> ? AND json_extract(je.value, '$.passkey_id') IN (auth_passkey.id, auth_passkey.credentialID)
        )`, authUserId, passkeyId, userId, recoveryId, userId, recoveryId),
      query(`DELETE FROM auth_session WHERE userId = ? AND id <> ?
        AND NOT EXISTS (
          SELECT 1 FROM groups_recovery_links rl, json_each(rl.recovery_attempts) je
          WHERE rl.user_id = ? AND je.key <> ? AND je.key = auth_session.recoveryId
        ) AND NOT EXISTS (
          SELECT 1 FROM groups_setup_state s, json_each(s.recovery_attempts) je
          WHERE s.owner_user_id = ? AND je.key <> ? AND je.key = auth_session.recoveryId
        )`, authUserId, sessionId, userId, recoveryId, userId, recoveryId),
    ];
  }

  async function confirmMain(source: RecoverySource, passkeyId: string, sessionId: string) {
    const timestamp = now();
    const path = `$.${source.recoveryId}`;
    const credentialWrites = deleteOldCredentials(source.userId, source.authUserId, source.recoveryId, passkeyId, sessionId);
    if (source.kind === "member") {
      await db.batch([
        guard(`SELECT 1 FROM groups_recovery_links rl
          JOIN groups_users u ON u.id = rl.user_id
          JOIN groups_groups g ON g.id = rl.group_id
          JOIN groups_members tm ON tm.group_id = rl.group_id AND tm.user_id = rl.user_id
          JOIN groups_members om ON om.group_id = rl.group_id AND om.user_id = rl.created_by
          JOIN groups_users ou ON ou.id = rl.created_by
          JOIN groups_setup_state ss ON ss.id = 1 AND ss.owner_user_id = rl.created_by,
          json_each(rl.recovery_attempts) je
          WHERE rl.id = ? AND je.key = ? AND rl.expires_at > ? AND rl.used_at IS NULL AND rl.revoked_at IS NULL
            AND u.status = 'active' AND ou.status = 'active' AND g.status = 'active'
            AND tm.status = 'active' AND om.status = 'active' AND g.owner_user_id = rl.created_by
            AND json_extract(je.value, '$.passkey_id') = ? AND json_extract(je.value, '$.session_id') = ?`,
          source.recoveryLinkId, source.recoveryId, timestamp, passkeyId, sessionId),
        ...credentialWrites,
        query(`UPDATE groups_recovery_links SET used_at = ?, completed_recovery_id = ?,
          recovery_attempts = json_remove(recovery_attempts, ?) WHERE id = ?`, timestamp, source.recoveryId, path, source.recoveryLinkId),
      ]);
      return;
    }
    await db.batch([
      guard(`SELECT 1 FROM groups_setup_state s JOIN groups_users u ON u.id = s.owner_user_id,
        json_each(s.recovery_attempts) je
        WHERE je.key = ? AND u.id = ? AND u.status = 'active'
          AND json_extract(je.value, '$.previous_completed_recovery_id') IS s.completed_recovery_id
          AND json_extract(je.value, '$.passkey_id') = ? AND json_extract(je.value, '$.session_id') = ?`,
        source.recoveryId, source.userId, passkeyId, sessionId),
      ...credentialWrites,
      query(`UPDATE groups_setup_state SET completed_recovery_id = ?,
        recovery_attempts = json_remove(recovery_attempts, ?) WHERE id = 1`, source.recoveryId, path),
    ]);
  }

  async function memberConfirmed(recoveryLinkId: string, recoveryId: string): Promise<boolean> {
    const row = await query(`SELECT rl.used_at AS usedAt, rl.completed_recovery_id AS completedRecoveryId,
      EXISTS (SELECT 1 FROM json_each(rl.recovery_attempts) je WHERE je.key = ?) AS pending
      FROM groups_recovery_links rl WHERE rl.id = ?`, recoveryId, recoveryLinkId)
      .first<{ usedAt: number | null; completedRecoveryId: string | null; pending: number }>();
    return row !== null && row.usedAt !== null && row.completedRecoveryId === recoveryId && row.pending === 0;
  }

  async function ownerConfirmed(recoveryId: string): Promise<boolean> {
    const row = await query(`SELECT s.completed_recovery_id AS completedRecoveryId,
      EXISTS (SELECT 1 FROM json_each(s.recovery_attempts) je WHERE je.key = ?) AS pending
      FROM groups_setup_state s WHERE s.id = 1`, recoveryId)
      .first<{ completedRecoveryId: string | null; pending: number }>();
    return row !== null && row.completedRecoveryId === recoveryId && row.pending === 0;
  }

  async function mainConfirmed(source: RecoverySource): Promise<boolean> {
    return source.kind === "member" && source.recoveryLinkId !== null ?
      memberConfirmed(source.recoveryLinkId, source.recoveryId) : ownerConfirmed(source.recoveryId);
  }

  async function revocationCompleted(recoveryId: string): Promise<boolean> {
    const row = await sendLogDb.prepare("SELECT status FROM revocations WHERE id = ?").bind(recoveryId)
      .first<{ status: string }>();
    return row?.status === "completed";
  }

  async function completeRevocation(recoveryId: string) {
    const updated = await sendLogDb.prepare(`UPDATE revocations SET status = 'completed', revoked_at = ${sendLogNow},
      abort_reason = NULL WHERE id = ? AND status = 'pending' RETURNING id`).bind(recoveryId).first<{ id: string }>();
    if (updated !== null || await revocationCompleted(recoveryId)) return;
    internal();
  }

  async function abortMain(source: RecoverySource, credentialId: string, sessionId: string) {
    const path = `$.${source.recoveryId}`;
    const exists = source.kind === "member" ?
      `SELECT 1 FROM groups_recovery_links rl, json_each(rl.recovery_attempts) je WHERE rl.id = ? AND je.key = ?` :
      `SELECT 1 FROM groups_setup_state s, json_each(s.recovery_attempts) je WHERE je.key = ?`;
    const guardValues = source.kind === "member" ? [source.recoveryLinkId, source.recoveryId] : [source.recoveryId];
    const update = source.kind === "member" ?
      query("UPDATE groups_recovery_links SET recovery_attempts = json_remove(recovery_attempts, ?) WHERE id = ?",
        path, source.recoveryLinkId) :
      query("UPDATE groups_setup_state SET recovery_attempts = json_remove(recovery_attempts, ?) WHERE id = 1", path);
    await db.batch([
      guard(exists, ...guardValues),
      query("DELETE FROM auth_passkey WHERE userId = ? AND credentialID = ?", source.authUserId, credentialId),
      query("DELETE FROM auth_session WHERE userId = ? AND (id = ? OR recoveryId = ?)", source.authUserId, sessionId, source.recoveryId),
      update,
    ]);
  }

  async function abortRevocation(recoveryId: string, reason: string) {
    const updated = await sendLogDb.prepare(`UPDATE revocations SET status = 'aborted', abort_reason = ?
      WHERE id = ? AND status = 'pending' RETURNING id`).bind(reason, recoveryId).first<{ id: string }>();
    if (updated !== null) return;
    const current = await sendLogDb.prepare("SELECT status FROM revocations WHERE id = ?").bind(recoveryId)
      .first<{ status: string }>();
    if (current?.status !== "aborted") internal();
  }

  async function finalizeRecovery(recoveryId: string, credentialId: string) {
    const source = await findRecoverySource(recoveryId);
    if (source === null) recoveryUnusable();
    const passkey = await query("SELECT id, userId FROM auth_passkey WHERE credentialID = ?", credentialId)
      .first<{ id: string; userId: string }>();
    if (passkey === null || passkey.userId !== source.authUserId) internal();
    const session = await query(`SELECT id, userId FROM auth_session
      WHERE userId = ? AND recoveryId = ? ORDER BY createdAt DESC, id DESC LIMIT 1`, source.authUserId, recoveryId)
      .first<{ id: string; userId: string }>();
    if (session === null) internal();
    if (source.attempt.passkeyId !== passkey.id || source.attempt.sessionId !== session.id) internal();
    if (await mainConfirmed(source)) {
      await completeRevocation(recoveryId);
      return;
    }
    await ensurePendingRevocation(source, passkey.id, session.id);
    try {
      await confirmMain(source, passkey.id, session.id);
    } catch (error) {
      if (!isGuardFailure(error)) throw error;
      if (await mainConfirmed(source)) {
        await completeRevocation(recoveryId);
        return;
      }
      await abortMain(source, credentialId, session.id);
      await abortRevocation(recoveryId, "main_rejected");
      recoveryUnusable();
    }
    if (!await mainConfirmed(source)) internal();
    await completeRevocation(recoveryId);
  }

  async function readMemberResult(token: string, registrationTicket: string | null) {
    const proof = await verifyRegistrationTicket(secrets.auth, registrationTicket, now());
    if (proof?.entrance.kind !== "recovery") throw new GroupError("forbidden");
    const row = await findLink(token);
    if (row === null) recoveryUnusable();
    const attempts = parseRecoveryAttempts(row.recoveryAttempts);
    if (row.completedRecoveryId !== proof.entrance.recoveryId && !(proof.entrance.recoveryId in attempts)) recoveryUnusable();
    return {
      recovered: await memberConfirmed(row.id, proof.entrance.recoveryId) && await revocationCompleted(proof.entrance.recoveryId),
    };
  }

  async function readOwnerResult(registrationTicket: string | null) {
    const proof = await verifyRegistrationTicket(secrets.auth, registrationTicket, now());
    if (proof?.entrance.kind !== "recovery") throw new GroupError("forbidden");
    const row = await query("SELECT recovery_attempts AS recoveryAttempts, completed_recovery_id AS completedRecoveryId FROM groups_setup_state WHERE id = 1")
      .first<{ recoveryAttempts: string; completedRecoveryId: string | null }>();
    if (row === null) recoveryUnusable();
    const attempts = parseRecoveryAttempts(row.recoveryAttempts);
    if (row.completedRecoveryId !== proof.entrance.recoveryId && !(proof.entrance.recoveryId in attempts)) recoveryUnusable();
    return { recovered: await ownerConfirmed(proof.entrance.recoveryId) && await revocationCompleted(proof.entrance.recoveryId) };
  }

  return {
    findRecoverySource, resolveUser, writeRegisteredCredentials, finalizeRecovery, readMemberResult, readOwnerResult,
    completeRevocation, abortRevocation, deleteOldCredentials,
  };
}
