import { GroupError, groupAccess } from "./group-access.ts";
import { groupQueries, isGuardFailure } from "./infrastructure/queries.ts";
import type { GroupDatabase } from "./infrastructure/queries.ts";
import { encodeRecoveryAttempt, parseRecoveryAttempt, parseRecoveryAttempts, recoveryRecordWindow, reusableRecoveryAttempt } from "./recovery-attempts.ts";
import type { RecoveryAttempt } from "./recovery-attempts.ts";
import { hashInviteToken, issueRegistrationTicket, isUuid7, makeInviteToken, newUuid7, verifyRegistrationTicket } from "./registration-secrets.ts";

const hour = 60 * 60_000;
const day = 24 * hour;
const recoveryLinkRetention = 7 * day;
export { recoveryRecordWindow };
const sendLogNow = "CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)";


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

type Secrets = { auth: string; recovery: string };
type RecoveryOptions = {
  db: GroupDatabase;
  sendLogDb: GroupDatabase;
  secrets: Secrets;
  now?: () => number;
};

type LinkRow = {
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

type Revocation = {
  id: string; authUserId: string; keptPasskeyId: string; sessionId: string; recoveryLinkId: string | null;
  status: "pending" | "completed" | "aborted";
};

function invalidInput(): never {
  throw new GroupError("invalid_input");
}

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

export function groupRecovery({ db, sendLogDb, secrets, now = Date.now }: RecoveryOptions) {
  const { query, guard, membership } = groupQueries(db);

  async function findLink(token: string): Promise<LinkRow | null> {
    const hash = await hashInviteToken(token);
    if (hash === null) return null;
    return query(`SELECT rl.id, rl.user_id AS userId, rl.group_id AS groupId, rl.created_by AS createdBy,
      rl.expires_at AS expiresAt, rl.used_at AS usedAt, rl.revoked_at AS revokedAt,
      rl.recovery_attempts AS recoveryAttempts, rl.completed_recovery_id AS completedRecoveryId,
      u.display_name AS displayName, u.auth_user_id AS authUserId, u.status AS userStatus,
      g.status AS groupStatus, g.owner_user_id AS groupOwnerUserId,
      tm.status AS targetMemberStatus, om.status AS ownerMemberStatus, ou.status AS ownerUserStatus,
      ss.owner_user_id AS setupOwnerUserId
      FROM groups_recovery_links rl
      JOIN groups_users u ON u.id = rl.user_id
      JOIN groups_groups g ON g.id = rl.group_id
      LEFT JOIN groups_members tm ON tm.group_id = rl.group_id AND tm.user_id = rl.user_id
      LEFT JOIN groups_members om ON om.group_id = rl.group_id AND om.user_id = rl.created_by
      LEFT JOIN groups_users ou ON ou.id = rl.created_by
      LEFT JOIN groups_setup_state ss ON ss.id = 1
      WHERE rl.token_hash = ?`, hash).first<LinkRow>();
  }

  function usableLink(row: LinkRow, timestamp: number): boolean {
    return row.userStatus === "active" && row.groupStatus === "active" && row.targetMemberStatus === "active" &&
      row.ownerMemberStatus === "active" && row.ownerUserStatus === "active" && row.groupOwnerUserId === row.createdBy &&
      row.setupOwnerUserId === row.createdBy && row.usedAt === null && row.revokedAt === null && row.expiresAt > timestamp;
  }

  async function issueRecoveryLink(authUserId: string | null, groupId: string, targetUserId: string, input: unknown) {
    const { actor, group } = await groupAccess(db).requireGroup(authUserId, groupId);
    if (group.kind !== "shared" || !group.isOwner) throw new GroupError("forbidden");
    if (group.status !== "active") throw new GroupError("group_closing");
    if (targetUserId === actor.id) throw new GroupError("forbidden");
    if (input === null || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).some((key) => key !== "id")) invalidInput();
    const { id } = input as { id?: unknown };
    if (!isUuid7(id)) invalidInput();
    const target = await query(`SELECT u.status AS userStatus, m.status AS memberStatus
      FROM groups_users u JOIN groups_members m ON m.user_id = u.id AND m.group_id = ?
      WHERE u.id = ?`, groupId, targetUserId).first<{ userStatus: string; memberStatus: string }>();
    if (target === null || target.userStatus !== "active" || target.memberStatus !== "active") {
      throw new GroupError("not_found");
    }
    const setupOwner = await query("SELECT owner_user_id AS ownerUserId FROM groups_setup_state WHERE id = 1")
      .first<{ ownerUserId: string | null }>();
    if (setupOwner?.ownerUserId !== actor.id) throw new GroupError("forbidden");
    const token = await makeInviteToken(secrets.recovery, id);
    const tokenHash = await hashInviteToken(token);
    if (tokenHash === null) internal();
    const existing = await query(`SELECT user_id AS userId, group_id AS groupId, created_by AS createdBy
      FROM groups_recovery_links WHERE id = ?`, id)
      .first<{ userId: string; groupId: string; createdBy: string }>();
    if (existing !== null &&
      (existing.userId !== targetUserId || existing.groupId !== groupId || existing.createdBy !== actor.id)) {
      throw new GroupError("id_conflict");
    }
    const timestamp = now();
    let inserted: { id: string }[] = [];
    try {
      const results = await db.batch<{ id: string }>([
        guard(`${membership} AND g.id = ? AND g.status = 'active' AND g.kind = 'shared' AND g.owner_user_id = ?
          AND EXISTS (SELECT 1 FROM groups_setup_state ss WHERE ss.id = 1 AND ss.owner_user_id = ?)`,
          actor.id, groupId, actor.id, actor.id),
        guard(`SELECT 1 FROM groups_users u JOIN groups_members m ON m.user_id = u.id AND m.group_id = ?
          WHERE u.id = ? AND u.status = 'active' AND m.status = 'active'`, groupId, targetUserId),
        query(`UPDATE groups_recovery_links AS rl SET revoked_at = ?
          WHERE rl.user_id = ? AND rl.created_by = ? AND rl.id <> ? AND rl.revoked_at IS NULL AND rl.used_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM groups_recovery_links existing WHERE existing.id = ?)`,
          timestamp, targetUserId, actor.id, id, id),
        query(`INSERT INTO groups_recovery_links
          (id, user_id, group_id, created_by, token_hash, expires_at, recovery_attempts, created_at)
          VALUES (?, ?, ?, ?, ?, ?, '{}', ?) ON CONFLICT(id) DO NOTHING RETURNING id`,
          id, targetUserId, groupId, actor.id, tokenHash, timestamp + day, timestamp),
      ]);
      inserted = results[3].results;
    } catch (error) {
      if (!isGuardFailure(error)) throw error;
      throw new GroupError("forbidden");
    }
    const current = await query(`SELECT user_id AS userId, group_id AS groupId, created_by AS createdBy
      FROM groups_recovery_links WHERE id = ?`, id)
      .first<{ userId: string; groupId: string; createdBy: string }>();
    if (current === null || current.userId !== targetUserId || current.groupId !== groupId || current.createdBy !== actor.id) {
      throw new GroupError("id_conflict");
    }
    return { token, status: inserted.length > 0 ? 201 : 200 };
  }

  async function issueLinkTicket(row: LinkRow, timestamp: number) {
    const attempts = parseRecoveryAttempts(row.recoveryAttempts);
    const reused = reusableRecoveryAttempt(attempts, timestamp);
    const recoveryId = reused ?? newUuid7(timestamp);
    if (reused === null) {
      const attempt = JSON.stringify({ ticket_issued_at: timestamp });
      await db.batch([
        query(`UPDATE groups_recovery_links SET recovery_attempts = json_set(recovery_attempts, ?, json(?))
          WHERE id = ?`, `$.${recoveryId}`, attempt, row.id),
      ]);
    }
    return issueRegistrationTicket(secrets.auth, { kind: "recovery", recoveryId }, timestamp);
  }

  async function readRecoveryLink(token: string) {
    const timestamp = now();
    const row = await findLink(token);
    if (row === null || !usableLink(row, timestamp)) recoveryUnusable();
    return { displayName: row.displayName, ticket: await issueLinkTicket(row, timestamp) };
  }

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

  async function runMaintenance() {
    const resumed = await resumePendingRevocations();
    const cleaned = await cleanupExpiredAttempts();
    const deletedLinks = await cleanupFinishedRecoveryLinks();
    return { ...resumed, cleaned, deletedLinks };
  }

  return {
    issueRecoveryLink, readRecoveryLink, resolveUser, writeRegisteredCredentials, finalizeRecovery, readMemberResult, readOwnerResult,
    findRecoverySource, runMaintenance, cleanupExpiredAttempts, cleanupFinishedRecoveryLinks, resumePendingRevocations, mainRecoveryComplete,
  };
}
