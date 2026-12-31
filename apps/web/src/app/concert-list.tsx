import { useQuery } from "@tanstack/react-query";
import { Link, useParams, useSearchParams } from "react-router";
import { Button } from "../components/ui/button";
import { ConcertArt } from "../components/ui/concert-art";
import { SegmentedControl } from "../components/ui/segmented-control";
import { appQueryKeys } from "./app-cache";
import { ChangeBadge } from "./change-badge";
import { concertColor, pastConcertFade } from "./concert-utils";
import { concertErrorText, useCatalogApi } from "./concert-screen-utils";
import { isGroupNotFound } from "./group-unavailable";
import type { ConcertDraft, ConcertListItem } from "./registration";
import { detailClass, LoadError, RegistrationScreen } from "./registration-screen";
import { useSession } from "./session-provider";

type ConcertData = {
  upcoming: ConcertListItem[]; past: ConcertListItem[]; drafts: ConcertDraft[];
};
type ConcertTab = "upcoming" | "past";

export function ConcertList() {
  const session = useSession();
  return <ConcertListContent key={session?.id ?? "pending"} />;
}

function ConcertListContent() {
  const { groupId = "" } = useParams();
  const api = useCatalogApi();
  const session = useSession();
  const [params, setParams] = useSearchParams();
  const tab: ConcertTab = params.get("tab") === "past" ? "past" : "upcoming";

  function selectTab(next: ConcertTab) {
    const target = new URLSearchParams(params);
    if (next === "past") target.set("tab", "past");
    else target.delete("tab");
    setParams(target, { replace: true });
  }
  const concertsQuery = useQuery({
    queryKey: appQueryKeys.concertList(session, groupId),
    retry: false,
    enabled: api !== null && session !== null,
    queryFn: async (): Promise<ConcertData | null> => {
      if (api === null) throw new Error("API is unavailable");
      try {
        const [upcoming, past, drafts] = await Promise.all([
          api.concerts(groupId, "upcoming"),
          api.concerts(groupId, "past"),
          api.concertDrafts(groupId),
        ]);
        return { upcoming, past, drafts };
      } catch (error) {
        if (isGroupNotFound(error)) return null;
        throw error;
      }
    },
  });

  const groupMissing = concertsQuery.data === null;
  const data = concertsQuery.data ?? undefined;
  const loadError = groupMissing ? "グループが見つかりません。" : concertsQuery.error === null ? null : concertErrorText(concertsQuery.error);
  const concerts = data === undefined ? [] : tab === "upcoming" ? data.upcoming : data.past;
  return (
    <RegistrationScreen title="公演" group header={<ConcertListHeader />}>
      <LoadError message={loadError} onRetry={() => void concertsQuery.refetch()} />
      <SegmentedControl
        label="公演の期間"
        value={tab}
        onValueChange={selectTab}
        options={[
          { value: "upcoming", label: "これから" },
          { value: "past", label: "過去" },
        ]}
      />
      {data !== undefined && <>
        {data.drafts.length > 0 && <section aria-labelledby="concert-drafts-heading" className="space-y-3">
          <h2 id="concert-drafts-heading" className="text-xl font-bold">下書き</h2>
          <ul className="overflow-hidden rounded-2xl bg-card">
            {data.drafts.map((draft) => <DraftRow key={draft.id} draft={draft} />)}
          </ul>
        </section>}
        <ConcertYearGroups concerts={concerts} empty={tab === "upcoming" ? "これからの公演は、まだありません。" : "過去の公演は、まだありません。"} />
      </>}
    </RegistrationScreen>
  );
}

function ConcertListHeader() {
  return (
    <div className="flex items-center justify-between gap-3">
      <h1 className="min-w-0 text-2xl leading-tight font-bold tracking-tight">公演</h1>
      <Button asChild className="min-h-12 shrink-0 rounded-full px-5 text-[15px] font-bold">
        <Link to="../concert-drafts/new"><span aria-hidden="true" className="text-lg leading-none">+</span>公演を追加</Link>
      </Button>
    </div>
  );
}

