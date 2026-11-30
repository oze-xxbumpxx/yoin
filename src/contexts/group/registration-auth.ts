import type { GroupDatabase } from "./infrastructure/queries.ts";

const ticketCookie = "__Host-yoin.registration";
export const sessionCookieName = "__Host-yoin.session_token";
const claimPrefix = "yoin-registration:";

export type RegistrationSession = { authSessionId: string; authUserId: string; registrationTicketId: string | null };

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

export function registrationAuth(db: GroupDatabase) {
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

  function canSignIn(credentialId: string) {
    return db.prepare(`SELECT 1 FROM auth_passkey p JOIN groups_users u ON u.auth_user_id = p.userId
      WHERE p.credentialID = ? AND u.status = 'active'`).bind(credentialId).first().then((row) => row !== null);
  }

  return { isUsed, claim, discard, canSignIn };
}
