import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { Button } from "../components/ui/button";
import { ConcertArt } from "../components/ui/concert-art";
import { EmptyState } from "../components/ui/empty-state";
import { StatusBadge } from "../components/ui/status-badge";
import { useAccount } from "./account-provider";
import { ChangeBadge } from "./change-badge";
import { ConcertShelf } from "./concert-shelf";
import { concertColor } from "./concert-utils";
import { browserLocalStorage, dismissGuideBanner, isGuideBannerDismissed, shouldShowGuideBanner } from "./guide-banner";
import { memberRingGradient } from "./member-color";
import type { ConcertListItem, Group, Member, MyAttendanceListItem, PushSubscription, TicketApplication } from "./registration";
import { detailClass, LoadError, RegistrationScreen, registrationMessage } from "./registration-screen";
import { concertDaysRemaining, formatJapanShortDateTime, nextTicketActions, ticketStatusLabels } from "./ticket-utils";
import type { NextTicketAction } from "./ticket-utils";

type HomeData = {
  group: Group;
  members: Member[];
  upcoming: ConcertListItem[];
  attendances: MyAttendanceListItem[];
  attendancesLoaded: boolean;
  attendancesLoadError: boolean;
  applications: TicketApplication[];
  pushSubscriptions: PushSubscription[];
};

