import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Link, useNavigate, useParams } from "react-router";
import { AutoGrowTextarea } from "../components/ui/auto-grow-textarea";
import { Button } from "../components/ui/button";
import { removeConcertDetailCache } from "./app-cache";
import { concertErrorText, useCatalogApi } from "./concert-screen-utils";
import { HistoryBackButton } from "./history-back-button";
import { NavigationBlocker } from "./navigation-blocker";
import type { LeaveBlocker } from "./navigation-blocker";
import { RegistrationError } from "./registration";
import type { ConcertDetail, Setlist, SetlistCurrent, SetlistItem, SetlistItemInput } from "./registration";
import { ActionProgress, detailClass, fieldClass, labelClass, newRequestId, LoadError, Notice, RegistrationScreen, useAction } from "./registration-screen";
import { parseSetlistPaste } from "./setlist-paste";
import { useSession } from "./session-provider";
import { formatJapanShortDateTime } from "./ticket-utils";

const itemLimit = 100;

type LoadedSetlist = { concert: ConcertDetail; setlist: Setlist };
type EditableItem = { key: string; title: string; note: string; artistId: string | null };
type SetlistMeta = { updatedBy: string | null; updatedAt: string | null };

function inputItem(item: SetlistItem | SetlistItemInput): SetlistItemInput {
  return { title: item.title, note: item.note, artistId: item.artistId };
}

function editableItems(items: SetlistItem[]): EditableItem[] {
  return items.map((item) => ({ key: item.id, title: item.title, note: item.note ?? "", artistId: item.artistId }));
}

function normalizedItems(items: EditableItem[]): SetlistItemInput[] {
  return items.map((item) => ({
    title: item.title.trim(),
    note: item.note.trim() === "" ? null : item.note.trim(),
    artistId: item.artistId,
  }));
}

function sameItems(left: SetlistItemInput[], right: SetlistItemInput[]) {
  return left.length === right.length && left.every((item, index) => {
    const other = right[index];
    return other !== undefined && item.title === other.title && item.note === other.note && item.artistId === other.artistId;
  });
}

export function SetlistScreen() {
  const { groupId = "", concertId = "" } = useParams();
  const api = useCatalogApi();
  const [data, setData] = useState<LoadedSetlist | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    if (api === null) return;
    let active = true;
    setData(null);
    setLoadError(null);
    setMissing(false);
    void Promise.all([api.concert(groupId, concertId), api.setlist(groupId, concertId)]).then(([concert, setlist]) => {
      if (active) { setData({ concert, setlist }); setLoadError(null); }
    }).catch((error: unknown) => {
      if (!active) return;
      if (error instanceof RegistrationError && error.code === "not_found") setMissing(true);
      else setLoadError(concertErrorText(error));
    });
    return () => { active = false; };
  }, [api, groupId, concertId]);

  if (missing) return <MissingConcert groupId={groupId} />;
  if (loadError !== null) return <RegistrationScreen title="セトリ" group back><LoadError message={loadError} /></RegistrationScreen>;
  if (api === null || data === null) return <RegistrationScreen title="セトリ" group back><p className={detailClass}>読み込んでいます。</p></RegistrationScreen>;
  return <SetlistForm key={concertId} groupId={groupId} concertId={concertId} data={data} api={api} />;
}

function MissingConcert({ groupId }: { groupId: string }) {
  const navigate = useNavigate();
  useEffect(() => {
    const timer = window.setTimeout(() => void navigate(`/groups/${groupId}/concerts`, { replace: true }), 1200);
    return () => window.clearTimeout(timer);
  }, [navigate, groupId]);
  return (
    <RegistrationScreen title="セトリ" group back>
      <Notice message="公演が見つかりません。すでに削除されている可能性があります。公演一覧へ戻ります。" />
      <Button asChild className="w-full"><Link to={`/groups/${groupId}/concerts`}>公演一覧へ戻る</Link></Button>
    </RegistrationScreen>
  );
}

