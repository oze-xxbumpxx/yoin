import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, Navigate, useLocation, useNavigate, useParams } from "react-router";
import { Button } from "../components/ui/button";
import { ConcertArtEntryHeader } from "../components/ui/concert-art";
import { InitialAvatar } from "../components/ui/initial-avatar";
import { StatusBadge } from "../components/ui/status-badge";
import { useAccount } from "./account-provider";
import { appQueryKeys } from "./app-cache";
import { readLastGroup, selectOpeningGroup, writeLastGroup } from "./group-storage";
import { memberColor } from "./member-color";
import { myGroupNavigationState } from "./my-navigation";
import { RegistrationError } from "./registration";
import { ActionProgress, Notice, PasskeyIcon, RegistrationScreen, registrationMessage, requirePasskeySupport, useAction } from "./registration-screen";
import { safeLoginReturnPath } from "./return-path";
import { useSession } from "./session-provider";
import { Withdrawal, WithdrawalAccepted } from "./withdrawal";

export function Login() {
  const location = useLocation();
  const { search } = location;
  const session = useSession();
  const account = useAccount();
  const api = account?.api;
  const navigate = useNavigate();
  const action = useAction<"register" | "signIn">();
  const [destination, setDestination] = useState<string>();
  const [destinationError, setDestinationError] = useState<string | null>(null);
  const origin = typeof window === "undefined" ? null : window.location.origin;
  const returnTo = origin === null ? null : safeLoginReturnPath(new URLSearchParams(search).get("returnTo"), origin);
  const token = returnTo !== null && origin !== null
    ? new URL(returnTo, origin).pathname === "/join" ? new URL(returnTo, origin).searchParams.get("token") : null
    : null;

  const userId = account?.account?.kind === "registered" ? account.account.user.userId : null;
  const withdrawalAccepted = (location.state as { withdrawalAccepted?: boolean } | null)?.withdrawalAccepted === true;
  useEffect(() => {
    if (withdrawalAccepted || session === null || returnTo !== null || api === undefined || userId === null) return;
    let active = true;
    void api.groups().then((groups) => {
      const group = selectOpeningGroup(groups, readLastGroup(userId));
      if (group !== null) writeLastGroup(userId, group.id);
      if (active) setDestination(group === null ? "/" : `/groups/${encodeURIComponent(group.id)}`);
    }).catch((error: unknown) => {
      if (active) setDestinationError(registrationMessage(error));
    });
    return () => { active = false; };
  }, [api, session, returnTo, userId, withdrawalAccepted]);
  if (withdrawalAccepted) return <WithdrawalAccepted />;
  if (session !== null && (returnTo !== null || destination !== undefined || api === undefined)) {
    return <Navigate replace to={returnTo ?? destination ?? "/"} />;
  }
  if (account?.account?.kind === "provisional" && returnTo !== null && token !== null) return <Navigate replace to={returnTo} />;
  const fromInvite = token !== null && returnTo !== null;
  const provisional = account?.account?.kind === "provisional";
  const title = fromInvite ? "招待に参加する" : "ログイン";
  const description = fromInvite || provisional ? undefined : "この端末に保存したパスキーでログインします。顔認証や指紋などで確かめるので、パスワードは要りません。";
  return (
    <RegistrationScreen title={title} header={<ConcertArtEntryHeader title={title} description={description} homeLink={false} />}>
      <Notice message={action.message ?? destinationError ?? (account?.loadError != null ? registrationMessage(account.loadError) : null)} />
      <div className="grid gap-3">
        {provisional
          ? <p className="rounded-lg bg-secondary p-3 text-[13px]">招待リンクから参加してください。</p>
          : <>
          {fromInvite && <p className="rounded-lg bg-accent-soft p-3 text-[13px]">招待リンクから来ました。パスキーが無い人は、ここで登録します。終わると招待の画面に戻ります。</p>}
          {account && !account.loading && fromInvite && (
            <Button aria-busy={action.pendingAction === "register"} disabled={action.pending} onClick={() => {
              if (!account) return;
              void action.run(async () => {
                requirePasskeySupport();
                const invite = await account.api.readInvite(token);
                if (!invite.usable) throw new RegistrationError(409, "invite_unusable");
                await account.api.registerPasskey();
                if (await account.refresh() === null) return;
                await navigate(returnTo, { replace: true });
              }, "register");
            }}>{action.pendingAction === "register" ? <ActionProgress>パスキーを登録しています</ActionProgress> : <><PasskeyIcon />パスキーを登録</>}</Button>
          )}
          <Button variant={fromInvite ? "outline" : "default"} aria-busy={action.pendingAction === "signIn"} disabled={!account || account.loading || action.pending || session !== null} onClick={() => {
            if (!account) return;
            void action.run(async () => {
              requirePasskeySupport();
              await account.signIn();
            }, "signIn");
          }}>{action.pendingAction === "signIn" ? <ActionProgress>パスキーを確かめています</ActionProgress> : <><PasskeyIcon />{fromInvite ? "パスキーを持っている人はログイン" : "パスキーでログイン"}</>}</Button>
        </>}
        <Link to="/" className="grid min-h-11 place-items-center rounded-lg font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">トップへ戻る</Link>
        {!fromInvite && !provisional && (
          <section className="border-t border-border pt-5" aria-labelledby="login-invite-guide">
            <h2 id="login-invite-guide" className="text-[15px] font-bold">招待を受けた方へ</h2>
            <p className="mt-2 text-[13px] leading-6 text-muted-foreground">届いた招待リンクから開いてください。はじめての方は参加時にパスキーを作成します。</p>
          </section>
        )}
      </div>
    </RegistrationScreen>
  );
}

