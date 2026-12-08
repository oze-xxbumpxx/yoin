import { passkeyClient } from "@better-auth/passkey/client";
import { createAuthClient } from "void/client";
import { sameOriginFetch } from "./api";
import type { SessionStore } from "./session";

type CurrentUser = { userId: string; displayName: string; personalGroupId: string; canIssueRecoveryLinks: boolean };
type Invite = { groupName: string; usable: boolean; registered: boolean; member: boolean };
export type Account = { kind: "anonymous" } | { kind: "provisional" } | { kind: "registered"; user: CurrentUser };
export type Group = { id: string; name: string; kind: "shared" | "personal"; status: string; isOwner: boolean };
export type Member = { userId: string; displayName: string; joinedAt: string; isOwner: boolean };
type Recovery = { displayName: string };
type RecoveryResult = { recovered: boolean };
export type Artist = { id: string; name: string; color: string; inUse: boolean };
export type Venue = { id: string; name: string; nearestStation: string | null; memo: string | null; inUse: boolean };
export type VenueInput = { venueId: string } | { name: string; nearestStation: string | null; memo: string | null };
export type ArtistInput = { artistId: string } | { name: string };
export type ConcertDraftPayload = {
  title: string | null; date: string | null; doorsOpenAt: string | null; startsAt: string | null; officialUrl: string | null;
  venue: VenueInput | null; artists: ArtistInput[];
};
export type ConcertDraft = ConcertDraftPayload & { id: string; createdAt: string };
export type TicketReminder = { kind: string; sendAt: string; status: "scheduled" | "sent" | "canceled"; sentToAnyDevice: boolean };
export type TicketApplication = {
  id: string; concertId: string; applicantUserId: string; saleName: string | null; quantity: number;
  pickupMethod: "convenience" | "smart"; status: "applied" | "won" | "lost" | "paid" | "picked_up";
  displayStatus: "applied" | "won" | "lost" | "paid" | "picked_up" | "expired"; pickupAvailable: boolean;
  resultAnnouncedAt: string | null; paymentDeadline: string | null; pickupStartsAt: string | null;
  seatOrEntryNumber: string | null; concertTitle: string; concertDate: string; applicantDisplayName: string;
  createdAt: string; updatedAt: string; reminders?: TicketReminder[];
};
export type TicketApplicationInput = {
  saleName: string | null; quantity: number; pickupMethod: "convenience" | "smart";
  resultAnnouncedAt: string | null; paymentDeadline: string | null; pickupStartsAt: string | null;
  seatOrEntryNumber: string | null;
};
export type TicketApplicationPatch = Partial<TicketApplicationInput> & { updatedAt: string };
export type PushSubscription = {
  id: string; label: string; createdAt: string; lastFailedAt: string | null; endpoint: string;
};
export type HeldReminder = {
  id: string; applicantDisplayName: string; kind: string; sendAt: string; concertTitle: string;
};
export type HeldReminderDecision = { id: string; status: string; recoverUntil: string };
export type Concert = {
  id: string; title: string; date: string; doorsOpenAt: string | null; startsAt: string | null; officialUrl: string | null;
  venue: { id: string; name: string; nearestStation: string | null; memo: string | null };
  artists: { id: string; name: string; color: string; position: number }[];
  tour: { id: string; name: string; merchSalesInfo: string | null; officialUrl: string | null } | null;
};

