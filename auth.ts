import { passkey } from "@better-auth/passkey";
import type { BetterAuthOptions } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { defineAuth } from "void/auth";
import { readRegistrationCookie, registrationAuth, sessionCookieName, verifyRegistrationTicket } from "./src/contexts/group/index.ts";
import type { GroupDatabase } from "./src/contexts/group/index.ts";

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

export default defineAuth(({ defaults, env, request }) => {
  const origin = new URL(request.url);
  const db = registrationAuth(env.DB as GroupDatabase);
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
    database: typeof adapter === "function" ? (options: BetterAuthOptions) => adapter({
      ...options,
      user: { ...options.user, modelName: "user" },
      account: { ...options.account, modelName: "account" },
      session: { ...options.session, modelName: "session" },
      verification: { ...options.verification, modelName: "verification" },
      plugins: options.plugins?.map((plugin) => plugin.id !== "passkey" ? plugin : {
        ...plugin, schema: { ...plugin.schema, passkey: { ...plugin.schema?.passkey, modelName: "passkey",
          fields: plugin.schema?.passkey?.fields ?? {} } },
      }),
    }) : adapter,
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
      additionalFields: { registrationTicketId: { type: "string", input: false, required: false } },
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
        if (ctx.request && env.MAINTENANCE === "1") throw new APIError("SERVICE_UNAVAILABLE", { code: "maintenance" });
        if (ctx.request?.method === "POST" && ctx.headers?.get("origin") !== origin.origin) throw forbidden();
        if (ctx.path === registrationOptions || ctx.path === registrationVerification) {
          const { ticketId } = await proof(ctx.headers ?? null);
          if (await db.isUsed(ticketId)) throw forbidden();
          if (ctx.path === registrationVerification && ctx.body?.createSession !== true) throw forbidden();
        }
      }),
      after: createAuthMiddleware(async (ctx) => {
        const result: unknown = ctx.context.returned;
        if (!ctx.request || result instanceof Error) return;
        if (ctx.path === "/get-session") return ctx.json(publicSession(result));
        if (ctx.path === registrationVerification || ctx.path === authenticationVerification) {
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
        const { ticketId } = await proof(ctx.headers ?? null);
        return { data: { ...session, registrationTicketId: ticketId } };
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
            const { ticketId } = await proof(ctx.headers ?? null);
            return { id: ticketId, name: "yoin", displayName: "yoin" };
          },
          afterVerification: async ({ ctx, user }) => {
            const { ticketId, expiresAt } = await proof(ctx.headers ?? null);
            if (ticketId !== user.id || !await db.claim(ticketId, expiresAt, Date.now())) throw forbidden();
            const created = await ctx.context.internalAdapter.createUser({
              name: "yoin", email: `${ticketId}@passkey.invalid`, emailVerified: false,
            }, { method: "passkey" });
            return { userId: created.id };
          },
        },
        authentication: { afterVerification: async ({ clientData }) => {
          if (!await db.canSignIn(clientData.id)) throw forbidden();
        } },
      }),
    ],
  };
});
