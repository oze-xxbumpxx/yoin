import type { CSSProperties } from "react";
import { Link } from "react-router";
import { usePrefersDark } from "./concert-ticket";
import { concertColor, defaultConcertColor, fadedTicketColors, formatTicketDate, shade, ticketTextColor } from "./concert-utils";
import type { Concert, MyAttendanceListItem } from "./registration";
import { detailClass, Notice } from "./registration-screen";

export function TicketScene({ concert, expanded = false }: { concert: Concert; expanded?: boolean }) {
  const dark = usePrefersDark();
  const color = concertColor(concert);
  const style = {
    "--past-ticket-color": dark ? shade(color, -0.32) : color,
    "--past-ticket-ink": ticketTextColor(color, dark),
  } as CSSProperties;
  const weekday = "日月火水木金土"[new Date(concert.date).getUTCDay()];
  return <div className="ticket-scene relative" style={style}>
    <time dateTime={concert.date} style={{ height: "auto", color: "var(--past-ticket-ink)", background: "none", textShadow: "none" }}
      className={`relative block font-latin font-bold tracking-wide ${expanded ? "p-5 text-lg" : "px-3 py-2 text-[13px]"}`}>
      {formatTicketDate(concert.date)}{expanded && `（${weekday}）`}
    </time>
  </div>;
}

export function Tickets({ concerts, albumParams }: { concerts: Concert[]; albumParams?: URLSearchParams }) {
  const dark = usePrefersDark();
  const shelf = albumParams === undefined;
  return <ul className={shelf
    ? "-mr-4 flex snap-x snap-mandatory gap-3 overflow-x-auto pr-4 [scrollbar-width:none]"
    : "grid grid-cols-2 gap-x-3 gap-y-4"}>
    {concerts.map((concert) => {
      const target = new URLSearchParams(albumParams);
      target.set("stub", concert.id);
      const color = concertColor(concert);
      const style = {
        "--past-ticket-color": dark ? shade(color, -0.32) : color,
        "--past-ticket-ink": ticketTextColor(color, dark),
      } as CSSProperties;
      return <li key={concert.id} data-past-concert-ticket="" style={style} className={shelf ? "w-[45%] shrink-0 snap-start" : "min-w-0"}>
        <Link to={`?${target}`} state={{ fromConcertShelf: true }}
          className="block rounded-xl focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
          <div className={`past-concert-ticket ${shelf ? "ticket-preview" : ""}`}>
            <TicketScene concert={concert} />
            <div className="px-3 py-2.5">
              <p className="truncate font-latin font-bold">{concert.title}</p>
              <p className="mt-0.5 truncate text-xs text-muted-foreground">{concert.venue.name}</p>
            </div>
          </div>
        </Link>
      </li>;
    })}
  </ul>;
}

type ShelfAttendance = Pick<MyAttendanceListItem, "attendanceId" | "title" | "date" | "concertId" | "hasRecord">;

function attendanceBaseColor(attendance: ShelfAttendance, concerts: readonly Concert[]) {
  const concert = concerts.find((item) => item.id === attendance.concertId) ?? null;
  return concert === null ? defaultConcertColor : concertColor(concert);
}

function AttendanceTickets({ attendances, concerts, groupId }: {
  attendances: ShelfAttendance[];
  concerts: readonly Concert[];
  groupId: string;
}) {
  const dark = usePrefersDark();
  return <ul className="-mr-4 flex snap-x snap-mandatory gap-3 overflow-x-auto pr-4 [scrollbar-width:none]">
    {attendances.flatMap((attendance) => {
      if (attendance.concertId === null) return [];
      const baseColor = attendanceBaseColor(attendance, concerts);
      const colors = fadedTicketColors(baseColor, attendance.date, dark);
      const style = {
        "--past-ticket-color": colors.background,
        "--past-ticket-ink": colors.ink,
      } as CSSProperties;
      return [<li key={attendance.attendanceId} data-past-concert-ticket="" style={style} className="w-[45%] shrink-0 snap-start">
        <Link to={`/groups/${encodeURIComponent(groupId)}/concerts/${encodeURIComponent(attendance.concertId)}`}
          className="block rounded-xl focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
          <div className="past-concert-ticket ticket-preview">
            <div className="ticket-scene relative flex flex-col px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <time dateTime={attendance.date} style={{ height: "auto", color: "var(--past-ticket-ink)", background: "none", textShadow: "none" }}
                  className="block font-latin text-[13px] font-bold tracking-wide">
                  {formatTicketDate(attendance.date)}
                </time>
                <span aria-label="入場済み" className="grid size-7 shrink-0 place-items-center rounded-full border border-current text-xs font-bold">済</span>
              </div>
              {!attendance.hasRecord && <span className="mt-1 text-xs font-bold">
                記録を書く
              </span>}
              <p className="mt-auto truncate font-latin text-sm font-bold">{attendance.title}</p>
            </div>
          </div>
        </Link>
      </li>];
    })}
  </ul>;
}

export function ConcertShelf({ attendances, concerts, groupId, loading = false, loadError = false }: {
  attendances: ShelfAttendance[];
  concerts: readonly Concert[];
  groupId: string;
  loading?: boolean;
  loadError?: boolean;
}) {
  const linkedAttendances = attendances.filter((attendance) => attendance.concertId !== null);
  return <section aria-labelledby="home-past-concerts">
    <div className="-mt-1 flex min-h-11 items-center justify-between gap-2">
      <h2 id="home-past-concerts" className="text-lg font-bold">行った公演</h2>
      {linkedAttendances.length > 0 && <Link to="/me/attendances?tab=past" className={`flex min-h-11 items-center gap-1 ${detailClass}`}>
        すべての半券（{linkedAttendances.length}）<span aria-hidden="true">›</span>
      </Link>}
    </div>
    {loading
      ? <p className={detailClass}>読み込んでいます。</p>
      : loadError
        ? <Notice message="行った公演を読み込めませんでした。時間をおいてやり直してください。" />
        : linkedAttendances.length > 0
          ? <AttendanceTickets attendances={linkedAttendances} concerts={concerts} groupId={groupId} />
          : <p className={detailClass}>行った公演があると、ここに半券が並びます。</p>}
  </section>;
}
