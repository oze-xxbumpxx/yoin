import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Button } from "../components/ui/button";
import { ConcertArtEntryHeader } from "../components/ui/concert-art";
import { useAccount } from "./account-provider";
import { readLastGroup, selectOpeningGroup, writeLastGroup } from "./group-storage";
import { ActionProgress, Notice, PasskeyIcon, RegistrationScreen, registrationMessage, requirePasskeySupport, useAction } from "./registration-screen";

type RecoveryState = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; displayName: string };

export function Recovery() {
  const { token = "" } = useParams();
  const account = useAccount();
  const navigate = useNavigate();
  const action = useAction();
  const [state, setState] = useState<RecoveryState>({ status: "loading" });
  const api = account?.api;

  useEffect(() => {
    if (!api) return;
    let active = true;
    setState({ status: "loading" });
    api.readRecovery(token).then((recovery) => {
      if (active) setState({ status: "ready", displayName: recovery.displayName });
    }).catch((error: unknown) => {
      if (active) setState({ status: "error", message: registrationMessage(error) });
    });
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
          <Notice message={action.message} />
          <Button className="w-full" type="button" aria-busy={action.pending} disabled={!account || account.loading || action.pending} onClick={() => {
            if (!account) return;
            void action.run(async () => {
              requirePasskeySupport();
              try {
                await account.api.registerPasskey();
              } catch (error) {
                const result = await account.api.completeRecovery(token).catch(() => ({ recovered: false }));
                if (!result.recovered) throw error;
              }
              const refreshed = await account.refresh();
              if (refreshed?.kind !== "registered") return;
              const groups = await account.api.groups();
              const group = selectOpeningGroup(groups, readLastGroup(refreshed.user.userId));
              if (group !== null) writeLastGroup(refreshed.user.userId, group.id);
              await navigate(group ? `/groups/${encodeURIComponent(group.id)}` : "/login", { replace: true });
            });
          }}>{action.pending ? <ActionProgress>パスキーを登録しています</ActionProgress> : <><PasskeyIcon />パスキーを登録して戻る</>}</Button>
        </div>
      )}
    </RegistrationScreen>
  );
}
