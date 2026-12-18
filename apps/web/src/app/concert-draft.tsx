import { useRef, useState, useEffect } from "react";
import type { CSSProperties } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Button } from "../components/ui/button";
import { RegistrationError } from "./registration";
import type {
  Artist, ArtistInput, ConcertDraft, ConcertDraftConcert, ConcertDraftPayload, Tour, TourInput, Venue, VenueInput,
} from "./registration";
import { concertErrorText, concertRowFieldLabel, concertRowFieldPath, useCatalogApi } from "./concert-screen-utils";
import type { ConcertRowField } from "./concert-screen-utils";
import { NavigationBlocker } from "./navigation-blocker";
import type { LeaveBlocker } from "./navigation-blocker";
import { usePrefersDark } from "./concert-ticket";
import { artistColorForName, concertWeekday, defaultConcertColor, formatTicketDate, shade, ticketTextColor } from "./concert-utils";
import { ActionProgress, detailClass, fieldClass, labelClass, newRequestId, Notice, RegistrationScreen, useAction } from "./registration-screen";

type DraftData = { venues: Venue[]; artists: Artist[]; tours: Tour[]; toursAvailable: boolean; draft: ConcertDraft | null };
type ArtistEntry = { key: string; existing: boolean; artistId: string; name: string };
type VenueMode = "none" | "existing" | "new";
type TourMode = "none" | "existing" | "new";
type ConcertRow = {
  key: string; concertId: string;
  title: string; date: string; doorsOpenAt: string; startsAt: string; officialUrl: string;
  venueMode: VenueMode; venueId: string; venueName: string; nearestStation: string; venueMemo: string;
  artistEntries: ArtistEntry[];
};
type RowErrors = Record<string, Partial<Record<ConcertRowField, true>>>;
type PreparedPayload = { value: ConcertDraftPayload; rowKeys: string[]; concertIds: string[] };

const concertLimit = 50;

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
  if (loadError !== null) return <RegistrationScreen title="公演の下書き" group back><Notice message={loadError} /></RegistrationScreen>;
  if (api === null || data === null) return <RegistrationScreen title="公演の下書き" group back><p className={detailClass}>読み込んでいます。</p></RegistrationScreen>;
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
  return row.artistEntries.map((entry) => {
    if (!entry.existing) return entry.name.trim();
    return data.artists.find((artist) => artist.id === entry.artistId)?.name ?? "";
  }).filter((name) => name !== "");
}

function previewColorFor(row: ConcertRow, data: DraftData) {
  const first = row.artistEntries[0];
  if (first?.existing !== true) return first === undefined || first.name.trim() === "" ? defaultConcertColor : artistColorForName(first.name.trim());
  return data.artists.find((artist) => artist.id === first.artistId)?.color ?? defaultConcertColor;
}

function concertTitleFor(row: ConcertRow, tourName: string | null) {
  return row.title.trim() === "" ? tourName ?? "公演名未定" : row.title.trim();
}

