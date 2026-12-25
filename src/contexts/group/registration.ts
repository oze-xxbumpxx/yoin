import { GroupError, groupAccess } from "./group-access.ts";
import { normalizedGroupName } from "./group-name.ts";
import { groupQueries, isGuardFailure } from "./infrastructure/queries.ts";
import type { GroupDatabase } from "./infrastructure/queries.ts";
import type { RegistrationSession } from "./registration-auth.ts";
import { parseRecoveryAttempts, reusableRecoveryAttempt } from "./recovery-attempts.ts";
import {
  hashInviteToken, issueRegistrationTicket, isUuid7, makeInviteToken, matchesPassphrase, newUuid7,
  verifyRegistrationTicket,
} from "./registration-secrets.ts";
import { day, hour } from "./duration.ts";

type Secrets = { auth: string; invite: string; setup: string };
type RegistrationOptions = {
  db: GroupDatabase;
  secrets: Secrets;
  now?: () => number;
  /** Atomically discard only the unclaimed credentials minted for this ticket. */
  discardRegistration: (session: RegistrationSession) => Promise<void>;
};
type Invite = {
  id: string; groupId: string; groupName: string; expiresAt: number; maxUses: number;
  usedCount: number; revokedAt: number | null; groupStatus: string; memberStatus: "active" | "leaving" | null;
};

export function fields(input: unknown, allowed: string[]): Record<string, unknown> {
  if (input === null || typeof input !== "object" || Array.isArray(input) ||
    Object.keys(input).some((key) => !allowed.includes(key))) throw new GroupError("invalid_input");
  return input as Record<string, unknown>;
}

function displayNameField(value: unknown): string {
  if (typeof value !== "string" || value.trim() === "") throw new GroupError("invalid_input");
  return value.trim();
}

