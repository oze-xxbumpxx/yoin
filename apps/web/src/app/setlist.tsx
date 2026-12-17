import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Button } from "../components/ui/button";
import { concertErrorText, useCatalogApi } from "./concert-screen-utils";
import { NavigationBlocker } from "./navigation-blocker";
import type { LeaveBlocker } from "./navigation-blocker";
import { RegistrationError } from "./registration";
import type { ConcertDetail, Setlist, SetlistCurrent, SetlistItem, SetlistItemInput } from "./registration";
import { ActionProgress, detailClass, fieldClass, labelClass, newRequestId, Notice, RegistrationScreen, useAction } from "./registration-screen";
import { parseSetlistPaste } from "./setlist-paste";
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
  if (loadError !== null) return <RegistrationScreen title="セトリ" group back><Notice message={loadError} /></RegistrationScreen>;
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
      <Notice message="公演が見つかりません。すでに消されている可能性があります。公演一覧へ戻ります。" />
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
  const [pasteText, setPasteText] = useState("");
  const [pasteMessage, setPasteMessage] = useState<string | null>(null);
  const [conflict, setConflict] = useState<SetlistCurrent | null>(null);
  const action = useAction<"save">();
  const [heading, setHeading] = useState<HTMLHeadingElement | null>(null);
  const dirty = !sameItems(normalizedItems(rows), savedItems) || pasteText.trim() !== "";

  useEffect(() => {
    if (!dirty) return;
    const confirmUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", confirmUnload);
    return () => window.removeEventListener("beforeunload", confirmUnload);
  }, [dirty]);

  function updateRow(key: string, patch: Partial<Omit<EditableItem, "key">>) {
    setRows((items) => items.map((item) => item.key === key ? { ...item, ...patch } : item));
  }

  function addRow() {
    if (rows.length >= itemLimit) return;
    setRows((items) => [...items, { key: newRequestId(), title: "", note: "", artistId: null }]);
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
      setRows((items) => [...items, ...accepted.map((item) => ({ key: newRequestId(), title: item.title, note: item.note ?? "", artistId: null }))]);
    }
    if (accepted.length === 0) setPasteMessage("曲目は100曲までです。これ以上足せません。");
    else if (omitted > 0) setPasteMessage(`曲目は100曲までです。${omitted}件は足せませんでした。`);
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
      return "ほかの画面で内容が変わっています。今の版と比べて、残す曲目を選んでください。";
    }
    return concertErrorText(error);
  }

  async function save() {
    const saved = await api.saveSetlist(groupId, concertId, { version, items: normalizedItems(rows) });
    setRows(editableItems(saved.items));
    setSavedItems(saved.items.map(inputItem));
    setVersion(saved.version);
    setMeta({ updatedBy: saved.updatedBy, updatedAt: saved.updatedAt });
    setConflict(null);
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
    <RegistrationScreen title={`${data.concert.title}のセトリ`} headingRef={setHeading} group back>
      <form method="post" className="space-y-4" onSubmit={(event) => {
        event.preventDefault();
        if (conflict !== null) return;
        void action.run(save, "save", saveError);
      }}>
        {meta.updatedBy !== null && meta.updatedAt !== null
          ? <p className={detailClass}>最後に保存: {meta.updatedBy}・<time dateTime={meta.updatedAt}>{formatJapanShortDateTime(meta.updatedAt)}</time></p>
          : <p className={detailClass}>まだ保存されていません。</p>}
        {conflict !== null && <section aria-labelledby="setlist-conflict" className="space-y-4 rounded-md bg-accent-soft p-4">
          <div>
            <h2 id="setlist-conflict" className="font-bold text-accent-ink">ほかの変更と重なっています</h2>
            <p className="mt-1 text-[13px] text-accent-ink">自分が入れていた曲目は残っています。サーバーに保存された今の版と比べて、残す曲目を選んでください。</p>
          </div>
          <div className="grid gap-3">
            <ConflictItems title="自分が入れていた曲目" items={normalizedItems(rows)} artists={data.concert.artists} />
            <ConflictItems title={`今の版の曲目（版${conflict.version}）`} items={conflict.items.map(inputItem)} artists={data.concert.artists} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Button variant="outline" onClick={useOwnItems}>自分の曲目を使う</Button>
            <Button variant="outline" onClick={useCurrentItems}>今の版の曲目を使う</Button>
          </div>
        </section>}
        <section aria-labelledby="setlist-items" className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 id="setlist-items" className="text-xl font-bold">曲目</h2>
            <Button variant="outline" className="min-h-9 px-3 text-[13px]" disabled={rows.length >= itemLimit || action.pending} onClick={addRow}>曲を足す</Button>
          </div>
          {rows.length >= itemLimit && <p className="rounded-md bg-secondary px-3 py-2 text-[13px]">曲目は100曲までです。</p>}
          {rows.length === 0 ? <p className={detailClass}>曲目はまだありません。</p> : (
            <ol className="space-y-3">
              {rows.map((row, index) => <li key={row.key} className="space-y-3 rounded-md bg-card p-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[13px] font-bold">{index + 1}曲目</p>
                  <button type="button" className="min-h-9 rounded-full px-3 text-[13px] text-muted-foreground" disabled={action.pending} onClick={() => removeRow(row.key)}>消す</button>
                </div>
                <label className={labelClass}>曲名
                  <input className={fieldClass} aria-label={`${index + 1}曲目の曲名`} value={row.title} disabled={action.pending} onChange={(event) => updateRow(row.key, { title: event.currentTarget.value })} />
                </label>
                <label className={labelClass}>メモ
                  <input className={fieldClass} aria-label={`${index + 1}曲目のメモ`} value={row.note} disabled={action.pending} onChange={(event) => updateRow(row.key, { note: event.currentTarget.value })} />
                </label>
                <label className={labelClass}>アーティスト
                  <select className={fieldClass} aria-label={`${index + 1}曲目のアーティスト`} value={row.artistId ?? ""} disabled={action.pending} onChange={(event) => updateRow(row.key, { artistId: event.currentTarget.value === "" ? null : event.currentTarget.value })}>
                    <option value="">選ばない</option>
                    {data.concert.artists.map((artist) => <option key={artist.id} value={artist.id}>{artist.name}</option>)}
                  </select>
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <Button variant="outline" className="min-h-9 px-3 text-[13px]" aria-label={`${index + 1}曲目を上へ`} disabled={index === 0 || action.pending} onClick={() => moveRow(row.key, -1)}>上へ</Button>
                  <Button variant="outline" className="min-h-9 px-3 text-[13px]" aria-label={`${index + 1}曲目を下へ`} disabled={index === rows.length - 1 || action.pending} onClick={() => moveRow(row.key, 1)}>下へ</Button>
                </div>
              </li>)}
            </ol>
          )}
        </section>
        <section aria-labelledby="setlist-paste" className="space-y-3 rounded-md bg-card p-4">
          <h2 id="setlist-paste" className="text-xl font-bold">まとめて貼る</h2>
          <label className={labelClass}>貼り付け文
            <textarea className={`${fieldClass} min-h-32 py-3`} value={pasteText} disabled={action.pending} onChange={(event) => setPasteText(event.currentTarget.value)} />
          </label>
          <Button variant="outline" disabled={action.pending || pasteText.trim() === ""} onClick={addPastedItems}>分けて曲目に足す</Button>
          {pasteMessage !== null && <p className="rounded-md bg-secondary px-3 py-2 text-[13px]">{pasteMessage}</p>}
        </section>
        <Notice message={action.message} />
        <SetlistLeaveDialog blocker={blocker} fallbackFocus={heading} />
        <Button type="submit" className="w-full" aria-busy={action.pending} disabled={action.pending || conflict !== null}>
          {action.pending ? <ActionProgress>保存しています</ActionProgress> : "セトリを保存"}
        </Button>
      </form>
    </RegistrationScreen>
    )}</NavigationBlocker>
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
    <section aria-label={title} className="rounded-md bg-card p-3">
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
