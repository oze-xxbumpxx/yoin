import { passkey } from "@better-auth/passkey";
import type { BetterAuthOptions } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { defineAuth } from "void/auth";
import { captureRegistrationWrites } from "./auth-registration-capture.ts";
import { isCrossOriginPost } from "./src/http/cross-origin-post.ts";
import {
  GroupError, groupRecovery, primaryDatabase, readRegistrationCookie, registrationAuth, sessionCookieName, verifyRegistrationTicket,
} from "./src/contexts/group/index.ts";
import type { GroupDatabase } from "./src/contexts/group/index.ts";
import { maintenanceClosed } from "./src/maintenance-control.ts";

const registrationOptions = "/passkey/generate-register-options";
const registrationVerification = "/passkey/verify-registration";
const authenticationVerification = "/passkey/verify-authentication";
const enabledPaths = new Set([
  registrationOptions, registrationVerification, "/passkey/generate-authenticate-options",
  authenticationVerification, "/get-session", "/sign-out",
]);

function forbidden(): APIError {
  return new APIError("FORBIDDEN", { code: "forbidden" });
}

function publicSession(value: unknown): { user: { id: unknown }; session: { expiresAt: unknown } } | null {
  if (!value || typeof value !== "object" || !("user" in value) || !("session" in value)) return null;
  const { user, session } = value;
  if (!user || typeof user !== "object" || !("id" in user) ||
    !session || typeof session !== "object" || !("expiresAt" in session)) return null;
  return { user: { id: user.id }, session: { expiresAt: session.expiresAt } };
}

function sessionRefs(value: unknown): { userId: string; sessionId: string } | null {
  if (!value || typeof value !== "object" || !("user" in value) || !("session" in value)) return null;
  const { user, session } = value;
  if (!user || typeof user !== "object" || !("id" in user) || typeof user.id !== "string" ||
    !session || typeof session !== "object" || !("id" in session) || typeof session.id !== "string") return null;
  return { userId: user.id, sessionId: session.id };
}

function credentialId(body: unknown): string | null {
  if (!body || typeof body !== "object" || !("response" in body)) return null;
  const { response } = body;
  if (!response || typeof response !== "object" || !("id" in response) || typeof response.id !== "string") return null;
  return response.id;
}

function requiredText(row: Record<string, unknown>, key: string): string {
  const value = row[key];
  if (typeof value !== "string" || value.length === 0) throw new Error(`Better Auth ${key} missing`);
  return value;
}

function optionalText(row: Record<string, unknown>, key: string): string | null {
  const value = row[key];
  return typeof value === "string" ? value : null;
}

function requiredTime(row: Record<string, unknown>, key: string): number {
  const value = row[key];
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number" && Number.isSafeInteger(value)) return value;
  throw new Error(`Better Auth ${key} missing`);
}

function optionalTime(row: Record<string, unknown>, key: string): number | null {
  const value = row[key];
  if (value === null || value === undefined) return null;
  return requiredTime(row, key);
}

function recoveryPasskeyRow(row: Record<string, unknown>) {
  if (typeof row.backedUp !== "boolean" || typeof row.counter !== "number" || !Number.isSafeInteger(row.counter)) {
    throw new Error("Better Auth passkey row invalid");
  }
  return {
    id: requiredText(row, "id"),
    name: optionalText(row, "name"),
    publicKey: requiredText(row, "publicKey"),
    userId: requiredText(row, "userId"),
    credentialID: requiredText(row, "credentialID"),
    counter: row.counter,
    deviceType: requiredText(row, "deviceType"),
    backedUp: row.backedUp,
    transports: optionalText(row, "transports"),
    createdAt: optionalTime(row, "createdAt"),
    aaguid: optionalText(row, "aaguid"),
  };
}

function recoverySessionRow(row: Record<string, unknown>) {
  return {
    id: requiredText(row, "id"),
    expiresAt: requiredTime(row, "expiresAt"),
    token: requiredText(row, "token"),
    createdAt: requiredTime(row, "createdAt"),
    updatedAt: requiredTime(row, "updatedAt"),
    ipAddress: optionalText(row, "ipAddress"),
    userAgent: optionalText(row, "userAgent"),
    userId: requiredText(row, "userId"),
    registrationTicketId: optionalText(row, "registrationTicketId"),
    recoveryId: requiredText(row, "recoveryId"),
  };
}

