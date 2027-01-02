import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router";
import { Button } from "../components/ui/button";
import { ConcertArt } from "../components/ui/concert-art";
import { EmptyState } from "../components/ui/empty-state";
import { StatusBadge } from "../components/ui/status-badge";
import { useAccount } from "./account-provider";
import { appQueryKeys, removeAttendanceCache } from "./app-cache";
import { ChangeBadge } from "./change-badge";
import { ConcertShelf } from "./concert-shelf";
import { concertColor } from "./concert-utils";
import { browserLocalStorage, dismissGuideBanner, isGuideBannerDismissed, shouldShowGuideBanner } from "./guide-banner";
import { isGroupNotFound } from "./group-unavailable";
import { memberRingGradient } from "./member-color";
import type { ConcertListItem, Group, Member, MyAttendanceListItem, PushSubscription, TicketApplication } from "./registration";
import { ActionProgress, detailClass, LoadError, newRequestId, Notice, RegistrationScreen, registrationMessage, useAction } from "./registration-screen";
import { useSession } from "./session-provider";
import { concertDaysRemaining, formatJapanShortDateTime, nextTicketActions, ticketStatusLabels } from "./ticket-utils";
import type { NextTicketAction } from "./ticket-utils";

type HomeData = {
  group: Group;
  members: Member[];
  upcoming: ConcertListItem[];
  past: ConcertListItem[] | null;
  applications: TicketApplication[];
  pushSubscriptions: PushSubscription[];
};

export function GroupHome() {
  const { groupId = "" } = useParams();
  const session = useSession();
  return <HomeContent key={`${groupId}:${session?.id ?? "pending"}`} groupId={groupId} />;
}

function japanDateKey(value: string) {
  const shifted = new Date(Date.parse(value) + 9 * 60 * 60_000);
  const month = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const day = String(shifted.getUTCDate()).padStart(2, "0");
  return `${shifted.getUTCFullYear()}-${month}-${day}`;
}

function actionDaysRemaining(action: NextTicketAction, now: number) {
  return concertDaysRemaining(japanDateKey(action.at), now);
}

function remainingLabel(days: number) {
  return days === 0 ? "今日" : `あと${days}日`;
}

function HomeHeader({ data, todayText, focusHeading }: {
  data: HomeData | undefined;
  todayText: string;
  focusHeading: (heading: HTMLHeadingElement | null) => void;
}) {
  return <div data-concert-home="" className="flex items-center gap-3">
    {data?.group.kind === "shared" && (
      <Link to="members" aria-label={`メンバーと招待（${data.members.length}人）`} className="flex w-12 shrink-0 flex-col items-center gap-0.5 rounded-lg focus-visible:outline-2 focus-visible:outline-ring">
        <span className="grid size-12 place-items-center rounded-full p-1" style={{ background: memberRingGradient(data.members.map((member) => member.userId)) }}>
          <span className="grid size-full place-items-center rounded-full bg-background font-latin font-bold">{data.members.length}</span>
        </span>
        <span className="text-[11px] leading-none text-muted-foreground">メンバー</span>
      </Link>
    )}
    <div className="min-w-0 flex-1">
      <p className="text-[13px] text-muted-foreground">{todayText}</p>
      <Link to="switch" aria-label={`グループを切り替える（現在: ${data?.group.name ?? "ホーム"}）`} className="mt-1 flex min-h-11 items-center gap-1 rounded-lg focus-visible:outline-2 focus-visible:outline-ring">
        <h1 ref={focusHeading} tabIndex={-1} className="min-w-0 flex-1 line-clamp-2 text-xl leading-tight font-bold wrap-anywhere">{data?.group.name ?? "ホーム"}</h1>
        <span aria-hidden="true" className="shrink-0 text-xl text-muted-foreground">›</span>
      </Link>
    </div>
  </div>;
}

