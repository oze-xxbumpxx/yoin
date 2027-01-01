import { passkeyClient } from "@better-auth/passkey/client";
import { createAuthClient } from "void/client";
import { sameOriginFetch } from "./api";
import { merchApiPaths } from "./merch-api";
import type {
  MerchBuyerInput,
  MerchBuyerResult,
  MerchDeletionImpact,
  MerchDraft,
  MerchDraftConfirmInput,
  MerchDraftConfirmation,
  MerchDraftCreateInput,
  MerchDraftPatchInput,
  MerchImage,
  MerchImageContentType,
  MerchImageUpload,
  MerchItem,
  MerchItemPatchInput,
  MerchList,
  MerchPurchaseList,
  MerchPurchaseStatusInput,
  MerchPurchaseStatusResult,
  MerchRequestedList,
  MerchRequestInput,
  MerchRequestResult,
  MerchSummary,
} from "./merch-api";
import type { SessionStore } from "./session";

type CurrentUser = { userId: string; displayName: string; personalGroupId: string; canIssueRecoveryLinks: boolean };
type Invite = { groupName: string; usable: boolean; registered: boolean; member: boolean };
export type Account = { kind: "anonymous" } | { kind: "provisional" } | { kind: "registered"; user: CurrentUser };
export type Group = { id: string; name: string; kind: "shared" | "personal"; status: string; isOwner: boolean };
export type MyGroup = Group & { joinedAt?: string; memberCount?: number };
export type ErasureActiveTicket = { concertName: string; date: string; quantity: number; recipientDisplayName: string };
export type ErasureLostCounts = {
  attendances: number; companions: number; ticketApplications: number; ticketDistributions: number;
  merchRequests: number; merchDrafts: number; merchBuyerAssignments: number; catalogDrafts: number;
  changeNotices: number; concerts: number; merchItems: number; members: number; reminders: number; pushSubscriptions: number;
};
export type ErasurePreview = {
  lost: ErasureLostCounts;
  kept: { attendances: number };
  activeTickets: ErasureActiveTicket[];
};
export type RemovalPreview = ErasurePreview & {
  nextOwnerCandidates: { userId: string; displayName: string }[] | null;
};
export type DisbandPreview = ErasurePreview;
export type WithdrawalPreview = ErasurePreview & {
  ownerGroups: { groupId: string; groupName: string; nextOwnerDisplayName: string | null }[];
};
export type Member = { userId: string; displayName: string; joinedAt: string; isOwner: boolean };
type Recovery = { displayName: string };
type RecoveryResult = { recovered: boolean };
export type LegalOperator = { name: string | null };
export type Artist = { id: string; name: string; color: string; inUse: boolean };
export type Venue = { id: string; name: string; nearestStation: string | null; memo: string | null; inUse: boolean };
export type Tour = { id: string; name: string; merchSalesInfo: string | null; officialUrl: string | null };
export type ConcertBlockers = {
  ticketApplications: number; setlistItems: number; attendances: number; merchItems: number; merchLists: number;
};
export type ConcertChange = "date" | "time" | "venue";
export type VenueInput = { venueId: string } | { name: string; nearestStation: string | null; memo: string | null };
export type ArtistInput = { artistId: string } | { name: string };
export type ConcertDraftConcert = {
  title: string | null; date: string | null; doorsOpenAt: string | null; startsAt: string | null; officialUrl: string | null;
  venue: VenueInput | null; artists: ArtistInput[];
};
export type TourInput = { tourId: string } | { name: string; merchSalesInfo: string | null; officialUrl: string | null };
export type ConcertDraftPayload = { tour: TourInput | null; concerts: ConcertDraftConcert[] };
export type ConcertDraft = ConcertDraftPayload & { id: string; createdAt: string };
export type SetlistItem = { id: string; position: number; title: string; artistId: string | null; note: string | null };
export type SetlistItemInput = { title: string; note: string | null; artistId: string | null };
export type Setlist = { version: number; items: SetlistItem[]; updatedBy: string | null; updatedAt: string | null };
export type SetlistCurrent = { version: number; items: SetlistItem[] };
export type TicketReminder = { kind: string; sendAt: string; status: "scheduled" | "sent" | "canceled"; sentToAnyDevice: boolean };
export type TicketDistribution = {
  seq: number; userId: string | null; displayName: string | null; guestName: string | null; distributedAt: string | null;
};
export type TicketDistributionInput = {
  seq: number; userId: string | null; guestName: string | null; distributed: boolean;
};
export type TicketApplication = {
  id: string; concertId: string; applicantUserId: string; saleName: string | null; quantity: number;
  pickupMethod: "convenience" | "smart"; status: "applied" | "won" | "lost" | "paid" | "picked_up";
  displayStatus: "applied" | "won" | "lost" | "paid" | "picked_up" | "expired"; pickupAvailable: boolean;
  resultAnnouncedAt: string | null; paymentDeadline: string | null; pickupStartsAt: string | null;
  seatOrEntryNumber: string | null; concertTitle: string; concertDate: string; applicantDisplayName: string;
  createdAt: string; updatedAt: string; reminders?: TicketReminder[]; distributions?: TicketDistribution[];
  myDistributionCount?: number; removedDistributions?: number;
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
export type ConcertListItem = Concert & { changed: ConcertChange[] | null };
export type ConcertDetail = Concert & {
  setlistCount: number; blockers: ConcertBlockers; changed: ConcertChange[] | null; changedAt: string | null;
};
export type Attendance = { id: string; userId: string; groupId: string; concertId: string; createdAt: string };
export type AttendanceCompanionInput = { userId: string } | { name: string };
export type AttendanceRecordInput = { seat: string | null; comment: string | null; companions: AttendanceCompanionInput[] };
export type AttendanceCompanion = { userId: string; displayName: string } | { name: string };
export type AttendanceRecord = {
  seat: string | null; comment: string | null; hiddenCompanionCount: number; companions: AttendanceCompanion[];
};
export type ConcertAttendance = { userId: string; displayName: string; attendanceId: string | null; record: AttendanceRecord | null };
export type ConcertAttendanceList = {
  attendances: ConcertAttendance[];
  invitedBy: { userId: string; displayName: string }[];
};
export type MyAttendanceListItem = {
  attendanceId: string; title: string; date: string; venueName: string; artistColor: string | null; concertId: string | null;
  groupId: string | null; groupName: string | null; hasRecord: boolean; snapshot: boolean;
};
export type AttendanceYear = { year: number; upcomingCount: number; pastCount: number };
export type AttendanceSnapshotSetlistItem = { title: string; position: number; artistName: string | null; note: string | null };
export type SnapshotAttendanceRecord = AttendanceRecord & { companionCount: number };
export type MyAttendance = MyAttendanceListItem & { artistNames: string[] } & (
  | { snapshot: false; setlist: null; record: AttendanceRecord | null }
  | { snapshot: true; setlist: AttendanceSnapshotSetlistItem[]; record: SnapshotAttendanceRecord | null }
);
export type ArtistSummaryAttendance = { date: string; title: string; concertId: string | null; groupId: string | null };
export type ArtistSummary = { nameKey: string; displayName: string; count: number; dates: string[]; attendances: ArtistSummaryAttendance[]; artistColor: string | null };
export type ArtistPatch = { name?: string; color?: string };
export type VenuePatch = { name?: string; nearestStation?: string | null; memo?: string | null };
export type TourPatch = { name?: string; merchSalesInfo?: string | null; officialUrl?: string | null };
export type ConcertPatch = {
  date?: string; doorsOpenAt?: string | null; startsAt?: string | null; officialUrl?: string | null;
  title?: string | null; venueId?: string; artists?: { artistId: string }[];
};

type RegistrationErrorDetails = {
  blockers?: ConcertBlockers | null;
  current?: SetlistCurrent | null;
  existingId?: string | null;
};

export class RegistrationError extends Error {
  readonly blockers: ConcertBlockers | null;
  readonly current: SetlistCurrent | null;
  readonly existingId: string | null;

  constructor(
    readonly status: number,
    readonly code: string,
    readonly errors: { path: string; code: string }[] = [],
    details: RegistrationErrorDetails = {},
  ) {
    super(code);
    this.blockers = details.blockers ?? null;
    this.current = details.current ?? null;
    this.existingId = details.existingId ?? null;
  }
}

function errorCode(error: unknown, fallback: string) {
  return error && typeof error === "object" && "code" in error && typeof error.code === "string"
    ? error.code : fallback;
}

type LegacyConcertDraft = ConcertDraftConcert & { id: string; createdAt: string };
type WireConcertDraft = ConcertDraft | LegacyConcertDraft;

function normalizeConcertDraft(draft: WireConcertDraft): ConcertDraft {
  if ("concerts" in draft) return draft;
  const { id, createdAt, ...concert } = draft;
  return { id, createdAt, tour: null, concerts: [concert] };
}

type WireConcertListItem = Concert & Partial<Pick<ConcertListItem, "changed">>;
type WireConcertBlockers = {
  ticketApplications: number; setlistItems: number; attendances?: number; merchItems?: number; merchLists?: number;
};
type WireConcertDetail = Concert & Partial<Pick<ConcertDetail, "setlistCount" | "changed" | "changedAt">> & {
  blockers?: WireConcertBlockers;
};

function normalizeConcertListItem(concert: WireConcertListItem): ConcertListItem {
  return { ...concert, changed: concert.changed ?? null };
}

function normalizeConcertDetail(concert: WireConcertDetail): ConcertDetail {
  return {
    ...concert,
    setlistCount: concert.setlistCount ?? 0,
    blockers: concert.blockers === undefined
      ? { ticketApplications: 0, setlistItems: 0, attendances: 0, merchItems: 0, merchLists: 0 }
      : {
        ...concert.blockers,
        attendances: concert.blockers.attendances ?? 0,
        merchItems: concert.blockers.merchItems ?? 0,
        merchLists: concert.blockers.merchLists ?? 0,
      },
    changed: concert.changed ?? null,
    changedAt: concert.changedAt ?? null,
  };
}

function legacyCompatibleDraftPayload(data: Partial<ConcertDraftPayload>): ConcertDraftConcert | null {
  if (data.tour === null && Array.isArray(data.concerts) && data.concerts.length === 1) return data.concerts[0] ?? null;
  return null;
}

function unknownKeyError(error: unknown) {
  return error instanceof RegistrationError && error.status === 422 && error.code === "invalid_input" &&
    error.errors.some((entry) => entry.path === "");
}

function concertBlockers(value: unknown): ConcertBlockers | null {
  if (value === null || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (typeof record.ticketApplications !== "number" || typeof record.setlistItems !== "number") return null;
  return {
    ticketApplications: record.ticketApplications,
    setlistItems: record.setlistItems,
    attendances: typeof record.attendances === "number" ? record.attendances : 0,
    merchItems: typeof record.merchItems === "number" ? record.merchItems : 0,
    merchLists: typeof record.merchLists === "number" ? record.merchLists : 0,
  };
}

function setlistCurrent(value: unknown): SetlistCurrent | null {
  if (value === null || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  return typeof record.version === "number" && Array.isArray(record.items)
    ? { version: record.version, items: record.items as SetlistItem[] } : null;
}

async function registrationErrorFromResponse(response: Response): Promise<RegistrationError> {
  const problem: unknown = await response.json().catch(() => null);
  const errors = problem !== null && typeof problem === "object" && "errors" in problem && Array.isArray(problem.errors)
    ? problem.errors.flatMap((entry: unknown) => {
      if (entry === null || typeof entry !== "object" || !("path" in entry) || !("code" in entry) ||
        typeof entry.path !== "string" || typeof entry.code !== "string") return [];
      return [{ path: entry.path, code: entry.code }];
    }) : [];
  const details = problem !== null && typeof problem === "object"
    ? {
      blockers: "blockers" in problem ? concertBlockers(problem.blockers) : null,
      current: "current" in problem ? setlistCurrent(problem.current) : null,
      existingId: "existingId" in problem && typeof problem.existingId === "string" ? problem.existingId : null,
    }
    : {};
  return new RegistrationError(response.status, errorCode(problem, "request_failed"), errors, details);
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
    throw await registrationErrorFromResponse(response);
  }

  async function callBinary<T>(
    path: string,
    init: RequestInit,
    read: (response: Response) => Promise<T>,
  ): Promise<T> {
    const response = await request(origin + path, init);
    if (response.ok) return read(response);
    throw await registrationErrorFromResponse(response);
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
    legalOperator: () => call<LegalOperator>("/api/legal/operator", "GET"),
    groups: () => call<MyGroup[]>("/api/me/groups", "GET"),
    createGroup: (data: { id: string; name: string }) =>
      call<{ id: string }>("/api/groups", "POST", data),
    renameGroup: (id: string, data: { name: string }) =>
      call<Group>(`/api/groups/${encodeURIComponent(id)}`, "PATCH", data),
    removalPreview: (id: string, userId: string) =>
      call<RemovalPreview>(`/api/groups/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}/removal-preview`, "GET"),
    removeMember: (id: string, userId: string, data: { nextOwnerUserId: string } | null = null) => {
      const path = `/api/groups/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`;
      return data === null
        ? call<{ accepted: boolean }>(path, "DELETE")
        : call<{ accepted: boolean }>(path, "DELETE", data);
    },
    disbandPreview: (id: string) => call<DisbandPreview>(`/api/groups/${encodeURIComponent(id)}/disband-preview`, "GET"),
    disbandGroup: (id: string, data: { name: string }) =>
      call<{ accepted: boolean }>(`/api/groups/${encodeURIComponent(id)}`, "DELETE", data),
    withdrawalPreview: () => call<WithdrawalPreview>("/api/me/withdrawal-preview", "GET"),
    withdraw: () => call<{ accepted: boolean }>("/api/me", "DELETE"),
    deleteSnapshotAttendance: (attendanceId: string) =>
      call<null>(`/api/me/attendances/${encodeURIComponent(attendanceId)}`, "DELETE"),
    heldReminders: (id: string) => call<HeldReminder[]>(`/api/groups/${encodeURIComponent(id)}/held-reminders`, "GET"),
    decideHeldReminder: (id: string, reminderId: string, decision: "send" | "cancel") =>
      call<HeldReminderDecision>(`/api/groups/${encodeURIComponent(id)}/held-reminders/${encodeURIComponent(reminderId)}`, "PUT", { decision }),
    pushSubscriptions: () => call<PushSubscription[]>("/api/me/push-subscriptions", "GET"),
    registerPushSubscription: (subscription: unknown) =>
      call<PushSubscription>("/api/me/push-subscriptions", "POST", subscription),
    removePushSubscription: (subscriptionId: string) =>
      call<null>(`/api/me/push-subscriptions/${encodeURIComponent(subscriptionId)}`, "DELETE"),
    group: (id: string) => call<Group>(`/api/groups/${encodeURIComponent(id)}`, "GET"),
    members: (id: string) => call<Member[]>(`/api/groups/${encodeURIComponent(id)}/members`, "GET"),
    artists: (id: string) => call<Artist[]>(`/api/groups/${encodeURIComponent(id)}/artists`, "GET"),
    createArtist: (id: string, data: { id: string; name: string }) =>
      call<Artist>(`/api/groups/${encodeURIComponent(id)}/artists`, "POST", data),
    updateArtist: (id: string, artistId: string, data: ArtistPatch) =>
      call<Artist>(`/api/groups/${encodeURIComponent(id)}/artists/${encodeURIComponent(artistId)}`, "PATCH", data),
    deleteArtist: (id: string, artistId: string) =>
      call<null>(`/api/groups/${encodeURIComponent(id)}/artists/${encodeURIComponent(artistId)}`, "DELETE"),
    venues: (id: string) => call<Venue[]>(`/api/groups/${encodeURIComponent(id)}/venues`, "GET"),
    createVenue: (id: string, data: { id: string; name: string; nearestStation: string | null; memo: string | null }) =>
      call<Venue>(`/api/groups/${encodeURIComponent(id)}/venues`, "POST", data),
    updateVenue: (id: string, venueId: string, data: VenuePatch) =>
      call<Venue>(`/api/groups/${encodeURIComponent(id)}/venues/${encodeURIComponent(venueId)}`, "PATCH", data),
    deleteVenue: (id: string, venueId: string) =>
      call<null>(`/api/groups/${encodeURIComponent(id)}/venues/${encodeURIComponent(venueId)}`, "DELETE"),
    tours: (id: string) => call<Tour[]>(`/api/groups/${encodeURIComponent(id)}/tours`, "GET"),
    updateTour: (id: string, tourId: string, data: TourPatch) =>
      call<Tour>(`/api/groups/${encodeURIComponent(id)}/tours/${encodeURIComponent(tourId)}`, "PATCH", data),
    concertDrafts: async (id: string) =>
      (await call<WireConcertDraft[]>(`/api/groups/${encodeURIComponent(id)}/concert-drafts`, "GET")).map(normalizeConcertDraft),
    createConcertDraft: async (id: string, data: ConcertDraftPayload & { id: string }) => {
      const { id: draftId, ...payload } = data;
      const path = `/api/groups/${encodeURIComponent(id)}/concert-drafts`;
      try {
        const created = await call<WireConcertDraft>(path, "POST", data);
        return normalizeConcertDraft(created);
      } catch (error) {
        const legacy = legacyCompatibleDraftPayload(payload);
        if (!unknownKeyError(error) || legacy === null) throw error;
        const created = await call<WireConcertDraft>(path, "POST", { id: draftId, ...legacy });
        return normalizeConcertDraft(created);
      }
    },
    updateConcertDraft: async (id: string, draftId: string, data: Partial<ConcertDraftPayload>) => {
      const path = `/api/groups/${encodeURIComponent(id)}/concert-drafts/${encodeURIComponent(draftId)}`;
      try {
        const updated = await call<WireConcertDraft>(path, "PATCH", data);
        return normalizeConcertDraft(updated);
      } catch (error) {
        const legacy = legacyCompatibleDraftPayload(data);
        if (!unknownKeyError(error) || legacy === null) throw error;
        const updated = await call<WireConcertDraft>(path, "PATCH", legacy);
        return normalizeConcertDraft(updated);
      }
    },
    deleteConcertDraft: (id: string, draftId: string) =>
      call<null>(`/api/groups/${encodeURIComponent(id)}/concert-drafts/${encodeURIComponent(draftId)}`, "DELETE"),
    confirmConcertDraft: async (id: string, draftId: string, data: { tourId: string; concertIds: string[] }, draft: ConcertDraftPayload) => {
      const path = `/api/groups/${encodeURIComponent(id)}/concert-drafts/${encodeURIComponent(draftId)}/confirm`;
      try {
        return await call<{ concertIds: string[] }>(path, "POST", data);
      } catch (error) {
        if (!unknownKeyError(error) || legacyCompatibleDraftPayload(draft) === null) throw error;
        return call<{ concertIds: string[] }>(path, "POST", { concertIds: data.concertIds });
      }
    },
    concerts: async (id: string, when: "upcoming" | "past") =>
      (await call<WireConcertListItem[]>(`/api/groups/${encodeURIComponent(id)}/concerts?when=${when}`, "GET")).map(normalizeConcertListItem),
    concert: async (id: string, concertId: string) =>
      normalizeConcertDetail(await call<WireConcertDetail>(`/api/groups/${encodeURIComponent(id)}/concerts/${encodeURIComponent(concertId)}`, "GET")),
    updateConcert: async (id: string, concertId: string, data: ConcertPatch) =>
      normalizeConcertDetail(await call<WireConcertDetail>(
        `/api/groups/${encodeURIComponent(id)}/concerts/${encodeURIComponent(concertId)}`,
        "PATCH",
        data,
      )),
    deleteConcert: (id: string, concertId: string) =>
      call<null>(`/api/groups/${encodeURIComponent(id)}/concerts/${encodeURIComponent(concertId)}`, "DELETE"),
    clearChangeNotice: (id: string, concertId: string, seenAt: string) =>
      call<null>(
        `/api/groups/${encodeURIComponent(id)}/concerts/${encodeURIComponent(concertId)}/change-notice?seenAt=${encodeURIComponent(seenAt)}`,
        "DELETE",
      ),
    concertAttendances: (id: string, concertId: string) =>
      call<ConcertAttendanceList>(`/api/groups/${encodeURIComponent(id)}/concerts/${encodeURIComponent(concertId)}/attendances`, "GET"),
    createAttendance: (id: string, concertId: string, data: { id: string }) =>
      call<Attendance>(`/api/groups/${encodeURIComponent(id)}/concerts/${encodeURIComponent(concertId)}/attendances`, "POST", data),
    cancelAttendance: (id: string, attendanceId: string) =>
      call<null>(`/api/groups/${encodeURIComponent(id)}/attendances/${encodeURIComponent(attendanceId)}`, "DELETE"),
    saveAttendanceRecord: (id: string, attendanceId: string, data: AttendanceRecordInput) =>
      call<AttendanceRecord>(`/api/groups/${encodeURIComponent(id)}/attendances/${encodeURIComponent(attendanceId)}/record`, "PUT", data),
    deleteAttendanceRecord: (id: string, attendanceId: string) =>
      call<null>(`/api/groups/${encodeURIComponent(id)}/attendances/${encodeURIComponent(attendanceId)}/record`, "DELETE"),
    myAttendances: (filter: { when?: "upcoming" | "past"; year?: number; groupId?: string } = {}) => {
      const search = new URLSearchParams();
      if (filter.when !== undefined) search.set("when", filter.when);
      if (filter.year !== undefined) search.set("year", String(filter.year));
      if (filter.groupId !== undefined) search.set("groupId", filter.groupId);
      const suffix = search.size === 0 ? "" : `?${search.toString()}`;
      return call<MyAttendanceListItem[]>(`/api/me/attendances${suffix}`, "GET");
    },
    attendanceYears: () => call<AttendanceYear[]>("/api/me/attendance-years", "GET"),
    myAttendance: (attendanceId: string) =>
      call<MyAttendance>(`/api/me/attendances/${encodeURIComponent(attendanceId)}`, "GET"),
    artistSummary: () => call<ArtistSummary[]>("/api/me/artist-summary", "GET"),
    companionNames: () => call<string[]>("/api/me/companion-names", "GET"),
    setlist: (id: string, concertId: string) =>
      call<Setlist>(`/api/groups/${encodeURIComponent(id)}/concerts/${encodeURIComponent(concertId)}/setlist`, "GET"),
    saveSetlist: (id: string, concertId: string, data: { version: number; items: SetlistItemInput[] }) =>
      call<Setlist>(`/api/groups/${encodeURIComponent(id)}/concerts/${encodeURIComponent(concertId)}/setlist`, "PUT", data),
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
    saveTicketDistributions: (id: string, applicationId: string, data: { updatedAt: string; items: TicketDistributionInput[] }) =>
      call<TicketApplication>(`/api/groups/${encodeURIComponent(id)}/ticket-applications/${encodeURIComponent(applicationId)}/distributions`, "PUT", data),
    deleteTicketApplication: (id: string, applicationId: string) =>
      call<null>(`/api/groups/${encodeURIComponent(id)}/ticket-applications/${encodeURIComponent(applicationId)}`, "DELETE", {}),
    uploadMerchImage: (id: string, data: Blob | ArrayBuffer, contentType: MerchImageContentType) =>
      callBinary<MerchImageUpload>(merchApiPaths.imageUploads(id), {
        method: "POST",
        headers: { "Content-Type": contentType },
        body: data,
      }, async (response) => (await response.json()) as MerchImageUpload),
    readMerchImage: (id: string, key: string) =>
      callBinary<MerchImage>(merchApiPaths.image(id, key), { method: "GET" }, async (response) => ({
        body: await response.blob(),
        contentType: response.headers.get("content-type"),
      })),
    merchDrafts: (id: string) => call<MerchDraft[]>(merchApiPaths.drafts(id), "GET"),
    createMerchDraft: (id: string, data: MerchDraftCreateInput) =>
      call<MerchDraft>(merchApiPaths.drafts(id), "POST", data),
    updateMerchDraft: (id: string, draftId: string, data: MerchDraftPatchInput) =>
      call<MerchDraft>(merchApiPaths.draft(id, draftId), "PATCH", data),
    deleteMerchDraft: (id: string, draftId: string) =>
      call<null>(merchApiPaths.draft(id, draftId), "DELETE"),
    confirmMerchDraft: (id: string, draftId: string, data: MerchDraftConfirmInput) =>
      call<MerchDraftConfirmation>(merchApiPaths.confirmDraft(id, draftId), "POST", data),
    updateMerchItem: (id: string, itemId: string, data: MerchItemPatchInput) =>
      call<MerchItem>(merchApiPaths.item(id, itemId), "PATCH", data),
    deleteMerchItem: (id: string, itemId: string) =>
      call<null>(merchApiPaths.item(id, itemId), "DELETE"),
    merchItemDeletionImpact: (id: string, itemId: string) =>
      call<MerchDeletionImpact>(merchApiPaths.itemDeletionImpact(id, itemId), "GET"),
    merchSummary: (id: string, concertId: string) =>
      call<MerchSummary>(merchApiPaths.summary(id, concertId), "GET"),
    merchList: (id: string, concertId: string) =>
      call<MerchList>(merchApiPaths.list(id, concertId), "GET"),
    putMerchRequest: (id: string, concertId: string, itemId: string, data: MerchRequestInput) =>
      call<MerchRequestResult>(merchApiPaths.request(id, concertId, itemId), "PUT", data),
    deleteMerchRequest: (id: string, concertId: string, itemId: string) =>
      call<null>(merchApiPaths.request(id, concertId, itemId), "DELETE"),
    putMerchBuyer: (id: string, concertId: string, itemId: string, data: MerchBuyerInput) =>
      call<MerchBuyerResult>(merchApiPaths.buyer(id, concertId, itemId), "PUT", data),
    deleteMerchBuyer: (id: string, concertId: string, itemId: string) =>
      call<null>(merchApiPaths.buyer(id, concertId, itemId), "DELETE"),
    putMerchPurchaseStatus: (id: string, concertId: string, itemId: string, data: MerchPurchaseStatusInput) =>
      call<MerchPurchaseStatusResult>(merchApiPaths.purchaseStatus(id, concertId, itemId), "PUT", data),
    myMerchPurchases: (id: string, concertId: string) =>
      call<MerchPurchaseList>(merchApiPaths.myPurchases(id, concertId), "GET"),
    myMerchRequests: (id: string, concertId: string) =>
      call<MerchRequestedList>(merchApiPaths.myRequests(id, concertId), "GET"),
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
      const userId = activeUserId;
      await api.signOut();
      clear();
      return userId;
    },
    clear,
  };
}
