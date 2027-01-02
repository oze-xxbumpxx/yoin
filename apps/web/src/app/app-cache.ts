import type { QueryClient } from "@tanstack/react-query";
import type { Session } from "./session";

function scopedQueryKey(session: Session | null, groupId: string | null, parts: readonly unknown[]) {
  if (session !== null) return session.queryKey(groupId, ...parts);
  return ["user", "pending", "group", groupId, ...parts] as const;
}

function resourcePrefix(session: Session, groupId: string | null, resource: string) {
  return session.queryKey(groupId, resource);
}

export const appQueryKeys = {
  home: (session: Session | null, groupId: string) => scopedQueryKey(session, groupId, ["home"]),
  homePastAttendances: (session: Session | null, groupId: string) => scopedQueryKey(session, groupId, ["home-past-attendances"]),
  guideGroups: (session: Session | null) => scopedQueryKey(session, null, ["guide-groups"]),
  concertList: (session: Session | null, groupId: string) => scopedQueryKey(session, groupId, ["concert-list"]),
  concertDetail: (session: Session | null, groupId: string, concertId: string) => scopedQueryKey(session, groupId, ["concert-detail", concertId]),
  concertAttendances: (session: Session | null, groupId: string, concertId: string) => scopedQueryKey(session, groupId, ["concert-attendances", concertId]),
  concertSetlist: (session: Session | null, groupId: string, concertId: string) => scopedQueryKey(session, groupId, ["concert-setlist", concertId]),
  attendanceList: (session: Session | null, year: number | null) => scopedQueryKey(session, null, ["attendance-list", year]),
  myAttendance: (session: Session | null, attendanceId: string) => scopedQueryKey(session, null, ["my-attendance", attendanceId]),
  artistSummary: (session: Session | null) => scopedQueryKey(session, null, ["artist-summary"]),
  pushSubscriptions: (session: Session | null) => scopedQueryKey(session, null, ["push-subscriptions"]),
  pushCurrentEndpoint: (session: Session | null) => scopedQueryKey(session, null, ["push-current-endpoint"]),
  merchList: (session: Session | null, groupId: string, concertId: string) => scopedQueryKey(session, groupId, ["merch-list", concertId]),
  merchMyPurchases: (session: Session | null, groupId: string, concertId: string) => scopedQueryKey(session, groupId, ["merch-my-purchases", concertId]),
  merchMyRequests: (session: Session | null, groupId: string, concertId: string) => scopedQueryKey(session, groupId, ["merch-my-requests", concertId]),
  merchSummary: (session: Session | null, groupId: string, concertId: string) => scopedQueryKey(session, groupId, ["merch-summary", concertId]),
  merchDrafts: (session: Session | null, groupId: string) => scopedQueryKey(session, groupId, ["merch-drafts"]),
};

export function merchInvalidationKeys(session: Session, groupId: string, concertId: string) {
  return [
    appQueryKeys.merchList(session, groupId, concertId),
    appQueryKeys.merchMyPurchases(session, groupId, concertId),
    appQueryKeys.merchMyRequests(session, groupId, concertId),
    appQueryKeys.merchSummary(session, groupId, concertId),
  ] as const;
}

function removeQueryKeys(queryClient: QueryClient, keys: readonly (readonly unknown[])[]) {
  for (const queryKey of keys) queryClient.removeQueries({ queryKey });
}

export function removeConcertDetailCache(queryClient: QueryClient, session: Session, groupId: string, concertId: string) {
  removeQueryKeys(queryClient, [
    appQueryKeys.concertDetail(session, groupId, concertId),
    appQueryKeys.concertSetlist(session, groupId, concertId),
  ]);
}

export function removeGroupCache(queryClient: QueryClient, session: Session, groupId: string) {
  queryClient.removeQueries({ queryKey: session.queryKey(groupId) });
}

export function removeGroupIdentityCache(queryClient: QueryClient, session: Session, groupId: string) {
  removeGroupCache(queryClient, session, groupId);
  removeQueryKeys(queryClient, [
    appQueryKeys.guideGroups(session),
    resourcePrefix(session, null, "attendance-list"),
    resourcePrefix(session, null, "my-attendance"),
  ]);
}

export function removeGroupMembershipCache(queryClient: QueryClient, session: Session, groupId: string) {
  removeGroupIdentityCache(queryClient, session, groupId);
  removeQueryKeys(queryClient, [appQueryKeys.artistSummary(session)]);
}

export function removeConcertListCache(queryClient: QueryClient, session: Session, groupId: string) {
  removeQueryKeys(queryClient, [appQueryKeys.concertList(session, groupId)]);
}

export function removeConcertCatalogCache(
  queryClient: QueryClient,
  session: Session,
  groupId: string,
  concertId?: string,
) {
  removeQueryKeys(queryClient, [
    appQueryKeys.home(session, groupId),
    appQueryKeys.homePastAttendances(session, groupId),
    appQueryKeys.concertList(session, groupId),
    concertId === undefined
      ? resourcePrefix(session, groupId, "concert-detail")
      : appQueryKeys.concertDetail(session, groupId, concertId),
    concertId === undefined
      ? resourcePrefix(session, groupId, "concert-attendances")
      : appQueryKeys.concertAttendances(session, groupId, concertId),
    concertId === undefined
      ? resourcePrefix(session, groupId, "concert-setlist")
      : appQueryKeys.concertSetlist(session, groupId, concertId),
    resourcePrefix(session, null, "attendance-list"),
    resourcePrefix(session, null, "my-attendance"),
    appQueryKeys.artistSummary(session),
  ]);
}

export function removeTicketApplicationCache(
  queryClient: QueryClient,
  session: Session,
  groupId: string,
  concertId: string,
) {
  removeQueryKeys(queryClient, [
    appQueryKeys.home(session, groupId),
    appQueryKeys.concertDetail(session, groupId, concertId),
  ]);
}

export function removeAttendanceCache(
  queryClient: QueryClient,
  session: Session,
  groupId: string,
  concertId?: string,
  includeConcertAttendances = true,
) {
  removeQueryKeys(queryClient, [
    appQueryKeys.homePastAttendances(session, groupId),
    ...(includeConcertAttendances
      ? concertId === undefined
        ? [resourcePrefix(session, groupId, "concert-attendances")]
        : [appQueryKeys.concertAttendances(session, groupId, concertId)]
      : []),
    resourcePrefix(session, null, "attendance-list"),
    resourcePrefix(session, null, "my-attendance"),
    appQueryKeys.artistSummary(session),
  ]);
}

export function removeSnapshotAttendanceCache(queryClient: QueryClient, session: Session) {
  removeQueryKeys(queryClient, [
    resourcePrefix(session, null, "attendance-list"),
    resourcePrefix(session, null, "my-attendance"),
    appQueryKeys.artistSummary(session),
  ]);
}

export function removePushHomeCaches(queryClient: QueryClient) {
  queryClient.removeQueries({
    predicate: (query) => query.queryKey[0] === "user" &&
      query.queryKey[2] === "group" &&
      query.queryKey[4] === "home",
  });
}

export async function resetPushSubscriptionCaches(queryClient: QueryClient, session: Session) {
  removePushHomeCaches(queryClient);
  await queryClient.resetQueries({ queryKey: appQueryKeys.pushSubscriptions(session) });
}

export async function queryOrMissing<T>(load: () => Promise<T>, isMissing: (error: unknown) => boolean): Promise<T | null> {
  try {
    return await load();
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}
