import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { Button } from "../components/ui/button";
import { useAccount } from "./account-provider";
import { ConcertShelf } from "./concert-shelf";
import { ConcertTicket } from "./concert-ticket";
import { memberRingGradient } from "./member-color";
import type { ConcertListItem, Group, Member, MyAttendanceListItem, PushSubscription, TicketApplication } from "./registration";
import { detailClass, Notice, RegistrationScreen, registrationMessage } from "./registration-screen";
import { concertDaysRemaining, formatJapanDateTime, nextTicketActions, selectSeatApplication } from "./ticket-utils";


type HomeData = {
  group: Group;
  members: Member[];
  upcoming: ConcertListItem[];
  past: ConcertListItem[];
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

function HomeContent({ groupId }: { groupId: string }) {
  const account = useAccount();
  const api = account?.api ?? null;
  const [data, setData] = useState<HomeData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pushDenied, setPushDenied] = useState(false);
  useEffect(() => {
    setPushDenied(typeof window !== "undefined" && "Notification" in window && Notification.permission === "denied");
  }, []);
  useEffect(() => {
    if (api === null) return;
    let active = true;
    const core = Promise.all([
      api.group(groupId), api.members(groupId), api.concerts(groupId, "upcoming"), api.concerts(groupId, "past"),
      api.ticketApplications(groupId, { applicant: "me" }),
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
    void Promise.all([core, pushSubscriptions]).then(([[group, members, upcoming, past, applications], subscriptions]) => {
      if (active) {
        setData({ group, members, upcoming, past, attendances: sortedAttendances(), attendancesLoaded, attendancesLoadError, applications, pushSubscriptions: subscriptions });
        setLoadError(null);
      }
    }).catch((error: unknown) => { if (active) setLoadError(registrationMessage(error)); });
    void attendancesPast.then(() => {
      if (active) setData((current) => current === null || current.attendancesLoaded ? current : { ...current, attendances: sortedAttendances(), attendancesLoaded, attendancesLoadError });
    });
    return () => { active = false; };
  }, [api, groupId]);

  if (loadError !== null) return <RegistrationScreen title="ホーム" group><Notice message={loadError} /></RegistrationScreen>;
  const loading = <RegistrationScreen title="ホーム" group><p className={detailClass}>読み込んでいます。</p></RegistrationScreen>;
  if (api === null || data === null) return loading;
  const nextConcert = data.upcoming[0] ?? null;
  const actions = nextTicketActions(data.applications, Date.now());
  const seat = nextConcert !== null && account?.account?.kind === "registered"
    ? selectSeatApplication(data.applications.filter((application) => application.concertId === nextConcert.id), account.account.user.userId)?.seatOrEntryNumber ?? null
    : null;
  const today = new Date(Date.now() + 9 * 60 * 60_000);
  const todayText = `${today.getUTCMonth() + 1}月${today.getUTCDate()}日（${["日", "月", "火", "水", "木", "金", "土"][today.getUTCDay()]}）`;

  const header = <div data-concert-home="" className="flex items-center gap-3">
    <Link to="members" aria-label={`メンバーと招待（${data.members.length}人）`} className="grid size-11 shrink-0 place-items-center rounded-full p-1 focus-visible:outline-2 focus-visible:outline-ring" style={{ background: memberRingGradient(data.members.map((member) => member.userId)) }}>
      <span className="grid size-full place-items-center rounded-full bg-background font-latin font-bold">{data.members.length}</span>
    </Link>
    <div className="min-w-0 flex-1">
      <p className="text-[13px] text-muted-foreground">{todayText}</p>
      <h1 tabIndex={-1} className="truncate text-xl font-bold">{data.group.name}</h1>
    </div>
    {nextConcert !== null && <Link aria-label="申込を足す" to={`ticket-applications/new?concertId=${encodeURIComponent(nextConcert.id)}`}
      className="grid size-11 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground text-2xl shadow-lg shadow-amber-500/20 focus-visible:outline-2 focus-visible:outline-ring">＋</Link>}
  </div>;

  return (
    <RegistrationScreen title={data.group.name} group header={header}>
      {(pushDenied || data.pushSubscriptions.length === 0 || data.pushSubscriptions.some((subscription) => subscription.lastFailedAt !== null)) && (
        <Link to="push" className="flex min-h-14 items-center gap-3 rounded-md bg-accent-soft px-4 py-3 focus-visible:outline-2 focus-visible:outline-ring">
          <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-secondary">
            <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" /><path d="M10 20a2 2 0 0 0 4 0" /></svg>
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-bold text-balance">通知を受け取れるようにする</span>
            <span className="block text-[13px] text-muted-foreground">通知先の登録や失敗の確認</span>
          </span>
          <span aria-hidden="true">›</span>
        </Link>
      )}

      <section className="space-y-2" aria-labelledby="home-next-concert">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id="home-next-concert" className="text-lg font-bold">次の公演</h2>
          {nextConcert !== null && <p aria-label={`公演まであと${concertDaysRemaining(nextConcert.date, Date.now())}日`} className="rounded-full bg-accent-soft px-3 py-1 font-latin text-[13px]">あと <span className="text-lg font-bold text-accent-ink">{concertDaysRemaining(nextConcert.date, Date.now())}</span> 日</p>}
        </div>
        {nextConcert === null ? (
          <div className="rounded-md bg-card p-5 text-center">
            <div aria-hidden="true" className="mx-auto mb-4 grid h-20 w-32 -rotate-3 place-items-center rounded-xl border border-dashed border-border bg-secondary/55 font-latin text-[10px] font-bold tracking-[0.18em] text-muted-foreground">LIVE TICKET</div>
            <p className="font-bold">これからの公演はありません。</p>
            <p className="mt-1 text-[13px] text-muted-foreground">次のライブを券に残しましょう。</p>
            <Button asChild className="mt-4 w-full"><Link to="concert-drafts/new">公演を追加する</Link></Button>
          </div>
        ) : (
          <Link to={`concerts/${nextConcert.id}`} className="block rounded-md focus-visible:outline-2 focus-visible:outline-ring">
            <ConcertTicket concert={nextConcert} membersCount={data.members.length} seat={seat} changed={nextConcert.changed} />
          </Link>
        )}
      </section>

      <section className="space-y-2" aria-labelledby="home-next-actions">
        <h2 id="home-next-actions" className="text-lg font-bold">次にすること</h2>
        {actions.length === 0 ? <p className="rounded-md bg-card p-4 text-muted-foreground">次にすることはありません。</p> : (
          <ul className="grid grid-cols-1 gap-2">
            {actions.map((action, index) => {
              const [date, time] = formatJapanDateTime(action.at).split(" ");
              return <li className="min-w-0" key={`${action.application.id}-${action.kind}`}>
                <Link to={`ticket-applications/${action.application.id}`} className="flex min-h-16 items-center gap-3 rounded-2xl bg-card px-3 py-2 focus-visible:outline-2 focus-visible:outline-ring">
                  <time dateTime={action.at} className={`grid w-[74px] shrink-0 place-items-center rounded-xl px-2 py-2 text-center font-latin text-[13px] font-bold tabular-nums ${index === 0 ? "bg-accent-soft text-accent-ink" : "bg-secondary"}`}>
                    <span>{date}</span><span className="block text-lg leading-5">{time}</span>
                  </time>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-1">
                      <span className="font-bold">{action.label}</span>
                      <span className="text-xs text-muted-foreground">{action.application.quantity}枚</span>
                    </span>
                    <span className="line-clamp-2 font-latin text-xs wrap-anywhere text-muted-foreground">
                      {action.application.concertTitle}・{action.application.saleName ?? "受付名なし"}
                    </span>
                  </span>
                  <span aria-hidden="true" className="shrink-0 text-muted-foreground">›</span>
                </Link>
              </li>;
            })}
          </ul>
        )}
      </section>

      <ConcertShelf attendances={data.attendances} concerts={data.past} groupId={groupId} loading={!data.attendancesLoaded} loadError={data.attendancesLoadError} />
    </RegistrationScreen>
  );
}
