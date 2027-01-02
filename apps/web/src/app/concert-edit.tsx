import { useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Button } from "../components/ui/button";
import { duplicatedNameKeys, exactNameMatches, NameSuggestionInput, normalizePickedName } from "../components/ui/name-suggestion-input";
import { concertErrorText, useCatalogApi } from "./concert-screen-utils";
import { useSession } from "./session-provider";
import { removeConcertCatalogCache } from "./app-cache";
import { NavigationBlocker } from "./navigation-blocker";
import type { LeaveBlocker } from "./navigation-blocker";
import { RegistrationError } from "./registration";
import type { Artist, ArtistPatch, ConcertDetail, ConcertPatch, TourPatch, Venue, VenuePatch } from "./registration";
import { ActionProgress, detailClass, fieldClass, labelClass, newRequestId, LoadError, Notice, RegistrationScreen, registrationMessage, useAction } from "./registration-screen";

const artistColors = [
  "#C2185B", "#1565C0", "#2E7D32", "#6A1B9A", "#E65100", "#00838F",
  "#AD1457", "#283593", "#558B2F", "#4527A0", "#BF360C", "#00695C",
];

type EditData = { concert: ConcertDetail; venues: Venue[]; artists: Artist[] };
type ArtistEntry = { key: string; mode: "existing" | "new"; artistId: string; name: string; color: string };
type Api = NonNullable<ReturnType<typeof useCatalogApi>>;
type ConcertBaseline = {
  title: string | null; date: string; doorsOpenAt: string | null; startsAt: string | null;
  officialUrl: string | null; venueId: string; artistIds: string[];
};
type TourBaseline = { name: string; merchSalesInfo: string | null; officialUrl: string | null };
type VenueBaseline = { name: string; nearestStation: string | null; memo: string | null };
type ArtistBaseline = { name: string; color: string };
type DirtyReporter = (part: string, dirty: boolean) => void;

function initialConcertBaseline(concert: ConcertDetail): ConcertBaseline {
  return {
    title: concert.title, date: concert.date, doorsOpenAt: concert.doorsOpenAt, startsAt: concert.startsAt,
    officialUrl: concert.officialUrl, venueId: concert.venue.id, artistIds: concert.artists.map((artist) => artist.id),
  };
}

function advanceConcertBaseline(baseline: ConcertBaseline, patch: ConcertPatch): ConcertBaseline {
  return {
    title: patch.title !== undefined ? patch.title : baseline.title,
    date: patch.date ?? baseline.date,
    doorsOpenAt: patch.doorsOpenAt !== undefined ? patch.doorsOpenAt : baseline.doorsOpenAt,
    startsAt: patch.startsAt !== undefined ? patch.startsAt : baseline.startsAt,
    officialUrl: patch.officialUrl !== undefined ? patch.officialUrl : baseline.officialUrl,
    venueId: patch.venueId ?? baseline.venueId,
    artistIds: patch.artists === undefined ? baseline.artistIds : patch.artists.map((artist) => artist.artistId),
  };
}

function textOrNull(value: string) {
  const text = value.trim();
  return text === "" ? null : text;
}

function sameMembers(left: string[], right: string[]) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function sameArtistEntries(entries: ArtistEntry[], artistIds: string[]) {
  return entries.length === artistIds.length && entries.every((entry, index) => entry.mode === "existing" && entry.artistId === artistIds[index]);
}

function useDirtyReport(part: string, dirty: boolean, onDirtyChange: DirtyReporter) {
  useEffect(() => {
    onDirtyChange(part, dirty);
    return () => onDirtyChange(part, false);
  }, [part, dirty, onDirtyChange]);
}

function upsertById<T extends { id: string }>(items: T[], item: T) {
  return items.some((entry) => entry.id === item.id)
    ? items.map((entry) => entry.id === item.id ? item : entry)
    : [...items, item];
}

function blockerText(blockers: ConcertDetail["blockers"]) {
  const parts = [
    blockers.ticketApplications > 0 ? `申込が${blockers.ticketApplications}件` : null,
    blockers.setlistItems > 0 ? `セトリの曲目が${blockers.setlistItems}件` : null,
    blockers.attendances > 0 ? `参戦が${blockers.attendances}人` : null,
  ].filter((part) => part !== null);
  return `この公演は削除できません。${parts.join("、")}あります。`;
}

function hasCatalogBlockers(blockers: ConcertDetail["blockers"]) {
  return blockers.ticketApplications > 0 || blockers.setlistItems > 0 || blockers.attendances > 0;
}

function hasMerchBlockers(blockers: ConcertDetail["blockers"]) {
  return blockers.merchItems > 0 || blockers.merchLists > 0;
}

function merchBlockerText(blockers: ConcertDetail["blockers"]) {
  return `この公演は削除できません。公演限定グッズが${blockers.merchItems}件、品目や下書きのあるグッズリストが${blockers.merchLists}件残っています。`;
}

function editErrorText(error: unknown) {
  if (error instanceof RegistrationError && error.code === "not_found") return "公演が見つかりません。";
  return concertErrorText(error);
}

export function ConcertEdit() {
  const { groupId = "", concertId = "" } = useParams();
  const api = useCatalogApi();
  const [data, setData] = useState<EditData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    if (api === null) return;
    let active = true;
    setData(null);
    setLoadError(null);
    setMissing(false);
    void Promise.all([api.concert(groupId, concertId), api.venues(groupId), api.artists(groupId)])
      .then(([concert, venues, artists]) => {
        if (active) { setData({ concert, venues, artists }); setLoadError(null); }
      }).catch((error: unknown) => {
        if (!active) return;
        if (error instanceof RegistrationError && error.code === "not_found") setMissing(true);
        else setLoadError(editErrorText(error));
      });
    return () => { active = false; };
  }, [api, groupId, concertId]);

  if (missing) return <MissingConcert groupId={groupId} />;
  if (loadError !== null) return <RegistrationScreen title="公演の編集" group back><LoadError message={loadError} /></RegistrationScreen>;
  if (api === null || data === null) return <RegistrationScreen title="公演の編集" group back><p className={detailClass}>読み込んでいます。</p></RegistrationScreen>;
  return <ConcertEditForm key={data.concert.id} groupId={groupId} api={api} data={data} />;
}

