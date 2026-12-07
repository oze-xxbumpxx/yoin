import { useEffect, useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router";
import { Button } from "../components/ui/button";
import { useAccount } from "./account-provider";
import { pushPermission } from "./push-client";
import { inviteNextStep, RegistrationError } from "./registration";
import { ActionProgress, detailClass, fieldClass, labelClass, Notice, RegistrationScreen, registrationMessage, useAction } from "./registration-screen";

export function isIphoneSafariTab(userAgent: string, standalone: boolean) {
  return !standalone && /iPhone/u.test(userAgent) && /Safari\//u.test(userAgent)
    && !/(?:CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo)\//u.test(userAgent);
}

function needsFirstRun() {
  const safari = navigator as Navigator & { standalone?: boolean };
  return isIphoneSafariTab(safari.userAgent, safari.standalone === true || window.matchMedia("(display-mode: standalone)").matches);
}

export function Join() {
  const { search } = useLocation();
  const token = new URLSearchParams(search).get("token") ?? "";
  return <InviteJoin key={token} token={token} search={search} />;
}

function InviteJoin({ token, search }: { token: string; search: string }) {
  const navigate = useNavigate();
  const account = useAccount();
  const api = account?.api;
  const [read, setRead] = useState<{ invite?: Awaited<ReturnType<NonNullable<typeof api>["readInvite"]>>; error?: string }>();
  const [rejected, setRejected] = useState(false);
  const action = useAction<"accept" | "restart">();
  const state = account?.account;

  useEffect(() => {
    setRejected(false);
    if (!api || account?.loading || !state) return;
    let active = true;
    void api.readInvite(token).then((invite) => {
      if (!active) return;
      setRead({ invite });
      if (invite.member && state.kind === "registered") {
        void api.acceptInvite(token).then(({ groupId }) => {
          if (active) void navigate(`/groups/${encodeURIComponent(groupId)}`, { replace: true });
        }).catch((error: unknown) => {
          if (active) setRead({ error: registrationMessage(error) });
        });
      }
    }).catch((error: unknown) => { if (active) setRead({ error: registrationMessage(error) }); });
    return () => { active = false; };
  }, [api, account?.loading, state, token, navigate]);

  const invite = read?.invite;
  const step = invite && state ? inviteNextStep(invite, state) : null;
  const loginPath = "/login?" + new URLSearchParams({ returnTo: "/join" + search }).toString();
  if (step === "login") return <Navigate replace to={loginPath} />;
  return (
    <RegistrationScreen title={invite ? `「${invite.groupName}」に招待されました。` : "招待から参加"} eyebrow={invite ? "INVITATION" : undefined} invitation={invite !== undefined}>
      <Notice message={action.message ?? read?.error ?? (account?.loadError != null ? registrationMessage(account.loadError) : null)} />
      {(step === "enter_name" || step === "accept") && (
        <form method="post" className="space-y-4" onSubmit={(event) => {
          event.preventDefault();
          if (!account) return;
          const form = new FormData(event.currentTarget);
          void action.run(async () => {
            const displayName = step === "enter_name" ? String(form.get("displayName") ?? "").trim() : undefined;
            if (displayName === "") throw new RegistrationError(422, "invalid_input");
            let groupId: string;
            try {
              ({ groupId } = await account.api.acceptInvite(token, displayName));
            } catch (error) {
              if (state?.kind === "provisional" && error instanceof RegistrationError && error.code === "forbidden") {
                setRejected(true);
                action.setMessage("このままでは参加できません。");
                return;
              }
              if (error instanceof RegistrationError && error.code === "invite_unusable") {
                setRead({ error: registrationMessage(error) });
              }
              throw error;
            }
            const firstRun = step === "enter_name" && needsFirstRun();
            if (await account.refresh() === null) return;
            await navigate(`/groups/${encodeURIComponent(groupId)}${firstRun ? "/first-run" : ""}`, { replace: true });
          }, "accept");
        }}>
          {step === "enter_name" && (
            <div>
              <label className={labelClass}>表示名<input name="displayName" className={fieldClass} required aria-describedby="join-display-name" /></label>
              <p id="join-display-name" className={`mt-2 ${detailClass}`}>グループの仲間に見える名前です。</p>
            </div>
          )}
          <Button className="w-full" type="submit" aria-busy={action.pendingAction === "accept"} disabled={action.pending}>{action.pendingAction === "accept" ? <ActionProgress>参加しています</ActionProgress> : "参加する"}</Button>
        </form>
      )}
      {rejected && state?.kind === "provisional" && (
        <Button className="w-full" variant="outline" aria-busy={action.pendingAction === "restart"} disabled={action.pending} onClick={() => {
          if (!account) return;
          void action.run(async () => {
            await account.api.restartInvite(token);
            setRejected(false);
            if (await account.refresh() === null) return;
            await navigate(loginPath, { replace: true });
          }, "restart");
        }}>{action.pendingAction === "restart" ? <ActionProgress>やり直しの準備をしています</ActionProgress> : "登録をやり直す"}</Button>
      )}
    </RegistrationScreen>
  );
}

export function FirstRun() {
  return (
    <RegistrationScreen title="ホーム画面に追加する">
      <ol className="grid gap-px overflow-hidden rounded-md">
        {[
          ["Safariの共有ボタンを押します。", <svg key="share" aria-hidden="true" viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M9 8H5v13h14V8h-4M12 15V3m-4 4 4-4 4 4" /></svg>],
          ["一覧から「ホーム画面に追加」を選びます。", <span key="add" aria-hidden="true" className="flex justify-between gap-2 rounded-lg bg-secondary px-3 py-2 text-[13px]">ホーム画面に追加 <span>⊞</span></span>],
          ["ホーム画面のyoinを開き、同じパスキーでログインします。", <img key="icon" src="/icons/icon-192.png" alt="" width="48" height="48" className="rounded-lg" />],
        ].map(([step, example], index) => (
          <li key={index} className="flex min-w-0 items-start gap-3 bg-card p-4">
            <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full bg-secondary font-latin text-[13px] font-bold">{index + 1}</span>
            <div className="grid min-w-0 gap-2">
              <p>{step}</p>
              <div className={index === 0 ? "w-fit rounded-md border border-accent-ink p-2 text-accent-ink" : undefined}>{example}</div>
            </div>
          </li>
        ))}
      </ol>
      <div className="rounded-md bg-card p-4">
        <h2 className="font-bold">通知を受け取る</h2>
        <p className="mt-2 text-[13px] text-muted-foreground">ホーム画面のyoinでログインしたあと、通知を許可してこの端末を登録します。ロック画面に公演名と受付名が出ます。</p>
        {pushPermission() === "denied" && <p className="mt-3 rounded-lg bg-secondary p-3 text-[13px]">通知が拒否されています。iPhoneの「設定」→「通知」→「yoin」で通知を許可してください。</p>}
        <Button asChild className="mt-4 w-full"><Link to="../push">通知先を開く</Link></Button>
      </div>
      <Button asChild className="w-full" variant="outline"><Link to="..">あとで</Link></Button>
    </RegistrationScreen>
  );
}
