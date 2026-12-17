import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Button } from "../components/ui/button";
import { useAccount } from "./account-provider";
import { ConcertTicket } from "./concert-ticket";
import { countdownParts, countdownTarget, formatConcertDate } from "./concert-utils";
import { concertErrorText, useCatalogApi } from "./concert-screen-utils";
import { RegistrationError } from "./registration";
import type { ConcertChange, ConcertDetail as ConcertDetailResponse, TicketApplication } from "./registration";
import { detailClass, Notice, RegistrationScreen } from "./registration-screen";
import { selectSeatApplication, ticketStatusLabels } from "./ticket-utils";

const detailChangeLabels: Record<ConcertChange, string> = {
  date: "日付",
  time: "時刻",
  venue: "会場",
};

function filled(value: string | null) {
  return value !== null && value.trim() !== "" ? value : null;
}

export function ConcertDetail() {
  const { groupId = "", concertId = "" } = useParams();
  const api = useCatalogApi();
  const account = useAccount();
  const clearedChangeNotices = useRef<Set<string>>(new Set());
  const [concert, setConcert] = useState<ConcertDetailResponse | null>(null);
  const [applications, setApplications] = useState<TicketApplication[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (api === null) return;
    let active = true;
    setMissing(false);
    void Promise.all([api.concert(groupId, concertId), api.ticketApplications(groupId, { concertId })]).then(([result, tickets]) => {
      if (active) { setConcert(result); setApplications(tickets); setLoadError(null); }
    }).catch((error: unknown) => {
      if (!active) return;
      if (error instanceof RegistrationError && error.status === 404 && error.code === "not_found") {
        setMissing(true);
        return;
      }
      setLoadError(concertErrorText(error));
    });
    return () => { active = false; };
  }, [api, groupId, concertId]);
  useEffect(() => {
    const changedAt = concert?.changedAt ?? null;
    if (api === null || changedAt === null) return;
    const key = `${groupId}:${concertId}:${changedAt}`;
    if (clearedChangeNotices.current.has(key)) return;
    clearedChangeNotices.current.add(key);
    void api.clearChangeNotice(groupId, concertId, changedAt).catch(() => undefined);
  }, [api, groupId, concertId, concert?.changedAt]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const countdown = concert === null ? null : countdownParts(countdownTarget(concert), now);
  const tour = concert?.tour ?? null;
  const merchSalesInfo = tour === null ? null : filled(tour.merchSalesInfo);
  const tourOfficialUrl = tour === null ? null : filled(tour.officialUrl);
  const hasTourInformation = tour !== null && (merchSalesInfo !== null || tourOfficialUrl !== null);
  const changedLabels = concert?.changed?.map((change) => detailChangeLabels[change]) ?? [];

  if (missing) return <MissingConcert groupId={groupId} />;
  return (
    <RegistrationScreen title={concert?.title ?? "公演"} group back>
      <Notice message={loadError} />
      {concert !== null && <>
        {countdown !== null && <section aria-label="開演まで" className="relative overflow-hidden rounded-md bg-accent-soft p-4">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-[15px] font-bold text-accent-ink">{concert.startsAt !== null ? "開演まで" : concert.doorsOpenAt !== null ? "開場まで" : "公演日まで"}</h2>
            <p className="font-latin text-[13px]">{formatConcertDate(concert.date)}{(concert.startsAt ?? concert.doorsOpenAt) !== null ? ` ${concert.startsAt ?? concert.doorsOpenAt}` : ""}</p>
          </div>
          <p className="mt-2 flex items-end gap-2 font-latin font-extrabold">
            <span className="text-[64px] leading-none tracking-[-0.05em] text-accent-ink">{countdown.days}</span><span className="pb-1 text-accent-ink">日</span>
            <span className="text-[40px] leading-none tabular-nums">
              {String(countdown.hours).padStart(2, "0")}<span data-countdown-separator="" className="text-accent-ink">:</span>
              {String(countdown.minutes).padStart(2, "0")}<span data-countdown-separator="" className="text-accent-ink">:</span>
              {String(countdown.seconds).padStart(2, "0")}
            </span>
          </p>
          <div aria-hidden="true" className="mt-3 grid grid-cols-7 gap-2">
            {Array.from({ length: 7 }, (_, index) => <span key={index} data-countdown-tick="" className={`h-1.5 rounded-full ${index < countdown.ticks ? "bg-accent" : "bg-foreground/20"}`} />)}
          </div>
        </section>}
        {concert.changed !== null && concert.changed.length > 0 && <section aria-label="変更あり" className="rounded-md bg-accent-soft px-4 py-3 text-accent-ink">
          <h2 className="text-[15px] font-bold">変更あり</h2>
          <p className="mt-1 text-[13px]">{changedLabels.join("・")}が変わりました</p>
        </section>}
        <ConcertTicket concert={concert} seat={account?.account?.kind === "registered" ? selectSeatApplication(applications, account.account.user.userId)?.seatOrEntryNumber ?? null : null} />
        <section aria-label="公演の操作" className="grid grid-cols-2 gap-2">
          <Link to="setlist" className="flex min-h-16 items-center justify-between gap-3 rounded-2xl bg-card px-4 py-3 focus-visible:outline-2 focus-visible:outline-ring">
            <span className="flex min-w-0 items-center gap-3">
              <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-secondary"><svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M5 8v8m4-11v14m4-10v6m4-9v12m4-7v4" /></svg></span>
              <span className="font-bold">セトリ</span>
            </span>
            {concert.setlistCount > 0 ? <span className={detailClass}>{concert.setlistCount}曲</span> : <span aria-hidden="true" className={detailClass}>›</span>}
          </Link>
          <Link to="edit" className="flex min-h-16 items-center justify-between gap-3 rounded-2xl bg-card px-4 py-3 focus-visible:outline-2 focus-visible:outline-ring">
            <span className="flex min-w-0 items-center gap-3">
              <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-secondary"><svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m14 5 5 5L8 21H3v-5z" /><path d="m12 7 5 5" /></svg></span>
              <span className="font-bold">編集</span>
            </span>
            <span aria-hidden="true" className={detailClass}>›</span>
          </Link>
        </section>
        <section className="space-y-3" aria-labelledby="concert-applications">
          <div className="flex items-center justify-between gap-3">
            <h2 id="concert-applications" className="text-xl font-bold">申込</h2>
            <Button asChild variant="outline" className="min-h-9 px-3 text-[13px]"><Link to={`../ticket-applications/new?concertId=${encodeURIComponent(concert.id)}`}>申込を足す</Link></Button>
          </div>
          {applications.length === 0 ? <p className="rounded-md bg-card p-4 text-[13px] text-muted-foreground">申込はまだありません。</p> : (
            <ul className="grid gap-2">
              {applications.map((application) => <li key={application.id}>
                <Link to={`../ticket-applications/${application.id}`} className="flex min-h-14 items-center gap-3 rounded-2xl bg-card px-4 py-3 focus-visible:outline-2 focus-visible:outline-ring">
                  <span className="min-w-0 flex-1">
                    <span className="block font-bold wrap-anywhere text-pretty [line-break:strict] [word-break:auto-phrase]">{application.saleName ?? "受付名なし"}</span>
                    <span className={`${detailClass} mt-1 block`}>{application.applicantDisplayName}・{application.quantity}枚</span>
                  </span>
                  <span className={`shrink-0 rounded-full px-2.5 py-1 text-[13px] font-bold ${application.displayStatus === "expired" || application.displayStatus === "lost" ? "bg-secondary text-destructive" : "bg-accent-soft text-accent-ink"}`}>
                    {ticketStatusLabels[application.displayStatus]}
                  </span>
                </Link>
              </li>)}
            </ul>
          )}
        </section>
        <section className="space-y-4 rounded-md bg-card p-4">
          <div>
            <p className="font-bold wrap-anywhere">{concert.venue.name}</p>
            {concert.venue.nearestStation !== null && <p className={detailClass}>{concert.venue.nearestStation}</p>}
          </div>
          {concert.artists.length > 0 && <ul className="flex flex-wrap gap-2">
            {concert.artists.map((artist) => <li key={artist.id} className="flex items-center gap-2 rounded-full bg-secondary px-3 py-2 text-[13px] font-bold">
              <span aria-hidden="true" className="size-3 rounded-full" style={{ backgroundColor: artist.color }} />
              {artist.name}
            </li>)}
          </ul>}
          <div className="grid grid-cols-2 gap-2">
            {concert.doorsOpenAt !== null && <TimeCard label="開場" value={concert.doorsOpenAt} />}
            {concert.startsAt !== null && <TimeCard label="開演" value={concert.startsAt} />}
          </div>
          {hasTourInformation && tour !== null && <div className="rounded-xl bg-secondary p-4">
            <p className={detailClass}>ツアー</p>
            <p className="mt-1 font-bold wrap-anywhere">{tour.name}</p>
            {merchSalesInfo !== null && <p className="mt-2 text-[13px]">グッズ販売: {merchSalesInfo}</p>}
            {tourOfficialUrl !== null && <a href={tourOfficialUrl} className="mt-3 block font-bold text-accent-ink focus-visible:outline-2 focus-visible:outline-ring">ツアーの公式サイト</a>}
          </div>}
          {concert.officialUrl !== null && <a href={concert.officialUrl} className="block rounded-xl bg-secondary px-4 py-3 font-bold text-accent-ink focus-visible:outline-2 focus-visible:outline-ring">公式サイト</a>}
        </section>
      </>}
    </RegistrationScreen>
  );
}

function MissingConcert({ groupId }: { groupId: string }) {
  const navigate = useNavigate();
  useEffect(() => {
    const timer = window.setTimeout(() => void navigate(`/groups/${groupId}/concerts`, { replace: true }), 1200);
    return () => window.clearTimeout(timer);
  }, [navigate, groupId]);
  return (
    <RegistrationScreen title="公演" group back>
      <Notice message="公演が見つかりません。すでに消されている可能性があります。公演一覧へ戻ります。" />
      <Button asChild className="w-full"><Link to={`/groups/${groupId}/concerts`}>公演一覧へ戻る</Link></Button>
    </RegistrationScreen>
  );
}

function TimeCard({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl bg-secondary p-3"><p className={detailClass}>{label}</p><p className="font-latin text-xl font-bold tabular-nums">{value}</p></div>;
}