function MissingConcert({ groupId }: { groupId: string }) {
  const navigate = useNavigate();
  useEffect(() => {
    const timer = window.setTimeout(() => void navigate(`/groups/${groupId}/concerts`, { replace: true }), 1200);
    return () => window.clearTimeout(timer);
  }, [navigate, groupId]);
  return (
    <RegistrationScreen title="公演の編集" group back>
      <Notice message="公演が見つかりません。すでに削除されている可能性があります。公演一覧へ戻ります。" />
      <Button asChild className="w-full"><Link to={`/groups/${groupId}/concerts`}>公演一覧へ戻る</Link></Button>
    </RegistrationScreen>
  );
}

function editArtistEntryName(entry: ArtistEntry, artists: Artist[], concertArtists: ConcertDetail["artists"]) {
  if (entry.mode === "new") return entry.name.trim();
  return artists.find((artist) => artist.id === entry.artistId)?.name
    ?? concertArtists.find((artist) => artist.id === entry.artistId)?.name
    ?? "";
}

function editArtistEntryKey(entry: ArtistEntry, artists: Artist[], concertArtists: ConcertDetail["artists"]) {
  return normalizePickedName(editArtistEntryName(entry, artists, concertArtists));
}

function addEditArtistEntry(entries: ArtistEntry[], artists: Artist[], concertArtists: ConcertDetail["artists"], name: string, selectedArtistId: string | null): ArtistEntry[] {
  const trimmed = name.trim();
  if (trimmed === "" || entries.length >= 20) return entries;
  const key = normalizePickedName(trimmed);
  if (entries.some((entry) => editArtistEntryKey(entry, artists, concertArtists) === key)) return entries;
  const selected = selectedArtistId === null ? undefined : artists.find((artist) => artist.id === selectedArtistId);
  const match = selected ?? exactNameMatches(artists, trimmed)[0];
  return [...entries, match === undefined
    ? { key: newRequestId(), mode: "new" as const, artistId: "", name: trimmed, color: artistColors[0] }
    : { key: newRequestId(), mode: "existing" as const, artistId: match.id, name: "", color: artistColors[0] }];
}

function artistEntriesWithPending(entries: ArtistEntry[], input: string, artists: Artist[], concertArtists: ConcertDetail["artists"]) {
  if (input.trim() === "") return entries;
  return addEditArtistEntry(entries, artists, concertArtists, input, null);
}

