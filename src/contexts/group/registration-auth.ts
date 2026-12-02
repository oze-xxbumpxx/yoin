import type { GroupDatabase } from "./infrastructure/queries.ts";

const ticketCookie = "__Host-yoin.registration";
export const sessionCookieName = "__Host-yoin.session_token";
const claimPrefix = "yoin-registration:";

export type RegistrationSession = {
  authSessionId: string;
  authUserId: string;
  registrationTicketId: string | null;
  recoveryId: string | null;
};

export function registrationCookie(ticket: string | null, maxAge: number): string {
  return `${ticketCookie}=${ticket ?? ""}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Lax`;
}

export function expireRegistrationSessionCookie(): string {
  return `${sessionCookieName}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`;
}

export function readRegistrationCookie(headers: Headers | null): string | null {
  const cookies = headers?.get("cookie")?.split(";").map((item) => item.trim())
    .filter((item) => item.startsWith(`${ticketCookie}=`)) ?? [];
  return cookies.length === 1 ? cookies[0].slice(ticketCookie.length + 1) : null;
}

export function registrationAuth(db: GroupDatabase, sendLogDb: GroupDatabase) {
  const claimId = (ticketId: string) => claimPrefix + ticketId;

  function isUsed(ticketId: string) {
    return db.prepare("SELECT 1 FROM auth_verification WHERE id = ?").bind(claimId(ticketId)).first()
      .then((row) => row !== null);
  }

  async function claim(ticketId: string, expiresAt: number, now: number) {
    const result = await db.batch<{ id: string }>([
      db.prepare("DELETE FROM auth_verification WHERE id GLOB ? AND expiresAt <= ?")
        .bind(claimPrefix + "*", now),
      db.prepare(`INSERT INTO auth_verification (id, identifier, value, expiresAt, createdAt, updatedAt)
        SELECT ?, ?, '', ?, ?, ? WHERE ? > ? ON CONFLICT(id) DO NOTHING RETURNING id`)
        .bind(claimId(ticketId), claimPrefix, expiresAt, now, now, expiresAt, now),
    ]);
    return result[1].results.length === 1;
  }

  /** Preserve the spent ticket's expiry marker after removing its provisional credentials. */
  async function discard(session: RegistrationSession): Promise<void> {
    if (session.registrationTicketId === null) return;
    const pending = `SELECT id FROM auth_user WHERE id = ? AND ticketId = ?
      AND NOT EXISTS (SELECT 1 FROM groups_users WHERE auth_user_id = auth_user.id)`;
    await db.batch([
      db.prepare(`DELETE FROM auth_user WHERE id IN (${pending})`).bind(session.authUserId, session.registrationTicketId),
    ]);
  }

  async function hasPendingRevocation(authUserId: string): Promise<boolean> {
    try {
      const row = await sendLogDb.prepare("SELECT 1 FROM revocations WHERE auth_user_id = ? AND status = 'pending' LIMIT 1")
        .bind(authUserId).first();
      return row !== null;
    } catch {
      return true;
    }
  }

  async function recoveryAttemptPending(recoveryId: string): Promise<boolean> {
    try {
      const member = await db.prepare(`SELECT 1 FROM groups_recovery_links rl, json_each(rl.recovery_attempts) je
        WHERE je.key = ? LIMIT 1`).bind(recoveryId).first();
      if (member !== null) return true;
      const owner = await db.prepare(`SELECT 1 FROM groups_setup_state s, json_each(s.recovery_attempts) je
        WHERE je.key = ? LIMIT 1`).bind(recoveryId).first();
      return owner !== null;
    } catch {
      return true;
    }
  }

  async function recoveryPasskeyPending(passkey: { id: string; credentialID: string; userId: string }): Promise<boolean> {
    try {
      const member = await db.prepare(`SELECT 1 FROM groups_users u
        JOIN groups_recovery_links rl ON rl.user_id = u.id, json_each(rl.recovery_attempts) je
        WHERE u.auth_user_id = ? AND json_extract(je.value, '$.passkey_id') IN (?, ?) LIMIT 1`)
        .bind(passkey.userId, passkey.id, passkey.credentialID).first();
      if (member !== null) return true;
      const owner = await db.prepare(`SELECT 1 FROM groups_users u
        JOIN groups_setup_state s ON s.owner_user_id = u.id, json_each(s.recovery_attempts) je
        WHERE u.auth_user_id = ? AND json_extract(je.value, '$.passkey_id') IN (?, ?) LIMIT 1`)
        .bind(passkey.userId, passkey.id, passkey.credentialID).first();
      return owner !== null;
    } catch {
      return true;
    }
  }

  async function signInBlock(credentialId: string): Promise<"recovery_pending" | "forbidden" | null> {
    try {
      const passkey = await db.prepare(`SELECT p.id, p.userId, p.credentialID FROM auth_passkey p
        JOIN groups_users u ON u.auth_user_id = p.userId
        WHERE p.credentialID = ? AND u.status = 'active'`).bind(credentialId)
        .first<{ id: string; userId: string; credentialID: string }>();
      if (passkey === null) return "forbidden";
      if (await hasPendingRevocation(passkey.userId)) return "recovery_pending";
      return await recoveryPasskeyPending(passkey) ? "recovery_pending" : null;
    } catch {
      return "forbidden";
    }
  }

  async function canSignIn(credentialId: string): Promise<boolean> {
    return await signInBlock(credentialId) === null;
  }

  async function canUseSession(session: RegistrationSession): Promise<boolean> {
    if (await hasPendingRevocation(session.authUserId)) return false;
    return session.recoveryId === null || !await recoveryAttemptPending(session.recoveryId);
  }

  return { isUsed, claim, discard, canSignIn, signInBlock, canUseSession, hasPendingRevocation, recoveryAttemptPending };
}