function recoveryFailure(error: unknown): never {
  if (error instanceof GroupError && error.code === "recovery_unusable") {
    throw new APIError("CONFLICT", { code: "recovery_unusable" });
  }
  throw error;
}

export default defineAuth(({ defaults, env, request }) => {
  const origin = new URL(request.url);
  let services: {
    mainDb: GroupDatabase;
    sendLogDb: GroupDatabase;
    db: ReturnType<typeof registrationAuth>;
    recovery: ReturnType<typeof groupRecovery>;
  } | null = null;
  function recoveryServices() {
    if (services === null) {
      const mainDb = primaryDatabase(env.DB as GroupDatabase);
      const sendLogDb = primaryDatabase(env.SEND_LOG_DB as GroupDatabase);
      services = {
        mainDb,
        sendLogDb,
        db: registrationAuth(mainDb, sendLogDb),
        recovery: groupRecovery({
          db: mainDb,
          sendLogDb,
          secrets: {
            auth: typeof defaults.secret === "string" ? defaults.secret : "",
            recovery: typeof env.RECOVERY_TOKEN_SECRET === "string" ? env.RECOVERY_TOKEN_SECRET : "",
          },
        }),
      };
    }
    return services;
  }
  const adapter = defaults.database;

  async function proof(headers: Headers | null) {
    if (typeof defaults.secret !== "string") throw forbidden();
    const value = await verifyRegistrationTicket(defaults.secret, readRegistrationCookie(headers), Date.now());
    if (value === null) throw forbidden();
    return value;
  }

  return {
    ...defaults,
    // Void 1.12.2 keys its generated Drizzle schema by logical name, even for renamed SQL tables.
    database: typeof adapter === "function" ? (options: BetterAuthOptions) => {
      const base = adapter({
        ...options,
        user: { ...options.user, modelName: "user" },
        account: { ...options.account, modelName: "account" },
        session: { ...options.session, modelName: "session" },
        verification: { ...options.verification, modelName: "verification" },
        plugins: options.plugins?.map((plugin) => plugin.id !== "passkey" ? plugin : {
          ...plugin, schema: { ...plugin.schema, passkey: { ...plugin.schema?.passkey, modelName: "passkey",
            fields: plugin.schema?.passkey?.fields ?? {} } },
        }),
      });
      return captureRegistrationWrites(base, async (passkeyRow, sessionRow) => {
        try {
          await recoveryServices().recovery.writeRegisteredCredentials(recoveryPasskeyRow(passkeyRow), recoverySessionRow(sessionRow));
        } catch (error) {
          if (error instanceof GroupError) throw forbidden();
          throw error;
        }
      });
    } : adapter,
    telemetry: { enabled: false },
    logger: { disabled: true },
    emailAndPassword: { enabled: false },
    user: {
      modelName: "auth_user",
      additionalFields: { ticketId: { type: "string", unique: true, required: false, input: false, returned: false } },
    },
    account: { modelName: "auth_account" },
    verification: { modelName: "auth_verification" },
    session: {
      modelName: "auth_session",
      expiresIn: 365 * 24 * 60 * 60,
      additionalFields: {
        registrationTicketId: { type: "string", input: false, required: false },
        recoveryId: { type: "string", input: false, required: false },
      },
    },
    advanced: {
      useSecureCookies: false,
      defaultCookieAttributes: { secure: true, httpOnly: true, sameSite: "lax", path: "/" },
      crossSubDomainCookies: { enabled: false },
      cookies: {
        session_token: {
          name: sessionCookieName,
        },
        "better-auth-passkey": { name: "__Host-yoin.passkey_challenge" },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (!ctx.path || !enabledPaths.has(ctx.path)) throw new APIError("NOT_FOUND", { code: "not_found" });
        if (ctx.request) {
          const maintenance = typeof env.MAINTENANCE === "string" ? env.MAINTENANCE : undefined;
          const closed = maintenance === "1" || (env.SEND_LOG_DB !== null && typeof env.SEND_LOG_DB === "object" &&
            await maintenanceClosed(primaryDatabase(env.SEND_LOG_DB as GroupDatabase), maintenance));
          if (closed) throw new APIError("SERVICE_UNAVAILABLE", { code: "maintenance" });
        }
        if (isCrossOriginPost(ctx.request?.method ?? "", ctx.headers?.get("origin") ?? null, origin.origin)) throw forbidden();
        if (ctx.path === registrationOptions || ctx.path === registrationVerification) {
          const { ticketId } = await proof(ctx.headers ?? null);
          if (await recoveryServices().db.isUsed(ticketId)) throw forbidden();
          if (ctx.path === registrationVerification && ctx.body?.createSession !== true) throw forbidden();
        }
      }),
      after: createAuthMiddleware(async (ctx) => {
        const result: unknown = ctx.context.returned;
        if (!ctx.request || result instanceof Error) return;
        if (ctx.path === "/get-session") {
          const refs = sessionRefs(result);
          if (refs !== null) {
            const row = await recoveryServices().mainDb.prepare("SELECT recoveryId FROM auth_session WHERE id = ? AND userId = ?")
              .bind(refs.sessionId, refs.userId).first<{ recoveryId: string | null }>();
            const usable = row !== null && await recoveryServices().db.canUseSession({
              authSessionId: refs.sessionId,
              authUserId: refs.userId,
              registrationTicketId: null,
              recoveryId: row.recoveryId,
            });
            if (!usable) throw new APIError("UNAUTHORIZED", { code: "recovery_pending" });
          }
          return ctx.json(publicSession(result));
        }
        if (ctx.path === registrationVerification) {
          const value = await proof(ctx.headers ?? null);
          if (value.entrance.kind === "recovery") {
            const id = credentialId(ctx.body);
            if (id === null) throw forbidden();
            try {
              await recoveryServices().recovery.finalizeRecovery(value.entrance.recoveryId, id);
            } catch (error) {
              recoveryFailure(error);
            }
          }
          return ctx.json({ success: true });
        }
        if (ctx.path === authenticationVerification) {
          const id = credentialId(ctx.body);
          const refs = sessionRefs(result);
          if (id === null || refs === null) throw forbidden();
          const block = await recoveryServices().db.confirmSignInSession(id, refs.sessionId);
          if (block === "recovery_pending") throw new APIError("UNAUTHORIZED", { code: "recovery_pending" });
          if (block !== null) throw forbidden();
          return ctx.json({ success: true });
        }
      }),
    },
    databaseHooks: {
      user: { create: { before: async (user, ctx) => {
        if (ctx?.path !== registrationVerification) throw forbidden();
        const { ticketId } = await proof(ctx.headers ?? null);
        return { data: { ...user, ticketId } };
      } } },
      session: { create: { before: async (session, ctx) => {
        if (ctx?.path !== registrationVerification) return;
        const value = await proof(ctx.headers ?? null);
        return {
          data: {
            ...session,
            registrationTicketId: value.ticketId,
            recoveryId: value.entrance.kind === "recovery" ? value.entrance.recoveryId : null,
          },
        };
      } } },
    },
    plugins: [
      passkey({
        rpName: "yoin",
        rpID: origin.hostname,
        origin: origin.origin,
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
        schema: { passkey: { modelName: "auth_passkey" } },
        registration: {
          requireSession: false,
          resolveUser: async ({ ctx }) => {
            const value = await proof(ctx.headers ?? null);
            if (value.entrance.kind === "recovery") {
              const target = await recoveryServices().recovery.resolveUser(value.entrance.recoveryId);
              if (target === null) throw forbidden();
              return { id: target.authUserId, name: "yoin", displayName: "yoin" };
            }
            return { id: value.ticketId, name: "yoin", displayName: "yoin" };
          },
          afterVerification: async ({ ctx, user }) => {
            const value = await proof(ctx.headers ?? null);
            if (!await recoveryServices().db.claim(value.ticketId, value.expiresAt, Date.now())) throw forbidden();
            if (value.entrance.kind === "recovery") {
              const target = await recoveryServices().recovery.resolveUser(value.entrance.recoveryId);
              if (target === null || user.id !== target.authUserId) throw forbidden();
              return { userId: target.authUserId };
            }
            if (value.ticketId !== user.id) throw forbidden();
            const created = await ctx.context.internalAdapter.createUser({
              name: "yoin", email: `${value.ticketId}@passkey.invalid`, emailVerified: false,
            }, { method: "passkey" });
            return { userId: created.id };
          },
        },
        authentication: { afterVerification: async ({ clientData }) => {
          const block = await recoveryServices().db.signInBlock(clientData.id);
          if (block === "recovery_pending") throw new APIError("UNAUTHORIZED", { code: "recovery_pending" });
          if (block !== null) throw forbidden();
        } },
      }),
    ],
  };
});