function draftTitle(draft: ConcertDraft) {
  const firstTitle = draft.concerts.map((concert) => concert.title).find((title) => title !== null && title.trim() !== "");
  if (firstTitle !== undefined) return firstTitle;
  if (draft.tour !== null && !("tourId" in draft.tour) && draft.tour.name.trim() !== "") return draft.tour.name;
  const date = draft.concerts.map((concert) => concert.date).find((value) => value !== null && value !== "");
  return date === undefined || date === null ? "公演名未定" : `公演名未定（${date.slice(5).replace("-", "/")}）`;
}

function draftSummary(draft: ConcertDraft) {
  const count = `${draft.concerts.length}公演`;
  return draft.concerts.some((concert) => concert.venue === null) ? `${count}・会場が未入力` : count;
}

function DraftRow({ draft }: { draft: ConcertDraft }) {
  return (
    <li className="border-b border-border last:border-b-0">
      <Link to={`../concert-drafts/${draft.id}`} className="flex min-h-[72px] items-center gap-4 px-4 py-3 focus-visible:outline-2 focus-visible:outline-ring">
        <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-full bg-secondary text-muted-foreground">
          <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 20h4l11-11a2.4 2.4 0 0 0-4-4L4 16v4" /><path d="m13 7 4 4" /></svg>
        </span>
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 font-bold wrap-anywhere">{draftTitle(draft)}</span>
          <span className={`${detailClass} mt-1 block truncate`}>{draftSummary(draft)}</span>
        </span>
        <ChevronIcon />
      </Link>
    </li>
  );
}

function concertsByYear(concerts: ConcertListItem[]) {
  const years = new Map<string, ConcertListItem[]>();
  for (const concert of concerts) {
    const year = concert.date.slice(0, 4);
    years.set(year, [...years.get(year) ?? [], concert]);
  }
  return [...years.entries()];
}

function ConcertYearGroups({ concerts, empty }: { concerts: ConcertListItem[]; empty: string }) {
  if (concerts.length === 0) return <p className={detailClass}>{empty}</p>;
  return (
    <div className="space-y-6">
      {concertsByYear(concerts).map(([year, items]) => <section key={year} aria-labelledby={`concert-year-${year}`} className="space-y-3">
        <h2 id={`concert-year-${year}`} className="text-xl font-bold">{year}年</h2>
        <ul className="overflow-hidden rounded-2xl bg-card">
          {items.map((concert) => <ConcertRow key={concert.id} concert={concert} />)}
        </ul>
      </section>)}
    </div>
  );
}

function listDate(date: string) {
  return `${date.slice(5, 7)}.${date.slice(8, 10)}`;
}

function ConcertRow({ concert }: { concert: ConcertListItem }) {
  return (
    <li className="border-b border-border last:border-b-0">
      <Link to={`../concerts/${concert.id}`} className="flex min-h-[88px] items-center gap-4 px-4 py-3 focus-visible:outline-2 focus-visible:outline-ring">
        <ConcertArt shape="thumbnail" artistColor={concertColor(concert)} fade={pastConcertFade(concert.date)} className="size-14 shrink-0 rounded-xl" />
        <span className="w-12 shrink-0 font-latin text-lg font-extrabold tabular-nums"><time dateTime={concert.date}>{listDate(concert.date)}</time></span>
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-2">
            <span className="line-clamp-3 font-bold wrap-anywhere">{concert.title}</span>
            <ChangeBadge changed={concert.changed} className="shrink-0" />
          </span>
          <span className={`${detailClass} mt-1 line-clamp-2 wrap-anywhere`}>{concert.venue.name}</span>
        </span>
        <ChevronIcon />
      </Link>
    </li>
  );
}

function ChevronIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5 shrink-0 text-muted-foreground" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m9 6 6 6-6 6" /></svg>;
}