function DraftTicketPreview({ row, data, rowCount, tourName }: { row: ConcertRow; data: DraftData; rowCount: number; tourName: string | null }) {
  const color = previewColorFor(row, data);
  const dark = usePrefersDark();
  const style = {
    "--ticket-light": shade(color, 0.25), "--ticket-color": color, "--ticket-dark": shade(color, -0.32),
    "--ticket-stub": shade(color, -0.18), "--ticket-ink": ticketTextColor(color, dark), minHeight: "8rem",
  } as CSSProperties;
  const validDate = validDateInput(row.date);
  const artists = artistNamesFor(row, data);
  return (
    <section aria-label="公演の券の見本" style={style} className="stage-ticket font-latin">
      <div className="flex min-w-0 flex-col justify-between gap-2.5 py-3.5 pr-3 pl-4">
        <div className="flex items-center justify-between gap-2 text-base leading-5 font-bold tracking-wide">
          <time dateTime={validDate ? row.date : undefined} className="flex flex-wrap items-center gap-2">
            <svg aria-hidden="true" width="19" height="17" viewBox="0 0 19 17" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M1.5 7v3m4-6v9m4-12v15m4-11v7m4-5v3" />
            </svg>
            {validDate ? formatTicketDate(row.date) : "DATE"}
            {validDate && <span className="text-xs tracking-widest">{concertWeekday(row.date)}</span>}
          </time>
          <span className="rounded-full border border-current/40 px-2 py-0.5 text-[11px] tracking-widest">DRAFT</span>
        </div>
        <div className="wrap-anywhere">
          <p className="line-clamp-2 text-[clamp(19px,6.95cqw,28px)] leading-tight font-extrabold tracking-tight text-balance">{concertTitleFor(row, tourName)}</p>
          <p className="mt-1 line-clamp-1 text-sm font-medium text-balance">{venueNameFor(row, data)}</p>
          {artists.length > 0 && <p className="mt-1 truncate text-xs font-medium opacity-85">{artists.join("・")}</p>}
        </div>
        <dl className="flex flex-wrap gap-x-5 gap-y-2 text-base leading-5 font-bold empty:hidden">
          {row.doorsOpenAt !== "" && <div><dt>OPEN</dt><dd>{row.doorsOpenAt}</dd></div>}
          {row.startsAt !== "" && <div><dt>START</dt><dd>{row.startsAt}</dd></div>}
          {rowCount > 1 && <div><dt>DATES</dt><dd>{rowCount}公演</dd></div>}
        </dl>
      </div>
      <div className="stage-ticket-stub flex flex-col items-center justify-between gap-2 py-3">
        <span className="text-[11px] font-semibold tracking-widest [writing-mode:vertical-rl]">PREVIEW</span>
        <span className="font-extrabold tracking-tight">yoin</span>
      </div>
    </section>
  );
}

function reviewDateFor(row: ConcertRow) {
  return validDateInput(row.date) ? `${formatTicketDate(row.date)} ${concertWeekday(row.date)}` : "日付未定";
}

function reviewTimeFor(row: ConcertRow) {
  const parts = [row.doorsOpenAt === "" ? null : `${row.doorsOpenAt}開場`, row.startsAt === "" ? null : `${row.startsAt}開演`]
    .filter((part) => part !== null);
  return parts.length === 0 ? "時刻未入力" : parts.join("・");
}

