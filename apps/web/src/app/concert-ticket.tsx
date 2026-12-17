import { useEffect, useState } from "react";
import type { CSSProperties } from "react";
import { ChangeBadge } from "./change-badge";
import { concertColor, concertWeekday, formatTicketDate, shade, ticketSerial, ticketTextColor } from "./concert-utils";
import type { Concert, ConcertChange } from "./registration";

export function usePrefersDark() {
  const [dark, setDark] = useState(true);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => setDark(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return dark;
}

export function ConcertTicket({ concert, seat = null, membersCount = null, changed = null }: { concert: Concert; seat?: string | null; membersCount?: number | null; changed?: readonly ConcertChange[] | null }) {
  const color = concertColor(concert);
  const dark = usePrefersDark();
  const style = {
    "--ticket-light": shade(color, 0.25), "--ticket-color": color, "--ticket-dark": shade(color, -0.32),
    "--ticket-stub": shade(color, -0.18), "--ticket-ink": ticketTextColor(color, dark),
  } as CSSProperties;
  return (
    <section aria-label="公演の券" style={style} className="stage-ticket font-latin">
      <div className="flex min-w-0 flex-col justify-between gap-4 py-5 pr-3 pl-5">
        <div className="flex items-start justify-between gap-2">
          <time dateTime={concert.date} className="flex flex-wrap items-center gap-2 text-base leading-5 font-bold tracking-wide">
            <svg aria-hidden="true" width="19" height="17" viewBox="0 0 19 17" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M1.5 7v3m4-6v9m4-12v15m4-11v7m4-5v3" />
            </svg>
            {formatTicketDate(concert.date)}
            <span className="text-xs tracking-widest">{concertWeekday(concert.date)}</span>
          </time>
          <ChangeBadge changed={changed} className="mt-0.5 shrink-0" />
        </div>
        <div className="wrap-anywhere">
          <p className="text-[clamp(19px,6.95cqw,28px)] leading-tight font-extrabold tracking-tight text-balance">{concert.title}</p>
          <p className="mt-1 text-sm font-medium text-balance">{concert.venue.name}</p>
        </div>
        <dl className="flex flex-wrap gap-x-5 gap-y-2 text-base leading-5 font-bold empty:hidden">
          {concert.doorsOpenAt !== null && <div><dt>OPEN</dt><dd>{concert.doorsOpenAt}</dd></div>}
          {concert.startsAt !== null && <div><dt>START</dt><dd>{concert.startsAt}</dd></div>}
          {membersCount !== null && <div className="sr-only"><dt>MEMBERS</dt><dd>{membersCount}人</dd></div>}
          {seat && <div className="w-full"><dt>SEAT</dt><dd className="min-w-0 wrap-anywhere text-pretty [line-break:strict] [word-break:auto-phrase]">{seat}</dd></div>}
        </dl>
      </div>
      <div className="stage-ticket-stub flex flex-col items-center justify-between gap-3 py-4">
        <span className="text-[11px] font-semibold tracking-widest [writing-mode:vertical-rl]">No. {ticketSerial(concert.id, concert.date)}</span>
        <span className="font-extrabold tracking-tight">yoin</span>
      </div>
    </section>
  );
}
