import { useEffect, useState } from "react";
import type { CSSProperties } from "react";
import { concertColor, concertWeekday, formatCompactDate, shade, ticketSerial, ticketTextColor } from "./concert-utils";
import type { Concert } from "./registration";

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

export function ConcertTicket({ concert, seat = null, membersCount = null }: { concert: Concert; seat?: string | null; membersCount?: number | null }) {
  const color = concertColor(concert);
  const dark = usePrefersDark();
  const style = {
    "--ticket-light": shade(color, 0.25), "--ticket-color": color, "--ticket-dark": shade(color, -0.32),
    "--ticket-stub": shade(color, -0.18), "--ticket-ink": ticketTextColor(color, dark),
  } as CSSProperties;
  const monthDay = `${Number(concert.date.slice(5, 7))}/${Number(concert.date.slice(8, 10))}`;
  return (
    <section aria-label="公演の券" style={style} className="concert-ticket rounded-md font-latin shadow-lg">
      <div className="grid min-h-40 grid-cols-[minmax(0,1fr)_var(--ticket-stub-width)]">
        <div className="min-w-0 p-4">
          <div className="flex items-center justify-between gap-3 text-[11px] font-bold tracking-[0.14em]">
            <span className="shrink-0">LIVE TICKET</span><span className="min-w-0 uppercase wrap-anywhere">{concert.venue.name}</span>
          </div>
          <p className="mt-2 text-[clamp(17px,5vw,20px)] leading-tight font-extrabold uppercase wrap-anywhere">{concert.title}</p>
          <dl className="mt-4 grid grid-cols-3 gap-3 border-t border-current/30 pt-3">
            {membersCount === null && <div className="min-w-0"><dt className="text-[11px] font-bold tracking-[0.08em]">DATE</dt><dd className="mt-1 text-lg font-extrabold whitespace-nowrap">{formatCompactDate(concert.date)}</dd></div>}
            {concert.doorsOpenAt !== null && <div><dt className="text-[11px] font-bold tracking-[0.08em]">OPEN</dt><dd className="mt-1 text-lg font-extrabold tabular-nums">{concert.doorsOpenAt}</dd></div>}
            {concert.startsAt !== null && <div><dt className="text-[11px] font-bold tracking-[0.08em]">START</dt><dd className="mt-1 text-lg font-extrabold tabular-nums">{concert.startsAt}</dd></div>}
            {membersCount !== null && <div><dt className="text-[11px] font-bold tracking-[0.08em]">MEMBERS</dt><dd className="mt-1 text-lg font-extrabold tabular-nums">{membersCount}人</dd></div>}
            {seat !== null && seat !== "" && <div className="col-span-3 min-w-0 border-t border-current/30 pt-2"><dt className="text-[11px] font-bold tracking-[0.08em]">SEAT</dt><dd className="mt-1 text-lg font-extrabold wrap-anywhere">{seat}</dd></div>}
          </dl>
        </div>
        <div className="concert-ticket-stub flex min-w-0 flex-col items-center justify-center gap-1 border-l border-current/60 border-dotted p-2 text-center">
          <p className="text-[10px] font-bold tracking-[0.14em]">ADMIT</p>
          <p className="text-3xl leading-none font-extrabold tabular-nums">{monthDay}</p>
          <p className="text-[11px] font-bold">{concertWeekday(concert.date)}</p>
          <div aria-hidden="true" className="ticket-barcode mt-1 h-7 w-14" />
          <p className="mt-auto font-latin text-[10px] font-bold tracking-[0.08em] tabular-nums">{ticketSerial(concert.id, concert.date)}</p>
        </div>
      </div>
    </section>
  );
}