export function AccountSettings() {
  const session = useSession();
  return <AccountSettingsContent key={session?.id ?? "pending"} />;
}

function AccountSettingsContent() {
  const { groupId } = useParams();
  const account = useAccount();
  const navigate = useNavigate();
  const action = useAction();
  const user = account?.account?.kind === "registered" ? account.account.user : null;
  const session = useSession();
  const subscriptionsQuery = useQuery({
    queryKey: appQueryKeys.pushSubscriptions(session),
    retry: false,
    enabled: account?.api !== undefined && session !== null && user !== null,
    queryFn: () => {
      if (account?.api === undefined) throw new Error("API is unavailable");
      return account.api.pushSubscriptions();
    },
  });
  const subscriptions = subscriptionsQuery.data ?? null;
  const subscriptionLoadFailed = subscriptionsQuery.error !== null;
  const [withdrawalOpen, setWithdrawalOpen] = useState(false);

  const failedCount = subscriptions?.filter((subscription) => subscription.lastFailedAt !== null).length ?? 0;
  const subscriptionSummary = subscriptionLoadFailed
    ? "通知先を読み込めませんでした"
    : subscriptions === null ? "読み込んでいます" : subscriptions.length === 0 ? "通知先はまだありません" : `${subscriptions.length}台を登録中`;
  const subscriptionStatus = failedCount === 0 ? subscriptionSummary : `${subscriptionSummary}、${failedCount}台に送れず`;

  if (withdrawalOpen) return <Withdrawal onBack={() => setWithdrawalOpen(false)} />;

  return (
    <RegistrationScreen title="自分の設定" group>
      <div className="grid gap-6">
        {user !== null && (
          <div className="flex min-w-0 items-center gap-4">
            <InitialAvatar name={user.displayName} color={memberColor(user.userId)} className="size-16 text-2xl" />
            <div className="min-w-0">
              <p className="truncate text-xl font-bold">{user.displayName}</p>
              <p className="mt-1 text-[13px] text-muted-foreground">表示名は変更できません</p>
            </div>
          </div>
        )}
        {groupId !== undefined && <nav aria-label="参戦の記録" className="grid overflow-hidden rounded-2xl bg-card">
          {[["/me/attendances?tab=past", "自分の参戦"], ["/me/artist-summary", "アーティストごと"]].map(([to, label]) => (
            <Link key={label} to={to as string} state={myGroupNavigationState(groupId)} className="flex min-h-14 items-center gap-3 border-border px-4 font-bold not-last:border-b focus-visible:outline-2 focus-visible:outline-ring">
              <span className="flex-1">{label}</span>
              <span aria-hidden="true" className="text-muted-foreground">›</span>
            </Link>
          ))}
        </nav>}
        <section className="grid gap-3" aria-labelledby="account-notification">
          <h2 id="account-notification" className="text-[15px] font-bold">通知</h2>
          <span id="account-notification-status" className="sr-only">{subscriptionStatus}</span>
          <Link to="../push" aria-label="通知先を確かめる" aria-describedby="account-notification-status" className="flex min-h-16 min-w-0 items-center gap-3 rounded-2xl bg-card px-4 py-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
            <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-secondary text-muted-foreground">
              <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8" /><path d="M13.7 20a2 2 0 0 1-3.4 0" /></svg>
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-bold">通知先</span>
              <span className="mt-1 block text-[13px] text-muted-foreground">{subscriptionSummary}</span>
            </span>
            {failedCount > 0 && <StatusBadge tone="danger">{failedCount}台に送れず</StatusBadge>}
            <span aria-hidden="true" className="shrink-0 text-muted-foreground">›</span>
          </Link>
          {subscriptionLoadFailed && <Button variant="outline" className="w-full" onClick={() => void subscriptionsQuery.refetch()}>もう一度読み込む</Button>}
        </section>
        <section className="grid gap-3" aria-labelledby="account-yoin">
          <h2 id="account-yoin" className="text-[15px] font-bold">yoin</h2>
          <div className="overflow-hidden rounded-2xl bg-card">
            {[["../guide", "使い方"], ["../faq", "よくある質問"], ["/terms", "利用規約"], ["/privacy", "プライバシーポリシー"]].map(([to, label]) => (
              <Link key={label} to={to as string} className="flex min-h-14 items-center gap-3 border-border px-4 font-bold not-last:border-b focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
                <span className="flex-1">{label}</span>
                <span aria-hidden="true" className="text-muted-foreground">›</span>
              </Link>
            ))}
          </div>
        </section>
        <Notice message={action.message} />
        <section className="grid gap-3" aria-labelledby="account-actions">
          <h2 id="account-actions" className="text-[15px] font-bold">アカウント</h2>
          <Button variant="outline" className="w-full rounded-2xl bg-card" aria-busy={action.pending} disabled={!account || action.pending} onClick={() => {
            if (!account) return;
            void action.run(async () => { await account.signOut(); await navigate("/login", { replace: true }); });
          }}>{action.pending ? <ActionProgress>ログアウトしています</ActionProgress> : "ログアウト"}</Button>
          <div className="border-t border-border pt-2 text-center">
            <Button variant="danger" className="min-h-11 rounded-full px-5 text-[15px]" disabled={user === null || action.pending} onClick={() => setWithdrawalOpen(true)}>退会する</Button>
          </div>
        </section>
      </div>
    </RegistrationScreen>
  );
}
