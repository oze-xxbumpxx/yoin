import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState, useEffect } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Button } from "../components/ui/button";
import { addAndFocus } from "../components/ui/focus-added";
import { InlineConfirm } from "../components/ui/inline-confirm";
import { duplicatedNameKeys, exactNameMatches, NameSuggestionInput, normalizePickedName } from "../components/ui/name-suggestion-input";
import { SegmentedControl } from "../components/ui/segmented-control";
import { removeConcertCatalogCache, removeConcertListCache } from "./app-cache";
import { RegistrationError } from "./registration";
import type {
  Artist, ArtistInput, ConcertDraft, ConcertDraftConcert, ConcertDraftPayload, Tour, TourInput, Venue, VenueInput,
} from "./registration";
import { concertErrorText, concertRowFieldLabel, concertRowFieldPath, useCatalogApi } from "./concert-screen-utils";
import { NavigationBlocker } from "./navigation-blocker";
import type { LeaveBlocker } from "./navigation-blocker";
import type { ConcertRowField } from "./concert-screen-utils";
import { ActionProgress, detailClass, fieldClass, labelClass, newRequestId, LoadError, Notice, RegistrationScreen, useAction } from "./registration-screen";
import { useSession } from "./session-provider";

type DraftData = { venues: Venue[]; artists: Artist[]; tours: Tour[]; toursAvailable: boolean; draft: ConcertDraft | null };
type ArtistEntry = { key: string; existing: boolean; artistId: string; name: string };
type VenueMode = "none" | "existing" | "new";
type TourMode = "none" | "existing" | "new";
type ConcertRow = {
  key: string; concertId: string;
  title: string; date: string; doorsOpenAt: string; startsAt: string; officialUrl: string;
  venueMode: VenueMode; venueId: string; venueName: string; nearestStation: string; venueMemo: string; venueDetailsOpen: boolean;
  artistEntries: ArtistEntry[]; artistInput: string;
};
type RowErrorMark = { indexed: boolean };
type RowErrors = Record<string, Partial<Record<ConcertRowField, RowErrorMark>>>;
type PreparedPayload = { value: ConcertDraftPayload; rowKeys: string[]; concertIds: string[] };

const concertLimit = 50;
const concertRowFieldOrder: ConcertRowField[] = ["title", "date", "doorsOpenAt", "startsAt", "officialUrl", "venue", "artists"];

function payloadFingerprint(value: ConcertDraftPayload) {
  return JSON.stringify(value);
}

export function ConcertDraftScreen() {
  const { groupId = "", draftId = "new" } = useParams();
  const api = useCatalogApi();
  const navigate = useNavigate();
  const [data, setData] = useState<DraftData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const isNew = draftId === "new";
  const concertListPath = `/groups/${encodeURIComponent(groupId)}/concerts`;
  useEffect(() => {
    if (api === null) return;
    let active = true;
    let toursAvailable = true;
    const tours = api.tours(groupId).catch((error: unknown) => {
      if (error instanceof RegistrationError && error.status === 404) {
        toursAvailable = false;
        return [];
      }
      throw error;
    });
    void Promise.all([api.venues(groupId), api.artists(groupId), tours, isNew ? Promise.resolve([]) : api.concertDrafts(groupId)])
      .then(([venues, artists, tourList, drafts]) => {
        if (!active) return;
        const draft = isNew ? null : drafts.find((entry) => entry.id === draftId) ?? null;
        if (!isNew && draft === null) setLoadError("下書きが見つかりません。");
        else { setData({ venues, artists, tours: tourList, toursAvailable, draft }); setLoadError(null); }
      }).catch((error: unknown) => { if (active) setLoadError(concertErrorText(error)); });
    return () => { active = false; };
  }, [api, groupId, draftId, isNew]);
  if (loadError !== null) return <RegistrationScreen title="公演を追加" group back="history" backFallback={concertListPath}><LoadError message={loadError} /></RegistrationScreen>;
  if (api === null || data === null) return <RegistrationScreen title="公演を追加" group back="history" backFallback={concertListPath}><p className={detailClass}>読み込んでいます。</p></RegistrationScreen>;
  return <ConcertDraftForm key={data.draft?.id ?? "new"} groupId={groupId} data={data} api={api} navigate={navigate} />;
}

function validDateInput(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/u.test(value);
}

function venueNameFor(row: ConcertRow, data: DraftData) {
  if (row.venueMode === "existing") return data.venues.find((venue) => venue.id === row.venueId)?.name ?? "会場未定";
  if (row.venueMode === "new") return row.venueName.trim() === "" ? "会場未定" : row.venueName.trim();
  return "会場未定";
}

function artistNamesFor(row: ConcertRow, data: DraftData) {
  return artistEntriesWithPending(row, data).map((entry) => {
    if (!entry.existing) return entry.name.trim();
    return data.artists.find((artist) => artist.id === entry.artistId)?.name ?? "";
  }).filter((name) => name !== "");
}

function concertTitleFor(row: ConcertRow, tourName: string | null) {
  return row.title.trim() === "" ? tourName ?? "公演名未定" : row.title.trim();
}