function HomeContent({ groupId }: { groupId: string }) {
  const account = useAccount();
  const api = account?.api ?? null;
  const session = useSession();
  const userId = account?.account?.kind === "registered" ? account.account.user.userId : null;
  const guideDismissed = userId !== null && isGuideBannerDismissed(browserLocalStorage(), userId);
  const homeQuery = useQuery({
    queryKey: appQueryKeys.home(session, groupId),
    retry: false,
    enabled: api !== null && session !== null,
    queryFn: async (): Promise<HomeData | null> => {
      if (api === null) throw new Error("API is unavailable");
      try {
        const pastConcerts = api.concerts(groupId, "past").catch((error: unknown) => {
          if (isGroupNotFound(error)) throw error;
          return null;
        });
        const [group, members, upcoming, past, applications, pushSubscriptions] = await Promise.all([
          api.group(groupId),
          api.members(groupId),
          api.concerts(groupId, "upcoming"),
          pastConcerts,
          api.ticketApplications(groupId),
          api.pushSubscriptions().catch(() => [] as PushSubscription[]),
        ]);
        return { group, members, upcoming, past, applications, pushSubscriptions };
      } catch (error) {
        if (isGroupNotFound(error)) return null;
        throw error;
      }
    },
  });
  const attendancesQuery = useQuery({
    queryKey: appQueryKeys.homePastAttendances(session, groupId),
    retry: false,
    enabled: api !== null && session !== null,
    queryFn: async (): Promise<MyAttendanceListItem[] | null> => {
      if (api === null) throw new Error("API is unavailable");
      try {
        const items = await api.myAttendances({ when: "past", groupId });
        return [...items].sort((left, right) => right.date.localeCompare(left.date));
      } catch (error) {
        if (isGroupNotFound(error)) return null;
        throw error;
      }
    },
  });
  const guideQuery = useQuery({
    queryKey: appQueryKeys.guideGroups(session),
    retry: false,
    enabled: api !== null && session !== null && userId !== null && !guideDismissed,
    queryFn: () => {
      if (api === null) throw new Error("API is unavailable");
      return api.groups().catch(() => null);
    },
  });
  const [pushDenied, setPushDenied] = useState(false);
  const [guideClosed, setGuideClosed] = useState(false);
  useEffect(() => {
    setPushDenied(typeof window !== "undefined" && "Notification" in window && Notification.permission === "denied");
  }, []);

  const groupMissing = homeQuery.data === null;
  const data = homeQuery.data ?? undefined;
  const attendancesMissing = attendancesQuery.data === null;
  const attendances = attendancesQuery.data ?? undefined;
  const loadError = groupMissing
    ? "グループが見つかりません。"
    : homeQuery.error === null
      ? null
      : registrationMessage(homeQuery.error);
  const attendancesLoadError = attendancesMissing || attendancesQuery.error !== null;
  const loadedGroupId = data?.group.id ?? null;
  const focusHeading = useCallback((heading: HTMLHeadingElement | null) => {
    if (loadedGroupId !== null) heading?.focus();
  }, [loadedGroupId]);
  const closeGuideBanner = () => {
    if (userId !== null) dismissGuideBanner(browserLocalStorage(), userId);
    setGuideClosed(true);
  };

  const now = Date.now();
  const today = new Date(now + 9 * 60 * 60_000);
  const todayText = `${today.getUTCMonth() + 1}月${today.getUTCDate()}日（${["日", "月", "火", "水", "木", "金", "土"][today.getUTCDay()]}）`;
  const nextConcert = data?.upcoming[0] ?? null;
  const header = <HomeHeader data={data} todayText={todayText} focusHeading={focusHeading} />;

  const guideReady = userId !== null && (guideDismissed || !guideQuery.isPending);
  if (api === null || ((data === undefined || !guideReady) && loadError === null)) {
    return <RegistrationScreen title="ホーム" group header={header}><p className={detailClass}>読み込んでいます。</p></RegistrationScreen>;
  }
  if (data === undefined) {
    return <RegistrationScreen title="ホーム" group header={header}><LoadError message={loadError} onRetry={() => void homeQuery.refetch()} /></RegistrationScreen>;
  }

  const ownApplications = userId === null ? [] : data.applications.filter((application) => application.applicantUserId === userId);
  const companionApplications = userId === null ? [] : data.applications.filter((application) => application.applicantUserId !== userId);
  const actions = nextTicketActions(ownApplications, now, { keepOverdueUntilConcertEnd: true });
  const companionActions = nextTicketActions(companionApplications, now).slice(0, 2);
  const firstFutureActionIndex = actions.findIndex((action) => action.timestamp > now);
  const notificationText = data.pushSubscriptions.length === 0
    ? "通知先が未登録です"
    : data.pushSubscriptions.some((subscription) => subscription.lastFailedAt !== null)
      ? "送れなかった端末があります"
      : "通知が拒否されています";
  const guideGroups = guideQuery.data ?? null;
  const showGuideBanner = !guideClosed && !guideDismissed && guideGroups !== null && shouldShowGuideBanner(guideGroups);
  const pastConcerts = data.past ?? [];
  const zeroConcerts = data.upcoming.length === 0 && data.past !== null && data.past.length === 0;
  const latestPastConcert = [...pastConcerts].sort((left, right) => right.date.localeCompare(left.date))[0] ?? null;
  const attendedConcertIds = new Set((attendances ?? []).map((item) => item.concertId));
  const attendancePromptConcert = attendances === undefined || attendancesLoadError || latestPastConcert === null || attendedConcertIds.has(latestPastConcert.id)
    ? null
    : latestPastConcert;
  const inviteButton = data.group.kind === "shared" && data.members.length === 1
    ? <Button asChild variant="outline" className="w-full"><Link to="members">仲間を招待する</Link></Button>
    : null;
  const guideBanner = showGuideBanner
    ? <section aria-label="はじめての方へ" className="flex min-h-[76px] items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="font-bold">はじめての方へ</p>
        <p className="mt-0.5 text-[13px] text-muted-foreground">使い方をまとめました。</p>
      </div>
      <Link to="guide" onClick={closeGuideBanner} className="flex min-h-11 shrink-0 items-center rounded-lg px-1 font-bold text-foreground focus-visible:outline-2 focus-visible:outline-ring">
        読む<span aria-hidden="true"> ›</span>
      </Link>
      <button type="button" aria-label="使い方の案内を閉じる" onClick={closeGuideBanner} className="grid size-11 shrink-0 place-items-center rounded-lg text-xl text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring">
        <span aria-hidden="true">×</span>
      </button>
    </section>
    : null;

  return (
    <RegistrationScreen title={data.group.name} group header={header}>
      <LoadError message={loadError} onRetry={() => void homeQuery.refetch()} />
      {zeroConcerts ? (
        <>
          <section aria-label="公演はまだありません" className="rounded-2xl bg-card px-5 py-5">
            <p className="font-bold">公演はまだありません。</p>
            <p className="mt-1 text-[15px] text-muted-foreground">最初の公演を追加します。</p>
          </section>
          <Button asChild className="w-full"><Link to="concert-drafts/new">公演を追加</Link></Button>
          {inviteButton}
          {guideBanner}
        </>
      ) : (
        <>
          <section className="space-y-3" aria-labelledby="home-next-concert">
            <div className="flex items-baseline justify-between gap-3">
              <h2 id="home-next-concert" className="text-[15px] font-bold">次の公演</h2>
              {nextConcert !== null && <Link to="concerts" className="flex min-h-11 items-center rounded-lg px-1 text-[13px] font-bold text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring">公演一覧 ›</Link>}
            </div>
            {nextConcert === null ? (
              <EmptyState
                icon={<TicketIcon className="size-11" />}
                title="これからの公演は、まだありません"
                description="公演を追加すると、ここに次の予定が出ます。"
                action={<Button asChild className="w-full"><Link to="concert-drafts/new">公演を追加</Link></Button>}
              />
            ) : (
              <>
                <NextConcertCard concert={nextConcert} now={now} />
                <Button asChild variant="secondary" className="w-full">
                  <Link to={`ticket-applications/new?concertId=${encodeURIComponent(nextConcert.id)}`}>＋この公演の申込を追加</Link>
                </Button>
              </>
            )}
          </section>

          <section className="space-y-3" aria-labelledby="home-next-actions">
            <h2 id="home-next-actions" className="text-[15px] font-bold">次にすること</h2>
            {actions.length === 0 ? <p className={detailClass}>次にすることは、まだありません。</p> : (
              <ul className="overflow-hidden rounded-2xl bg-card">
                {actions.map((action, index) => <NextActionRow key={`${action.application.id}-${action.kind}`} action={action} nearest={index === firstFutureActionIndex} now={now} showApplicant={false} />)}
              </ul>
            )}
          </section>

          {companionActions.length > 0 && (
            <section className="space-y-3" aria-labelledby="home-companion-applications">
              <h2 id="home-companion-applications" className="text-[15px] font-bold">仲間の申込</h2>
              <ul className="overflow-hidden rounded-2xl bg-card">
                {companionActions.map((action) => <NextActionRow key={`${action.application.id}-${action.kind}`} action={action} nearest={false} now={now} showApplicant />)}
              </ul>
            </section>
          )}

          {(pushDenied || data.pushSubscriptions.length === 0 || data.pushSubscriptions.some((subscription) => subscription.lastFailedAt !== null)) && (
            <Link to="push" className="flex min-h-11 items-center gap-3 rounded-lg px-1 focus-visible:outline-2 focus-visible:outline-ring">
              <BellIcon className="size-5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 text-[15px]">{notificationText}</span>
              <span className="shrink-0 font-bold">設定する</span>
              <span aria-hidden="true" className="shrink-0 text-muted-foreground">›</span>
            </Link>
          )}

          {attendancePromptConcert !== null && <AttendancePrompt groupId={groupId} concert={attendancePromptConcert} />}
          {guideBanner}

          {attendancesLoadError && attendances !== undefined && (
            <LoadError message="行った公演を読み込めませんでした。時間をおいて、もう一度お試しください。" onRetry={() => void attendancesQuery.refetch()} />
          )}
          <ConcertShelf attendances={attendances ?? []} groupId={groupId} loading={attendancesQuery.isPending} loadError={attendancesLoadError && attendances === undefined} onRetry={() => void attendancesQuery.refetch()} />
          {inviteButton}
        </>
      )}
    </RegistrationScreen>
  );
}

