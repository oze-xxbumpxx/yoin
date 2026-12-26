import { useEffect, useRef, useState } from "react";
import type { FormEvent, MouseEvent } from "react";
import { useParams } from "react-router";
import { Button } from "../components/ui/button";
import { useAccount } from "./account-provider";
import { RegistrationError } from "./registration";
import type { Group, Member } from "./registration";
import {
  ActionProgress,
  detailClass,
  LoadError,
  Notice,
  RegistrationScreen,
  registrationMessage,
} from "./registration-screen";

const renameFailureMessage = "名前を変えられませんでした。時間をおいて、もう一度お試しください。";
const nameLengthMessage = "グループ名は1〜50字で入力してください。";

type GroupSettingsState = {
  groupId: string;
  group: Group;
  members: Member[];
};

export function GroupSettings() {
  const { groupId = "" } = useParams();
  const account = useAccount();
  const api = account?.api ?? null;
  const [screen, setScreen] = useState<GroupSettingsState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadCount, setReloadCount] = useState(0);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameInitialName, setRenameInitialName] = useState<string | null>(null);

  useEffect(() => {
    if (api === null || groupId === "") return;
    let active = true;
    setLoadError(null);
    void Promise.all([api.group(groupId), api.members(groupId)]).then(([group, members]) => {
      if (active) {
        setScreen({ groupId, group, members });
        setLoadError(null);
      }
    }).catch((error: unknown) => {
      if (active) setLoadError(registrationMessage(error));
    });
    return () => { active = false; };
  }, [api, groupId, reloadCount]);

  const current = screen?.groupId === groupId ? screen : null;
  const owner = current?.members.find((member) => member.isOwner) ?? null;
  const shared = current?.group.kind === "shared";

  async function renameGroup(name: string) {
    if (api === null) throw new Error("missing api");
    await api.renameGroup(groupId, { name });
  }

  function reloadGroup() {
    setReloadCount((count) => count + 1);
  }

  function closeRename() {
    setRenameOpen(false);
    setRenameInitialName(null);
  }

  function renamed() {
    closeRename();
    reloadGroup();
  }

  return (
    <RegistrationScreen title="グループの設定" group back>
      <LoadError message={loadError} />
      {current === null ? (
        loadError === null && <p className={detailClass}>読み込んでいます。</p>
      ) : !shared ? (
        <Notice message="自分用グループでは設定を開けません。" />
      ) : (
        <>
          <section className="space-y-3" aria-labelledby="group-settings-information">
            <h2 id="group-settings-information" className="text-[15px] font-bold">グループ情報</h2>
            <div className="overflow-hidden rounded-2xl bg-card">
              {current.group.isOwner ? (
                <button
                  type="button"
                  aria-label="グループ名を変える"
                  onClick={() => {
                    setRenameInitialName(current.group.name);
                    setRenameOpen(true);
                  }}
                  className="flex min-h-14 w-full min-w-0 items-center gap-3 border-b border-border px-4 text-left focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <span className="shrink-0 font-bold">グループ名</span>
                  <span className="min-w-0 flex-1 truncate text-right">{current.group.name}</span>
                  <span aria-hidden="true" className="shrink-0 text-muted-foreground">›</span>
                </button>
              ) : (
                <div className="flex min-h-14 min-w-0 items-center gap-3 border-b border-border px-4">
                  <span className="shrink-0 font-bold">グループ名</span>
                  <span className="min-w-0 flex-1 truncate text-right">{current.group.name}</span>
                </div>
              )}
              <div className="flex min-h-14 min-w-0 items-center gap-3 px-4">
                <span className="shrink-0 font-bold">オーナー</span>
                <span className="min-w-0 flex-1 truncate text-right">{owner?.displayName ?? "—"}</span>
              </div>
            </div>
          </section>
          <section className="space-y-3" aria-labelledby="group-settings-participation">
            <h2 id="group-settings-participation" className="text-[15px] font-bold">自分の参加</h2>
            <div className="flex min-h-16 min-w-0 items-center gap-3 rounded-2xl bg-card px-4 py-3">
              <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-secondary text-muted-foreground">
                <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="8" r="4" />
                  <path d="M5 20a7 7 0 0 1 14 0" />
                </svg>
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-bold">グループを抜ける</span>
                <span className="mt-1 block text-[13px] text-muted-foreground">自分だけが抜けます</span>
              </span>
              <span aria-hidden="true" className="shrink-0 text-muted-foreground">›</span>
            </div>
          </section>
          {current.group.isOwner && (
            <section className="space-y-3" aria-labelledby="group-settings-owner-actions">
              <h2 id="group-settings-owner-actions" className="text-[15px] font-bold">オーナーの操作</h2>
              <div className="border-t border-border pt-2">
                <p className="flex min-h-11 items-center justify-center font-bold text-destructive">グループを解散する</p>
              </div>
            </section>
          )}
        </>
      )}
      {renameOpen && renameInitialName !== null && (
        <RenameGroupSheet
          initialName={renameInitialName}
          rename={renameGroup}
          onClose={closeRename}
          onForbidden={reloadGroup}
          onSaved={renamed}
        />
      )}
    </RegistrationScreen>
  );
}

