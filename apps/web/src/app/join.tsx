import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router";
import { Button } from "../components/ui/button";
import { ConcertArtEntryHeader } from "../components/ui/concert-art";
import { useAccount } from "./account-provider";
import { writeLastGroup } from "./group-storage";
import { pushPermission } from "./push-client";
import { pushDeniedGuidance } from "./push-denied-guidance";
import { LegalDocumentScreen } from "./legal";
import type { LegalDocumentKind } from "./legal";
import { inviteNextStep, RegistrationError } from "./registration";
import { ActionProgress, detailClass, fieldClass, labelClass, Notice, RegistrationScreen, registrationMessage, useAction } from "./registration-screen";

export function isIphoneSafariTab(userAgent: string, standalone: boolean) {
  return !standalone && /iPhone/u.test(userAgent) && /Safari\//u.test(userAgent)
    && !/(?:CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo)\//u.test(userAgent);
}

function needsFirstRun() {
  const safari = navigator as Navigator & { standalone?: boolean };
  return isIphoneSafariTab(safari.userAgent, safari.standalone === true || (typeof window.matchMedia === "function" && window.matchMedia("(display-mode: standalone)").matches));
}

export function Join() {
  const { search } = useLocation();
  const token = new URLSearchParams(search).get("token") ?? "";
  return <InviteJoin key={token} token={token} search={search} />;
}

function locationStateRecord(state: unknown): Record<string, unknown> | null {
  return state !== null && typeof state === "object" && !Array.isArray(state) ? state as Record<string, unknown> : null;
}

function legalOpenFromState(state: unknown): LegalDocumentKind | null {
  const kind = locationStateRecord(state)?.legalDocument;
  return kind === "terms" || kind === "privacy" ? kind : null;
}

