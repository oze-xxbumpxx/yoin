import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { Button } from "../components/ui/button";
import { ChangeBadge } from "./change-badge";
import { concertColor, formatConcertDate } from "./concert-utils";
import { concertErrorText, useCatalogApi } from "./concert-screen-utils";
import type { ConcertDraft, ConcertListItem } from "./registration";
import { detailClass, Notice, RegistrationScreen } from "./registration-screen";

type ConcertData = {
  upcoming: ConcertListItem[]; past: ConcertListItem[]; drafts: ConcertDraft[];
};

export function ConcertList() {
  const { groupId = "" } = useParams();
  const api = useCatalogApi();
  const [data, setData] = useState<ConcertData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  useEffect(() => {
    if (api === null) return;
    let active = true;
    void Promise.all([api.concerts(groupId, "upcoming"), api.concerts(groupId, "past"), api.concertDrafts(groupId)])
      .then(([upcoming, past, drafts]) => {
        if (active) { setData({ upcoming, past, drafts }); setLoadError(null); }
      }).catch((error: unknown) => { if (active) setLoadError(concertErrorText(error)); });
    return () => { active = false; };
  }, [api, groupId]);

  return (
    <RegistrationScreen title="公演一覧" group back>
      <Notice message={loadError} />
      <Button asChild className="w-full"><Link to="../concert-drafts/new">公演を追加する</Link></Button>
      {data !== null && <>
        <ConcertSection title="これからの公演" concerts={data.upcoming} empty="これからの公演はありません。" />
        {data.drafts.length > 0 && <section className="space-y-3">
          <h2 className="text-xl font-bold">下書き</h2>
          <ul className="grid gap-px overflow-hidden rounded-md">
            {data.drafts.map((draft) => <li key={draft.id}>
              <Link to={`../concert-drafts/${draft.id}`} className="block bg-card px-4 py-3 focus-visible:outline-2 focus-visible:outline-ring">
                <p className="font-bold wrap-anywhere">{draft.concerts[0]?.title ?? "公演名は未入力"}</p>
                <p className={detailClass}>{draft.concerts[0]?.date ?? "公演日は未入力"}</p>
              </Link>
            </li>)}
          </ul>
        </section>}
        <ConcertSection title="過去の公演" concerts={data.past} empty="過去の公演はありません。" />
      </>}
    </RegistrationScreen>
  );
}

function ConcertSection({ title, concerts, empty }: { title: string; concerts: ConcertListItem[]; empty: string }) {
  return (
    <section className="space-y-3">
      <h2 className="text-xl font-bold">{title}</h2>
      {concerts.length === 0 ? <p className={detailClass}>{empty}</p> : (
        <ul className="grid gap-3">
          {concerts.map((concert) => {
            const color = concertColor(concert);
            return <li key={concert.id}>
              <Link to={`../concerts/${concert.id}`} className="flex min-w-0 gap-3 rounded-md bg-card p-3 focus-visible:outline-2 focus-visible:outline-ring">
                <span aria-hidden="true" className="w-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
                <span className="min-w-0 flex-1">
                  <span className="block font-bold wrap-anywhere">{concert.title}</span>
                  <span className={`${detailClass} mt-1 block`}><time dateTime={concert.date}>{formatConcertDate(concert.date)}</time>・{concert.venue.name}</span>
                  {concert.artists.length > 0 && <span className={`${detailClass} mt-1 block`}>{concert.artists.map((artist) => artist.name).join("・")}</span>}
                </span>
                <ChangeBadge changed={concert.changed} className="mt-0.5 shrink-0 self-start" />
              </Link>
            </li>;
          })}
        </ul>
      )}
    </section>
  );
}