function SetlistForm({ groupId, concertId, data, api }: {
  groupId: string;
  concertId: string;
  data: LoadedSetlist;
  api: NonNullable<ReturnType<typeof useCatalogApi>>;
}) {
  const [rows, setRows] = useState<EditableItem[]>(() => editableItems(data.setlist.items));
  const [savedItems, setSavedItems] = useState<SetlistItemInput[]>(() => data.setlist.items.map(inputItem));
  const [version, setVersion] = useState(data.setlist.version);
  const [meta, setMeta] = useState<SetlistMeta>({ updatedBy: data.setlist.updatedBy, updatedAt: data.setlist.updatedAt });
  const [mode, setMode] = useState<"read" | "edit">(() => data.setlist.items.length > 0 ? "read" : "edit");
  const [pasteText, setPasteText] = useState("");
  const [openRows, setOpenRows] = useState<ReadonlySet<string>>(new Set());
  const [pasteMessage, setPasteMessage] = useState<string | null>(null);
  const [addedKeys, setAddedKeys] = useState<ReadonlySet<string>>(new Set());
  const list = useRef<HTMLOListElement>(null);
  const editButton = useRef<HTMLButtonElement | null>(null);
  const focusAfterSwitch = useRef<"read" | "edit" | null>(null);
  const [conflict, setConflict] = useState<SetlistCurrent | null>(null);
  const queryClient = useQueryClient();
  const session = useSession();
  const action = useAction<"save">();
  const [heading, setHeading] = useState<HTMLHeadingElement | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const itemsDirty = !sameItems(normalizedItems(rows), savedItems);
  const dirty = itemsDirty || pasteText.trim() !== "";

  useEffect(() => {
    if (itemsDirty) setSavedMessage(null);
  }, [itemsDirty]);

  useEffect(() => {
    if (!dirty) return;
    const confirmUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", confirmUnload);
    return () => window.removeEventListener("beforeunload", confirmUnload);
  }, [dirty]);

  useEffect(() => {
    const target = focusAfterSwitch.current;
    if (target === null || target !== mode) return;
    focusAfterSwitch.current = null;
    if (target === "read") {
      editButton.current?.focus();
      return;
    }
    const firstField = list.current?.querySelector<HTMLElement>("textarea") ?? null;
    (firstField ?? heading)?.focus();
  }, [mode, heading]);

  function startEditing() {
    focusAfterSwitch.current = "edit";
    setMode("edit");
  }

  function updateRow(key: string, patch: Partial<Omit<EditableItem, "key">>) {
    setRows((items) => items.map((item) => item.key === key ? { ...item, ...patch } : item));
  }

  function addRow() {
    if (rows.length >= itemLimit) return;
    const key = newRequestId();
    // iPhoneは押した処理の中で焦点を移さないとキーボードを出さないため、行をすぐ描く。
    flushSync(() => {
      setRows((items) => [...items, { key, title: "", note: "", artistId: null }]);
      setAddedKeys(new Set([key]));
    });
    list.current?.querySelector<HTMLTextAreaElement>(`[data-row="${key}"] textarea`)?.focus();
  }

  function removeRow(key: string) {
    setRows((items) => items.filter((item) => item.key !== key));
  }

  function moveRow(key: string, offset: -1 | 1) {
    setRows((items) => {
      const index = items.findIndex((item) => item.key === key);
      const destination = index + offset;
      if (index < 0 || destination < 0 || destination >= items.length) return items;
      const next = [...items];
      const [item] = next.splice(index, 1);
      if (item === undefined) return items;
      next.splice(destination, 0, item);
      return next;
    });
  }

  function addPastedItems() {
    const parsed = parseSetlistPaste(pasteText);
    if (parsed.items.length === 0) {
      setPasteMessage("貼り付けた文から曲目が見つかりませんでした。");
      return;
    }
    const capacity = Math.max(0, itemLimit - rows.length);
    const accepted = parsed.items.slice(0, capacity);
    const omitted = parsed.truncatedCount + parsed.items.length - accepted.length;
    if (accepted.length > 0) {
      const added = accepted.map((item) => ({ key: newRequestId(), title: item.title, note: item.note ?? "", artistId: null }));
      setRows((items) => [...items, ...added]);
      setAddedKeys(new Set(added.map((item) => item.key)));
    }
    if (accepted.length === 0) setPasteMessage("曲目は100曲までです。これ以上は追加できません。");
    else if (omitted > 0) setPasteMessage(`曲目は100曲までです。${omitted}件は追加できませんでした。`);
    else {
      setPasteMessage(null);
      setPasteText("");
    }
  }

  function saveError(error: unknown) {
    if (error instanceof RegistrationError && error.code === "stale_version" && error.current !== null) {
      const current = error.current;
      setVersion(current.version);
      setSavedItems(current.items.map(inputItem));
      setConflict(current);
      return "ほかの画面で内容が変わっています。保存されている曲目と比べて、残す曲目を選んでください。";
    }
    return concertErrorText(error);
  }

  async function save() {
    const saved = await api.saveSetlist(groupId, concertId, { version, items: normalizedItems(rows) });
    if (session !== null) removeConcertDetailCache(queryClient, session, groupId, concertId);
    // 行のkeyを保つ。作り直すと開いていた詳細が閉じて、画面が上へずれる。
    setRows(editableItems(saved.items).map((item, index) => ({ ...item, key: rows[index]?.key ?? item.key })));
    setSavedItems(saved.items.map(inputItem));
    setVersion(saved.version);
    setMeta({ updatedBy: saved.updatedBy, updatedAt: saved.updatedAt });
    setConflict(null);
    setSavedMessage("保存しました");
    if (saved.items.length > 0 && pasteText.trim() === "") {
      focusAfterSwitch.current = "read";
      setMode("read");
    }
  }

  function useOwnItems() {
    setConflict(null);
    action.setMessage(null);
  }

  function useCurrentItems() {
    if (conflict === null) return;
    setRows(conflict.items.map((item) => ({ key: item.id, title: item.title, note: item.note ?? "", artistId: item.artistId })));
    setConflict(null);
    action.setMessage(null);
  }

  return (
    <NavigationBlocker when={dirty}>{(blocker) => (
    <RegistrationScreen title="セトリ" group header={<SetlistHeader groupId={groupId} concertId={concertId} headingRef={setHeading} mode={mode} onEdit={startEditing} editButtonRef={editButton} pending={action.pending} disabled={action.pending || conflict !== null || !itemsDirty} />}>
      <form id="setlist-form" method="post" className="space-y-5" onSubmit={(event) => {
        event.preventDefault();
        if (mode !== "edit" || conflict !== null) return;
        void action.run(save, "save", saveError);
      }}>
        <div className="space-y-2">
          <h2 className="text-xl font-extrabold tracking-tight wrap-anywhere">{data.concert.title}</h2>
          {meta.updatedBy !== null && meta.updatedAt !== null
            && <p className={detailClass}>最後に保存: {meta.updatedBy}・<time dateTime={meta.updatedAt}>{formatJapanShortDateTime(meta.updatedAt)}</time></p>}
        </div>
        <Notice message={action.message} />
        <p role="status" className="text-[13px] font-bold text-accent-ink">{savedMessage ?? ""}</p>
        {conflict !== null && <section aria-labelledby="setlist-conflict" className="space-y-4 rounded-2xl bg-accent-soft p-4">
          <div>
            <h2 id="setlist-conflict" className="font-bold text-accent-ink">ほかの変更と重なっています</h2>
            <p className="mt-1 text-[13px] text-accent-ink">自分が入れていた曲目は残っています。ほかの人が保存した曲目と比べて、残す曲目を選んでください。</p>
          </div>
          <div className="grid gap-3">
            <ConflictItems title="自分が入れていた曲目" items={normalizedItems(rows)} artists={data.concert.artists} />
            <ConflictItems title="保存されている曲目" items={conflict.items.map(inputItem)} artists={data.concert.artists} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Button variant="outline" onClick={useOwnItems}>自分の曲目を使う</Button>
            <Button variant="outline" onClick={useCurrentItems}>保存されている曲目を使う</Button>
          </div>
        </section>}
        {mode === "read" ? <SetlistReadItems items={savedItems} artists={data.concert.artists} /> : <>
        <section aria-labelledby="setlist-items" className="space-y-4">
          <h2 id="setlist-items" className="sr-only">曲目</h2>
          {rows.length >= itemLimit && <p className="rounded-xl bg-secondary px-3 py-2 text-[13px]">曲目は100曲までです。</p>}
          {rows.length === 0 ? <p className={detailClass}>曲目はまだありません。</p> : (
            <ol ref={list}>
              {rows.map((row, index) => <li
                key={row.key}
                data-row={row.key}
                className={addedKeys.has(row.key) ? "row-added py-1.5" : "py-1.5"}
                // 並べ替えで行が動くと光り直すので、光り終えたら印を外す。
                onAnimationEnd={() => setAddedKeys((current) => new Set([...current].filter((key) => key !== row.key)))}
              >
                <div className="flex items-center gap-4">
                  <span aria-hidden="true" className="w-7 shrink-0 font-latin text-lg font-bold text-muted-foreground">{String(index + 1).padStart(2, "0")}</span>
                  <AutoGrowTextarea
                    aria-label={`${index + 1}曲目の曲名`}
                    className="min-h-11 min-w-0 flex-1 scroll-mb-28 resize-none overflow-hidden border-b border-border bg-transparent py-2 text-lg font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    rows={1}
                    value={row.title}
                    disabled={action.pending}
                    onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }}
                    onChange={(event) => updateRow(row.key, { title: event.currentTarget.value.replace(/[\r\n]+/gu, " ") })}
                  />
                  <button type="button" aria-label={`${index + 1}曲目の詳細と並べ替え`} aria-expanded={openRows.has(row.key)} className="grid size-11 shrink-0 place-items-center rounded-full text-lg font-bold text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring" onClick={() => setOpenRows((current) => {
                    const next = new Set(current);
                    if (!next.delete(row.key)) next.add(row.key);
                    return next;
                  })}>…</button>
                </div>
                <div className="ml-11" hidden={!openRows.has(row.key)}>
                  <div className="grid gap-3 pb-3 pt-1">
                    <label className={labelClass}>メモ
                      <input className={fieldClass} aria-label={`${index + 1}曲目のメモ`} value={row.note} disabled={action.pending} onChange={(event) => updateRow(row.key, { note: event.currentTarget.value })} />
                    </label>
                    <label className={labelClass}>アーティスト
                      <select className={fieldClass} aria-label={`${index + 1}曲目のアーティスト`} value={row.artistId ?? ""} disabled={action.pending} onChange={(event) => updateRow(row.key, { artistId: event.currentTarget.value === "" ? null : event.currentTarget.value })}>
                        <option value="">選ばない</option>
                        {data.concert.artists.map((artist) => <option key={artist.id} value={artist.id}>{artist.name}</option>)}
                      </select>
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      <Button variant="outline" className="min-h-11 px-2 text-[13px]" aria-label={`${index + 1}曲目を上へ`} disabled={index === 0 || action.pending} onClick={() => moveRow(row.key, -1)}>上へ</Button>
                      <Button variant="outline" className="min-h-11 px-2 text-[13px]" aria-label={`${index + 1}曲目を下へ`} disabled={index === rows.length - 1 || action.pending} onClick={() => moveRow(row.key, 1)}>下へ</Button>
                      <button type="button" className="min-h-11 rounded-full px-2 text-[13px] font-bold text-muted-foreground" disabled={action.pending} onClick={() => removeRow(row.key)}>削除</button>
                    </div>
                  </div>
                </div>
              </li>)}
            </ol>
          )}
          <Button variant="outline" className="min-h-14 w-full rounded-2xl text-base" disabled={rows.length >= itemLimit || action.pending} onClick={addRow}><span aria-hidden="true" className="text-xl leading-none">+</span>曲を追加</Button>
        </section>
        <details className="rounded-2xl">
          <summary data-press-kind="row" className="flex min-h-11 cursor-pointer items-center justify-center font-bold focus-visible:outline-2 focus-visible:outline-ring">まとめて貼り付ける</summary>
          <div className="space-y-3 pt-2">
            <p className={detailClass}>1行に1曲ずつ貼ります。</p>
            <label className={labelClass}>貼り付け文
              <textarea placeholder={"1. 曲名\n2. 曲名"} className={`${fieldClass} min-h-32 py-3`} value={pasteText} disabled={action.pending} onChange={(event) => setPasteText(event.currentTarget.value)} />
            </label>
            <Button variant="outline" disabled={action.pending || pasteText.trim() === ""} onClick={addPastedItems}>分けて曲目に追加</Button>
            {pasteMessage !== null && <p className="rounded-xl bg-secondary px-3 py-2 text-[13px]">{pasteMessage}</p>}
          </div>
        </details>
        </>}
        <SetlistLeaveDialog blocker={blocker} fallbackFocus={heading} />
      </form>
    </RegistrationScreen>
    )}</NavigationBlocker>
  );
}

