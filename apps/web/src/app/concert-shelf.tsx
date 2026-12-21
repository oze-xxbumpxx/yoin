import type { CSSProperties } from "react";
import { Link } from "react-router";
import { usePrefersDark } from "./concert-ticket";
import { defaultConcertColor, fadedTicketColors, formatTicketDate } from "./concert-utils";
import { myGroupNavigationState } from "./my-navigation";
import type { MyAttendanceListItem } from "./registration";
import { detailClass, Notice } from "./registration-screen";

type ShelfAttendance = Pick<MyAttendanceListItem, "attendanceId" | "title" | "date" | "concertId" | "hasRecord" | "artistColor">;

function AttendanceTickets({ attendances, groupId }: {
  attendances: ShelfAttendance[];
  groupId: string;
}) {
  const dark = usePrefersDark();
  return <ul className="-mr-4 flex snap-x snap-mandatory gap-3 overflow-x-auto pr-4 [scrollbar-width:none]">
    {attendances.flatMap((attendance) => {
      if (attendance.concertId === null) return [];
      const baseColor = attendance.artistColor ?? defaultConcertColor;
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

export function ConcertShelf({ attendances, groupId, loading = false, loadError = false }: {
  attendances: ShelfAttendance[];
  groupId: string;
  loading?: boolean;
  loadError?: boolean;
}) {
  const linkedAttendances = attendances.filter((attendance) => attendance.concertId !== null);
  return <section aria-labelledby="home-past-concerts">
    <div className="-mt-1 flex min-h-11 items-center justify-between gap-2">
      <h2 id="home-past-concerts" className="text-lg font-bold">行った公演</h2>
      {linkedAttendances.length > 0 && <Link to="/me/attendances?tab=past" state={myGroupNavigationState(groupId)} className={`flex min-h-11 items-center gap-1 ${detailClass}`}>
        すべての半券（{linkedAttendances.length}）<span aria-hidden="true">›</span>
      </Link>}
    </div>
    {loading
      ? <p className={detailClass}>読み込んでいます。</p>
      : loadError
        ? <Notice message="行った公演を読み込めませんでした。時間をおいてやり直してください。" />
        : linkedAttendances.length > 0
          ? <AttendanceTickets attendances={linkedAttendances} groupId={groupId} />
          : <p className={detailClass}>行った公演があると、ここに半券が並びます。</p>}
  </section>;
}
