import { Link } from "react-router";
import { ConcertArt } from "../components/ui/concert-art";
import { defaultConcertColor, formatShelfDate, pastConcertFade } from "./concert-utils";
import { myGroupNavigationState } from "./my-navigation";
import type { MyAttendanceListItem } from "./registration";
import { detailClass, LoadError } from "./registration-screen";

type ShelfAttendance = Pick<MyAttendanceListItem, "attendanceId" | "title" | "date" | "concertId" | "hasRecord" | "artistColor">;

function AttendanceCards({ attendances, groupId }: {
  attendances: ShelfAttendance[];
  groupId: string;
}) {
  return <ul className="-mr-4 flex snap-x snap-mandatory gap-3 overflow-x-auto pr-4 [scrollbar-width:none]">
    {attendances.flatMap((attendance) => {
      if (attendance.concertId === null) return [];
      const concertPath = `/groups/${encodeURIComponent(groupId)}/concerts/${encodeURIComponent(attendance.concertId)}`;
      const recordPath = `/groups/${encodeURIComponent(groupId)}/attendances/${encodeURIComponent(attendance.attendanceId)}/record`;
      return [<li key={attendance.attendanceId} data-past-concert-card="" className="w-[45%] shrink-0 snap-start">
        <Link to={attendance.hasRecord ? concertPath : recordPath}
          className="block overflow-hidden rounded-[14px] bg-card focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
          <ConcertArt artistColor={attendance.artistColor ?? defaultConcertColor} shape="card" overlay fade={pastConcertFade(attendance.date)} className="aspect-auto h-16">
            <div className="flex size-full items-end px-3 pb-2">
              <p className="min-w-0 truncate font-latin text-[13px] font-bold text-white">{attendance.title}</p>
            </div>
          </ConcertArt>
          <div className="flex min-h-9 items-center justify-between gap-2 px-3 text-xs font-bold">
            <time dateTime={attendance.date} className="font-latin">{formatShelfDate(attendance.date)}</time>
            {attendance.hasRecord
              ? <span className="text-muted-foreground">行った</span>
              : <span className="text-accent-ink">記録を書く</span>}
          </div>
        </Link>
      </li>];
    })}
  </ul>;
}

export function ConcertShelf({ attendances, groupId, loading = false, loadError = false, onRetry }: {
  attendances: ShelfAttendance[];
  groupId: string;
  loading?: boolean;
  loadError?: boolean;
  onRetry?: () => void;
}) {
  const linkedAttendances = attendances.filter((attendance) => attendance.concertId !== null);
  return <section aria-labelledby="home-past-concerts">
    <div className="-mt-1 flex min-h-11 items-center justify-between gap-2">
      <h2 id="home-past-concerts" className="text-lg font-bold">行った公演</h2>
      {linkedAttendances.length > 0 && <Link to="/me/attendances?tab=past" state={myGroupNavigationState(groupId)} className={`flex min-h-11 items-center gap-1 ${detailClass}`}>
        すべて見る（{linkedAttendances.length}）<span aria-hidden="true">›</span>
      </Link>}
    </div>
    {loading
      ? <p className={detailClass}>読み込んでいます。</p>
      : loadError
        ? <LoadError message="行った公演を読み込めませんでした。時間をおいて、もう一度お試しください。" onRetry={onRetry} />
        : linkedAttendances.length > 0
          ? <AttendanceCards attendances={linkedAttendances} groupId={groupId} />
          : <p className={detailClass}>行った公演は、まだありません。行くと、ここに並びます。</p>}
  </section>;
}
