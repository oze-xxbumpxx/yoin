import { passkeyClient } from "@better-auth/passkey/client";
import { createAuthClient } from "void/client";
import { sameOriginFetch } from "./api";
import type { SessionStore } from "./session";

type CurrentUser = { userId: string; displayName: string; personalGroupId: string; canIssueRecoveryLinks: boolean };
type Invite = { groupName: string; usable: boolean; registered: boolean; member: boolean };
export type Account = { kind: "anonymous" } | { kind: "provisional" } | { kind: "registered"; user: CurrentUser };
type Group = { id: string; name: string; kind: "shared" | "personal"; status: string; isOwner: boolean };
type Member = { userId: string; displayName: string; joinedAt: string; isOwner: boolean };
type Recovery = { displayName: string };
type RecoveryResult = { recovered: boolean };

export class RegistrationError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
  }
}

function errorCode(error: unknown, fallback: string) {
  return error && typeof error === "object" && "code" in error && typeof error.code === "string"
    ? error.code : fallback;
}

export function inviteNextStep(invite: Invite, account: Account) {
  if (invite.member) return "open_group";
  if (!invite.usable) return "unusable";
  if (account.kind === "anonymous") return "login";
  return invite.registered ? "accept" : "enter_name";
}

export function createRegistrationApi(baseUrl: string, fetcher: typeof fetch = fetch, signal?: AbortSignal) {
  const request = sameOriginFetch(baseUrl, fetcher, signal);
  const origin = new URL(baseUrl).origin;
  const auth = createAuthClient({
    baseURL: origin,
    basePath: "/api/auth",
    plugins: [passkeyClient()],
    disableDefaultFetchPlugins: true,
    fetchOptions: { customFetchImpl: request },
  });

  async function call<T>(path: string, method: "GET" | "POST", data?: unknown): Promise<T> {
    const response = await request(origin + path, {
      method,
      ...(data === undefined ? {} : {
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
      }),
    });
    if (response.ok) return response.json();
    const problem: unknown = await response.json().catch(() => null);
    throw new RegistrationError(response.status, errorCode(problem, "request_failed"));
  }

  async function readAccount(): Promise<Account> {
    try {
      return { kind: "registered", user: await call<CurrentUser>("/api/me", "GET") };
    } catch (error) {
      if (error instanceof RegistrationError) {
        if (error.status === 401 && error.code === "unauthenticated") return { kind: "anonymous" };
        if (error.status === 403 && error.code === "not_registered") return { kind: "provisional" };
      }
      throw error;
    }
  }

  async function registerPasskey() {
    const { error } = await auth.passkey.addPasskey({ createSession: true });
    if (error) throw new RegistrationError(error.status, errorCode(error, "passkey_failed"));
  }

  async function signIn() {
    const { error } = await auth.signIn.passkey();
    if (error) throw new RegistrationError(error.status, errorCode(error, "passkey_failed"));
  }

  async function signOut() {
    const { error } = await auth.signOut();
    if (error) throw new RegistrationError(error.status, errorCode(error, "sign_out_failed"));
  }

  function tokenPath(kind: "invites" | "recovery", token: string, code: string) {
    if (!/^[0-9a-f]{64}$/u.test(token)) throw new RegistrationError(409, code);
    return `/api/${kind}/${token}`;
  }

  return {
    readAccount, registerPasskey, signIn, signOut,
    groups: () => call<Group[]>("/api/me/groups", "GET"),
    group: (id: string) => call<Group>(`/api/groups/${encodeURIComponent(id)}`, "GET"),
    members: (id: string) => call<Member[]>(`/api/groups/${encodeURIComponent(id)}/members`, "GET"),
    issueInvite: (id: string, data: { id: string; expiresInDays: number; maxUses: number }) =>
      call<{ url: string }>(`/api/groups/${encodeURIComponent(id)}/invite-links`, "POST", data),
    verifySetup: (passphrase: string) =>
      call<{ ownerExists: boolean }>("/api/setup/verify", "POST", { passphrase }),
    completeSetup: (data: { groupId: string; groupName: string; displayName: string }) =>
      call<{ userId: string; groupId: string }>("/api/setup/complete", "POST", data),
    readInvite: async (token: string) => call<Invite>(tokenPath("invites", token, "invite_unusable"), "GET"),
    acceptInvite: async (token: string, displayName?: string) =>
      call<{ groupId: string }>(tokenPath("invites", token, "invite_unusable") + "/accept", "POST", displayName === undefined ? {} : { displayName }),
    restartInvite: async (token: string) => call<{ registered: false }>(tokenPath("invites", token, "invite_unusable") + "/restart", "POST"),
    issueRecoveryLink: (groupId: string, userId: string, data: { id: string }) =>
      call<{ url: string }>(`/api/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(userId)}/recovery-links`, "POST", data),
    readRecovery: async (token: string) => call<Recovery>(tokenPath("recovery", token, "recovery_unusable"), "GET"),
    completeRecovery: async (token: string) =>
      call<RecoveryResult>(tokenPath("recovery", token, "recovery_unusable") + "/complete", "POST", {}),
    recoverOwner: () => call<RecoveryResult>("/api/setup/recover", "POST", {}),
  };
}

type AccountApi = Pick<ReturnType<typeof createRegistrationApi>, "readAccount" | "signIn" | "signOut">;

export function createAccountActions(api: AccountApi, store: SessionStore) {
  let revision = 0;
  let activeUserId: string | null = null;

  async function refresh() {
    const current = ++revision;
    const account = await api.readAccount();
    if (current !== revision) return null;
    if (account.kind === "registered") {
      if (activeUserId !== account.user.userId || store.getSnapshot() === null) {
        store.startSession(account.user.userId);
      }
      activeUserId = account.user.userId;
    } else {
      store.stopSession();
      activeUserId = null;
    }
    return account;
  }

  function clear() {
    ++revision;
    store.stopSession();
    activeUserId = null;
  }

  return {
    refresh,
    async signIn() {
      const current = ++revision;
      await api.signIn();
      return current === revision ? refresh() : null;
    },
    async signOut() {
      ++revision;
      await api.signOut();
      clear();
    },
    clear,
  };
}
