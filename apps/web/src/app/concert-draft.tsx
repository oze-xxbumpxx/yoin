import { useRef, useState, useEffect } from "react";
import { useNavigate, useParams } from "react-router";
import { Button } from "../components/ui/button";
import { RegistrationError } from "./registration";
import type { Artist, ArtistInput, ConcertDraft, ConcertDraftPayload, Venue, VenueInput } from "./registration";
import { concertErrorText, useCatalogApi } from "./concert-screen-utils";
import { ActionProgress, detailClass, fieldClass, labelClass, newRequestId, Notice, RegistrationScreen, useAction } from "./registration-screen";

type DraftData = { venues: Venue[]; artists: Artist[]; draft: ConcertDraft | null };
type ArtistEntry = { key: string; existing: boolean; artistId: string; name: string };
type CatalogApi = NonNullable<ReturnType<typeof useCatalogApi>>;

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
      }).catch((error: unknown) => { if (active) setLoadError(concertErrorText(error)); });
    return () => { active = false; };
  }, [api, groupId, draftId, isNew]);
  if (loadError !== null) return <RegistrationScreen title="公演の下書き" group back><Notice message={loadError} /></RegistrationScreen>;
  if (api === null || data === null) return <RegistrationScreen title="公演の下書き" group back><p className={detailClass}>読み込んでいます。</p></RegistrationScreen>;
  if (data.draft !== null && (data.draft.tour !== null || data.draft.concerts.length !== 1)) {
    return <UnsupportedConcertDraft groupId={groupId} draft={data.draft} api={api} navigate={navigate} />;
  }
  return <ConcertDraftForm key={data.draft?.id ?? "new"} groupId={groupId} data={data} api={api} navigate={navigate} />;
}

function UnsupportedConcertDraft({ groupId, draft, api, navigate }: {
  groupId: string; draft: ConcertDraft; api: CatalogApi; navigate: ReturnType<typeof useNavigate>;
}) {
  const action = useAction<"delete">();
  return (
    <RegistrationScreen title="公演の下書き" group back>
      <Notice message="この下書きはツアーか複数の公演を含むため、この画面では直せません。消すことはできます。" />
      <Notice message={action.message} />
      <div className="grid gap-3">
        <Button variant="outline" aria-busy={action.pending} disabled={action.pending} onClick={() => void action.run(async () => {
          await api.deleteConcertDraft(groupId, draft.id);
          await navigate(`/groups/${groupId}/concerts`);
        }, "delete", concertErrorText)}>
          {action.pending ? <ActionProgress>消しています</ActionProgress> : "下書きを消す"}
        </Button>
      </div>
    </RegistrationScreen>
  );
}

function ConcertDraftForm({ groupId, data, api, navigate }: {
  groupId: string; data: DraftData; api: CatalogApi; navigate: ReturnType<typeof useNavigate>;
}) {
  const draft = data.draft;
  const draftConcert = draft?.concerts[0] ?? null;
  const [title, setTitle] = useState(draftConcert?.title ?? "");
  const [date, setDate] = useState(draftConcert?.date ?? "");
  const [doorsOpenAt, setDoorsOpenAt] = useState(draftConcert?.doorsOpenAt ?? "");
  const [startsAt, setStartsAt] = useState(draftConcert?.startsAt ?? "");
  const [officialUrl, setOfficialUrl] = useState(draftConcert?.officialUrl ?? "");
  const initialVenue = draftConcert?.venue ?? null;
  const [venueMode, setVenueMode] = useState(initialVenue === null ? "none" : "venueId" in initialVenue ? "existing" : "new");
  const [venueId, setVenueId] = useState(initialVenue !== null && "venueId" in initialVenue ? initialVenue.venueId : data.venues[0]?.id ?? "");
  const [venueName, setVenueName] = useState(initialVenue !== null && !("venueId" in initialVenue) ? initialVenue.name : "");
  const [nearestStation, setNearestStation] = useState(initialVenue !== null && !("venueId" in initialVenue) ? initialVenue.nearestStation ?? "" : "");
  const [venueMemo, setVenueMemo] = useState(initialVenue !== null && !("venueId" in initialVenue) ? initialVenue.memo ?? "" : "");
  const [artistEntries, setArtistEntries] = useState<ArtistEntry[]>(() => (draftConcert?.artists ?? []).map((artist, index) => ({
    key: `initial-${index}`,
    existing: "artistId" in artist,
    artistId: "artistId" in artist ? artist.artistId : data.artists[0]?.id ?? "",
    name: "artistId" in artist ? "" : artist.name,
  })));
  const action = useAction<"save" | "confirm" | "delete">();
  const draftAttempt = useRef<{ key: string; id: string } | null>(null);
  const savedDraftId = useRef(draft?.id ?? null);
  const concertAttempt = useRef<string | null>(null);
  const tourAttempt = useRef<string | null>(null);

  function payload(): ConcertDraftPayload {
    const text = (value: string) => value.trim() === "" ? null : value.trim();
    const venue: VenueInput | null = venueMode === "none" ? null : venueMode === "existing" ? { venueId } : {
      name: venueName.trim(), nearestStation: text(nearestStation), memo: text(venueMemo),
    };
    const artists: ArtistInput[] = artistEntries.map((entry) => entry.existing ? { artistId: entry.artistId } : { name: entry.name.trim() })
      .filter((artist) => !("name" in artist) || artist.name !== "");
    return {
      tour: null,
      concerts: [{
        title: text(title), date: date === "" ? null : date, doorsOpenAt: doorsOpenAt === "" ? null : doorsOpenAt,
        startsAt: startsAt === "" ? null : startsAt, officialUrl: text(officialUrl), venue, artists,
      }],
    };
  }

  async function save(value = payload()) {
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
    const value = payload();
    let draftId: string;
    try {
      draftId = (await save(value)).id;
    } catch (error) {
      const existingId = savedDraftId.current;
      if (existingId === null || !(error instanceof RegistrationError) || error.status !== 404) throw error;
      draftId = existingId;
    }
    concertAttempt.current ??= newRequestId();
    tourAttempt.current ??= newRequestId();
    const result = await api.confirmConcertDraft(groupId, draftId, { tourId: tourAttempt.current, concertIds: [concertAttempt.current] }, value);
    const concertId = result.concertIds[0];
    if (concertId !== undefined) await navigate(`/groups/${groupId}/concerts/${concertId}`);
  }

  return (
    <RegistrationScreen title={draft === null ? "公演の下書き" : "公演の下書きを直す"} group back>
      <form method="post" className="space-y-4" onSubmit={(event) => {
        event.preventDefault();
        void action.run(saveAndNavigate, "save", concertErrorText);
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
          <Button variant="outline" aria-busy={action.pending && action.pendingAction === "confirm"} disabled={action.pending} onClick={() => void action.run(confirm, "confirm", concertErrorText)}>
            {action.pending && action.pendingAction === "confirm" ? <ActionProgress>確定しています</ActionProgress> : "公演を確定する"}
          </Button>
          {draft !== null && <Button variant="outline" disabled={action.pending} onClick={() => void action.run(async () => {
            await api.deleteConcertDraft(groupId, draft.id);
            await navigate(`/groups/${groupId}/concerts`);
          }, "delete", concertErrorText)}>下書きを消す</Button>}
        </div>
      </form>
    </RegistrationScreen>
  );
}
