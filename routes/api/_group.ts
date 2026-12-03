import { defineHandler } from "void";
import { getSession } from "void/auth";
import { isCrossOriginPost } from "../../src/http/cross-origin-post.ts";
import {
  expireRegistrationSessionCookie, GroupError, groupAccess, groupRecovery, groupRegistration, readRegistrationCookie, registrationAuth,
  primaryDatabase, registrationCookie, ticketLifetime,
} from "../../src/contexts/group/index.ts";
import type { GroupDatabase, RegistrationSession } from "../../src/contexts/group/index.ts";

export const problems = {
  unauthenticated: [401, "Unauthorized"],
  not_registered: [403, "Forbidden"],
  account_closing: [403, "Forbidden"],
  forbidden: [403, "Forbidden"],
  not_found: [404, "Not Found"],
  group_closing: [409, "Conflict"],
  id_conflict: [409, "Conflict"],
  invite_unusable: [409, "Conflict"],
  setup_closed: [409, "Conflict"],
  recovery_unusable: [409, "Conflict"],
  recovery_pending: [401, "Unauthorized"],
  invalid_input: [422, "Unprocessable Content"],
  too_many_attempts: [429, "Too Many Requests"],
  internal: [500, "Internal Server Error"],
  maintenance: [503, "Service Unavailable"],
} as const;

type Operation = "verifySetup" | "completeSetup" | "readInvite" | "restartInvite" | "acceptInvite" | "issueInvite" |
  "me" | "myGroups" | "group" | "members" | "createGroup" | "issueRecoveryLink" | "readRecovery" | "completeRecovery" |
  "readOwnerRecovery";
type Environment = {
  DB: GroupDatabase; SEND_LOG_DB: GroupDatabase; BETTER_AUTH_SECRET: string; INVITE_TOKEN_SECRET: string;
  RECOVERY_TOKEN_SECRET: string; SETUP_PASSPHRASE: string; MAINTENANCE: string;
};

function problem(code: keyof typeof problems) {
  const [status, title] = problems[code];
  return Response.json({
    type: "about:blank", title, status, code,
    ...(code === "invalid_input" ? { errors: [{ path: "", code: "invalid" }] } : {}),
  }, { status, headers: { "Content-Type": "application/problem+json", "Cache-Control": "no-store" } });
}

function json(body: unknown, status = 200, cookies: string[] = []) {
  const headers = new Headers({ "Cache-Control": "no-store" });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return Response.json(body, { status, headers });
}

async function body(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new GroupError("invalid_input");
  }
}

async function emptyBody(request: Request): Promise<void> {
  const text = await request.text();
  if (text.trim() === "") return;
  try {
    const value: unknown = JSON.parse(text);
    if (value !== null && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0) return;
  } catch {
    throw new GroupError("invalid_input");
  }
  throw new GroupError("invalid_input");
}

function japanTime(timestamp: number) {
  return new Date(timestamp + 9 * 60 * 60_000).toISOString().replace(/Z$/u, "+09:00");
}