function ConcertEditForm({ groupId, api, data }: { groupId: string; api: Api; data: EditData }) {
  const navigate = useNavigate();
  const session = useSession();
  const queryClient = useQueryClient();
  const [concert, setConcert] = useState(data.concert);
  const [venues, setVenues] = useState(data.venues);
  const [artists, setArtists] = useState(data.artists);
  const [blockers, setBlockers] = useState(data.concert.blockers);
  const [title, setTitle] = useState(concert.title);
  const [date, setDate] = useState(concert.date);
  const [doorsOpenAt, setDoorsOpenAt] = useState(concert.doorsOpenAt ?? "");
  const [startsAt, setStartsAt] = useState(concert.startsAt ?? "");
  const [timeOrderError, setTimeOrderError] = useState(false);
  const [officialUrl, setOfficialUrl] = useState(concert.officialUrl ?? "");
  const [venueChoice, setVenueChoice] = useState<string | null>(concert.venue.id);
  const [venueName, setVenueName] = useState(concert.venue.name);
  const [venueDetailsOpen, setVenueDetailsOpen] = useState(false);
  const [venueCreatePending, setVenueCreatePending] = useState(false);
  const [venueRequiredError, setVenueRequiredError] = useState(false);
  const [newVenueStation, setNewVenueStation] = useState("");
  const [newVenueMemo, setNewVenueMemo] = useState("");
  const [artistInput, setArtistInput] = useState("");
  const [artistEntries, setArtistEntries] = useState<ArtistEntry[]>(() => concert.artists.map((artist) => ({
    key: artist.id, mode: "existing", artistId: artist.id, name: "", color: artistColors[0],
  })));
  const concertBaseline = useRef(initialConcertBaseline(data.concert));
  const venueCreateAttempt = useRef<{ key: string; id: string } | null>(null);
  const artistCreateAttempts = useRef(new Map<string, { key: string; id: string }>());
  const concertAction = useAction<"save">();
  const tourAction = useAction<"save">();
  const deleteAction = useAction<"delete">();
  const [confirmingConcertDelete, setConfirmingConcertDelete] = useState(false);
  const [heading, setHeading] = useState<HTMLHeadingElement | null>(null);
  const [dirtyParts, setDirtyParts] = useState<Set<string>>(() => new Set());
  const reportDirtyPart = useCallback((part: string, dirty: boolean) => {
    setDirtyParts((current) => {
      if (current.has(part) === dirty) return current;
      const next = new Set(current);
      if (dirty) next.add(part);
      else next.delete(part);
      return next;
    });
  }, []);

  function updateArtistEntry(key: string, patch: Partial<ArtistEntry>) {
    setArtistEntries((entries) => entries.map((entry) => entry.key === key ? { ...entry, ...patch } : entry));
  }

  function moveArtistEntry(key: string, direction: -1 | 1) {
    setArtistEntries((entries) => {
      const index = entries.findIndex((entry) => entry.key === key);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= entries.length) return entries;
      const moved = [...entries];
      const [entry] = moved.splice(index, 1);
      if (entry === undefined) return entries;
      moved.splice(target, 0, entry);
      return moved;
    });
  }

  function changeVenueInput(value: string) {
    setVenueName(value);
    setVenueRequiredError(false);
    if (value.trim() === "") {
      setVenueChoice(null);
      return;
    }
    const match = exactNameMatches(venues, value)[0];
    setVenueChoice(match?.id ?? null);
  }

  function clearVenueDetailsIfUnchanged(station: string, memo: string, detailsOpen: boolean) {
    setNewVenueStation((current) => current === station ? "" : current);
    setNewVenueMemo((current) => current === memo ? "" : current);
    setVenueDetailsOpen((current) => current === detailsOpen ? false : current);
  }

  async function resolveVenueId() {
    if (venueChoice !== null) return venueChoice;
    const input = {
      name: venueName.trim(), nearestStation: textOrNull(newVenueStation), memo: textOrNull(newVenueMemo),
    };
    const stationAtCreate = newVenueStation;
    const memoAtCreate = newVenueMemo;
    const detailsOpenAtCreate = venueDetailsOpen;
    const key = JSON.stringify(input);
    if (venueCreateAttempt.current?.key !== key) venueCreateAttempt.current = { key, id: newRequestId() };
    setVenueCreatePending(true);
    try {
      const created = await api.createVenue(groupId, { id: venueCreateAttempt.current.id, ...input });
      setVenues((items) => upsertById(items, created));
      setVenueChoice(created.id);
      clearVenueDetailsIfUnchanged(stationAtCreate, memoAtCreate, detailsOpenAtCreate);
      return created.id;
    } finally {
      setVenueCreatePending(false);
    }
  }

  async function resolveArtistIds(entriesForSave: ArtistEntry[]) {
    const ids: string[] = [];
    for (const entry of entriesForSave) {
      if (entry.mode === "existing") {
        ids.push(entry.artistId);
        continue;
      }
      const input = { name: entry.name.trim(), color: entry.color };
      const key = input.name;
      const attempts = artistCreateAttempts.current;
      if (attempts.get(entry.key)?.key !== key) attempts.set(entry.key, { key, id: newRequestId() });
      const created = await api.createArtist(groupId, { id: attempts.get(entry.key)?.id ?? newRequestId(), name: input.name });
      let saved = created;
      if (created.color !== entry.color) saved = await api.updateArtist(groupId, created.id, { color: entry.color });
      attempts.delete(entry.key);
      setArtists((items) => upsertById(items, saved));
      setArtistEntries((entries) => entries.map((item) => item.key === entry.key
        ? { ...item, mode: "existing", artistId: created.id }
        : item));
      ids.push(created.id);
    }
    return ids;
  }

  function isTimeOrderInvalidInput(error: unknown) {
    return error instanceof RegistrationError && error.code === "invalid_input" && error.errors.length > 0 &&
      error.errors.every((entry) => (entry.path === "doorsOpenAt" || entry.path === "startsAt") && entry.code === "invalid");
  }

  async function saveConcert() {
    const patch: ConcertPatch = {};
    const nextTitle = textOrNull(title);
    const nextOfficialUrl = textOrNull(officialUrl);
    const nextDoorsOpenAt = doorsOpenAt === "" ? null : doorsOpenAt;
    const nextStartsAt = startsAt === "" ? null : startsAt;
    const baseline = concertBaseline.current;
    const timePatched = nextDoorsOpenAt !== baseline.doorsOpenAt || nextStartsAt !== baseline.startsAt;
    if (timePatched && nextDoorsOpenAt !== null && nextStartsAt !== null && nextDoorsOpenAt > nextStartsAt) {
      setTimeOrderError(true);
      return;
    }
    if (venueName.trim() === "") {
      setVenueRequiredError(true);
      return;
    }
    const entriesForSave = artistEntriesWithPending(artistEntries, artistInput, artists, concert.artists);
    if (entriesForSave !== artistEntries) setArtistEntries(entriesForSave);
    if (artistInput.trim() !== "") setArtistInput("");
    const stationAtSave = newVenueStation;
    const memoAtSave = newVenueMemo;
    const detailsOpenAtSave = venueDetailsOpen;
    const venueId = await resolveVenueId();
    const artistIds = await resolveArtistIds(entriesForSave);
    if (nextTitle !== baseline.title) patch.title = nextTitle;
    if (date !== baseline.date) patch.date = date;
    if (nextDoorsOpenAt !== baseline.doorsOpenAt) patch.doorsOpenAt = nextDoorsOpenAt;
    if (nextStartsAt !== baseline.startsAt) patch.startsAt = nextStartsAt;
    if (nextOfficialUrl !== baseline.officialUrl) patch.officialUrl = nextOfficialUrl;
    if (venueId !== baseline.venueId) patch.venueId = venueId;
    if (!sameMembers(artistIds, baseline.artistIds)) {
      patch.artists = artistIds.map((artistId) => ({ artistId }));
    }
    if (Object.keys(patch).length === 0) {
      clearVenueDetailsIfUnchanged(stationAtSave, memoAtSave, detailsOpenAtSave);
      concertAction.setMessage("変更はありません。");
      return;
    }
    try {
      const updated = await api.updateConcert(groupId, concert.id, patch);
      if (session !== null) removeConcertCatalogCache(queryClient, session, groupId, concert.id);
      setTimeOrderError(false);
      concertBaseline.current = advanceConcertBaseline(baseline, patch);
      setConcert(updated);
      setBlockers(updated.blockers);
      clearVenueDetailsIfUnchanged(stationAtSave, memoAtSave, detailsOpenAtSave);
    } catch (error) {
      if (isTimeOrderInvalidInput(error)) {
        setTimeOrderError(true);
        return;
      }
      throw error;
    }
  }

  async function saveVenue(venue: Venue, patch: VenuePatch) {
    const updated = await api.updateVenue(groupId, venue.id, patch);
    if (session !== null) removeConcertCatalogCache(queryClient, session, groupId);
    setVenues((items) => upsertById(items, updated));
    if (concert.venue.id === venue.id) {
      setConcert((current) => ({
        ...current,
        venue: { id: updated.id, name: updated.name, nearestStation: updated.nearestStation, memo: updated.memo },
      }));
    }
    if (venueChoice === venue.id) setVenueName(updated.name);
  }

  async function removeVenue(venue: Venue) {
    await api.deleteVenue(groupId, venue.id);
    if (session !== null) removeConcertCatalogCache(queryClient, session, groupId);
    setVenues((items) => items.filter((item) => item.id !== venue.id));
    if (venueChoice === venue.id) {
      setVenueChoice(concert.venue.id);
      setVenueName(concert.venue.name);
    }
  }

  async function saveArtist(artist: Artist, patch: ArtistPatch) {
    const updated = await api.updateArtist(groupId, artist.id, patch);
    if (session !== null) removeConcertCatalogCache(queryClient, session, groupId);
    setArtists((items) => upsertById(items, updated));
    setConcert((current) => ({
      ...current,
      artists: current.artists.map((entry) => entry.id === artist.id
        ? { ...entry, name: updated.name, color: updated.color }
        : entry),
    }));
  }

  async function removeArtist(artist: Artist) {
    await api.deleteArtist(groupId, artist.id);
    if (session !== null) removeConcertCatalogCache(queryClient, session, groupId);
    setArtists((items) => items.filter((item) => item.id !== artist.id));
    setArtistEntries((entries) => entries.filter((entry) => entry.mode !== "existing" || entry.artistId !== artist.id));
  }

  async function deleteConcert() {
    try {
      await api.deleteConcert(groupId, concert.id);
      if (session !== null) removeConcertCatalogCache(queryClient, session, groupId, concert.id);
      await navigate(`/groups/${groupId}/concerts`);
    } catch (error) {
      if (error instanceof RegistrationError && error.code === "not_found") {
        if (session !== null) removeConcertCatalogCache(queryClient, session, groupId, concert.id);
        await navigate(`/groups/${groupId}/concerts`);
        return;
      }
      if (error instanceof RegistrationError && error.code === "in_use" && error.blockers !== null) {
        setBlockers(error.blockers);
        setConfirmingConcertDelete(false);
        return;
      }
      throw error;
    }
  }

  const baselineForDirty = concertBaseline.current;
  const entriesForDirty = artistEntriesWithPending(artistEntries, artistInput, artists, concert.artists);
  const concertDirty = textOrNull(title) !== baselineForDirty.title
    || date !== baselineForDirty.date
    || (doorsOpenAt === "" ? null : doorsOpenAt) !== baselineForDirty.doorsOpenAt
    || (startsAt === "" ? null : startsAt) !== baselineForDirty.startsAt
    || textOrNull(officialUrl) !== baselineForDirty.officialUrl
    || venueChoice !== baselineForDirty.venueId
    || newVenueStation.trim() !== ""
    || newVenueMemo.trim() !== ""
    || artistInput.trim() !== ""
    || !sameArtistEntries(entriesForDirty, baselineForDirty.artistIds);
  const dirty = concertDirty || dirtyParts.size > 0;

  useEffect(() => {
    if (!dirty || deleteAction.pending) return;
    const confirmUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", confirmUnload);
    return () => window.removeEventListener("beforeunload", confirmUnload);
  }, [dirty, deleteAction.pending]);

  const duplicatedVenueKeys = duplicatedNameKeys(venues);
  const venueCandidates = venues.map((venue) => ({
    id: venue.id,
    name: venue.name,
    detail: duplicatedVenueKeys.has(normalizePickedName(venue.name)) ? venue.nearestStation ?? "最寄り駅は未入力" : null,
  }));
  const entryKeys = new Set(artistEntries.map((entry) => editArtistEntryKey(entry, artists, concert.artists)).filter((key) => key !== ""));
  const artistCandidates = artists.filter((artist) => !entryKeys.has(normalizePickedName(artist.name)))
    .map((artist) => ({ id: artist.id, name: artist.name, detail: null }));
  const artistInputKey = normalizePickedName(artistInput.trim());
  const duplicateArtistInput = artistInputKey !== "" && entryKeys.has(artistInputKey);

  return (
    <NavigationBlocker when={dirty && !deleteAction.pending}>{(blocker) => (
    <RegistrationScreen title="公演の編集" headingRef={setHeading} group back>
      <form method="post" className="space-y-4" onSubmit={(event) => {
        event.preventDefault();
        void concertAction.run(saveConcert, "save", editErrorText);
      }}>
        <section aria-label="公演" className="space-y-4">
          <label className={labelClass}>公演名<input className={fieldClass} value={title} maxLength={200} onChange={(event) => setTitle(event.currentTarget.value)} /></label>
          <label className={labelClass}>公演日<input className={fieldClass} type="date" value={date} required onChange={(event) => setDate(event.currentTarget.value)} /></label>
          <div className="grid grid-cols-2 gap-3">
            <label className={labelClass}>開場<input className={fieldClass} type="time" value={doorsOpenAt} aria-invalid={timeOrderError || undefined} aria-describedby={timeOrderError ? "concert-time-order-error" : undefined} onChange={(event) => { setTimeOrderError(false); setDoorsOpenAt(event.currentTarget.value); }} /></label>
            <label className={labelClass}>開演<input className={fieldClass} type="time" value={startsAt} aria-invalid={timeOrderError || undefined} aria-describedby={timeOrderError ? "concert-time-order-error" : undefined} onChange={(event) => { setTimeOrderError(false); setStartsAt(event.currentTarget.value); }} /></label>
          </div>
          {timeOrderError && <p id="concert-time-order-error" className="text-[13px] text-destructive">開場は開演より前か同じ時刻にしてください。</p>}
          <label className={labelClass}>公式サイトのURL<input className={fieldClass} type="url" value={officialUrl} maxLength={2048} onChange={(event) => setOfficialUrl(event.currentTarget.value)} /></label>
          {venueRequiredError && <p id="concert-venue-required-error" className="text-[13px] text-destructive">会場を入れてください。</p>}
          <NameSuggestionInput
            id="edit-concert-venue"
            label="会場"
            labelClassName={labelClass}
            inputClassName={fieldClass}
            value={venueName}
            placeholder="会場名を入力"
            maxLength={200}
            invalid={venueRequiredError}
            describedBy={venueRequiredError ? "concert-venue-required-error" : undefined}
            suggestions={venueCandidates}
            showCreate={venueChoice === null && venueName.trim() !== ""}
            onValueChange={changeVenueInput}
            onSelect={(item) => {
              setVenueName(item.name);
              setVenueChoice(item.id);
              setVenueRequiredError(false);
            }}
            onCommitText={changeVenueInput}
          />
          {venueChoice === null && venueName.trim() !== "" && <>
            <p className={detailClass}>新しい会場</p>
            {!venueDetailsOpen && newVenueStation === "" && newVenueMemo === "" && <button type="button" className="min-h-11 font-bold text-accent-ink disabled:pointer-events-none disabled:opacity-50" disabled={venueCreatePending} onClick={() => setVenueDetailsOpen(true)}>＋ 最寄り駅とメモを足す</button>}
            {(venueDetailsOpen || newVenueStation !== "" || newVenueMemo !== "") && <div className="space-y-3 border-t border-border/20 pt-3">
              <label className={labelClass}>最寄り駅<input className={fieldClass} value={newVenueStation} maxLength={200} disabled={venueCreatePending} onChange={(event) => setNewVenueStation(event.currentTarget.value)} /></label>
              <label className={labelClass}>会場メモ<input className={fieldClass} value={newVenueMemo} maxLength={1000} disabled={venueCreatePending} onChange={(event) => setNewVenueMemo(event.currentTarget.value)} /></label>
            </div>}
          </>}
          <section className="space-y-3" aria-labelledby="edit-concert-artists">
            <h2 id="edit-concert-artists" className="text-[13px] font-bold">出演順のアーティスト</h2>
            {artistEntries.length === 0 && <p className={detailClass}>アーティストは、まだ選んでいません。</p>}
            {artistEntries.map((entry, index) => {
              const name = editArtistEntryName(entry, artists, concert.artists);
              return <section key={entry.key} data-added-key={entry.key} aria-label={`${index + 1}番目のアーティスト`} className="space-y-2 border-t border-border/20 pt-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[13px] font-bold">{index + 1}番目</p>
                  <div className="flex gap-1">
                    {artistEntries.length > 1 && <>
                    <button type="button" aria-label={`${index + 1}番目を上へ`} className="min-h-11 min-w-11 rounded-full px-2 text-base text-muted-foreground disabled:opacity-40" disabled={index === 0} onClick={() => moveArtistEntry(entry.key, -1)}>↑</button>
                    <button type="button" aria-label={`${index + 1}番目を下へ`} className="min-h-11 min-w-11 rounded-full px-2 text-base text-muted-foreground disabled:opacity-40" disabled={index === artistEntries.length - 1} onClick={() => moveArtistEntry(entry.key, 1)}>↓</button>
                    </>}
                    <button type="button" className="min-h-11 rounded-full px-3 text-[13px] text-muted-foreground" onClick={() => setArtistEntries((entries) => entries.filter((item) => item.key !== entry.key))}>外す</button>
                  </div>
                </div>
                <p className="font-bold wrap-anywhere">{name}</p>
                {entry.mode === "new" && <ColorPicker legend="新しいアーティストの色" name={`new-artist-color-${entry.key}`} value={entry.color} onChange={(color) => updateArtistEntry(entry.key, { color })} />}
              </section>;
            })}
            <NameSuggestionInput
              id="edit-artist-input"
              label="アーティスト名"
              hideLabel
              inputClassName={fieldClass}
              value={artistInput}
              placeholder="名前を入力して追加"
              maxLength={200}
              disabled={artistEntries.length >= 20}
              suggestions={artistCandidates}
              showCreate={artistInput.trim() !== "" && exactNameMatches(artists, artistInput).length === 0 && !duplicateArtistInput}
              onValueChange={setArtistInput}
              onSelect={(item) => {
                setArtistEntries((entries) => addEditArtistEntry(entries, artists, concert.artists, item.name, item.id));
                setArtistInput("");
              }}
              onCommitText={(name) => {
                setArtistEntries((entries) => addEditArtistEntry(entries, artists, concert.artists, name, null));
                setArtistInput("");
              }}
              commitOnBlur
              commitOnEnter
            />
            {artistEntries.length >= 20 && <p className={detailClass}>アーティストは20人までです。</p>}
          </section>
          <Notice message={concertAction.message} />
          <Button type="submit" className="w-full" aria-busy={concertAction.pending} disabled={concertAction.pending}>
            {concertAction.pending ? <ActionProgress>保存しています</ActionProgress> : "保存"}
          </Button>
        </section>
      </form>

      <TourEditor concert={concert} api={api} groupId={groupId} action={tourAction} onDirtyChange={reportDirtyPart} onSaved={(tour) => {
        if (session !== null) removeConcertCatalogCache(queryClient, session, groupId, concert.id);
        setConcert((current) => ({ ...current, tour }));
      }} />

      <FoldedSection id="edit-venues" title="会場の一覧を編集">
        {venues.length === 0 ? <p className={detailClass}>会場は、まだありません。</p> : <ul className="space-y-3">
          {venues.map((venue) => <VenueCard key={venue.id} venue={venue} onSave={(patch) => saveVenue(venue, patch)} onDelete={() => removeVenue(venue)} onDirtyChange={reportDirtyPart} />)}
        </ul>}
      </FoldedSection>

      <FoldedSection id="edit-artists" title="アーティストの一覧を編集">
        {artists.length === 0 ? <p className={detailClass}>アーティストは、まだ登録されていません。</p> : <ul className="space-y-3">
          {artists.map((artist) => <ArtistCard key={artist.id} artist={artist} onSave={(patch) => saveArtist(artist, patch)} onDelete={() => removeArtist(artist)} onDirtyChange={reportDirtyPart} />)}
        </ul>}
      </FoldedSection>

      <section className="space-y-3 border-t border-border pt-5 text-center" aria-labelledby="delete-concert">
        <h2 id="delete-concert" className="sr-only">この公演を削除</h2>
        {hasCatalogBlockers(blockers) || hasMerchBlockers(blockers) ? (
          <div className="space-y-1 rounded-xl bg-secondary p-3 text-[13px]">
            {hasCatalogBlockers(blockers) && <p>{blockerText(blockers)}</p>}
            {hasMerchBlockers(blockers) && <p>{merchBlockerText(blockers)}</p>}
          </div>
        ) : confirmingConcertDelete ? (
          <div className="space-y-3 rounded-xl bg-secondary p-3">
            <p className="text-[13px]">消えるのは公演1件、アーティストの並び、「変更あり」の印だけです。ツアー、会場、アーティストは残ります。元に戻せません。</p>
            <div className="grid grid-cols-2 gap-3">
              <Button variant="outline" disabled={deleteAction.pending} onClick={() => setConfirmingConcertDelete(false)}>やめる</Button>
              <Button className="bg-destructive text-background hover:brightness-105" aria-busy={deleteAction.pending} disabled={deleteAction.pending} onClick={() => void deleteAction.run(deleteConcert, "delete", editErrorText)}>
                {deleteAction.pending ? <ActionProgress>削除しています</ActionProgress> : "削除する"}
              </Button>
            </div>
          </div>
        ) : (
          <Button variant="danger" className="mx-auto" onClick={() => setConfirmingConcertDelete(true)}>公演を削除</Button>
        )}
        <Notice message={deleteAction.message} />
      </section>
      <ConcertEditLeaveDialog blocker={blocker} fallbackFocus={heading} />
    </RegistrationScreen>
    )}</NavigationBlocker>
  );
}

