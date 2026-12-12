import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { Button } from "../components/ui/button";
import { useAccount } from "./account-provider";
import { ConcertTicket } from "./concert-ticket";
import { countdownParts, countdownTarget, formatConcertDate } from "./concert-utils";
import { concertErrorText, useCatalogApi } from "./concert-screen-utils";
import type { ConcertDetail as ConcertDetailResponse, TicketApplication } from "./registration";
import { detailClass, Notice, RegistrationScreen } from "./registration-screen";
import { selectSeatApplication, ticketStatusLabels } from "./ticket-utils";

export function ConcertDetail() {
  const { groupId = "", concertId = "" } = useParams();
  const api = useCatalogApi();
  const account = useAccount();
  const [concert, setConcert] = useState<ConcertDetailResponse | null>(null);
  const [applications, setApplications] = useState<TicketApplication[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (api === null) return;
    let active = true;
    void Promise.all([api.concert(groupId, concertId), api.ticketApplications(groupId, { concertId })]).then(([result, tickets]) => {
      if (active) { setConcert(result); setApplications(tickets); setLoadError(null); }
    }).catch((error: unknown) => { if (active) setLoadError(concertErrorText(error)); });
    return () => { active = false; };
  }, [api, groupId, concertId]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const countdown = concert === null ? null : countdownParts(countdownTarget(concert), now);

  return (
    <RegistrationScreen title={concert?.title ?? "公演"} group back>
      <Notice message={loadError} />
      {concert !== null && <>
        {countdown !== null && <section aria-label="開演まで" className="rounded-md bg-accent-soft p-4">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-[15px] font-bold text-accent-ink">{concert.startsAt !== null ? "開演まで" : concert.doorsOpenAt !== null ? "開場まで" : "公演日まで"}</h2>
            <p className="font-latin text-[13px]">{formatConcertDate(concert.date)}{(concert.startsAt ?? concert.doorsOpenAt) !== null ? ` ${concert.startsAt ?? concert.doorsOpenAt}` : ""}</p>
          </div>
          <p className="mt-2 flex items-end gap-2 font-latin font-extrabold">
            <span className="text-[56px] leading-none text-accent-ink">{countdown.days}</span><span className="pb-1 text-accent-ink">日</span>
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
        <ConcertTicket concert={concert} seat={account?.account?.kind === "registered" ? selectSeatApplication(applications, account.account.user.userId)?.seatOrEntryNumber ?? null : null} />
        <section className="space-y-3" aria-labelledby="concert-applications">
          <div className="flex items-center justify-between gap-3">
            <h2 id="concert-applications" className="text-xl font-bold">申込</h2>
            <Button asChild variant="outline" className="min-h-9 px-3 text-[13px]"><Link to={`../ticket-applications/new?concertId=${encodeURIComponent(concert.id)}`}>申込を足す</Link></Button>
          </div>
          {applications.length === 0 ? <p className="rounded-md bg-card p-4 text-[13px] text-muted-foreground">申込はまだありません。</p> : (
            <ul className="grid gap-px overflow-hidden rounded-md">
              {applications.map((application) => <li key={application.id}>
                <Link to={`../ticket-applications/${application.id}`} className="flex min-h-14 items-center gap-3 bg-card px-4 py-3 focus-visible:outline-2 focus-visible:outline-ring">
                  <span className="min-w-0 flex-1">
                    <span className="block font-bold wrap-anywhere">{application.saleName ?? "受付名なし"}</span>
                    <span className={`${detailClass} mt-1 block`}>{application.applicantDisplayName}・{application.quantity}枚</span>
                  </span>
                  <span className={`shrink-0 rounded-full px-2 py-1 text-[13px] font-bold ${application.displayStatus === "expired" || application.displayStatus === "lost" ? "text-destructive" : "text-accent-ink"}`}>
                    {ticketStatusLabels[application.displayStatus]}
                  </span>
                </Link>
              </li>)}
            </ul>
          )}
        </section>
        <section className="space-y-3">
          <div>
            <p className="font-bold wrap-anywhere">{concert.venue.name}</p>
            {concert.venue.nearestStation !== null && <p className={detailClass}>{concert.venue.nearestStation}</p>}
          </div>
          {concert.artists.length > 0 && <ul className="flex flex-wrap gap-2">
            {concert.artists.map((artist) => <li key={artist.id} className="flex items-center gap-2 rounded-full bg-card px-3 py-2 text-[13px] font-bold">
              <span aria-hidden="true" className="size-3 rounded-full" style={{ backgroundColor: artist.color }} />
              {artist.name}
            </li>)}
          </ul>}
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-md">
            {concert.doorsOpenAt !== null && <TimeCard label="開場" value={concert.doorsOpenAt} />}
            {concert.startsAt !== null && <TimeCard label="開演" value={concert.startsAt} />}
          </div>
          {concert.tour?.merchSalesInfo && <p className={detailClass}>グッズ販売: {concert.tour.merchSalesInfo}</p>}
          {concert.officialUrl !== null && <a href={concert.officialUrl} className="block rounded-md bg-card px-4 py-3 font-bold text-accent-ink focus-visible:outline-2 focus-visible:outline-ring">公式サイト</a>}
        </section>
      </>}
    </RegistrationScreen>
  );
}

function TimeCard({ label, value }: { label: string; value: string }) {
  return <div className="bg-card p-3"><p className={detailClass}>{label}</p><p className="font-latin text-xl font-bold tabular-nums">{value}</p></div>;
}