export function groupRegistration({ db, secrets, now = Date.now, discardRegistration }: RegistrationOptions) {
  const { query, guard, membership, user, insertUser, insertGroup, insertMember } = groupQueries(db);
  const { requireGroup } = groupAccess(db);
  const ticket = (value: string | null) => verifyRegistrationTicket(secrets.auth, value, now());

  async function createGroup(authUserId: string | null, input: unknown) {
    const actor = await groupAccess(db).requireUser(authUserId);
    const { id, name } = fields(input, ["id", "name"]);
    if (!isUuid7(id)) throw new GroupError("invalid_input");
    const label = normalizedGroupName(name);
    const timestamp = now();
    try {
      const result = await db.batch<{ id: string }>([
        guard("SELECT 1 FROM groups_users WHERE id = ? AND status = 'active'", actor.id),
        query(`INSERT INTO groups_groups (id, name, owner_user_id, kind, status, created_at)
          VALUES (?, ?, ?, 'shared', 'active', ?) ON CONFLICT(id) DO NOTHING RETURNING id`, id, label, actor.id, timestamp),
        query(`INSERT INTO groups_members (group_id, user_id, joined_at, status)
          SELECT ?, ?, ?, 'active' WHERE changes() = 1`, id, actor.id, timestamp),
      ]);
      if (result[1].results.length) return { id, status: 201 };
    } catch (error) {
      if (!isGuardFailure(error)) throw error;
      await groupAccess(db).requireUser(authUserId);
      throw error;
    }
    const existing = await query(`SELECT name, kind, owner_user_id AS ownerUserId FROM groups_groups WHERE id = ?`, id)
      .first<{ name: string; kind: string; ownerUserId: string }>();
    if (existing?.kind !== "shared" || existing.name !== label || existing.ownerUserId !== actor.id) {
      throw new GroupError("id_conflict");
    }
    return { id, status: 200 };
  }

  async function requireRegistration(session: RegistrationSession, value: string | null, inviteId: string | null) {
    const proof = await ticket(value);
    if (!proof || proof.ticketId !== session.registrationTicketId ||
      (inviteId === null ? proof.entrance.kind !== "setup" :
        proof.entrance.kind !== "invite" || proof.entrance.inviteId !== inviteId)) {
      throw new GroupError("forbidden");
    }
    return proof;
  }

  async function verifySetup(input: unknown) {
    const { passphrase } = fields(input, ["passphrase"]);
    if (typeof passphrase !== "string") throw new GroupError("invalid_input");
    const correct = await matchesPassphrase(secrets.setup, passphrase);
    const timestamp = now();
    const row = await query(`
      INSERT INTO groups_setup_state (id, failed_count) VALUES (1, ?)
      ON CONFLICT(id) DO UPDATE SET
        locked_until = CASE WHEN ? = 0 THEN NULL WHEN failed_count >= 4 AND locked_until IS NULL THEN ? ELSE NULL END,
        failed_count = CASE WHEN ? = 0 THEN 0 WHEN locked_until IS NOT NULL THEN 1 ELSE failed_count + 1 END
      WHERE locked_until IS NULL OR locked_until <= ?
      RETURNING locked_until AS lockedUntil
    `, correct ? 0 : 1, correct ? 0 : 1, timestamp + hour, correct ? 0 : 1, timestamp)
      .first<{ lockedUntil: number | null }>();
    if (row === null || row.lockedUntil !== null) throw new GroupError("too_many_attempts");
    if (!correct) throw new GroupError("forbidden");
    const existing = await query("SELECT 1 FROM groups_users LIMIT 1").first();
    const ownerExists = existing !== null;
    if (!ownerExists) {
      return { ownerExists, ticket: await issueRegistrationTicket(secrets.auth, { kind: "setup" }, timestamp) };
    }
    const state = await query(`SELECT recovery_attempts AS recoveryAttempts, completed_recovery_id AS completedRecoveryId
      FROM groups_setup_state WHERE id = 1`).first<{ recoveryAttempts: string; completedRecoveryId: string | null }>();
    if (state === null) throw new Error("Group setup state missing");
    const attempts = parseRecoveryAttempts(state.recoveryAttempts);
    const reused = reusableRecoveryAttempt(attempts, timestamp);
    const recoveryId = reused ?? newUuid7(timestamp);
    if (reused === null) {
      await db.batch([query("UPDATE groups_setup_state SET recovery_attempts = json_set(recovery_attempts, ?, json(?)) WHERE id = 1",
        `$.${recoveryId}`, JSON.stringify({
          ticket_issued_at: timestamp,
          previous_completed_recovery_id: state.completedRecoveryId,
        }))]);
    }
    return { ownerExists, ticket: await issueRegistrationTicket(secrets.auth, { kind: "recovery", recoveryId }, timestamp) };
  }

  async function completeSetup(session: RegistrationSession | null, registrationTicket: string | null, input: unknown) {
    if (session === null) throw new GroupError("unauthenticated");
    const { groupId, groupName, displayName } = fields(input, ["groupId", "groupName", "displayName"]);
    if (!isUuid7(groupId)) throw new GroupError("invalid_input");
    const groupLabel = normalizedGroupName(groupName, "groupName");
    const displayLabel = displayNameField(displayName);
    const proof = await requireRegistration(session, registrationTicket, null);
    const failClosed = async () => {
      await discardRegistration(session);
      throw new GroupError("setup_closed");
    };
    if (await query("SELECT 1 FROM groups_users LIMIT 1").first() !== null) return failClosed();
    const timestamp = now();
    if (proof.expiresAt <= timestamp) throw new GroupError("forbidden");
    const userId = newUuid7(timestamp);
    const personalId = newUuid7(timestamp);
    try {
      await db.batch([
        guard("SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM groups_users)"),
        insertUser(userId, session.authUserId, displayLabel, timestamp),
        insertGroup(personalId, displayLabel, userId, "personal", timestamp),
        insertGroup(groupId, groupLabel, userId, "shared", timestamp),
        insertMember(personalId, userId, timestamp),
        insertMember(groupId, userId, timestamp),
        query(`INSERT INTO groups_setup_state (id, owner_user_id) VALUES (1, ?)
          ON CONFLICT(id) DO UPDATE SET owner_user_id = excluded.owner_user_id`, userId),
      ]);
    } catch (error) {
      if (isGuardFailure(error)) return failClosed();
      throw error;
    }
    return { userId, groupId };
  }

  async function issueInvite(authUserId: string | null, groupId: string, input: unknown) {
    const { actor, group } = await requireGroup(authUserId, groupId);
    if (group.kind !== "shared" || !group.isOwner) throw new GroupError("forbidden");
    if (group.status !== "active") throw new GroupError("group_closing");
    const { id, expiresInDays, maxUses } = fields(input, ["id", "expiresInDays", "maxUses"]);
    if (!isUuid7(id) || typeof expiresInDays !== "number" || !Number.isInteger(expiresInDays) ||
      expiresInDays < 1 || expiresInDays > 7 ||
      typeof maxUses !== "number" || !Number.isInteger(maxUses) || maxUses < 1 || maxUses > 10) {
      throw new GroupError("invalid_input");
    }
    const token = await makeInviteToken(secrets.invite, id);
    const tokenHash = await hashInviteToken(token);
    const expiresAt = now() + expiresInDays * day;
    let results: { results: { id: string }[] }[];
    try {
      results = await db.batch<{ id: string }>([
        guard(`${membership} AND g.id = ? AND g.status = 'active' AND g.kind = 'shared' AND g.owner_user_id = ?`, actor.id, groupId, actor.id),
        query(`INSERT INTO groups_invite_links (id, group_id, created_by, token_hash, expires_at, expires_in_days, max_uses)
          VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING RETURNING id`, id, groupId, actor.id, tokenHash, expiresAt, expiresInDays, maxUses),
      ]);
    } catch (error) {
      if (!isGuardFailure(error)) throw error;
      if ((await requireGroup(authUserId, groupId)).group.status !== "active") throw new GroupError("group_closing");
      throw new GroupError("forbidden");
    }
    const existing = await query(`SELECT group_id AS groupId, created_by AS createdBy,
      expires_in_days AS expiresInDays, max_uses AS maxUses FROM groups_invite_links WHERE id = ?`, id)
      .first<{ groupId: string; createdBy: string; expiresInDays: number | null; maxUses: number }>();
    if (!existing || existing.groupId !== groupId || existing.createdBy !== actor.id ||
      existing.expiresInDays !== expiresInDays || existing.maxUses !== maxUses) throw new GroupError("id_conflict");
    const inserted = results[1].results.length > 0;
    return { token, status: inserted ? 201 : 200 };
  }

  async function findInvite(token: string, userId: string | null) {
    const hash = await hashInviteToken(token);
    if (hash === null) return null;
    return query(`SELECT i.id, i.group_id AS groupId, g.name AS groupName, i.expires_at AS expiresAt,
      i.max_uses AS maxUses, i.used_count AS usedCount, i.revoked_at AS revokedAt,
      g.status AS groupStatus, m.status AS memberStatus FROM groups_invite_links i
      JOIN groups_groups g ON g.id = i.group_id
      LEFT JOIN groups_members m ON m.group_id = g.id AND m.user_id = ? WHERE i.token_hash = ?`, userId, hash)
      .first<Invite>();
  }

  function usable(invite: Invite, timestamp: number) {
    return invite.groupStatus === "active" && invite.memberStatus !== "leaving" && invite.revokedAt === null &&
      invite.expiresAt > timestamp && invite.usedCount < invite.maxUses;
  }

  async function readInvite(token: string, authUserId: string | null) {
    const actor = authUserId === null ? null : await user(authUserId);
    if (actor?.status === "withdrawing") throw new GroupError("account_closing");
    const invite = await findInvite(token, actor?.id ?? null);
    if (invite === null) throw new GroupError("invite_unusable");
    const member = invite.memberStatus === "active" && invite.groupStatus === "active";
    if (!member && !usable(invite, now())) throw new GroupError("invite_unusable");
    return { groupName: invite.groupName, usable: usable(invite, now()), registered: actor !== null, member,
      ticket: authUserId === null ? await issueRegistrationTicket(secrets.auth, { kind: "invite", inviteId: invite.id }, now()) : null };
  }

  async function restartInvite(token: string, session: RegistrationSession | null, registrationTicket: string | null) {
    if (session === null) throw new GroupError("unauthenticated");
    const actor = await user(session.authUserId);
    if (actor?.status === "withdrawing") throw new GroupError("account_closing");
    if (actor !== null || session.registrationTicketId === null) throw new GroupError("forbidden");
    const invite = await findInvite(token, null);
    if (invite === null || !usable(invite, now())) throw new GroupError("invite_unusable");
    const proof = await ticket(registrationTicket);
    if (proof?.entrance.kind === "invite" && proof.entrance.inviteId === invite.id &&
      proof.ticketId === session.registrationTicketId) throw new GroupError("forbidden");
    const issued = await issueRegistrationTicket(secrets.auth, { kind: "invite", inviteId: invite.id }, now());
    await discardRegistration(session);
    return issued;
  }

  async function acceptInvite(token: string, session: RegistrationSession | null, registrationTicket: string | null, input: unknown) {
    if (session === null) throw new GroupError("unauthenticated");
    const data = fields(input, ["displayName"]);
    if ("displayName" in data && typeof data.displayName !== "string") throw new GroupError("invalid_input");
    const { displayName } = data;
    const actor = await user(session.authUserId);
    if (actor?.status === "withdrawing") throw new GroupError("account_closing");
    const invite = await findInvite(token, actor?.id ?? null);
    if (invite === null) {
      const proof = actor === null ? await ticket(registrationTicket) : null;
      if (proof?.entrance.kind === "invite" && proof.ticketId === session.registrationTicketId &&
        token === await makeInviteToken(secrets.invite, proof.entrance.inviteId)) {
        await discardRegistration(session);
      }
      throw new GroupError("invite_unusable");
    }
    if (invite.memberStatus === "active" && invite.groupStatus === "active") return { groupId: invite.groupId };
    const proof = actor === null ? await requireRegistration(session, registrationTicket, invite.id) : null;
    const label = actor === null ? displayNameField(displayName) : null;
    const timestamp = now();
    if (proof !== null && proof.expiresAt <= timestamp) throw new GroupError("forbidden");
    const unusable = async () => {
      if (proof !== null) await discardRegistration(session);
      throw new GroupError("invite_unusable");
    };
    if (!usable(invite, timestamp)) return unusable();
    const userId = actor?.id ?? newUuid7(timestamp);
    const personalId = newUuid7(timestamp);
    try {
      await db.batch([
        guard(`SELECT 1 FROM groups_invite_links i JOIN groups_groups g ON g.id = i.group_id
          WHERE i.id = ? AND i.expires_at > ? AND i.revoked_at IS NULL AND i.used_count < i.max_uses
            AND g.status = 'active' AND NOT EXISTS (
              SELECT 1 FROM groups_members m WHERE m.group_id = g.id AND m.user_id = ?
            ) AND ${proof !== null ?
              `NOT EXISTS (SELECT 1 FROM groups_users u WHERE u.auth_user_id = ?) AND EXISTS (
                SELECT 1 FROM auth_session s JOIN auth_passkey p ON p.userId = s.userId
                WHERE s.id = ? AND s.userId = ? AND s.registrationTicketId = ? AND s.expiresAt > ?
              )` :
              "EXISTS (SELECT 1 FROM groups_users u WHERE u.auth_user_id = ? AND u.status = 'active')"}`,
        invite.id, timestamp, userId, session.authUserId,
        ...(proof === null ? [] : [session.authSessionId, session.authUserId, proof.ticketId, timestamp])),
        ...(label === null ? [] : [
          insertUser(userId, session.authUserId, label, timestamp),
          insertGroup(personalId, label, userId, "personal", timestamp),
          insertMember(personalId, userId, timestamp),
        ]),
        insertMember(invite.groupId, userId, timestamp),
        query("UPDATE groups_invite_links SET used_count = used_count + 1 WHERE id = ?", invite.id),
      ]);
    } catch (error) {
      if (!isGuardFailure(error)) throw error;
      const current = await user(session.authUserId);
      if (current?.status === "withdrawing") throw new GroupError("account_closing");
      const latest = await findInvite(token, current?.id ?? null);
      if (latest?.memberStatus === "active" && latest.groupStatus === "active") return { groupId: latest.groupId };
      return unusable();
    }
    return { groupId: invite.groupId };
  }

  return { verifySetup, completeSetup, issueInvite, readInvite, restartInvite, acceptInvite, createGroup, verifyTicket: ticket };
}
