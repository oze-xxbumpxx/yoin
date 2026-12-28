import { useEffect, useState, useSyncExternalStore } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Button } from "../components/ui/button";
import { ConcertArtEntryHeader } from "../components/ui/concert-art";
import { useAccount } from "./account-provider";
import { readLastGroup, selectOpeningGroup, writeLastGroup } from "./group-storage";
import { ActionProgress, Notice, PasskeyIcon, RegistrationScreen, registrationMessage, requirePasskeySupport } from "./registration-screen";

type RecoveryState = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; displayName: string };
type RecoveryRead = { token: string; held: boolean; result: { displayName: string } | null; promise: Promise<{ displayName: string }> };
type RecoveryProgress = { token: string };
type RecoveryReader = { readRecovery: (token: string) => Promise<{ displayName: string }> };

// 登録済みになるとSessionProviderが画面を作り直す。確定中だけ、読んだリンクと進行をここへ渡す。
let recoveryRead: RecoveryRead | null = null;
let recoveryProgress: RecoveryProgress | null = null;
const recoveryProgressListeners = new Set<() => void>();

function readRecoveryOnce(api: RecoveryReader, token: string) {
  if (recoveryRead?.token === token && (recoveryRead.held || recoveryRead.result === null)) return recoveryRead;
  const entry: RecoveryRead = { token, held: false, result: null, promise: api.readRecovery(token) };
  recoveryRead = entry;
  void entry.promise.then((result) => {
    entry.result = result;
  }, () => {
    if (recoveryRead === entry) recoveryRead = null;
  });
  return entry;
}

function holdRecoveryRead(token: string) {
  if (recoveryRead?.token === token) recoveryRead.held = true;
}

function releaseRecoveryRead(token: string) {
  if (recoveryRead?.token === token) recoveryRead.held = false;
}

function clearRecoveryRead(token: string) {
  if (recoveryRead?.token === token) recoveryRead = null;
}

function subscribeRecoveryProgress(listener: () => void) {
  recoveryProgressListeners.add(listener);
  return () => { recoveryProgressListeners.delete(listener); };
}

function readRecoveryProgress() {
  return recoveryProgress;
}

function writeRecoveryProgress(next: RecoveryProgress | null) {
  recoveryProgress = next;
  for (const listener of recoveryProgressListeners) listener();
}

function clearRecoveryProgress(token: string) {
  if (recoveryProgress?.token === token) writeRecoveryProgress(null);
}

export function Recovery() {
  const { token = "" } = useParams();
  const account = useAccount();
  const navigate = useNavigate();
  const cached = recoveryRead?.token === token && recoveryRead.held ? recoveryRead.result : null;
  const [state, setState] = useState<RecoveryState>(() => cached === null ? { status: "loading" } : { status: "ready", displayName: cached.displayName });
  const api = account?.api;
  const progress = useSyncExternalStore(subscribeRecoveryProgress, readRecoveryProgress, readRecoveryProgress);
  const currentProgress = progress?.token === token ? progress : null;
  const pending = currentProgress !== null;
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!api) return;
    let active = true;
    const entry = readRecoveryOnce(api, token);
    if (entry.result !== null) {
      setState({ status: "ready", displayName: entry.result.displayName });
    } else {
      setState({ status: "loading" });
      entry.promise.then((recovery) => {
        if (active) setState({ status: "ready", displayName: recovery.displayName });
      }).catch((error: unknown) => {
        if (active) setState({ status: "error", message: registrationMessage(error) });
      });
    }
    return () => { active = false; };
  }, [api, token]);

  const description = state.status === "ready"
    ? `${state.displayName} さんのアカウントに、新しいパスキーを登録します。古いパスキーと他の端末のログインは使えなくなります。`
    : "新しいパスキーを登録すると、古いパスキーと他の端末のログインは使えなくなります。";
  return (
    <RegistrationScreen title="もう一度ログインする" header={<ConcertArtEntryHeader artwork="jade" title="もう一度ログインする" description={description} />}>
      {state.status === "loading" && <p className="text-[13px] text-muted-foreground">リンクを確かめています。</p>}
      {state.status === "error" && <>
        <Notice message={state.message} />
        <Button asChild className="w-full"><Link to="/login">ログインへ</Link></Button>
      </>}
      {state.status === "ready" && (
        <div className="space-y-4">
          <p className="flex items-center gap-3 rounded-xl bg-secondary px-4 py-3 text-[13px] text-muted-foreground"><svg aria-hidden="true" viewBox="0 0 24 24" className="size-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><path d="M12 16v-5" /><path d="M12 8h.01" /></svg>このリンクは発行から24時間有効です。</p>
          <div className="rounded-md bg-card p-4">
            <p className="text-[13px] text-muted-foreground">表示名</p>
            <p className="mt-1 text-xl font-bold wrap-anywhere">{state.displayName}</p>
          </div>
          <Notice message={message} />
          <Button className="w-full" type="button" aria-busy={pending} disabled={!account || account.loading || pending} onClick={() => {
            if (!account || pending) return;
            holdRecoveryRead(token);
            writeRecoveryProgress({ token });
            setMessage(null);
            void (async () => {
              try {
                requirePasskeySupport();
                try {
                  await account.api.registerPasskey();
                } catch (error) {
                  const result = await account.api.completeRecovery(token).catch(() => ({ recovered: false }));
                  if (!result.recovered) throw error;
                }
                const refreshed = await account.refresh();
                if (refreshed?.kind === "registered") {
                  // 復旧は終わっている。グループが読めなければログイン画面で読み直す。
                  const groups = await account.api.groups().catch(() => null);
                  const group = groups === null ? null : selectOpeningGroup(groups, readLastGroup(refreshed.user.userId));
                  if (group !== null) writeLastGroup(refreshed.user.userId, group.id);
                  await navigate(group ? `/groups/${encodeURIComponent(group.id)}` : "/login", { replace: true });
                  clearRecoveryRead(token);
                }
                releaseRecoveryRead(token);
                clearRecoveryProgress(token);
              } catch (error) {
                releaseRecoveryRead(token);
                clearRecoveryProgress(token);
                setMessage(registrationMessage(error));
              }
            })();
          }}>{pending ? <ActionProgress>パスキーを登録しています</ActionProgress> : <><PasskeyIcon />パスキーを登録して戻る</>}</Button>
        </div>
      )}
    </RegistrationScreen>
  );
}
