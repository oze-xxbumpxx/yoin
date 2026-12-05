import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Button } from "../components/ui/button";
import { useAccount } from "./account-provider";
import { concertColor, concertWeekday, countdownParts, countdownTarget, formatCompactDate, formatConcertDate, shade, ticketSerial, ticketTextColor } from "./concert-utils";
import { selectSeatApplication, ticketStatusLabels } from "./ticket-utils";
import { RegistrationError } from "./registration";
import type { Artist, ArtistInput, Concert, ConcertDraft, ConcertDraftPayload, TicketApplication, Venue, VenueInput } from "./registration";
import { ActionProgress, detailClass, fieldClass, labelClass, newRequestId, Notice, RegistrationScreen, registrationMessage, useAction } from "./registration-screen";

function useCatalogApi() {
  const account = useAccount();
  return account?.api ?? null;
}

function errorText(error: unknown) {
  if (error instanceof RegistrationError && error.code === "invalid_input" && error.errors.length > 0) {
    const labels = new Map([["title", "公演名"], ["date", "公演日"], ["venue", "会場"], ["artists", "アーティスト"]]);
    const paths = error.errors.map((entry) => labels.get(entry.path.split(".")[0] ?? "") ?? entry.path).filter((path) => path !== "");
    if (paths.length > 0) return `${Array.from(new Set(paths)).join("、")}を確かめてください。`;
  }
  return registrationMessage(error);
}

type ConcertData = {
  upcoming: Concert[]; past: Concert[]; drafts: ConcertDraft[];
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
      }).catch((error: unknown) => { if (active) setLoadError(errorText(error)); });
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
                <p className="font-bold wrap-anywhere">{draft.title ?? "公演名は未入力"}</p>
                <p className={detailClass}>{draft.date ?? "公演日は未入力"}</p>
              </Link>
            </li>)}
          </ul>
        </section>}
        <ConcertSection title="過去の公演" concerts={data.past} empty="過去の公演はありません。" />
      </>}
    </RegistrationScreen>
  );
}

function ConcertSection({ title, concerts, empty }: { title: string; concerts: Concert[]; empty: string }) {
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
              </Link>
            </li>;
          })}
        </ul>
      )}
    </section>
  );
}