function ConcertEditLeaveDialog({ blocker, fallbackFocus }: { blocker: LeaveBlocker; fallbackFocus: HTMLHeadingElement | null }) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const stayButtonRef = useRef<HTMLButtonElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    if (blocker.state === "blocked") {
      if (!dialog.open) {
        const active = document.activeElement;
        restoreFocusRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
        if (typeof dialog.showModal === "function") dialog.showModal();
        else dialog.setAttribute("open", "");
      }
      stayButtonRef.current?.focus();
      return;
    }
    if (!dialog.open) return;
    if (typeof dialog.close === "function") dialog.close();
    else dialog.removeAttribute("open");
    const restoreFocus = restoreFocusRef.current;
    restoreFocusRef.current = null;
    if (restoreFocus !== null && restoreFocus.isConnected) restoreFocus.focus();
    else fallbackFocus?.focus();
  }, [blocker.state, fallbackFocus]);

  return (
    <dialog
      ref={dialogRef}
      role="alertdialog"
      aria-labelledby="concert-edit-leave"
      aria-describedby="concert-edit-leave-description"
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-sm overflow-y-auto rounded-lg border-0 bg-card p-4 text-foreground shadow-[0_8px_24px_rgb(0_0_0/0.5)] backdrop:bg-black/60"
      onCancel={(event) => {
        event.preventDefault();
        blocker.reset();
      }}
    >
      <div className="space-y-3">
        <h2 id="concert-edit-leave" className="font-bold">保存していない変更は消えます</h2>
        <p id="concert-edit-leave-description" className="text-[13px]">この画面を離れると、保存していない変更は残りません。離れますか。</p>
        <div className="grid grid-cols-2 gap-3">
          <Button ref={stayButtonRef} onClick={() => blocker.reset()}>この画面に残る</Button>
          <Button variant="outline" onClick={() => blocker.proceed()}>離れる</Button>
        </div>
      </div>
    </dialog>
  );
}

