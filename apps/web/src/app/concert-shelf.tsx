import type { CSSProperties } from "react";
import { Link } from "react-router";
import amber from "../assets/amber.webp";
import blue from "../assets/blue.webp";
import moon from "../assets/moon.webp";
import pink from "../assets/pink.webp";
import stars from "../assets/stars.webp";
import sunset from "../assets/sunset.webp";
import { usePrefersDark } from "./concert-ticket";
import { concertColor, formatTicketDate, shade, ticketTextColor } from "./concert-utils";
import type { Concert } from "./registration";
import { detailClass } from "./registration-screen";

const scenes = [sunset, blue, amber, moon, pink, stars];

export function TicketScene({ concert, expanded = false }: { concert: Concert; expanded?: boolean }) {
  // 一覧の並びや絞り込みで同じ公演の絵が変わらないようにする。
  const scene = Number.parseInt(concert.id.slice(-6), 16) % scenes.length;
  const weekday = "日月火水木金土"[new Date(concert.date).getUTCDay()];
  return <div className="ticket-scene relative">
    <img src={scenes[scene] ?? sunset} alt="" loading={expanded ? "eager" : "lazy"} className="absolute inset-0 size-full object-cover object-[50%_83%]" />
    <time dateTime={concert.date} className={`relative block font-latin font-bold tracking-wide ${expanded ? "p-5 text-lg" : "px-3 py-2 text-[13px]"}`}>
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

export function ConcertShelf({ concerts }: { concerts: Concert[] }) {
  return <section aria-labelledby="home-past-concerts">
    <div className="-mt-1 flex min-h-11 items-center justify-between gap-2">
      <h2 id="home-past-concerts" className="text-lg font-bold">行った公演</h2>
      {concerts.length > 0 && <Link to="?album=1" className={`flex min-h-11 items-center gap-1 ${detailClass}`}>
        すべての半券（{concerts.length}）<span aria-hidden="true">›</span>
      </Link>}
    </div>
    {concerts.length ? <Tickets concerts={concerts} /> : <p className={detailClass}>過去の公演はありません。</p>}
  </section>;
}