export class RegistrationError extends Error {
  constructor(readonly status: number, readonly code: string, readonly errors: { path: string; code: string }[] = []) {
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

  async function call<T>(path: string, method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", data?: unknown): Promise<T> {
    const response = await request(origin + path, {
      method,
      ...(data === undefined ? {} : {
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
      }),
    });
    if (response.ok) return (response.status === 204 ? null : await response.json()) as T;
    const problem: unknown = await response.json().catch(() => null);
    const errors = problem !== null && typeof problem === "object" && "errors" in problem && Array.isArray(problem.errors)
      ? problem.errors.flatMap((entry: unknown) => {
        if (entry === null || typeof entry !== "object" || !("path" in entry) || !("code" in entry) ||
          typeof entry.path !== "string" || typeof entry.code !== "string") return [];
        return [{ path: entry.path, code: entry.code }];
      }) : [];
    throw new RegistrationError(response.status, errorCode(problem, "request_failed"), errors);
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
    heldReminders: (id: string) => call<HeldReminder[]>(`/api/groups/${encodeURIComponent(id)}/held-reminders`, "GET"),
    decideHeldReminder: (id: string, reminderId: string, decision: "send" | "cancel") =>
      call<HeldReminderDecision>(`/api/groups/${encodeURIComponent(id)}/held-reminders/${encodeURIComponent(reminderId)}`, "PUT", { decision }),
    pushSubscriptions: () => call<PushSubscription[]>("/api/me/push-subscriptions", "GET"),
    registerPushSubscription: (subscription: unknown) =>
      call<PushSubscription>("/api/me/push-subscriptions", "POST", subscription),
    group: (id: string) => call<Group>(`/api/groups/${encodeURIComponent(id)}`, "GET"),
    members: (id: string) => call<Member[]>(`/api/groups/${encodeURIComponent(id)}/members`, "GET"),
    artists: (id: string) => call<Artist[]>(`/api/groups/${encodeURIComponent(id)}/artists`, "GET"),
    venues: (id: string) => call<Venue[]>(`/api/groups/${encodeURIComponent(id)}/venues`, "GET"),
    concertDrafts: (id: string) => call<ConcertDraft[]>(`/api/groups/${encodeURIComponent(id)}/concert-drafts`, "GET"),
    createConcertDraft: (id: string, data: ConcertDraftPayload & { id: string }) =>
      call<ConcertDraft>(`/api/groups/${encodeURIComponent(id)}/concert-drafts`, "POST", data),
    updateConcertDraft: (id: string, draftId: string, data: Partial<ConcertDraftPayload>) =>
      call<ConcertDraft>(`/api/groups/${encodeURIComponent(id)}/concert-drafts/${encodeURIComponent(draftId)}`, "PATCH", data),
    deleteConcertDraft: (id: string, draftId: string) =>
      call<null>(`/api/groups/${encodeURIComponent(id)}/concert-drafts/${encodeURIComponent(draftId)}`, "DELETE"),
    confirmConcertDraft: (id: string, draftId: string, data: { concertIds: string[] }) =>
      call<{ concertIds: string[] }>(`/api/groups/${encodeURIComponent(id)}/concert-drafts/${encodeURIComponent(draftId)}/confirm`, "POST", data),
    concerts: (id: string, when: "upcoming" | "past") =>
      call<Concert[]>(`/api/groups/${encodeURIComponent(id)}/concerts?when=${when}`, "GET"),
    concert: (id: string, concertId: string) =>
      call<Concert>(`/api/groups/${encodeURIComponent(id)}/concerts/${encodeURIComponent(concertId)}`, "GET"),
    ticketApplications: (id: string, filter: { concertId?: string; applicant?: "me" } = {}) => {
      const search = new URLSearchParams();
      if (filter.concertId !== undefined) search.set("concertId", filter.concertId);
      if (filter.applicant !== undefined) search.set("applicant", filter.applicant);
      const suffix = search.size === 0 ? "" : `?${search.toString()}`;
      return call<TicketApplication[]>(`/api/groups/${encodeURIComponent(id)}/ticket-applications${suffix}`, "GET");
    },
    ticketApplication: (id: string, applicationId: string) =>
      call<TicketApplication>(`/api/groups/${encodeURIComponent(id)}/ticket-applications/${encodeURIComponent(applicationId)}`, "GET"),
    createTicketApplication: (id: string, data: TicketApplicationInput & { id: string; concertId: string; status: "applied" | "won" }) =>
      call<TicketApplication>(`/api/groups/${encodeURIComponent(id)}/ticket-applications`, "POST", data),
    updateTicketApplication: (id: string, applicationId: string, data: TicketApplicationPatch) =>
      call<TicketApplication>(`/api/groups/${encodeURIComponent(id)}/ticket-applications/${encodeURIComponent(applicationId)}`, "PATCH", data),
    changeTicketApplicationStatus: (id: string, applicationId: string, status: TicketApplication["status"]) =>
      call<TicketApplication>(`/api/groups/${encodeURIComponent(id)}/ticket-applications/${encodeURIComponent(applicationId)}/status`, "PUT", { status }),
    deleteTicketApplication: (id: string, applicationId: string) =>
      call<null>(`/api/groups/${encodeURIComponent(id)}/ticket-applications/${encodeURIComponent(applicationId)}`, "DELETE", {}),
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