export function GroupHome() {
  const { groupId = "" } = useParams();
  return <HomeContent key={groupId} groupId={groupId} />;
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

function HomeContent({ groupId }: { groupId: string }) {
  const account = useAccount();
  const api = account?.api ?? null;
  const [data, setData] = useState<HomeData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const loadedGroupId = data?.group.id ?? null;
  const focusHeading = useCallback((heading: HTMLHeadingElement | null) => {
    if (loadedGroupId !== null) heading?.focus();
  }, [loadedGroupId]);
  const [pushDenied, setPushDenied] = useState(false);
  const userId = account?.account?.kind === "registered" ? account.account.user.userId : null;
  const [showGuideBanner, setShowGuideBanner] = useState(false);
  useEffect(() => {
    setPushDenied(typeof window !== "undefined" && "Notification" in window && Notification.permission === "denied");
  }, []);
  useEffect(() => {
    setShowGuideBanner(false);
    if (api === null || userId === null) return;
    const storage = browserLocalStorage();
    if (isGuideBannerDismissed(storage, userId)) return;
    let active = true;
    void api.groups().then((groups) => {
      if (active) setShowGuideBanner(shouldShowGuideBanner(groups));
    }).catch(() => {
      if (active) setShowGuideBanner(false);
    });
    return () => {
      active = false;
    };
  }, [api, userId]);
  const closeGuideBanner = () => {
    if (userId !== null) dismissGuideBanner(browserLocalStorage(), userId);
    setShowGuideBanner(false);
  };
  useEffect(() => {
    if (api === null) return;
    let active = true;
    const core = Promise.all([
      api.group(groupId), api.members(groupId), api.concerts(groupId, "upcoming"), api.ticketApplications(groupId, { applicant: "me" }),
    ]);
    let myAttendances: MyAttendanceListItem[] = [];
    let attendancesLoaded = false;
    let attendancesLoadError = false;
    const attendancesPast = api.myAttendances({ when: "past", groupId }).then((items) => {
      myAttendances = items;
      attendancesLoaded = true;
    }).catch(() => { attendancesLoaded = true; attendancesLoadError = true; });
    const pushSubscriptions = api.pushSubscriptions().catch(() => [] as PushSubscription[]);
    const sortedAttendances = () => [...myAttendances].sort((left, right) => right.date.localeCompare(left.date));
    void Promise.all([core, pushSubscriptions]).then(([[group, members, upcoming, applications], subscriptions]) => {
      if (active) {
        setData({ group, members, upcoming, attendances: sortedAttendances(), attendancesLoaded, attendancesLoadError, applications, pushSubscriptions: subscriptions });
        setLoadError(null);
      }
    }).catch((error: unknown) => { if (active) setLoadError(registrationMessage(error)); });
    void attendancesPast.then(() => {
      if (active) setData((current) => current === null || current.attendancesLoaded ? current : { ...current, attendances: sortedAttendances(), attendancesLoaded, attendancesLoadError });
    });
    return () => { active = false; };
  }, [api, groupId]);

  if (loadError !== null) return <RegistrationScreen title="ホーム" group><LoadError message={loadError} /></RegistrationScreen>;
  const loading = <RegistrationScreen title="ホーム" group><p className={detailClass}>読み込んでいます。</p></RegistrationScreen>;
  if (api === null || data === null) return loading;
  const nextConcert = data.upcoming[0] ?? null;
  const now = Date.now();
  const actions = nextTicketActions(data.applications, now);
  const today = new Date(now + 9 * 60 * 60_000);
  const todayText = `${today.getUTCMonth() + 1}月${today.getUTCDate()}日（${["日", "月", "火", "水", "木", "金", "土"][today.getUTCDay()]}）`;
  const notificationText = data.pushSubscriptions.length === 0
    ? "通知先が未登録です"
    : data.pushSubscriptions.some((subscription) => subscription.lastFailedAt !== null)
      ? "送れなかった端末があります"
      : "通知が拒否されています";

  const header = <div data-concert-home="" className="flex items-center gap-3">
    {data.group.kind === "shared" && (
      <Link to="members" aria-label={`メンバーと招待（${data.members.length}人）`} className="flex w-12 shrink-0 flex-col items-center gap-0.5 rounded-lg focus-visible:outline-2 focus-visible:outline-ring">
        <span className="grid size-12 place-items-center rounded-full p-1" style={{ background: memberRingGradient(data.members.map((member) => member.userId)) }}>
          <span className="grid size-full place-items-center rounded-full bg-background font-latin font-bold">{data.members.length}</span>
        </span>
        <span className="text-[11px] leading-none text-muted-foreground">メンバー</span>
      </Link>
    )}
    <div className="min-w-0 flex-1">
      <p className="text-[13px] text-muted-foreground">{todayText}</p>
      <Link to="switch" aria-label={`グループを切り替える（現在: ${data.group.name}）`} className="mt-1 flex min-h-11 items-center gap-1 rounded-lg focus-visible:outline-2 focus-visible:outline-ring">
        <h1 ref={focusHeading} tabIndex={-1} className="min-w-0 flex-1 line-clamp-2 text-xl leading-tight font-bold wrap-anywhere">{data.group.name}</h1>
        <span aria-hidden="true" className="shrink-0 text-xl text-muted-foreground">›</span>
      </Link>
    </div>
    {nextConcert !== null && <Button asChild variant="secondary" size="sm" className="shrink-0">
      <Link to={`ticket-applications/new?concertId=${encodeURIComponent(nextConcert.id)}`}>＋ 申込を追加</Link>
    </Button>}
  </div>;

  return (
    <RegistrationScreen title={data.group.name} group header={header}>
      {showGuideBanner && (
        <section aria-label="はじめての方へ" className="flex min-h-[76px] items-center gap-3 rounded-2xl bg-accent-soft px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="font-bold">はじめての方へ</p>
            <p className="mt-0.5 text-[13px] text-muted-foreground">使い方をまとめました。</p>
          </div>
          <Link to="guide" onClick={closeGuideBanner} className="flex min-h-11 shrink-0 items-center rounded-lg px-1 font-bold text-accent-ink focus-visible:outline-2 focus-visible:outline-ring">
            読む<span aria-hidden="true"> ›</span>
          </Link>
          <button type="button" aria-label="使い方の案内を閉じる" onClick={closeGuideBanner} className="grid size-11 shrink-0 place-items-center rounded-lg text-xl text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring">
            <span aria-hidden="true">×</span>
          </button>
        </section>
      )}
      {data.group.kind === "shared" && data.members.length === 1 && (
        <Button asChild variant="outline" className="w-full"><Link to="members">仲間を招待する</Link></Button>
      )}
      <section className="space-y-3" aria-labelledby="home-next-concert">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id="home-next-concert" className="text-[15px] font-bold">次の公演</h2>
          {nextConcert !== null && <Link to="concerts" className="flex min-h-11 items-center rounded-lg px-1 text-[13px] font-bold text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring">公演一覧 ›</Link>}
        </div>
        {nextConcert === null ? (
          <EmptyState
            icon={<TicketIcon className="size-11" />}
            title="これからの公演はありません。"
            description="公演を登録すると、ここに次の予定が表示されます。"
            action={<Button asChild className="w-full"><Link to="concert-drafts/new">公演を追加する</Link></Button>}
          />
        ) : (
          <NextConcertCard concert={nextConcert} now={now} />
        )}
      </section>

      <section className="space-y-3" aria-labelledby="home-next-actions">
        <h2 id="home-next-actions" className="text-[15px] font-bold">次にすること</h2>
        {actions.length === 0 ? <p className={detailClass}>次にすることはありません。</p> : (
          <ul className="overflow-hidden rounded-2xl bg-card">
            {actions.map((action, index) => <NextActionRow key={`${action.application.id}-${action.kind}`} action={action} nearest={index === 0} now={now} />)}
          </ul>
        )}
      </section>

      {(pushDenied || data.pushSubscriptions.length === 0 || data.pushSubscriptions.some((subscription) => subscription.lastFailedAt !== null)) && (
        <Link to="push" className="flex min-h-11 items-center gap-3 rounded-lg px-1 focus-visible:outline-2 focus-visible:outline-ring">
          <BellIcon className="size-5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 text-[15px]">{notificationText}</span>
          <span className="shrink-0 font-bold">設定する</span>
          <span aria-hidden="true" className="shrink-0 text-muted-foreground">›</span>
        </Link>
      )}

      <ConcertShelf attendances={data.attendances} groupId={groupId} loading={!data.attendancesLoaded} loadError={data.attendancesLoadError} />
    </RegistrationScreen>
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

function NextActionRow({ action, nearest, now }: { action: NextTicketAction; nearest: boolean; now: number }) {
  const status = ticketStatusLabels[action.application.displayStatus];
  return (
    <li className="border-t border-border first:border-t-0">
      <Link to={`ticket-applications/${action.application.id}`} className="flex min-h-[72px] items-center gap-3 px-4 py-3 focus-visible:outline-2 focus-visible:outline-ring">
        <span aria-hidden="true" className={`grid size-10 shrink-0 place-items-center rounded-full ${nearest ? "bg-accent-soft text-accent-ink" : "bg-secondary text-muted-foreground"}`}>
          <ActionIcon kind={action.kind} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-bold">{action.label}</span>
          <span className="mt-0.5 block text-xs leading-4 wrap-anywhere">{action.application.concertTitle}</span>
          <span className="block text-xs leading-4 wrap-anywhere text-muted-foreground">{action.application.saleName ?? "受付名なし"}・{status}</span>
        </span>
        <span className="shrink-0 whitespace-nowrap text-right font-latin text-sm font-bold leading-5">
          <time dateTime={action.at} className={nearest ? "text-accent-ink" : undefined}>{formatJapanShortDateTime(action.at)}</time>
          {nearest && <span className="block text-[11px] text-accent-ink">{remainingLabel(actionDaysRemaining(action, now))}</span>}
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
