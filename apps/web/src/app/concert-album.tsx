import { useRef } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { Tickets, TicketScene } from "./concert-shelf";
import { formatTicketDate, ticketSerial } from "./concert-utils";
import type { Concert, TicketApplication } from "./registration";
import { detailClass, RegistrationScreen } from "./registration-screen";
import { selectSeatApplication } from "./ticket-utils";

const circle = "grid size-11 shrink-0 place-items-center rounded-full bg-secondary disabled:opacity-35";

function matchesConcert(concert: Concert, term: string) {
  const [year, month, day] = concert.date.split("-").map(Number);
  const dates = [concert.date, formatTicketDate(concert.date), concert.date.replaceAll("-", "/"), concert.date.replaceAll("-", ""),
    `${year}年${month}月${day}日`, `${year}/${month}/${day}`];
  return [...dates, concert.title, concert.venue.name, ...concert.artists.map((artist) => artist.name)]
    .some((field) => field.normalize("NFKC").toLowerCase().includes(term));
}

export default function ConcertAlbum({ concerts, applications, userId }: {
  concerts: Concert[]; applications: TicketApplication[]; userId: string | null;
}) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { state } = useLocation();
  const search = params.get("q") ?? "";
  const year = params.get("year") ?? "";
  const start = useRef<{ x: number; y: number } | null>(null);
  const term = search.trim().normalize("NFKC").toLowerCase();
  const stub = params.get("stub");
  const gallery = params.has("album") || !concerts.some((c) => c.id === stub);
  const visible = !gallery ? concerts : concerts.filter((c) => (year === "" || c.date.slice(0, 4) === year) && (!term || matchesConcert(c, term)));
  const index = visible.findIndex((c) => c.id === stub);
  const concert = visible[index];
  const title = concert ? "公演の半券" : "行った公演";
  const listParams = new URLSearchParams(params);
  listParams.delete("stub");
  listParams.set("album", "1");
  const header = <div data-concert-home="" className="flex items-center gap-3">
    {stub && state?.fromConcertShelf === true
      ? <button type="button" onClick={() => void navigate(-1)} aria-label="戻る" className={circle}>❮</button>
      : <Link to={stub && gallery ? `?${listParams}` : "."} replace aria-label="戻る" className={circle}>❮</Link>}
    <h1 tabIndex={-1} className="text-xl font-bold">{title}</h1>
  </div>;

  function updateFilter(key: "q" | "year", value: string) {
    const target = new URLSearchParams(listParams);
    if (value) target.set(key, value);
    else target.delete(key);
    setParams(target, { replace: true });
  }

  function turn(delta: number) {
    const next = visible[index + delta];
    if (!next) return;
    const target = new URLSearchParams(params);
    target.set("stub", next.id);
    setParams(target, { replace: true, state });
  }

  if (concert) {
    const seat = userId && selectSeatApplication(applications.filter((item) => item.concertId === concert.id), userId)?.seatOrEntryNumber;
    return <RegistrationScreen title={title} group header={header}>
      <section aria-label="半券" aria-live="polite" className="past-concert-ticket ticket-expanded touch-pan-y touch-pinch-zoom"
        onTouchStart={({ touches }) => {
          start.current = touches.length === 1 ? { x: touches[0].clientX, y: touches[0].clientY } : null;
        }}
        onTouchCancel={() => { start.current = null; }}
        onTouchEnd={({ changedTouches }) => {
          if (!start.current) return;
          const dx = changedTouches[0].clientX - start.current.x;
          const dy = changedTouches[0].clientY - start.current.y;
          start.current = null;
          if (Math.abs(dx) > Math.max(45, Math.abs(dy) * 1.4)) turn(dx < 0 ? 1 : -1);
        }}>
        <TicketScene concert={concert} expanded />
        <div className="p-5 wrap-anywhere">
          <h2 className="font-latin text-2xl font-bold">{concert.title}</h2>
          {concert.artists.length > 0 && <p className="mt-1 text-muted-foreground">{concert.artists.map((artist) => artist.name).join("・")}</p>}
          <dl className="mt-5 grid grid-cols-[4rem_minmax(0,1fr)] gap-y-3 border-t border-border/25 py-4 text-sm font-bold">
            <dt className="text-muted-foreground">会場</dt><dd>{concert.venue.name}</dd>
            {seat && <><dt className="text-muted-foreground">座席</dt><dd>{seat}</dd></>}
          </dl>
          <div className="flex items-center justify-between border-t border-dashed border-border/60 pt-3 font-latin">
            <b className="text-xl font-extrabold tracking-tight">yoin</b>
            <span className="text-xs tracking-widest text-muted-foreground">No. {ticketSerial(concert.id, concert.date)}</span>
          </div>
        </div>
      </section>
      <div className="flex items-center justify-center gap-6 font-latin">
        <button type="button" aria-label="新しい公演" className={circle} disabled={index === 0} onClick={() => turn(-1)}>❮</button>
        <span>{index + 1} / {visible.length}</span>
        <button type="button" aria-label="古い公演" className={circle} disabled={index === visible.length - 1} onClick={() => turn(1)}>❯</button>
      </div>
      <Link to={`concerts/${concert.id}`} className="grid min-h-11 place-items-center font-bold text-accent-ink">公演詳細を見る</Link>
    </RegistrationScreen>;
  }

  const years = [...new Set(concerts.map((c) => c.date.slice(0, 4)))];
  return <RegistrationScreen title={title} group header={header}>
    <label className="flex min-h-12 items-center gap-2 rounded-xl bg-card px-3 text-muted-foreground focus-within:outline-2 focus-within:outline-ring">
      <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round">
        <circle cx="10" cy="10" r="7" /><path d="m16 16 5 5" />
      </svg>
      <input type="search" defaultValue={search} onChange={(event) => updateFilter("q", event.currentTarget.value)} aria-label="公演名・会場・日付で検索"
        placeholder="公演名・会場・日付で検索" className="min-h-11 min-w-0 flex-1 text-base text-foreground outline-none placeholder:text-muted-foreground" />
    </label>
    <div className="flex items-center gap-2">
      <div className="flex min-w-0 flex-1 gap-2 overflow-x-auto">
        {["", ...years].map((value) => <button key={value} type="button" aria-pressed={value === year} onClick={() => updateFilter("year", value)}
          className="min-h-11 shrink-0 rounded-full bg-secondary px-4 text-sm font-bold aria-pressed:bg-primary aria-pressed:text-primary-foreground">
          {value ? `${value}年` : "すべて"}
        </button>)}
      </div>
      <p aria-live="polite" className={detailClass}>半券 {visible.length}枚</p>
    </div>
    {visible.length ? <Tickets concerts={visible} albumParams={listParams} /> : <p className={detailClass}>条件に合う公演がありません。</p>}
  </RegistrationScreen>;
}