export function ConcertDetail() {
  const { groupId = "", concertId = "" } = useParams();
  const api = useCatalogApi();
  const account = useAccount();
  const [concert, setConcert] = useState<Concert | null>(null);
  const [applications, setApplications] = useState<TicketApplication[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (api === null) return;
    let active = true;
    void Promise.all([api.concert(groupId, concertId), api.ticketApplications(groupId, { concertId })]).then(([result, tickets]) => {
      if (active) { setConcert(result); setApplications(tickets); setLoadError(null); }
    }).catch((error: unknown) => { if (active) setLoadError(errorText(error)); });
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

type DraftData = { venues: Venue[]; artists: Artist[]; draft: ConcertDraft | null };
type ArtistEntry = { key: string; existing: boolean; artistId: string; name: string };

export function ConcertDraftScreen() {
  const { groupId = "", draftId = "new" } = useParams();
  const api = useCatalogApi();
  const navigate = useNavigate();
  const [data, setData] = useState<DraftData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const isNew = draftId === "new";
  useEffect(() => {
    if (api === null) return;
    let active = true;
    void Promise.all([api.venues(groupId), api.artists(groupId), isNew ? Promise.resolve([]) : api.concertDrafts(groupId)])
      .then(([venues, artists, drafts]) => {
        if (!active) return;
        const draft = isNew ? null : drafts.find((entry) => entry.id === draftId) ?? null;
        if (!isNew && draft === null) setLoadError("下書きが見つかりません。");
        else { setData({ venues, artists, draft }); setLoadError(null); }
      }).catch((error: unknown) => { if (active) setLoadError(errorText(error)); });
    return () => { active = false; };
  }, [api, groupId, draftId, isNew]);
  if (loadError !== null) return <RegistrationScreen title="公演の下書き" group back><Notice message={loadError} /></RegistrationScreen>;
  if (api === null || data === null) return <RegistrationScreen title="公演の下書き" group back><p className={detailClass}>読み込んでいます。</p></RegistrationScreen>;
  return <ConcertDraftForm key={data.draft?.id ?? "new"} groupId={groupId} data={data} api={api} navigate={navigate} />;
}

function ConcertDraftForm({ groupId, data, api, navigate }: {
  groupId: string; data: DraftData; api: NonNullable<ReturnType<typeof useCatalogApi>>; navigate: ReturnType<typeof useNavigate>;
}) {
  const draft = data.draft;
  const [title, setTitle] = useState(draft?.title ?? "");
  const [date, setDate] = useState(draft?.date ?? "");
  const [doorsOpenAt, setDoorsOpenAt] = useState(draft?.doorsOpenAt ?? "");
  const [startsAt, setStartsAt] = useState(draft?.startsAt ?? "");
  const [officialUrl, setOfficialUrl] = useState(draft?.officialUrl ?? "");
  const initialVenue = draft?.venue ?? null;
  const [venueMode, setVenueMode] = useState(initialVenue === null ? "none" : "venueId" in initialVenue ? "existing" : "new");
  const [venueId, setVenueId] = useState(initialVenue !== null && "venueId" in initialVenue ? initialVenue.venueId : data.venues[0]?.id ?? "");
  const [venueName, setVenueName] = useState(initialVenue !== null && !("venueId" in initialVenue) ? initialVenue.name : "");
  const [nearestStation, setNearestStation] = useState(initialVenue !== null && !("venueId" in initialVenue) ? initialVenue.nearestStation ?? "" : "");
  const [venueMemo, setVenueMemo] = useState(initialVenue !== null && !("venueId" in initialVenue) ? initialVenue.memo ?? "" : "");
  const [artistEntries, setArtistEntries] = useState<ArtistEntry[]>(() => (draft?.artists ?? []).map((artist, index) => ({
    key: `initial-${index}`,
    existing: "artistId" in artist,
    artistId: "artistId" in artist ? artist.artistId : data.artists[0]?.id ?? "",
    name: "artistId" in artist ? "" : artist.name,
  })));
  const action = useAction<"save" | "confirm" | "delete">();
  const draftAttempt = useRef<{ key: string; id: string } | null>(null);
  const savedDraftId = useRef(draft?.id ?? null);
  const concertAttempt = useRef<string | null>(null);

  function payload(): ConcertDraftPayload {
    const text = (value: string) => value.trim() === "" ? null : value.trim();
    const venue: VenueInput | null = venueMode === "none" ? null : venueMode === "existing" ? { venueId } : {
      name: venueName.trim(), nearestStation: text(nearestStation), memo: text(venueMemo),
    };
    const artists: ArtistInput[] = artistEntries.map((entry) => entry.existing ? { artistId: entry.artistId } : { name: entry.name.trim() })
      .filter((artist) => !("name" in artist) || artist.name !== "");
    return {
      title: text(title), date: date === "" ? null : date, doorsOpenAt: doorsOpenAt === "" ? null : doorsOpenAt,
      startsAt: startsAt === "" ? null : startsAt, officialUrl: text(officialUrl), venue, artists,
    };
  }

  async function save() {
    const value = payload();
    if (savedDraftId.current !== null) return api.updateConcertDraft(groupId, savedDraftId.current, value);
    const key = JSON.stringify(value);
    if (draftAttempt.current?.key !== key) draftAttempt.current = { key, id: newRequestId() };
    const created = await api.createConcertDraft(groupId, { id: draftAttempt.current.id, ...value });
    savedDraftId.current = created.id;
    return created;
  }

  async function saveAndNavigate() {
    const saved = await save();
    if (draft === null) await navigate(`/groups/${groupId}/concert-drafts/${saved.id}`, { replace: true });
  }

  async function confirm() {
    let draftId: string;
    try {
      draftId = (await save()).id;
    } catch (error) {
      const existingId = savedDraftId.current;
      if (existingId === null || !(error instanceof RegistrationError) || error.status !== 404) throw error;
      draftId = existingId;
    }
    concertAttempt.current ??= newRequestId();
    const result = await api.confirmConcertDraft(groupId, draftId, { concertIds: [concertAttempt.current] });
    const concertId = result.concertIds[0];
    if (concertId !== undefined) await navigate(`/groups/${groupId}/concerts/${concertId}`);
  }

  return (
    <RegistrationScreen title={draft === null ? "公演の下書き" : "公演の下書きを直す"} group back>
      <form method="post" className="space-y-4" onSubmit={(event) => {
        event.preventDefault();
        void action.run(saveAndNavigate, "save", errorText);
      }}>
        <label className={labelClass}>公演名<input className={fieldClass} value={title} onChange={(event) => setTitle(event.currentTarget.value)} /></label>
        <label className={labelClass}>公演日<input className={fieldClass} type="date" value={date} onChange={(event) => setDate(event.currentTarget.value)} /></label>
        <div className="grid grid-cols-2 gap-3">
          <label className={labelClass}>開場<input className={fieldClass} type="time" value={doorsOpenAt} onChange={(event) => setDoorsOpenAt(event.currentTarget.value)} /></label>
          <label className={labelClass}>開演<input className={fieldClass} type="time" value={startsAt} onChange={(event) => setStartsAt(event.currentTarget.value)} /></label>
        </div>
        <label className={labelClass}>公式サイトのURL<input className={fieldClass} type="url" value={officialUrl} onChange={(event) => setOfficialUrl(event.currentTarget.value)} /></label>
        <fieldset className="space-y-3 rounded-md bg-card p-4">
          <legend className="px-1 text-[13px] font-bold">会場</legend>
          <label className={labelClass}>会場の選択
            <select className={fieldClass} value={venueMode} onChange={(event) => setVenueMode(event.currentTarget.value)}>
              <option value="none">決まっていない</option>
              <option value="existing">登録済みから選ぶ</option>
              <option value="new">新しく入力する</option>
            </select>
          </label>
          {venueMode === "existing" && (data.venues.length === 0 ? <p className={detailClass}>登録済みの会場はありません。</p> : (
            <label className={labelClass}>登録済みの会場
              <select className={fieldClass} value={venueId} onChange={(event) => setVenueId(event.currentTarget.value)}>
                {data.venues.map((venue) => <option key={venue.id} value={venue.id}>{venue.name}</option>)}
              </select>
            </label>
          ))}
          {venueMode === "new" && <>
            <label className={labelClass}>会場名<input className={fieldClass} value={venueName} onChange={(event) => setVenueName(event.currentTarget.value)} /></label>
            <label className={labelClass}>最寄り駅<input className={fieldClass} value={nearestStation} onChange={(event) => setNearestStation(event.currentTarget.value)} /></label>
            <label className={labelClass}>メモ<input className={fieldClass} value={venueMemo} onChange={(event) => setVenueMemo(event.currentTarget.value)} /></label>
          </>}
        </fieldset>
        <section className="space-y-3 rounded-md bg-card p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[13px] font-bold">アーティスト</h2>
            <Button variant="outline" className="min-h-9 px-3 text-[13px]" onClick={() => setArtistEntries((entries) => [...entries, {
              key: newRequestId(), existing: data.artists.length > 0, artistId: data.artists[0]?.id ?? "", name: "",
            }])}>追加</Button>
          </div>
          {artistEntries.length === 0 && <p className={detailClass}>アーティストはあとで入力できます。</p>}
          {artistEntries.map((entry, index) => <div key={entry.key} className="space-y-2 border-t border-border/20 pt-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[13px] font-bold">{index + 1} 番目</p>
              <button type="button" className="min-h-9 rounded-full px-3 text-[13px] text-muted-foreground" onClick={() => setArtistEntries((entries) => entries.filter((item) => item.key !== entry.key))}>外す</button>
            </div>
            <label className={labelClass}>入力方法
              <select className={fieldClass} value={entry.existing ? "existing" : "new"} onChange={(event) => {
                const existing = event.currentTarget.value === "existing";
                setArtistEntries((entries) => entries.map((item) => item.key === entry.key ? { ...item, existing } : item));
              }}>
                <option value="existing" disabled={data.artists.length === 0}>登録済みから選ぶ</option>
                <option value="new">新しく入力する</option>
              </select>
            </label>
            {entry.existing ? (
              <label className={labelClass}>登録済みのアーティスト
                <select className={fieldClass} value={entry.artistId} onChange={(event) => {
                  const artistId = event.currentTarget.value;
                  setArtistEntries((entries) => entries.map((item) => item.key === entry.key ? { ...item, artistId } : item));
                }}>
                  {data.artists.map((artist) => <option key={artist.id} value={artist.id}>{artist.name}</option>)}
                </select>
              </label>
            ) : (
              <label className={labelClass}>アーティスト名<input className={fieldClass} value={entry.name} onChange={(event) => {
                const name = event.currentTarget.value;
                setArtistEntries((entries) => entries.map((item) => item.key === entry.key ? { ...item, name } : item));
              }} /></label>
            )}
          </div>)}
        </section>
        <Notice message={action.message === null ? null : action.message} />
        <div className="grid gap-3">
          <Button type="submit" aria-busy={action.pending && action.pendingAction === "save"} disabled={action.pending}>
            {action.pending && action.pendingAction === "save" ? <ActionProgress>保存しています</ActionProgress> : "下書きを保存"}
          </Button>
          <Button variant="outline" aria-busy={action.pending && action.pendingAction === "confirm"} disabled={action.pending} onClick={() => void action.run(confirm, "confirm", errorText)}>
            {action.pending && action.pendingAction === "confirm" ? <ActionProgress>確定しています</ActionProgress> : "公演を確定する"}
          </Button>
          {draft !== null && <Button variant="outline" disabled={action.pending} onClick={() => void action.run(async () => {
            await api.deleteConcertDraft(groupId, draft.id);
            await navigate(`/groups/${groupId}/concerts`);
          }, "delete", errorText)}>下書きを消す</Button>}
        </div>
      </form>
    </RegistrationScreen>
  );
}