/** 公演の保存と混ざらないように、登録の編集は閉じておく。 */
function FoldedSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <details className="rounded-2xl bg-card p-4">
      <summary data-press-kind="row" className="flex min-h-11 cursor-pointer items-center rounded-lg focus-visible:outline-2 focus-visible:outline-ring">
        <h2 id={id} className="text-xl font-bold">{title}</h2>
      </summary>
      <div className="space-y-3 pt-3">
        {children}
      </div>
    </details>
  );
}

function TourEditor({ concert, api, groupId, action, onDirtyChange, onSaved }: {
  concert: ConcertDetail; api: Api; groupId: string;
  action: ReturnType<typeof useAction<"save">>;
  onDirtyChange: DirtyReporter;
  onSaved: (tour: NonNullable<ConcertDetail["tour"]>) => void;
}) {
  const tour = concert.tour;
  const [name, setName] = useState(tour?.name ?? "");
  const [merchSalesInfo, setMerchSalesInfo] = useState(tour?.merchSalesInfo ?? "");
  const [officialUrl, setOfficialUrl] = useState(tour?.officialUrl ?? "");
  const tourBaseline = useRef<TourBaseline | null>(tour === null ? null : {
    name: tour.name, merchSalesInfo: tour.merchSalesInfo, officialUrl: tour.officialUrl,
  });
  const baselineForDirty = tourBaseline.current;
  const dirty = tour !== null && baselineForDirty !== null && (
    name.trim() !== baselineForDirty.name
    || textOrNull(merchSalesInfo) !== baselineForDirty.merchSalesInfo
    || textOrNull(officialUrl) !== baselineForDirty.officialUrl
  );
  useDirtyReport("tour", dirty, onDirtyChange);
  if (tour === null) {
    return <section className="rounded-2xl bg-card p-4"><h2 className="text-xl font-bold">ツアー</h2><p className={`${detailClass} mt-2`}>この公演にツアーはありません。ツアーは削除できません。</p></section>;
  }

  async function save() {
    const baseline = tourBaseline.current;
    if (tour === null || baseline === null) return;
    const patch: TourPatch = {};
    const nextName = name.trim();
    const nextMerchSalesInfo = textOrNull(merchSalesInfo);
    const nextOfficialUrl = textOrNull(officialUrl);
    if (nextName !== baseline.name) patch.name = nextName;
    if (nextMerchSalesInfo !== baseline.merchSalesInfo) patch.merchSalesInfo = nextMerchSalesInfo;
    if (nextOfficialUrl !== baseline.officialUrl) patch.officialUrl = nextOfficialUrl;
    if (Object.keys(patch).length === 0) {
      action.setMessage("変更はありません。");
      return;
    }
    const updated = await api.updateTour(groupId, tour.id, patch);
    tourBaseline.current = { ...baseline, ...patch };
    onSaved(updated);
  }

  return (
    <section className="space-y-3 rounded-2xl bg-card p-4" aria-labelledby="edit-tour">
      <h2 id="edit-tour" className="text-xl font-bold">ツアー</h2>
      <form method="post" className="space-y-3" onSubmit={(event) => {
        event.preventDefault();
        void action.run(save, "save", registrationMessage);
      }}>
        <label className={labelClass}>ツアー名<input className={fieldClass} value={name} maxLength={200} required onChange={(event) => setName(event.currentTarget.value)} /></label>
        <label className={labelClass}>グッズ販売時間<input className={fieldClass} value={merchSalesInfo} maxLength={1000} onChange={(event) => setMerchSalesInfo(event.currentTarget.value)} /></label>
        <label className={labelClass}>ツアーの公式サイトのURL<input className={fieldClass} type="url" value={officialUrl} maxLength={2048} onChange={(event) => setOfficialUrl(event.currentTarget.value)} /></label>
        <Notice message={action.message} />
        <Button type="submit" variant="outline" className="w-full" aria-busy={action.pending} disabled={action.pending}>
          {action.pending ? <ActionProgress>保存しています</ActionProgress> : "ツアーを保存"}
        </Button>
      </form>
    </section>
  );
}