function InviteJoin({ token, search }: { token: string; search: string }) {
  const navigate = useNavigate();
  const account = useAccount();
  const api = account?.api;
  const [read, setRead] = useState<{ invite?: Awaited<ReturnType<NonNullable<typeof api>["readInvite"]>>; error?: string }>();
  const [rejected, setRejected] = useState(false);
  const [displayNameInput, setDisplayNameInput] = useState("");
  const location = useLocation();
  const pushedLegal = useRef(false);
  const legalOpen = legalOpenFromState(location.state);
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
          if (active) {
            writeLastGroup(state.user.userId, groupId);
            void navigate(`/groups/${encodeURIComponent(groupId)}`, { replace: true });
          }
        }).catch((error: unknown) => {
          if (active) setRead({ error: registrationMessage(error) });
        });
      }
    }).catch((error: unknown) => { if (active) setRead({ error: registrationMessage(error) }); });
    return () => { active = false; };
  }, [api, account?.loading, state, token, navigate]);

  function openLegalDocument(kind: LegalDocumentKind, replace = false) {
    if (!replace) pushedLegal.current = true;
    void navigate(`${location.pathname}${location.search}${location.hash}`, {
      replace,
      state: { ...(locationStateRecord(location.state) ?? {}), legalDocument: kind },
    });
  }

  function closeLegalDocument() {
    if (pushedLegal.current) {
      pushedLegal.current = false;
      void navigate(-1);
      return;
    }
    const state = { ...(locationStateRecord(location.state) ?? {}) };
    delete state.legalDocument;
    void navigate(`${location.pathname}${location.search}${location.hash}`, { replace: true, state });
  }

  const invite = read?.invite;
  const step = invite && state ? inviteNextStep(invite, state) : null;
  const loginPath = "/login?" + new URLSearchParams({ returnTo: "/join" + search }).toString();
  if (step === "login") return <Navigate replace to={loginPath} />;
  if (legalOpen !== null) {
    return <LegalDocumentScreen kind={legalOpen} onBack={closeLegalDocument} onOpenPrivacy={() => openLegalDocument("privacy", true)} />;
  }
  const title = invite ? "招待が届いています" : "招待から参加";
  return (
    <RegistrationScreen title={title} header={<ConcertArtEntryHeader title={title} eyebrow={invite ? "INVITATION" : undefined} description={invite ? "参加するグループを確かめてください。" : undefined} />}>
      <Notice message={action.message ?? read?.error ?? (account?.loadError != null ? registrationMessage(account.loadError) : null)} />
      {read?.error !== undefined && <Button asChild className="w-full"><Link to="/login">ログインへ</Link></Button>}
      {invite && (
        <div className="flex min-h-16 items-center gap-3 rounded-2xl bg-card px-4 py-3">
          <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-full bg-secondary text-muted-foreground">
            <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></svg>
          </span>
          <div className="min-w-0">
            <p className="wrap-break-word font-bold">{invite.groupName}</p>
            <p className={`mt-1 ${detailClass}`}>参加するグループ</p>
          </div>
        </div>
      )}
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
            const refreshed = await account.refresh();
            if (refreshed === null) return;
            if (refreshed.kind === "registered") writeLastGroup(refreshed.user.userId, groupId);
            await navigate(`/groups/${encodeURIComponent(groupId)}${firstRun ? "/first-run" : ""}`, { replace: true });
          }, "accept");
        }}>
          {step === "enter_name" && (
            <div>
              <label className={labelClass}>表示名<input name="displayName" value={displayNameInput} onChange={(event) => setDisplayNameInput(event.target.value)} className={fieldClass} required aria-describedby="join-display-name" /></label>
              <p id="join-display-name" className={`mt-2 ${detailClass}`}>グループの仲間に見える名前です。</p>
            </div>
          )}
          <Button className="w-full" type="submit" aria-busy={action.pendingAction === "accept"} disabled={action.pending}>{action.pendingAction === "accept" ? <ActionProgress>参加しています</ActionProgress> : "参加する"}</Button>
          <p className="text-center text-[13px] leading-7 text-muted-foreground">
            参加すると、
            <button type="button" onClick={() => openLegalDocument("terms")} className="rounded px-1 py-2 -my-2 font-bold text-accent-ink underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">利用規約</button>
            と
            <button type="button" onClick={() => openLegalDocument("privacy")} className="rounded px-1 py-2 -my-2 font-bold text-accent-ink underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">プライバシーポリシー</button>
            に同意したことになります。
          </p>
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
  const safariTab = needsFirstRun();
  const title = "ホーム画面に追加する";
  const description = safariTab
    ? "チケットの期限を通知します。まずホーム画面に追加してください。"
    : "パスキーでログインしたあと、通知を許可するとチケットの期限を通知します。";
  return (
    <RegistrationScreen title={title} header={<ConcertArtEntryHeader title={title} description={description} />}>
      {safariTab ? (
        <ol className="grid overflow-hidden rounded-2xl bg-card">
          {[
            {
              title: "ホーム画面に追加",
              detail: "Safariの共有から「ホーム画面に追加」を選びます。",
              icon: <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M9 8H5v13h14V8h-4M12 15V3m-4 4 4-4 4 4" /></svg>,
            },
            {
              title: "通知を許可",
              detail: "ホーム画面からyoinを開き、再ログインして通知を許可します。",
              icon: <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8" /><path d="M13.7 20a2 2 0 0 1-3.4 0" /></svg>,
            },
          ].map((step, index) => (
            <li key={step.title} className="flex min-w-0 items-start gap-3 border-border p-4 not-last:border-b">
              <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-full bg-secondary text-muted-foreground">{step.icon}</span>
              <div className="grid min-w-0 gap-1">
                <p className="font-bold"><span className="mr-2 font-latin">{index + 1}</span>{step.title}</p>
                <p className={detailClass}>{step.detail}</p>
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <div className="grid gap-4">
          {pushPermission() === "denied" && <p className="rounded-lg bg-secondary p-3 text-[13px]">{pushDeniedGuidance(navigator.userAgent, "enable")}</p>}
          <Button asChild className="w-full"><Link to="../push">通知先を開く</Link></Button>
        </div>
      )}
      <Link to=".." className="grid min-h-11 place-items-center rounded-lg font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">あとで</Link>
    </RegistrationScreen>
  );
}