function RenameGroupSheet({ initialName, rename, onClose, onForbidden, onSaved }: {
  initialName: string;
  rename: (name: string) => Promise<void>;
  onClose: () => void;
  onForbidden: () => void;
  onSaved: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const [name, setName] = useState(initialName);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    const active = document.activeElement;
    restoreFocusRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
    if (!dialog.open) {
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
    }
    inputRef.current?.focus();
    inputRef.current?.select();
    return () => {
      const restoreFocus = restoreFocusRef.current;
      restoreFocusRef.current = null;
      if (restoreFocus?.isConnected) restoreFocus.focus();
    };
  }, []);

  function close() {
    if (!pending) onClose();
  }

  function clickBackdrop(event: MouseEvent<HTMLDialogElement>) {
    if (event.target !== event.currentTarget) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const inside = event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom;
    if (!inside) close();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const nextName = name.trim();
    if (nextName === initialName) {
      onClose();
      return;
    }
    const length = [...nextName].length;
    if (length < 1 || length > 50) {
      setMessage(nameLengthMessage);
      return;
    }
    setPending(true);
    setMessage(null);
    void rename(nextName).then(() => {
      onSaved();
    }).catch((error: unknown) => {
      setMessage(renameFailureMessage);
      if (error instanceof RegistrationError && error.code === "forbidden") onForbidden();
    }).finally(() => {
      setPending(false);
    });
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="group-rename-sheet-title"
      className="fixed inset-x-0 bottom-0 top-auto z-50 mx-auto max-h-[88dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-[28px] border-0 bg-card p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-foreground shadow-[0_-8px_32px_rgb(0_0_0/0.5)] backdrop:bg-black/60"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={clickBackdrop}
    >
      <form method="dialog" className="space-y-4" onSubmit={submit}>
        <div aria-hidden="true" className="mx-auto h-1.5 w-12 rounded-full bg-muted-foreground/30" />
        <div className="space-y-1">
          <h2 id="group-rename-sheet-title" className="text-2xl font-bold">グループ名を変える</h2>
          <p className="text-[13px] text-muted-foreground">メンバー全員の画面で変わります。</p>
        </div>
        <Notice message={message} />
        <div>
          <label htmlFor="group-rename-name" className="sr-only">グループ名</label>
          <input
            ref={inputRef}
            id="group-rename-name"
            value={name}
            disabled={pending}
            onChange={(event) => {
              setName(event.currentTarget.value);
              setMessage(null);
            }}
            className="block min-h-12 w-full min-w-0 rounded-2xl border border-input bg-background px-4 text-base font-normal shadow-inner focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60"
          />
          <p aria-live="polite" className="mt-1 text-right font-latin text-[13px] text-muted-foreground">{[...name].length} / 50</p>
        </div>
        <Button type="submit" className="w-full" aria-busy={pending} disabled={pending}>
          {pending ? <ActionProgress>保存しています</ActionProgress> : "保存する"}
        </Button>
      </form>
    </dialog>
  );
}