function VenueCard({ venue, onSave, onDelete, onDirtyChange }: {
  venue: Venue; onSave: (patch: VenuePatch) => Promise<void>; onDelete: () => Promise<void>; onDirtyChange: DirtyReporter;
}) {
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [name, setName] = useState(venue.name);
  const [nearestStation, setNearestStation] = useState(venue.nearestStation ?? "");
  const [memo, setMemo] = useState(venue.memo ?? "");
  const venueBaseline = useRef<VenueBaseline>({
    name: venue.name, nearestStation: venue.nearestStation, memo: venue.memo,
  });
  const action = useAction<"save" | "delete">();
  const baselineForDirty = venueBaseline.current;
  const dirty = name.trim() !== baselineForDirty.name
    || textOrNull(nearestStation) !== baselineForDirty.nearestStation
    || textOrNull(memo) !== baselineForDirty.memo;
  useDirtyReport(`venue:${venue.id}`, dirty, onDirtyChange);

  async function save() {
    const baseline = venueBaseline.current;
    const patch: VenuePatch = {};
    const nextName = name.trim();
    const nextStation = textOrNull(nearestStation);
    const nextMemo = textOrNull(memo);
    if (nextName !== baseline.name) patch.name = nextName;
    if (nextStation !== baseline.nearestStation) patch.nearestStation = nextStation;
    if (nextMemo !== baseline.memo) patch.memo = nextMemo;
    if (Object.keys(patch).length === 0) {
      action.setMessage("変更はありません。");
      return;
    }
    await onSave(patch);
    venueBaseline.current = { ...baseline, ...patch };
    setEditing(false);
  }

  return <li className="border-t border-border/20 pt-3 first:border-t-0 first:pt-0">
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="font-bold wrap-anywhere">{venue.name}</p>
        <p className={detailClass}>{venue.nearestStation ?? "最寄り駅は未入力"}</p>
      </div>
      <div className="flex shrink-0 gap-2">
        <button type="button" aria-label={`${venue.name}を編集`} className="min-h-11 rounded-full px-3 text-[13px]" onClick={() => setEditing((value) => !value)}>編集</button>
        {!venue.inUse && <button type="button" aria-label={`${venue.name}を削除`} className="min-h-11 rounded-full px-3 text-[13px] text-destructive" onClick={() => setConfirming(true)}>削除</button>}
      </div>
    </div>
    {editing && <form method="post" className="mt-3 space-y-3 border-t border-border/20 pt-3" onSubmit={(event) => {
      event.preventDefault();
      void action.run(save, "save", registrationMessage);
    }}>
      <label className={labelClass}>会場名<input className={fieldClass} value={name} maxLength={200} required onChange={(event) => setName(event.currentTarget.value)} /></label>
      <label className={labelClass}>最寄り駅<input className={fieldClass} value={nearestStation} maxLength={200} onChange={(event) => setNearestStation(event.currentTarget.value)} /></label>
      <label className={labelClass}>会場メモ<input className={fieldClass} value={memo} maxLength={1000} onChange={(event) => setMemo(event.currentTarget.value)} /></label>
      <Button type="submit" variant="outline" className="w-full" aria-busy={action.pending && action.pendingAction === "save"} disabled={action.pending}>会場を保存</Button>
    </form>}
    {confirming && !venue.inUse && <div className="mt-3 space-y-3 border-t border-border/20 pt-3">
      <p className="text-[13px]">この会場だけが消えます。公演は消えません。元に戻せません。</p>
      <div className="grid grid-cols-2 gap-3">
        <Button variant="outline" disabled={action.pending} onClick={() => setConfirming(false)}>やめる</Button>
        <Button className="bg-destructive text-background hover:brightness-105" aria-busy={action.pending && action.pendingAction === "delete"} disabled={action.pending} onClick={() => void action.run(onDelete, "delete", registrationMessage)}>会場を削除</Button>
      </div>
    </div>}
    <Notice message={action.message} />
  </li>;
}