function SetlistReadItems({ items, artists }: { items: SetlistItemInput[]; artists: ConcertDetail["artists"] }) {
  const artistNames = new Map(artists.map((artist) => [artist.id, artist.name]));
  return (
    <section aria-labelledby="setlist-read-items">
      <h2 id="setlist-read-items" className="sr-only">曲目</h2>
      <ol>
        {items.map((item, index) => {
          const detailParts = [
            item.note,
            item.artistId === null ? null : artistNames.get(item.artistId) ?? "外れたアーティスト",
          ].filter((part): part is string => part !== null && part !== "");
          return <li key={`${index}-${item.title}`} className="flex gap-4 border-b border-border py-3 last:border-b-0">
            <span aria-hidden="true" className="w-7 shrink-0 font-latin text-lg font-bold text-muted-foreground">{String(index + 1).padStart(2, "0")}</span>
            <div className="min-w-0 flex-1">
              <p className="wrap-anywhere py-1 text-lg font-medium">{item.title}</p>
              {detailParts.length > 0 && <p className={`${detailClass} wrap-anywhere pb-1`}>{detailParts.join("・")}</p>}
            </div>
          </li>;
        })}
      </ol>
    </section>
  );
}

function SetlistHeader({ groupId, concertId, headingRef, mode, onEdit, editButtonRef, pending, disabled }: {
  groupId: string;
  concertId: string;
  headingRef: (heading: HTMLHeadingElement | null) => void;
  mode: "read" | "edit";
  onEdit: () => void;
  editButtonRef: { current: HTMLButtonElement | null };
  pending: boolean;
  disabled: boolean;
}) {
  return (
    <div className="grid grid-cols-[44px_1fr_auto] items-center gap-2">
      <HistoryBackButton fallback={`/groups/${encodeURIComponent(groupId)}/concerts/${encodeURIComponent(concertId)}`} replaceFallback />
      <h1 ref={headingRef} tabIndex={-1} className="text-lg font-bold focus-visible:outline-none">セトリ</h1>
      {mode === "read" ? (
        <Button ref={editButtonRef} className="min-w-16 rounded-xl px-3 text-[13px]" onClick={onEdit}>編集</Button>
      ) : (
        <Button form="setlist-form" type="submit" className="min-w-16 rounded-xl px-3 text-[13px]" aria-busy={pending} disabled={disabled}>
          {pending ? <ActionProgress><span className="sr-only">保存しています</span></ActionProgress> : "保存"}
        </Button>
      )}
    </div>
  );
}