const japaneseWeekdays = ["日", "月", "火", "水", "木", "金", "土"] as const;

function reviewDateFor(row: ConcertRow) {
  if (!validDateInput(row.date)) return "日付未定";
  const year = Number(row.date.slice(0, 4));
  const month = Number(row.date.slice(5, 7));
  const day = Number(row.date.slice(8, 10));
  const weekday = japaneseWeekdays[new Date(Date.UTC(year, month - 1, day)).getUTCDay()] ?? "";
  return `${year}年${month}月${day}日（${weekday}）`;
}

function missingField(row: ConcertRow, field: ConcertRowField) {
  if (field === "title") return row.title.trim() === "";
  if (field === "date") return row.date === "";
  if (field === "venue") return row.venueMode === "none";
  return false;
}

function reviewTimeFor(row: ConcertRow) {
  const parts = [row.doorsOpenAt === "" ? null : `${row.doorsOpenAt}開場`, row.startsAt === "" ? null : `${row.startsAt}開演`]
    .filter((part) => part !== null);
  return parts.length === 0 ? "時刻 未入力" : parts.join("・");
}

function ConcertDraftForm({ groupId, data, api, navigate }: {
  groupId: string; data: DraftData; api: NonNullable<ReturnType<typeof useCatalogApi>>; navigate: ReturnType<typeof useNavigate>;
}) {
  const session = useSession();
  const queryClient = useQueryClient();
  const draft = data.draft;
  const draftTour = draft?.tour ?? null;
  const [tourMode, setTourMode] = useState<TourMode>(draftTour === null ? "none" : "tourId" in draftTour ? "existing" : "new");
  const [tourId, setTourId] = useState(draftTour !== null && "tourId" in draftTour ? draftTour.tourId : data.tours[0]?.id ?? "");
  const [tourName, setTourName] = useState(draftTour !== null && !("tourId" in draftTour) ? draftTour.name : "");
  const [merchSalesInfo, setMerchSalesInfo] = useState(draftTour !== null && !("tourId" in draftTour) ? draftTour.merchSalesInfo ?? "" : "");
  const [tourOfficialUrl, setTourOfficialUrl] = useState(draftTour !== null && !("tourId" in draftTour) ? draftTour.officialUrl ?? "" : "");
  const [rows, setRows] = useState<ConcertRow[]>(() => initialRows(draft, data));
  const [rowErrors, setRowErrors] = useState<RowErrors>({});
  const [confirmUncertain, setConfirmUncertain] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [removedRow, setRemovedRow] = useState(false);
  const [deletableDraftId, setDeletableDraftId] = useState(draft?.id ?? null);
  const action = useAction<"save" | "confirm" | "delete">();
  const inputLocked = action.pending || confirmUncertain;
  const draftAttempt = useRef<string | null>(null);
  const savedDraftId = useRef(draft?.id ?? null);
  const tourAttempt = useRef<string | null>(null);
  const cleanPayload = useRef<string | null>(null);
  const detailedTourMode = useRef<Exclude<TourMode, "none">>(tourMode === "none" ? data.tours.length > 0 ? "existing" : "new" : tourMode);
  const [heading, setHeading] = useState<HTMLHeadingElement | null>(null);

  function ordered() {
    return orderedRows(rows);
  }

  function updateRow(key: string, update: (row: ConcertRow) => ConcertRow) {
    if (inputLocked) return;
    setRows((current) => current.map((row) => row.key === key ? update(row) : row));
  }

  function clearRowError(key: string, field: ConcertRowField) {
    setRowErrors((current) => {
      const fields = current[key];
      if (fields?.[field] === undefined) return current;
      const nextFields = { ...fields };
      delete nextFields[field];
      const next = { ...current, [key]: nextFields };
      if (Object.keys(nextFields).length === 0) delete next[key];
      return next;
    });
  }

  function changeRow(key: string, field: ConcertRowField, update: (row: ConcertRow) => ConcertRow) {
    if (inputLocked) return;
    clearRowError(key, field);
    if (field === "doorsOpenAt") clearRowError(key, "startsAt");
    if (field === "startsAt") clearRowError(key, "doorsOpenAt");
    updateRow(key, update);
  }

  function changeTourMode(mode: TourMode) {
    setTourMode(mode);
    if (mode !== "none") detailedTourMode.current = mode;
  }

  function chooseTourKind(kind: "single" | "tour") {
    if (inputLocked) return;
    if (kind === "single") setTourMode("none");
    else setTourMode(detailedTourMode.current === "existing" && data.tours.length === 0 ? "new" : detailedTourMode.current);
  }

  function tourInput(): TourInput | null {
    const text = (value: string) => value.trim() === "" ? null : value.trim();
    if (!data.toursAvailable || tourMode === "none") return null;
    if (tourMode === "existing") return { tourId };
    return { name: tourName.trim(), merchSalesInfo: text(merchSalesInfo), officialUrl: text(tourOfficialUrl) };
  }

  function buildPayload(): PreparedPayload {
    const orderedRowsInPayload = ordered();
    const text = (value: string) => value.trim() === "" ? null : value.trim();
    return {
      value: {
        tour: tourInput(),
        concerts: orderedRowsInPayload.map((row) => {
          const venue: VenueInput | null = row.venueMode === "none" ? null : row.venueMode === "existing" ? { venueId: row.venueId } : {
            name: row.venueName.trim(), nearestStation: text(row.nearestStation), memo: text(row.venueMemo),
          };
          const artists: ArtistInput[] = artistEntriesWithPending(row, data).map((entry) => entry.existing ? { artistId: entry.artistId } : { name: entry.name.trim() })
            .filter((artist) => !("name" in artist) || artist.name !== "");
          return {
            title: text(row.title), date: row.date === "" ? null : row.date, doorsOpenAt: row.doorsOpenAt === "" ? null : row.doorsOpenAt,
            startsAt: row.startsAt === "" ? null : row.startsAt, officialUrl: text(row.officialUrl), venue, artists,
          };
        }),
      },
      rowKeys: orderedRowsInPayload.map((row) => row.key),
      concertIds: orderedRowsInPayload.map((row) => row.concertId),
    };
  }

  function addRow() {
    if (inputLocked || rows.length >= concertLimit) return;
    const added = copiedRow(orderedRows(rows).at(-1) ?? null, data);
    addAndFocus(added.key, () => setRows((current) => [...current, added]));
  }

  function removeRow(key: string) {
    if (inputLocked) return;
    setRemovedRow(true);
    setRows((current) => current.length <= 1 ? current : current.filter((row) => row.key !== key));
    setRowErrors((current) => {
      if (!(key in current)) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  function applyInvalidInputErrors(error: unknown, rowKeys: string[]) {
    if (!(error instanceof RegistrationError) || error.code !== "invalid_input" || error.errors.length === 0) return false;
    const next: RowErrors = {};
    let complete = true;
    for (const entry of error.errors) {
      const parsed = concertRowFieldPath(entry.path);
      const rowKey = parsed === null ? undefined : rowKeys[parsed.index ?? 0];
      if (parsed === null || rowKey === undefined) {
        complete = false;
        continue;
      }
      const mark = { indexed: parsed.index !== null };
      if ((parsed.field === "doorsOpenAt" || parsed.field === "startsAt") && entry.code === "invalid") {
        next[rowKey] = { ...next[rowKey], doorsOpenAt: mark, startsAt: mark };
      } else {
        next[rowKey] = { ...next[rowKey], [parsed.field]: mark };
      }
    }
    setRowErrors(next);
    return complete;
  }

  async function save(prepared: PreparedPayload) {
    let saved: ConcertDraft;
    if (savedDraftId.current !== null) {
      saved = await api.updateConcertDraft(groupId, savedDraftId.current, prepared.value);
    } else {
      draftAttempt.current ??= newRequestId();
      const draftId = draftAttempt.current;
      try {
        saved = await api.createConcertDraft(groupId, { id: draftId, ...prepared.value });
      } catch (error) {
        if (!(error instanceof RegistrationError) || error.status !== 409 || error.code !== "id_conflict") throw error;
        saved = await api.updateConcertDraft(groupId, draftId, prepared.value);
      }
    }
    savedDraftId.current = saved.id;
    cleanPayload.current = payloadFingerprint(prepared.value);
    setDeletableDraftId(saved.id);
    if (session !== null) removeConcertListCache(queryClient, session, groupId);
    return saved;
  }

  async function saveAndNavigate() {
    const prepared = buildPayload();
    try {
      const saved = await save(prepared);
      if (draft === null) await navigate(`/groups/${groupId}/concert-drafts/${saved.id}`, { replace: true });
    } catch (error) {
      if (applyInvalidInputErrors(error, prepared.rowKeys)) return;
      throw error;
    }
  }

  async function confirm() {
    const prepared = buildPayload();
    let confirmedDraftId: string;
    try {
      confirmedDraftId = (await save(prepared)).id;
    } catch (error) {
      const existingId = savedDraftId.current;
      if (existingId === null || !(error instanceof RegistrationError) || error.status !== 404) {
        if (applyInvalidInputErrors(error, prepared.rowKeys)) return;
        throw error;
      }
      confirmedDraftId = existingId;
    }
    tourAttempt.current ??= newRequestId();
    try {
      const result = await api.confirmConcertDraft(groupId, confirmedDraftId, { tourId: tourAttempt.current, concertIds: prepared.concertIds }, prepared.value);
      if (session !== null) removeConcertCatalogCache(queryClient, session, groupId);
      const concertId = result.concertIds[0];
      if (concertId !== undefined) await navigate(`/groups/${groupId}/concerts/${concertId}`, { replace: true });
    } catch (error) {
      if (applyInvalidInputErrors(error, prepared.rowKeys)) {
        setConfirmUncertain(false);
        return;
      }
      setConfirmUncertain(uncertainConfirmError(error));
      throw error;
    }
  }

  async function deleteDraft() {
    if (inputLocked) return;
    const deleteId = deletableDraftId ?? savedDraftId.current;
    if (deleteId !== null) {
      await api.deleteConcertDraft(groupId, deleteId);
      if (session !== null) removeConcertListCache(queryClient, session, groupId);
    }
    await navigate(`/groups/${groupId}/concerts`);
  }

  const orderedConcerts = ordered();
  const rowErrorNotice = (() => {
    const paths: string[] = [];
    orderedConcerts.forEach((row, index) => {
      const fields = rowErrors[row.key];
      if (fields === undefined) return;
      for (const field of concertRowFieldOrder) {
        const mark = fields[field];
        if (mark === undefined) continue;
        if (field === "startsAt" && fields.doorsOpenAt !== undefined) continue;
        const label = concertRowFieldLabel(field);
        paths.push(mark.indexed ? `公演${index + 1}の${label}` : label);
      }
    });
    return paths.length === 0 ? null : `${Array.from(new Set(paths)).join("、")}を確かめてください。`;
  })();
  const previewTourName = tourMode === "existing"
    ? data.tours.find((tour) => tour.id === tourId)?.name ?? null
    : tourMode === "new" && tourName.trim() !== "" ? tourName.trim() : null;
  const currentFingerprint = payloadFingerprint(buildPayload().value);
  cleanPayload.current ??= currentFingerprint;
  const dirty = currentFingerprint !== cleanPayload.current;

  useEffect(() => {
    if (!dirty || action.pending) return;
    const confirmUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", confirmUnload);
    return () => window.removeEventListener("beforeunload", confirmUnload);
  }, [dirty, action.pending]);

  const concertListPath = `/groups/${encodeURIComponent(groupId)}/concerts`;

  return (
    <NavigationBlocker when={dirty && !action.pending}>{(blocker) => (
    <RegistrationScreen title={draft === null ? "公演を追加" : "公演の下書きを編集"} headingRef={setHeading} group back="history" backFallback={concertListPath}>
      <form method="post" className="space-y-4" onSubmit={(event) => {
        event.preventDefault();
        if (!inputLocked) void action.run(saveAndNavigate, "save", concertErrorText);
      }}>
        <fieldset disabled={inputLocked} className="mx-0 flex min-w-0 flex-col gap-4 border-0 p-0">
          <legend className="sr-only">公演の入力</legend>
        {data.toursAvailable && <section aria-labelledby="concert-kind-heading" className="space-y-4 rounded-2xl bg-card p-4">
          <h2 id="concert-kind-heading" className="text-xl font-bold">公演の種類</h2>
          <SegmentedControl
            label="公演の種類"
            value={tourMode === "none" ? "single" as const : "tour" as const}
            onValueChange={chooseTourKind}
            options={[
              { value: "tour", label: "ツアー" },
              { value: "single", label: "単発・フェス" },
            ]}
          />
          {tourMode !== "none" && <div className="space-y-3 border-t border-border pt-4">
            <label className={labelClass}>ツアー
              <select className={fieldClass} value={tourMode === "existing" ? tourId : ""} onChange={(event) => {
                if (inputLocked) return;
                const value = event.currentTarget.value;
                if (value === "") changeTourMode("new");
                else { setTourId(value); changeTourMode("existing"); }
              }}>
                {data.tours.map((tour) => <option key={tour.id} value={tour.id}>{tour.name}</option>)}
                <option value="">新しいツアーを入力する</option>
              </select>
            </label>
            {tourMode === "new" && <>
              <label className={labelClass}>ツアー名<input className={fieldClass} value={tourName} onChange={(event) => { if (!inputLocked) setTourName(event.currentTarget.value); }} /></label>
              <label className={labelClass}>グッズ販売時間<input className={fieldClass} value={merchSalesInfo} onChange={(event) => { if (!inputLocked) setMerchSalesInfo(event.currentTarget.value); }} /></label>
              <label className={labelClass}>ツアーの公式サイトのURL<input className={fieldClass} type="url" value={tourOfficialUrl} onChange={(event) => { if (!inputLocked) setTourOfficialUrl(event.currentTarget.value); }} /></label>
            </>}
          </div>}
        </section>}

        {ordered().map((row, index) => {
          const position = index + 1;
          const errorFor = (field: ConcertRowField) => rowErrors[row.key]?.[field] !== undefined;
          const fieldError = (field: ConcertRowField) => {
            if (!errorFor(field)) return null;
            if ((field === "doorsOpenAt" || field === "startsAt") && !missingField(row, field)) {
              return field === "startsAt" && errorFor("doorsOpenAt")
                ? null
                : `公演${position}の開場は開演より前か同じ時刻にしてください。`;
            }
            return missingField(row, field)
              ? `公演${position}の${concertRowFieldLabel(field)}を入れてください。`
              : `公演${position}の${concertRowFieldLabel(field)}を確かめてください。`;
          };
          const describedBy = (field: ConcertRowField) => {
            if (!errorFor(field)) return undefined;
            if ((field === "doorsOpenAt" || field === "startsAt") && errorFor("doorsOpenAt")) return `${row.key}-doorsOpenAt-error`;
            return `${row.key}-${field}-error`;
          };
          return <section aria-label={`公演${position}`} key={row.key} data-added-key={row.key} className="space-y-3 rounded-2xl bg-card p-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[13px] font-bold">公演{position}</h2>
              {rows.length > 1 && <button type="button" className="min-h-11 rounded-full px-3 text-[13px] text-muted-foreground" onClick={() => removeRow(row.key)}>この公演を削除</button>}
            </div>
            {/* 開いた直後には出さない。消し方が要るのは、行を消したか、下書きが残っているときだけ。 */}
            {data.toursAvailable && rows.length === 1 && (removedRow || deletableDraftId !== null) && <p className={detailClass}>
              公演は1件以上必要です。{deletableDraftId === null
                ? <Link className="inline-flex min-h-11 items-center font-bold text-accent-ink underline underline-offset-2" to={`/groups/${groupId}/concerts`}>下書きごと削除</Link>
                : <button type="button" className="inline-flex min-h-11 items-center font-bold text-accent-ink underline underline-offset-2" disabled={inputLocked} onClick={() => setConfirmingDelete(true)}>下書きごと削除</button>}
              で全部削除できます。
            </p>}
            <ConcertDraftRowFields row={row} errorFor={errorFor} fieldError={fieldError} describedBy={describedBy} change={(field, update) => changeRow(row.key, field, update)} />
            <VenueFields row={row} data={data} error={fieldError("venue")} errorId={describedBy("venue")} invalid={errorFor("venue")} change={(update) => changeRow(row.key, "venue", update)} />
            <ArtistFields row={row} data={data} error={fieldError("artists")} change={(update) => changeRow(row.key, "artists", update)} />
          </section>;
        })}

        {data.toursAvailable && <div className="space-y-2">
          <Button variant="outline" className="min-h-12 w-full" disabled={rows.length >= concertLimit || action.pending} onClick={addRow}>公演をもう1件追加</Button>
          {rows.length >= concertLimit && <p className={detailClass}>公演は50件までです。これ以上は追加できません。</p>}
        </div>}
        </fieldset>

        <section id="draft-review" aria-labelledby="draft-review-heading" className="space-y-4 rounded-2xl bg-card p-4">
          <div>
            <h2 id="draft-review-heading" className="text-xl font-bold">確認</h2>
            <p className={`${detailClass} mt-1`}>入力した内容を確かめて、保存か確定に進みます。</p>
          </div>
          {data.toursAvailable && <div className="border-t border-border/20 pt-3 text-[13px]">
            <span className="font-bold text-muted-foreground">{tourMode === "none" ? "種類" : "ツアー"}</span>
            <span className="ml-3 font-bold wrap-anywhere">{tourMode === "none" ? "単発・フェス" : tourMode === "existing" ? data.tours.find((tour) => tour.id === tourId)?.name ?? "登録済みのツアー" : tourName.trim() === "" ? "ツアー名未定" : tourName.trim()}</span>
          </div>}
          <ol className="grid gap-2">
            {orderedConcerts.map((row, index) => {
              const artists = artistNamesFor(row, data).join("・");
              return <li key={row.key} className="flex gap-3 border-t border-border/20 pt-3 text-[13px] first:border-t-0 first:pt-0">
                <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-full bg-secondary font-latin text-[11px] font-bold">{index + 1}</span>
                <div className="min-w-0 flex-1">
                  <p className="font-bold wrap-anywhere">{concertTitleFor(row, previewTourName)}</p>
                  <p className="mt-0.5 text-muted-foreground">{reviewDateFor(row)}・{venueNameFor(row, data)}</p>
                  <p className="mt-0.5 text-muted-foreground">{reviewTimeFor(row)}・アーティスト {artists === "" ? "未入力" : artists}</p>
                  <p className="mt-0.5 wrap-anywhere text-muted-foreground">公式URL {row.officialUrl.trim() === "" ? "未入力" : row.officialUrl.trim()}</p>
                </div>
              </li>;
            })}
          </ol>
          {confirmUncertain && <p className="border-t border-border/20 pt-3 text-[13px]">前の確定ができたか分かりません。入力はいま変えられません。通信できる状態で、もう一度「公演を確定する」を押してください。</p>}
          <Notice message={action.message ?? rowErrorNotice} />
          <div className="grid gap-1">
            <button type="submit" className="min-h-11 font-bold focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50" aria-busy={action.pending && action.pendingAction === "save"} disabled={inputLocked}>
              {action.pending && action.pendingAction === "save" ? <ActionProgress>保存しています</ActionProgress> : "下書きを保存"}
            </button>
            <Button className="min-h-14 rounded-2xl text-base" aria-busy={action.pending && action.pendingAction === "confirm"} disabled={action.pending} onClick={() => void action.run(confirm, "confirm", concertErrorText)}>
              {action.pending && action.pendingAction === "confirm" ? <ActionProgress>確定しています</ActionProgress> : "公演を確定する"}
            </Button>
            {deletableDraftId !== null && (confirmingDelete ? (
              <InlineConfirm
                flat
                message="保存した下書きが消えます。元に戻せません。"
                confirmLabel="削除する"
                pending={action.pending && action.pendingAction === "delete"}
                pendingLabel={<ActionProgress>削除しています</ActionProgress>}
                disabled={inputLocked}
                onCancel={() => setConfirmingDelete(false)}
                onConfirm={() => void action.run(deleteDraft, "delete", concertErrorText)}
              />
            ) : (
              <Button variant="danger" className="mx-auto mt-2" disabled={inputLocked} onClick={() => setConfirmingDelete(true)}>下書きを削除</Button>
            ))}
          </div>
        </section>
      </form>
      <ConcertDraftLeaveDialog blocker={blocker} fallbackFocus={heading} />
    </RegistrationScreen>
    )}</NavigationBlocker>
  );
}

function ConcertDraftLeaveDialog({ blocker, fallbackFocus }: { blocker: LeaveBlocker; fallbackFocus: HTMLHeadingElement | null }) {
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
      aria-labelledby="concert-draft-leave"
      aria-describedby="concert-draft-leave-description"
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-sm overflow-y-auto rounded-lg border-0 bg-card p-4 text-foreground shadow-[0_8px_24px_rgb(0_0_0/0.5)] backdrop:bg-black/60"
      onCancel={(event) => {
        event.preventDefault();
        blocker.reset();
      }}
    >
      <div className="space-y-3">
        <h2 id="concert-draft-leave" className="font-bold">保存していない変更は消えます</h2>
        <p id="concert-draft-leave-description" className="text-[13px]">この画面を離れると、保存していない変更は残りません。離れますか。</p>
        <div className="grid grid-cols-2 gap-3">
          <Button ref={stayButtonRef} onClick={() => blocker.reset()}>この画面に残る</Button>
          <Button variant="outline" onClick={() => blocker.proceed()}>離れる</Button>
        </div>
      </div>
    </dialog>
  );
}

function uncertainConfirmError(error: unknown) {
  return !(error instanceof RegistrationError) || error.status === 0 || error.status >= 500;
}

function FieldError({ id, message }: { id: string; message: string | null }) {
  return message === null ? null : <p id={id} className="text-[13px] text-destructive">{message}</p>;
}

function ConcertDraftRowFields({ row, errorFor, fieldError, describedBy, change }: {
  row: ConcertRow; errorFor: (field: ConcertRowField) => boolean; fieldError: (field: ConcertRowField) => string | null;
  describedBy: (field: ConcertRowField) => string | undefined;
  change: (field: ConcertRowField, update: (row: ConcertRow) => ConcertRow) => void;
}) {
  return <>
    <FieldError id={`${row.key}-title-error`} message={fieldError("title")} />
    <label className={labelClass}>公演名<input className={fieldClass} value={row.title} aria-invalid={errorFor("title") || undefined} aria-describedby={describedBy("title")} onChange={(event) => { const value = event.currentTarget.value; change("title", (current) => ({ ...current, title: value })); }} /></label>
    <FieldError id={`${row.key}-date-error`} message={fieldError("date")} />
    <label className={labelClass}>公演日<input className={fieldClass} type="date" value={row.date} aria-invalid={errorFor("date") || undefined} aria-describedby={describedBy("date")} onChange={(event) => { const value = event.currentTarget.value; change("date", (current) => ({ ...current, date: value })); }} /></label>
    <div className="grid grid-cols-2 gap-3">
      <label className={labelClass}>開場<input className={fieldClass} type="time" value={row.doorsOpenAt} aria-invalid={errorFor("doorsOpenAt") || undefined} aria-describedby={describedBy("doorsOpenAt")} onChange={(event) => { const value = event.currentTarget.value; change("doorsOpenAt", (current) => ({ ...current, doorsOpenAt: value })); }} /></label>
      <label className={labelClass}>開演<input className={fieldClass} type="time" value={row.startsAt} aria-invalid={errorFor("startsAt") || undefined} aria-describedby={describedBy("startsAt")} onChange={(event) => { const value = event.currentTarget.value; change("startsAt", (current) => ({ ...current, startsAt: value })); }} /></label>
    </div>
    <FieldError id={`${row.key}-doorsOpenAt-error`} message={fieldError("doorsOpenAt")} />
    <FieldError id={`${row.key}-startsAt-error`} message={fieldError("startsAt")} />
    <FieldError id={`${row.key}-officialUrl-error`} message={fieldError("officialUrl")} />
    <label className={labelClass}>公演の公式サイトのURL<input className={fieldClass} type="url" value={row.officialUrl} aria-invalid={errorFor("officialUrl") || undefined} aria-describedby={describedBy("officialUrl")} onChange={(event) => { const value = event.currentTarget.value; change("officialUrl", (current) => ({ ...current, officialUrl: value })); }} /></label>
  </>;
}

function venueCandidates(data: DraftData) {
  const duplicated = duplicatedNameKeys(data.venues);
  return data.venues.map((venue) => ({
    id: venue.id,
    name: venue.name,
    detail: duplicated.has(normalizePickedName(venue.name)) ? venue.nearestStation ?? "最寄り駅は未入力" : null,
  }));
}

function venueRowForInput(row: ConcertRow, value: string, venues: Venue[]): ConcertRow {
  if (value.trim() === "") return { ...row, venueName: value, venueMode: "none" };
  const match = exactNameMatches(venues, value)[0];
  if (match !== undefined) return { ...row, venueName: value, venueMode: "existing", venueId: match.id };
  return { ...row, venueName: value, venueMode: "new" };
}

function VenueFields({ row, data, error, errorId, invalid, change }: {
  row: ConcertRow; data: DraftData; error: string | null; errorId: string | undefined; invalid: boolean;
  change: (update: (row: ConcertRow) => ConcertRow) => void;
}) {
  const candidates = venueCandidates(data);
  const exactMatches = exactNameMatches(data.venues, row.venueName);
  return <fieldset className="space-y-3">
    <legend className="sr-only">会場</legend>
    <FieldError id={errorId ?? `${row.key}-venue-error`} message={error} />
    <NameSuggestionInput
      id={`${row.key}-venue`}
      label="会場"
      labelClassName={labelClass}
      inputClassName={fieldClass}
      value={row.venueName}
      placeholder="会場名を入力（未定なら空のまま）"
      maxLength={200}
      invalid={invalid}
      describedBy={errorId}
      suggestions={candidates}
      showCreate={row.venueName.trim() !== "" && exactMatches.length === 0}
      onValueChange={(value) => change((current) => venueRowForInput(current, value, data.venues))}
      onSelect={(item) => change((current) => ({ ...current, venueName: item.name, venueMode: "existing", venueId: item.id }))}
      onCommitText={(name) => change((current) => venueRowForInput(current, name, data.venues))}
    />
    {row.venueMode === "none" && <p className={detailClass}>公演を確定するには会場が必要です。未定のあいだは下書きで保存します。</p>}
    {row.venueMode === "new" && <>
      <p className={detailClass}>新しい会場</p>
      {!row.venueDetailsOpen && row.nearestStation === "" && row.venueMemo === "" && <button type="button" className="min-h-11 font-bold text-accent-ink" onClick={() => change((current) => ({ ...current, venueDetailsOpen: true }))}>＋ 最寄り駅とメモを足す</button>}
      {(row.venueDetailsOpen || row.nearestStation !== "" || row.venueMemo !== "") && <>
        <label className={labelClass}>最寄り駅<input className={fieldClass} value={row.nearestStation} maxLength={200} onChange={(event) => { const value = event.currentTarget.value; change((current) => ({ ...current, nearestStation: value })); }} /></label>
        <label className={labelClass}>会場メモ<input className={fieldClass} value={row.venueMemo} maxLength={1000} onChange={(event) => { const value = event.currentTarget.value; change((current) => ({ ...current, venueMemo: value })); }} /></label>
      </>}
    </>}
  </fieldset>;
}

function artistEntryName(entry: ArtistEntry, data: DraftData) {
  if (!entry.existing) return entry.name.trim();
  return data.artists.find((artist) => artist.id === entry.artistId)?.name ?? "";
}

function artistEntryKey(entry: ArtistEntry, data: DraftData) {
  return normalizePickedName(artistEntryName(entry, data));
}

function addArtistEntry(entries: ArtistEntry[], data: DraftData, name: string, selectedArtistId: string | null): ArtistEntry[] {
  const trimmed = name.trim();
  if (trimmed === "" || entries.length >= 20) return entries;
  const key = normalizePickedName(trimmed);
  if (entries.some((entry) => artistEntryKey(entry, data) === key)) return entries;
  const selected = selectedArtistId === null ? undefined : data.artists.find((artist) => artist.id === selectedArtistId);
  const match = selected ?? exactNameMatches(data.artists, trimmed)[0];
  return [...entries, match === undefined
    ? { key: newRequestId(), existing: false, artistId: "", name: trimmed }
    : { key: newRequestId(), existing: true, artistId: match.id, name: "" }];
}

function artistEntriesWithPending(row: ConcertRow, data: DraftData) {
  if (row.artistInput.trim() === "") return row.artistEntries;
  return addArtistEntry(row.artistEntries, data, row.artistInput, null);
}

function ArtistFields({ row, data, error, change }: {
  row: ConcertRow; data: DraftData; error: string | null;
  change: (update: (row: ConcertRow) => ConcertRow) => void;
}) {
  function updateEntries(update: (entries: ArtistEntry[]) => ArtistEntry[]) {
    change((current) => ({ ...current, artistEntries: update(current.artistEntries) }));
  }

  function updateInput(value: string) {
    change((current) => ({ ...current, artistInput: value }));
  }

  function commitArtist(name: string, selectedArtistId: string | null = null) {
    updateEntries((entries) => addArtistEntry(entries, data, name, selectedArtistId));
    change((current) => ({ ...current, artistInput: "" }));
  }

  const entryKeys = new Set(row.artistEntries.map((entry) => artistEntryKey(entry, data)).filter((key) => key !== ""));
  const candidates = data.artists.filter((artist) => !entryKeys.has(normalizePickedName(artist.name)))
    .map((artist) => ({ id: artist.id, name: artist.name, detail: null }));
  const inputKey = normalizePickedName(row.artistInput.trim());
  const duplicateInput = inputKey !== "" && entryKeys.has(inputKey);
  const exactMatches = exactNameMatches(data.artists, row.artistInput);
  return <section className="space-y-3 rounded-2xl border border-border/20 p-3" aria-label="アーティスト">
    <h3 className="text-[13px] font-bold">アーティスト</h3>
    <FieldError id={`${row.key}-artists-error`} message={error} />
    {row.artistEntries.length === 0 && <p className={detailClass}>アーティストはあとで入力できます。</p>}
    {row.artistEntries.length > 0 && <ul className="flex flex-wrap gap-2">
      {row.artistEntries.map((entry) => {
        const name = artistEntryName(entry, data);
        return <li key={entry.key} data-added-key={entry.key} className="flex min-h-11 items-center gap-2 rounded-full bg-secondary py-1 pl-4 pr-2 text-[15px]">
          <span className="wrap-anywhere">{name}</span>
          <button type="button" aria-label={`${name}を外す`} className="grid min-h-9 min-w-9 place-items-center rounded-full text-muted-foreground" onClick={() => updateEntries((entries) => entries.filter((item) => item.key !== entry.key))}>×</button>
        </li>;
      })}
    </ul>}
    <NameSuggestionInput
      id={`${row.key}-artist-input`}
      label="アーティスト名"
      hideLabel
      inputClassName={fieldClass}
      value={row.artistInput}
      placeholder="名前を入力して追加"
      maxLength={200}
      disabled={row.artistEntries.length >= 20}
      suggestions={candidates}
      showCreate={row.artistInput.trim() !== "" && exactMatches.length === 0 && !duplicateInput}
      onValueChange={updateInput}
      onSelect={(item) => commitArtist(item.name, item.id)}
      onCommitText={(name) => commitArtist(name)}
      commitOnBlur
      commitOnEnter
    />
    {row.artistEntries.length >= 20 && <p className={detailClass}>アーティストは20人までです。</p>}
  </section>;
}

function initialRows(draft: ConcertDraft | null, data: DraftData): ConcertRow[] {
  const concerts = draft?.concerts ?? [];
  if (concerts.length === 0) return [copiedRow(null, data)];
  return concerts.map((concert) => rowFromConcert(concert, data));
}

function rowFromConcert(concert: ConcertDraftConcert, data: DraftData): ConcertRow {
  const venue = concert.venue;
  return {
    key: newRequestId(), concertId: newRequestId(),
    title: concert.title ?? "", date: concert.date ?? "", doorsOpenAt: concert.doorsOpenAt ?? "", startsAt: concert.startsAt ?? "",
    officialUrl: concert.officialUrl ?? "",
    venueMode: venue === null ? "none" : "venueId" in venue ? "existing" : "new",
    venueId: venue !== null && "venueId" in venue ? venue.venueId : data.venues[0]?.id ?? "",
    venueName: venue === null
      ? ""
      : "venueId" in venue
        ? data.venues.find((item) => item.id === venue.venueId)?.name ?? ""
        : venue.name,
    nearestStation: venue !== null && !("venueId" in venue) ? venue.nearestStation ?? "" : "",
    venueMemo: venue !== null && !("venueId" in venue) ? venue.memo ?? "" : "",
    venueDetailsOpen: venue !== null && !("venueId" in venue) && (venue.nearestStation !== null || venue.memo !== null),
    artistEntries: concert.artists.map((artist) => ({
      key: newRequestId(),
      existing: "artistId" in artist,
      artistId: "artistId" in artist ? artist.artistId : data.artists[0]?.id ?? "",
      name: "artistId" in artist ? "" : artist.name,
    })),
    artistInput: "",
  };
}

function copiedRow(source: ConcertRow | null, data: DraftData): ConcertRow {
  const blank: ConcertRow = {
    key: newRequestId(), concertId: newRequestId(),
    title: "", date: "", doorsOpenAt: "", startsAt: "", officialUrl: "",
    venueMode: "none", venueId: data.venues[0]?.id ?? "", venueName: "", nearestStation: "", venueMemo: "", venueDetailsOpen: false,
    artistEntries: [], artistInput: "",
  };
  if (source === null) return blank;
  return {
    ...blank,
    venueMode: source.venueMode,
    venueId: source.venueId,
    venueName: source.venueName,
    nearestStation: source.nearestStation,
    venueMemo: source.venueMemo,
    venueDetailsOpen: source.venueDetailsOpen,
    artistEntries: artistEntriesWithPending(source, data).map((entry) => ({ ...entry, key: newRequestId() })),
    artistInput: "",
  };
}

function orderedRows(rows: ConcertRow[]) {
  const inputOrder = new Map(rows.map((row, index) => [row.key, index]));
  return [...rows].sort((left, right) => {
    if (left.date === "" && right.date !== "") return 1;
    if (left.date !== "" && right.date === "") return -1;
    if (left.date !== right.date) return left.date < right.date ? -1 : 1;
    return (inputOrder.get(left.key) ?? 0) - (inputOrder.get(right.key) ?? 0);
  });
}