function formatAttendancePromptDate(date: string) {
  return `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日`;
}

function AttendancePrompt({ groupId, concert }: { groupId: string; concert: ConcertListItem }) {
  const account = useAccount();
  const api = account?.api ?? null;
  const session = useSession();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const action = useAction();
  const busy = useRef(false);
  const attempt = useRef<{ concertId: string; id: string } | null>(null);

  async function createAttendance() {
    if (api === null || busy.current) return;
    busy.current = true;
    if (attempt.current?.concertId !== concert.id) attempt.current = { concertId: concert.id, id: newRequestId() };
    try {
      const created = await api.createAttendance(groupId, concert.id, { id: attempt.current.id });
      attempt.current = null;
      if (session !== null) removeAttendanceCache(queryClient, session, groupId, concert.id);
      await navigate(`/groups/${encodeURIComponent(groupId)}/attendances/${encodeURIComponent(created.id)}/record`);
    } finally {
      busy.current = false;
    }
  }

  function press() {
    if (busy.current || action.pending) return;
    void action.run(createAttendance);
  }

  return (
    <div className="space-y-3">
      <section aria-label={`${concert.title}に行きましたか`} className="flex min-h-[76px] items-center gap-3 rounded-2xl bg-card px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="font-bold wrap-anywhere">{concert.title}に行きましたか</p>
          <p className="mt-1 text-[13px] text-muted-foreground"><time dateTime={concert.date}>{formatAttendancePromptDate(concert.date)}</time></p>
        </div>
        <Button variant="secondary" size="sm" aria-busy={action.pending} disabled={action.pending} onClick={press} className="shrink-0">
          {action.pending
            ? <ActionProgress><span className="sr-only">参戦を作っています</span></ActionProgress>
            : "行った"}
        </Button>
      </section>
      <Notice message={action.message} />
    </div>
  );
}