/** The request is handled here so every app endpoint shares the no-store and problem boundaries. */
export async function groupRequest(
  operation: Operation, request: Request, env: Environment, session: RegistrationSession | null, id: string, resourceId = "",
) {
  try {
    if (env.MAINTENANCE === "1") return problem("maintenance");
    const origin = new URL(request.url).origin;
    if (isCrossOriginPost(request.method, request.headers.get("Origin"), origin)) return problem("forbidden");
    const db = primaryDatabase(env.DB);
    const sendLogDb = primaryDatabase(env.SEND_LOG_DB);
    const access = groupAccess(db);
    const auth = registrationAuth(db, sendLogDb);
    const register = groupRegistration({
      db, discardRegistration: auth.discard,
      secrets: { auth: env.BETTER_AUTH_SECRET, invite: env.INVITE_TOKEN_SECRET, setup: env.SETUP_PASSPHRASE },
    });
    const recovery = groupRecovery({
      db, sendLogDb,
      secrets: { auth: env.BETTER_AUTH_SECRET, recovery: env.RECOVERY_TOKEN_SECRET },
    });
    const actor = session?.authUserId ?? null;
    if (actor === null && operation !== "verifySetup" && operation !== "readInvite" && operation !== "readRecovery" &&
      operation !== "completeRecovery" && operation !== "readOwnerRecovery") return problem("unauthenticated");
    if (actor !== null && session !== null && !await auth.canUseSession(session)) return problem("recovery_pending");
    const ticket = readRegistrationCookie(request.headers);
    switch (operation) {
      case "verifySetup": {
        const result = await register.verifySetup(await body(request));
        return json({ ownerExists: result.ownerExists }, 200,
          [registrationCookie(result.ticket, result.ticket === null ? 0 : ticketLifetime / 1000)]);
      }
      case "completeSetup":
        return json(await register.completeSetup(session, ticket, await body(request)), 200, [registrationCookie(null, 0)]);
      case "readInvite": {
        const { ticket: issued, ...result } = await register.readInvite(id, actor);
        return json(result, 200, issued === null ? [] : [registrationCookie(issued, ticketLifetime / 1000)]);
      }
      case "restartInvite": {
        const issued = await register.restartInvite(id, session, ticket);
        return json({ registered: false }, 200, [
          registrationCookie(issued, ticketLifetime / 1000), expireRegistrationSessionCookie(),
        ]);
      }
      case "acceptInvite":
        return json(await register.acceptInvite(id, session, ticket, await body(request)), 200, [registrationCookie(null, 0)]);
      case "issueInvite": {
        const { token, status } = await register.issueInvite(actor, id, await body(request));
        return json({ url: new URL(`/join?token=${token}`, origin).href }, status);
      }
      case "issueRecoveryLink": {
        const { token, status } = await recovery.issueRecoveryLink(actor, id, resourceId, await body(request));
        return json({ url: new URL(`/recover/${token}`, origin).href }, status);
      }
      case "readRecovery": {
        const { ticket: issued, ...result } = await recovery.readRecoveryLink(id);
        return json(result, 200, [registrationCookie(issued, ticketLifetime / 1000)]);
      }
      case "completeRecovery":
        await emptyBody(request);
        return json(await recovery.readMemberResult(id, ticket));
      case "readOwnerRecovery":
        await emptyBody(request);
        return json(await recovery.readOwnerResult(ticket));
      case "me":
        return json(await access.me(actor));
      case "myGroups":
        return json(await access.myGroups(actor));
      case "group":
        return json((await access.requireGroup(actor, id)).group);
      case "members":
        return json((await access.members(actor, id)).map((row) => ({ ...row, joinedAt: japanTime(row.joinedAt) })));
      case "createGroup": {
        const result = await register.createGroup(actor, await body(request));
        return json({ id: result.id }, result.status);
      }
    }
  } catch (error) {
    return problem(error instanceof GroupError ? error.code : "internal");
  }
}

export function groupHandler(operation: Operation, param: "token" | "groupId" | null = null, resourceParam: "userId" | null = null) {
  return defineHandler((c) => {
    const state = getSession();
    const record = state?.session;
    const registrationTicketId = record && "registrationTicketId" in record && typeof record.registrationTicketId === "string"
      ? record.registrationTicketId : null;
    const recoveryId = record && "recoveryId" in record && typeof record.recoveryId === "string" ? record.recoveryId : null;
    const session = state === null ? null : {
      authSessionId: state.session.id, authUserId: state.user.id, registrationTicketId, recoveryId,
    };
    return groupRequest(operation, c.req.raw, {
      DB: c.env.DB,
      BETTER_AUTH_SECRET: c.env.BETTER_AUTH_SECRET as string,
      INVITE_TOKEN_SECRET: c.env.INVITE_TOKEN_SECRET as string,
      RECOVERY_TOKEN_SECRET: c.env.RECOVERY_TOKEN_SECRET as string,
      SEND_LOG_DB: c.env.SEND_LOG_DB as GroupDatabase,
      SETUP_PASSPHRASE: c.env.SETUP_PASSPHRASE as string,
      MAINTENANCE: c.env.MAINTENANCE as string,
    }, session, param === null ? "" : c.req.param(param) ?? "", resourceParam === null ? "" : c.req.param(resourceParam) ?? "");
  });
}