function ArtistCard({ artist, onSave, onDelete, onDirtyChange }: {
  artist: Artist; onSave: (patch: ArtistPatch) => Promise<void>; onDelete: () => Promise<void>; onDirtyChange: DirtyReporter;
}) {
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [name, setName] = useState(artist.name);
  const [color, setColor] = useState(artist.color);
  const artistBaseline = useRef<ArtistBaseline>({ name: artist.name, color: artist.color });
  const action = useAction<"save" | "delete">();
  const baselineForDirty = artistBaseline.current;
  const dirty = name.trim() !== baselineForDirty.name || color !== baselineForDirty.color;
  useDirtyReport(`artist:${artist.id}`, dirty, onDirtyChange);

  async function save() {
    const baseline = artistBaseline.current;
    const patch: ArtistPatch = {};
    const nextName = name.trim();
    if (nextName !== baseline.name) patch.name = nextName;
    if (color !== baseline.color) patch.color = color;
    if (Object.keys(patch).length === 0) {
      action.setMessage("変更はありません。");
      return;
    }
    await onSave(patch);
    artistBaseline.current = { ...baseline, ...patch };
    setEditing(false);
  }

  return <li className="border-t border-border/20 pt-3 first:border-t-0 first:pt-0">
    <div className="flex items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-2">
        <span aria-hidden="true" className="size-4 shrink-0 rounded-full" style={{ backgroundColor: artist.color }} />
        <p className="font-bold wrap-anywhere">{artist.name}</p>
      </div>
      <div className="flex shrink-0 gap-2">
        <button type="button" aria-label={`${artist.name}を編集`} className="min-h-11 rounded-full px-3 text-[13px]" onClick={() => setEditing((value) => !value)}>編集</button>
        {!artist.inUse && <button type="button" aria-label={`${artist.name}を削除`} className="min-h-11 rounded-full px-3 text-[13px] text-destructive" onClick={() => setConfirming(true)}>削除</button>}
      </div>
    </div>
    {editing && <form method="post" className="mt-3 space-y-3 border-t border-border/20 pt-3" onSubmit={(event) => {
      event.preventDefault();
      void action.run(save, "save", registrationMessage);
    }}>
      <label className={labelClass}>アーティスト名<input className={fieldClass} value={name} maxLength={200} required onChange={(event) => setName(event.currentTarget.value)} /></label>
      <ColorPicker legend="アーティストの色" name={`artist-color-${artist.id}`} value={color} onChange={setColor} />
      <Button type="submit" variant="outline" className="w-full" aria-busy={action.pending && action.pendingAction === "save"} disabled={action.pending}>アーティストを保存</Button>
    </form>}
    {confirming && !artist.inUse && <div className="mt-3 space-y-3 border-t border-border/20 pt-3">
      <p className="text-[13px]">このアーティストだけが消えます。公演は消えません。元に戻せません。</p>
      <div className="grid grid-cols-2 gap-3">
        <Button variant="outline" disabled={action.pending} onClick={() => setConfirming(false)}>やめる</Button>
        <Button className="bg-destructive text-background hover:brightness-105" aria-busy={action.pending && action.pendingAction === "delete"} disabled={action.pending} onClick={() => void action.run(onDelete, "delete", registrationMessage)}>アーティストを削除</Button>
      </div>
    </div>}
    <Notice message={action.message} />
  </li>;
}

function ColorPicker({ legend, name, value, onChange }: {
  legend: string; name: string; value: string; onChange: (color: string) => void;
}) {
  return <fieldset>
    <legend className="text-[13px] font-bold">{legend}</legend>
    <div className="mt-2 flex flex-wrap gap-2">
      {artistColors.map((color) => <label key={color} data-press-kind="icon" className="grid min-h-11 min-w-11 cursor-pointer place-items-center rounded-full focus-within:outline-2 focus-within:outline-ring">
        <input type="radio" className="sr-only" name={name} value={color} checked={value === color} onChange={() => onChange(color)} />
        <span aria-hidden="true" className={`size-8 rounded-full border-2 ${value === color ? "border-foreground" : "border-transparent"}`} style={{ backgroundColor: color }} />
        <span className="sr-only">{color}</span>
      </label>)}
    </div>
  </fieldset>;
}