function japanConcertWeekday(date: string) {
  const parsed = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))));
  return ["日", "月", "火", "水", "木", "金", "土"][parsed.getUTCDay()] ?? "";
}

function NextConcertCard({ concert, now }: { concert: ConcertListItem; now: number }) {
  const days = concertDaysRemaining(concert.date, now);
  const isToday = days === 0;
  const weekday = japanConcertWeekday(concert.date);
  const monthDay = `${concert.date.slice(5, 7)}.${concert.date.slice(8, 10)}`;
  const times = [
    concert.doorsOpenAt === null ? null : `開場 ${concert.doorsOpenAt}`,
    concert.startsAt === null ? null : `開演 ${concert.startsAt}`,
  ].filter((value) => value !== null).join("・");
  return (
    <Link to={`concerts/${concert.id}`} aria-label={`次の公演 ${concert.title}`} className="block overflow-hidden rounded-2xl bg-card focus-visible:outline-2 focus-visible:outline-ring">
      <ConcertArt artistColor={concertColor(concert)} shape="banner" overlay className="rounded-none">
        <div className="flex size-full flex-col p-4 text-white">
          <div className="flex items-center gap-2 font-latin text-xs font-extrabold tracking-[0.14em]">
            <WaveformMark className="h-4 w-auto" />
            {isToday ? "TODAY" : "NEXT LIVE"}
          </div>
          <div className="mt-auto flex items-end justify-between gap-3">
            <p className={`min-w-0 font-latin font-extrabold wrap-anywhere ${concert.title.length > 14 ? "line-clamp-3 text-[21px] leading-tight" : "line-clamp-2 text-[28px] leading-none"}`}>{concert.title}</p>
            <StatusBadge tone="accent" className="mb-0.5 shrink-0">{isToday ? "本日" : `あと${days}日`}</StatusBadge>
          </div>
        </div>
      </ConcertArt>
      <div className="relative flex min-h-16 items-center gap-3 border-t border-dashed border-border px-4 py-3 before:absolute before:-left-2 before:-top-2 before:size-4 before:rounded-full before:bg-background after:absolute after:-right-2 after:-top-2 after:size-4 after:rounded-full after:bg-background">
        <div className="flex shrink-0 items-center gap-2 font-latin">
          <time dateTime={concert.date} className="text-xl font-extrabold leading-none">{monthDay}</time>
          <span className="rounded-md bg-secondary px-1.5 py-0.5 text-[11px] font-bold text-muted-foreground">{weekday}</span>
        </div>
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 font-bold wrap-anywhere">{concert.venue.name}</p>
          {times !== "" && <p className="mt-0.5 truncate font-latin text-xs text-muted-foreground">{times}</p>}
        </div>
        <ChangeBadge changed={concert.changed} className="shrink-0" />
        <span aria-hidden="true" className="shrink-0 text-xl text-muted-foreground">›</span>
      </div>
    </Link>
  );
}