function ConcertDraftForm({ groupId, data, api, navigate }: {
  groupId: string; data: DraftData; api: NonNullable<ReturnType<typeof useCatalogApi>>; navigate: ReturnType<typeof useNavigate>;
}) {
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
  const [deletableDraftId, setDeletableDraftId] = useState(draft?.id ?? null);
  const action = useAction<"save" | "confirm" | "delete">();
  const inputLocked = action.pending || confirmUncertain;
  const draftAttempt = useRef<string | null>(null);
  const savedDraftId = useRef(draft?.id ?? null);
  const tourAttempt = useRef<string | null>(null);
  const cleanPayload = useRef<string | null>(null);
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
      if (fields?.[field] !== true) return current;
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
    updateRow(key, update);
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
          const artists: ArtistInput[] = row.artistEntries.map((entry) => entry.existing ? { artistId: entry.artistId } : { name: entry.name.trim() })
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
    if (inputLocked) return;
    setRows((current) => {
      if (current.length >= concertLimit) return current;
      const previous = orderedRows(current).at(-1) ?? null;
      return [...current, copiedRow(previous, data)];
    });
  }

  function removeRow(key: string) {
    if (inputLocked) return;
    setRows((current) => current.length <= 1 ? current : current.filter((row) => row.key !== key));
    setRowErrors((current) => {
      if (!(key in current)) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  function applyInvalidInputErrors(error: unknown, rowKeys: string[]) {
    if (!(error instanceof RegistrationError) || error.code !== "invalid_input") return;
    const next: RowErrors = {};
    for (const entry of error.errors) {
      const parsed = concertRowFieldPath(entry.path);
      if (parsed === null) continue;
      const rowKey = rowKeys[parsed.index ?? 0];
      if (rowKey === undefined) continue;
      next[rowKey] = { ...next[rowKey], [parsed.field]: true };
    }
    setRowErrors(next);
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
    return saved;
  }

  async function saveAndNavigate() {
    const prepared = buildPayload();
    try {
      const saved = await save(prepared);
      if (draft === null) await navigate(`/groups/${groupId}/concert-drafts/${saved.id}`, { replace: true });
    } catch (error) {
      applyInvalidInputErrors(error, prepared.rowKeys);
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
        applyInvalidInputErrors(error, prepared.rowKeys);
        throw error;
      }
      confirmedDraftId = existingId;
    }
    tourAttempt.current ??= newRequestId();
    try {
      const result = await api.confirmConcertDraft(groupId, confirmedDraftId, { tourId: tourAttempt.current, concertIds: prepared.concertIds }, prepared.value);
      const concertId = result.concertIds[0];
      if (concertId !== undefined) await navigate(`/groups/${groupId}/concerts/${concertId}`);
    } catch (error) {
      applyInvalidInputErrors(error, prepared.rowKeys);
      setConfirmUncertain(uncertainConfirmError(error));
      throw error;
    }
  }

  async function deleteDraft() {
    if (inputLocked) return;
    const deleteId = deletableDraftId ?? savedDraftId.current;
    if (deleteId !== null) await api.deleteConcertDraft(groupId, deleteId);
    await navigate(`/groups/${groupId}/concerts`);
  }

  const orderedConcerts = ordered();
  const previewRow = orderedConcerts[0] ?? rows[0] ?? null;
  const previewTourName = tourMode === "existing"
    ? data.tours.find((tour) => tour.id === tourId)?.name ?? null
    : tourMode === "new" && tourName.trim() !== "" ? tourName.trim() : null;
  const concertStepNumber = data.toursAvailable ? "2" : "1";
  const reviewStepNumber = data.toursAvailable ? "3" : "2";
  const currentFingerprint = payloadFingerprint(buildPayload().value);
  cleanPayload.current ??= currentFingerprint;
  const dirty = currentFingerprint !== cleanPayload.current;

  return (
    <NavigationBlocker when={dirty && !action.pending}>{(blocker) => (
    <RegistrationScreen title={draft === null ? "公演の下書き" : "公演の下書きを直す"} headingRef={setHeading} group back>
      <form method="post" className="space-y-3" onSubmit={(event) => {
        event.preventDefault();
        if (!inputLocked) void action.run(saveAndNavigate, "save", concertErrorText);
      }}>
        {previewRow !== null && <div className="space-y-2">
          <DraftTicketPreview row={previewRow} data={data} rowCount={rows.length} tourName={previewTourName} />
          <nav aria-label="入力の順序" className="flex rounded-2xl bg-card p-1.5 text-[13px] font-bold">
            {data.toursAvailable && <a href="#draft-tour" className="flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring"><span aria-hidden="true" className="grid size-5 place-items-center rounded-full bg-secondary font-latin text-[11px]">1</span>ツアー</a>}
            <a href="#draft-concerts" className="flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-secondary text-foreground focus-visible:outline-2 focus-visible:outline-ring"><span aria-hidden="true" className="grid size-5 place-items-center rounded-full border border-current font-latin text-[11px]">{concertStepNumber}</span>公演</a>
            <a href="#draft-review" className="flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring"><span aria-hidden="true" className="grid size-5 place-items-center rounded-full bg-secondary font-latin text-[11px]">{reviewStepNumber}</span>確認</a>
          </nav>
        </div>}
        <fieldset disabled={inputLocked} className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0">
          <legend className="sr-only">公演の入力</legend>
        {data.toursAvailable && <fieldset id="draft-tour" className="space-y-3 rounded-2xl bg-card p-4 scroll-mt-4">
          <legend className="flex items-center gap-2 px-1 text-[13px] font-bold"><span aria-hidden="true" className="grid size-6 place-items-center rounded-full bg-secondary font-latin text-[11px] font-bold text-foreground">1</span>ツアー</legend>
          <label className={labelClass}>ツアーの選択
            <select className={fieldClass} value={tourMode} onChange={(event) => { if (!inputLocked) setTourMode(event.currentTarget.value as TourMode); }}>
              <option value="none">ツアーなし</option>
              <option value="existing" disabled={data.tours.length === 0}>登録済みから選ぶ</option>
              <option value="new">新しく入力する</option>
            </select>
          </label>
          {tourMode === "existing" && (
            <label className={labelClass}>登録済みのツアー
              <select className={fieldClass} value={tourId} onChange={(event) => { if (!inputLocked) setTourId(event.currentTarget.value); }}>
                {data.tours.map((tour) => <option key={tour.id} value={tour.id}>{tour.name}</option>)}
              </select>
            </label>
          )}
          {tourMode === "new" && <>
            <label className={labelClass}>ツアー名<input className={fieldClass} value={tourName} onChange={(event) => { if (!inputLocked) setTourName(event.currentTarget.value); }} /></label>
            <label className={labelClass}>グッズ販売時間<input className={fieldClass} value={merchSalesInfo} onChange={(event) => { if (!inputLocked) setMerchSalesInfo(event.currentTarget.value); }} /></label>
            <label className={labelClass}>ツアーの公式サイトのURL<input className={fieldClass} type="url" value={tourOfficialUrl} onChange={(event) => { if (!inputLocked) setTourOfficialUrl(event.currentTarget.value); }} /></label>
          </>}
        </fieldset>}

        <section id="draft-concerts" aria-labelledby="draft-concerts-heading" className="space-y-3 scroll-mt-4">
          <div className="flex items-center justify-between gap-3 px-1">
            <div className="flex min-w-0 items-center gap-2">
              <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-full bg-secondary font-latin text-[11px] font-bold text-foreground">{concertStepNumber}</span>
              <div className="min-w-0">
                <h2 id="draft-concerts-heading" className="text-xl font-bold">公演</h2>
                <p className={detailClass}>日付順に並びます。会場と出演者はあとから足せます。</p>
              </div>
            </div>
            {data.toursAvailable && <Button variant="outline" className="min-h-10 shrink-0 px-3 text-[13px]" disabled={rows.length >= concertLimit || action.pending} onClick={addRow}>公演を足す</Button>}
          </div>
          {rows.length >= concertLimit && <p className={detailClass}>公演は50件までです。これ以上は足せません。</p>}
        {orderedConcerts.map((row, index) => {
          const position = index + 1;
          const errorFor = (field: ConcertRowField) => rowErrors[row.key]?.[field] === true;
          const fieldError = (field: ConcertRowField) => errorFor(field) ? `${position}行目の${concertRowFieldLabel(field)}を確かめてください。` : null;
          const describedBy = (field: ConcertRowField) => errorFor(field) ? `${row.key}-${field}-error` : undefined;
          return <section aria-label={`${position}行目の公演`} key={row.key} className="space-y-4 rounded-2xl bg-card p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-full bg-secondary font-latin text-[11px] font-bold">{position}</span>
                <h2 className="text-base font-bold">{position}行目の公演</h2>
              </div>
              {rows.length > 1 && <button type="button" className="min-h-9 shrink-0 rounded-full px-3 text-[13px] text-muted-foreground" onClick={() => removeRow(row.key)}>この行を消す</button>}
            </div>
            {data.toursAvailable && rows.length === 1 && <p className={detailClass}>
              最後の1行は消せません。{deletableDraftId === null
                ? <Link className="font-bold text-accent-ink underline underline-offset-2" to={`/groups/${groupId}/concerts`}>下書きごと消す</Link>
                : <button type="button" className="font-bold text-accent-ink underline underline-offset-2" disabled={action.pending} onClick={() => void action.run(deleteDraft, "delete", concertErrorText)}>下書きごと消す</button>}
              で全部消せます。
            </p>}
            <FieldError id={`${row.key}-title-error`} message={fieldError("title")} />
            <label className={labelClass}>公演名<input className={fieldClass} value={row.title} aria-invalid={errorFor("title") || undefined} aria-describedby={describedBy("title")} onChange={(event) => { const value = event.currentTarget.value; changeRow(row.key, "title", (current) => ({ ...current, title: value })); }} /></label>
            <FieldError id={`${row.key}-date-error`} message={fieldError("date")} />
            <label className={labelClass}>公演日<input className={fieldClass} type="date" value={row.date} aria-invalid={errorFor("date") || undefined} aria-describedby={describedBy("date")} onChange={(event) => { const value = event.currentTarget.value; changeRow(row.key, "date", (current) => ({ ...current, date: value })); }} /></label>
            <div className="grid grid-cols-2 gap-3">
              <label className={labelClass}>開場<input className={fieldClass} type="time" value={row.doorsOpenAt} aria-invalid={errorFor("doorsOpenAt") || undefined} aria-describedby={describedBy("doorsOpenAt")} onChange={(event) => { const value = event.currentTarget.value; changeRow(row.key, "doorsOpenAt", (current) => ({ ...current, doorsOpenAt: value })); }} /></label>
              <label className={labelClass}>開演<input className={fieldClass} type="time" value={row.startsAt} aria-invalid={errorFor("startsAt") || undefined} aria-describedby={describedBy("startsAt")} onChange={(event) => { const value = event.currentTarget.value; changeRow(row.key, "startsAt", (current) => ({ ...current, startsAt: value })); }} /></label>
            </div>
            <FieldError id={`${row.key}-doorsOpenAt-error`} message={fieldError("doorsOpenAt")} />
            <FieldError id={`${row.key}-startsAt-error`} message={fieldError("startsAt")} />
            <FieldError id={`${row.key}-officialUrl-error`} message={fieldError("officialUrl")} />
            <label className={labelClass}>公演の公式サイトのURL<input className={fieldClass} type="url" value={row.officialUrl} aria-invalid={errorFor("officialUrl") || undefined} aria-describedby={describedBy("officialUrl")} onChange={(event) => { const value = event.currentTarget.value; changeRow(row.key, "officialUrl", (current) => ({ ...current, officialUrl: value })); }} /></label>
            <VenueFields row={row} data={data} error={fieldError("venue")} errorId={describedBy("venue")} invalid={errorFor("venue")} change={(update) => changeRow(row.key, "venue", update)} />
            <ArtistFields row={row} data={data} error={fieldError("artists")} change={(update) => changeRow(row.key, "artists", update)} />
          </section>;
        })}
        </section>
        </fieldset>

        <section id="draft-review" aria-labelledby="draft-review-heading" className="space-y-4 rounded-2xl bg-card p-4 scroll-mt-4">
          <div className="flex items-start gap-2">
            <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-full bg-secondary font-latin text-[11px] font-bold text-foreground">{reviewStepNumber}</span>
            <div>
              <h2 id="draft-review-heading" className="text-xl font-bold">確認</h2>
              <p className={`${detailClass} mt-1`}>入力した内容を確かめて、保存か確定に進みます。</p>
            </div>
          </div>
          {data.toursAvailable && <div className="rounded-2xl bg-secondary px-3 py-2 text-[13px]">
            <span className="font-bold text-muted-foreground">ツアー</span>
            <span className="ml-3 font-bold wrap-anywhere">{tourMode === "none" ? "ツアーなし" : tourMode === "existing" ? data.tours.find((tour) => tour.id === tourId)?.name ?? "登録済みのツアー" : tourName.trim() === "" ? "ツアー名未定" : tourName.trim()}</span>
          </div>}
          <ol className="grid gap-2">
            {orderedConcerts.map((row, index) => {
              const artists = artistNamesFor(row, data).join("・");
              return <li key={row.key} className="flex gap-3 rounded-2xl bg-secondary p-3 text-[13px]">
                <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-full bg-card font-latin text-[11px] font-bold">{index + 1}</span>
                <div className="min-w-0 flex-1">
                  <p className="font-bold wrap-anywhere">{concertTitleFor(row, previewTourName)}</p>
                  <p className="mt-0.5 text-muted-foreground">{reviewDateFor(row)}・{venueNameFor(row, data)}</p>
                  <p className="mt-0.5 text-muted-foreground">{reviewTimeFor(row)}・出演 {artists === "" ? "未入力" : artists}</p>
                  <p className="mt-0.5 wrap-anywhere text-muted-foreground">公式URL {row.officialUrl.trim() === "" ? "未入力" : row.officialUrl.trim()}</p>
                </div>
              </li>;
            })}
          </ol>
          {confirmUncertain && <p className="rounded-2xl bg-secondary p-3 text-[13px]">前の確定がサーバーに届いたか分かりません。入力はいま変えられません。通信できる状態で、もう一度「公演を確定する」を押してください。</p>}
          <Notice message={action.message === null ? null : action.message} />
          <div className="grid gap-3">
            <Button type="submit" aria-busy={action.pending && action.pendingAction === "save"} disabled={inputLocked}>
              {action.pending && action.pendingAction === "save" ? <ActionProgress>保存しています</ActionProgress> : "下書きを保存"}
            </Button>
            <Button variant="outline" aria-busy={action.pending && action.pendingAction === "confirm"} disabled={action.pending} onClick={() => void action.run(confirm, "confirm", concertErrorText)}>
              {action.pending && action.pendingAction === "confirm" ? <ActionProgress>確定しています</ActionProgress> : "公演を確定する"}
            </Button>
            {deletableDraftId !== null && <Button variant="outline" disabled={inputLocked} onClick={() => void action.run(deleteDraft, "delete", concertErrorText)}>下書きを消す</Button>}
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

function VenueFields({ row, data, error, errorId, invalid, change }: {
  row: ConcertRow; data: DraftData; error: string | null; errorId: string | undefined; invalid: boolean;
  change: (update: (row: ConcertRow) => ConcertRow) => void;
}) {
  return <fieldset className="space-y-3 rounded-2xl bg-secondary p-3">
    <legend className="px-1 text-[13px] font-bold">会場</legend>
    <FieldError id={errorId ?? `${row.key}-venue-error`} message={error} />
    <label className={labelClass}>会場の選択
      <select className={fieldClass} value={row.venueMode} aria-invalid={invalid || undefined} aria-describedby={errorId} onChange={(event) => { const value = event.currentTarget.value as VenueMode; change((current) => ({ ...current, venueMode: value })); }}>
        <option value="none">決まっていない</option>
        <option value="existing">登録済みから選ぶ</option>
        <option value="new">新しく入力する</option>
      </select>
    </label>
    {row.venueMode === "existing" && (data.venues.length === 0 ? <p className={detailClass}>登録済みの会場はありません。</p> : (
      <label className={labelClass}>登録済みの会場
        <select className={fieldClass} value={row.venueId} onChange={(event) => { const value = event.currentTarget.value; change((current) => ({ ...current, venueId: value })); }}>
          {data.venues.map((venue) => <option key={venue.id} value={venue.id}>{venue.name}</option>)}
        </select>
      </label>
    ))}
    {row.venueMode === "new" && <>
      <label className={labelClass}>会場名<input className={fieldClass} value={row.venueName} onChange={(event) => { const value = event.currentTarget.value; change((current) => ({ ...current, venueName: value })); }} /></label>
      <label className={labelClass}>最寄り駅<input className={fieldClass} value={row.nearestStation} onChange={(event) => { const value = event.currentTarget.value; change((current) => ({ ...current, nearestStation: value })); }} /></label>
      <label className={labelClass}>メモ<input className={fieldClass} value={row.venueMemo} onChange={(event) => { const value = event.currentTarget.value; change((current) => ({ ...current, venueMemo: value })); }} /></label>
    </>}
  </fieldset>;
}

function ArtistFields({ row, data, error, change }: {
  row: ConcertRow; data: DraftData; error: string | null;
  change: (update: (row: ConcertRow) => ConcertRow) => void;
}) {
  function updateEntries(update: (entries: ArtistEntry[]) => ArtistEntry[]) {
    change((current) => ({ ...current, artistEntries: update(current.artistEntries) }));
  }
  return <section className="space-y-3 rounded-2xl bg-secondary p-3" aria-label="アーティスト">
    <div className="flex items-center justify-between gap-2">
      <h3 className="text-[13px] font-bold">アーティスト</h3>
      <Button variant="outline" className="min-h-9 px-3 text-[13px]" onClick={() => updateEntries((entries) => [...entries, {
        key: newRequestId(), existing: data.artists.length > 0, artistId: data.artists[0]?.id ?? "", name: "",
      }])}>アーティストを足す</Button>
    </div>
    <FieldError id={`${row.key}-artists-error`} message={error} />
    {row.artistEntries.length === 0 && <p className={detailClass}>アーティストはあとで入力できます。</p>}
    {row.artistEntries.map((entry, index) => <div key={entry.key} className="space-y-2 border-t border-border/20 pt-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[13px] font-bold">{index + 1} 番目</p>
        <button type="button" className="min-h-9 rounded-full px-3 text-[13px] text-muted-foreground" onClick={() => updateEntries((entries) => entries.filter((item) => item.key !== entry.key))}>外す</button>
      </div>
      <label className={labelClass}>入力方法
        <select className={fieldClass} value={entry.existing ? "existing" : "new"} onChange={(event) => {
          const existing = event.currentTarget.value === "existing";
          updateEntries((entries) => entries.map((item) => item.key === entry.key ? { ...item, existing } : item));
        }}>
          <option value="existing" disabled={data.artists.length === 0}>登録済みから選ぶ</option>
          <option value="new">新しく入力する</option>
        </select>
      </label>
      {entry.existing ? (
        <label className={labelClass}>登録済みのアーティスト
          <select className={fieldClass} value={entry.artistId} onChange={(event) => {
            const artistId = event.currentTarget.value;
            updateEntries((entries) => entries.map((item) => item.key === entry.key ? { ...item, artistId } : item));
          }}>
            {data.artists.map((artist) => <option key={artist.id} value={artist.id}>{artist.name}</option>)}
          </select>
        </label>
      ) : (
        <label className={labelClass}>アーティスト名<input className={fieldClass} value={entry.name} onChange={(event) => {
          const name = event.currentTarget.value;
          updateEntries((entries) => entries.map((item) => item.key === entry.key ? { ...item, name } : item));
        }} /></label>
      )}
    </div>)}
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
    venueName: venue !== null && !("venueId" in venue) ? venue.name : "",
    nearestStation: venue !== null && !("venueId" in venue) ? venue.nearestStation ?? "" : "",
    venueMemo: venue !== null && !("venueId" in venue) ? venue.memo ?? "" : "",
    artistEntries: concert.artists.map((artist) => ({
      key: newRequestId(),
      existing: "artistId" in artist,
      artistId: "artistId" in artist ? artist.artistId : data.artists[0]?.id ?? "",
      name: "artistId" in artist ? "" : artist.name,
    })),
  };
}

function copiedRow(source: ConcertRow | null, data: DraftData): ConcertRow {
  const blank: ConcertRow = {
    key: newRequestId(), concertId: newRequestId(),
    title: "", date: "", doorsOpenAt: "", startsAt: "", officialUrl: "",
    venueMode: "none", venueId: data.venues[0]?.id ?? "", venueName: "", nearestStation: "", venueMemo: "", artistEntries: [],
  };
  if (source === null) return blank;
  return {
    ...blank,
    venueMode: source.venueMode,
    venueId: source.venueId,
    venueName: source.venueName,
    nearestStation: source.nearestStation,
    venueMemo: source.venueMemo,
    artistEntries: source.artistEntries.map((entry) => ({ ...entry, key: newRequestId() })),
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