function SetlistLeaveDialog({ blocker, fallbackFocus }: { blocker: LeaveBlocker; fallbackFocus: HTMLHeadingElement | null }) {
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
      aria-labelledby="setlist-leave"
      aria-describedby="setlist-leave-description"
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-sm overflow-y-auto rounded-lg border-0 bg-card p-4 text-foreground shadow-[0_8px_24px_rgb(0_0_0/0.5)] backdrop:bg-black/60"
      onCancel={(event) => {
        event.preventDefault();
        blocker.reset();
      }}
    >
      <div className="space-y-3">
        <h2 id="setlist-leave" className="font-bold">保存していない曲目は消えます</h2>
        <p id="setlist-leave-description" className="text-[13px]">この画面を離れると、保存していない曲目は残りません。離れますか。</p>
        <div className="grid grid-cols-2 gap-3">
          <Button ref={stayButtonRef} variant="outline" onClick={() => blocker.reset()}>この画面に残る</Button>
          <Button onClick={() => blocker.proceed()}>離れる</Button>
        </div>
      </div>
    </dialog>
  );
}

function ConflictItems({ title, items, artists }: { title: string; items: SetlistItemInput[]; artists: ConcertDetail["artists"] }) {
  const artistNames = new Map(artists.map((artist) => [artist.id, artist.name]));
  return (
    <section aria-label={title} className="rounded-2xl bg-card p-3">
      <h3 className="text-[13px] font-bold">{title}</h3>
      {items.length === 0 ? <p className={`${detailClass} mt-2`}>曲目はありません。</p> : (
        <ol className="mt-2 space-y-1 text-[13px]">
          {items.map((item, index) => <li key={`${index}-${item.title}`}>
            {index + 1}. {item.title}
            {item.note !== null && `（${item.note}）`}
            {item.artistId !== null && `・${artistNames.get(item.artistId) ?? "外れたアーティスト"}`}
          </li>)}
        </ol>
      )}
    </section>
  );
}