function NextActionRow({ action, nearest, now, showApplicant }: { action: NextTicketAction; nearest: boolean; now: number; showApplicant: boolean }) {
  const status = ticketStatusLabels[action.application.displayStatus];
  const overdue = action.timestamp <= now;
  const note = overdue
    ? action.kind === "pickup" ? "受け取れます" : "過ぎました"
    : nearest
      ? remainingLabel(actionDaysRemaining(action, now))
      : null;
  return (
    <li className="border-t border-border first:border-t-0">
      <Link to={`ticket-applications/${action.application.id}`} className="flex min-h-[72px] items-center gap-3 px-4 py-3 focus-visible:outline-2 focus-visible:outline-ring">
        <span aria-hidden="true" className={`grid size-10 shrink-0 place-items-center rounded-full ${nearest ? "bg-accent-soft text-accent-ink" : "bg-secondary text-muted-foreground"}`}>
          <ActionIcon kind={action.kind} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-bold">{action.label}</span>
          <span className="mt-0.5 block text-xs leading-4 wrap-anywhere">{action.application.concertTitle}</span>
          <span className="block text-xs leading-4 wrap-anywhere text-muted-foreground">
            {action.application.saleName ?? "受付名なし"}・{status}{showApplicant ? `・${action.application.applicantDisplayName}` : ""}
          </span>
        </span>
        <span className="shrink-0 whitespace-nowrap text-right font-latin text-[13px] font-bold leading-5">
          <time dateTime={action.at} className={nearest ? "text-accent-ink" : undefined}>{formatJapanShortDateTime(action.at)}</time>
          {note !== null && <span className={`block text-[11px] ${nearest ? "text-accent-ink" : "text-muted-foreground"}`}>{note}</span>}
        </span>
        <span aria-hidden="true" className="shrink-0 text-muted-foreground">›</span>
      </Link>
    </li>
  );
}

function TicketIcon({ className }: { className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"><path d="M3 8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4z" /><path d="M13 6v12" strokeDasharray="2 3" /></svg>;
}

function BellIcon({ className }: { className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" /><path d="M10 20a2 2 0 0 0 4 0" /></svg>;
}

function WaveformMark({ className }: { className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"><path d="M2 9v6" /><path d="M7 5v14" /><path d="M12 2v20" /><path d="M17 7v10" /><path d="M22 10v4" /></svg>;
}

function ActionIcon({ kind }: { kind: NextTicketAction["kind"] }) {
  if (kind === "payment") {
    return <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="6" width="18" height="13" rx="2" /><path d="M3 10h18M7 15h4" /></svg>;
  }
  if (kind === "pickup") {
    return <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 8h16l-1.5 11h-13z" /><path d="M8 8a4 4 0 0 1 8 0" /></svg>;
  }
  return <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><path d="M3 8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4z" /><path d="M13 6v12" strokeDasharray="2 3" /></svg>;
}
