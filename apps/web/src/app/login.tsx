import { useEffect, useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router";
import { Button } from "../components/ui/button";
import { useAccount } from "./account-provider";
import { RegistrationError } from "./registration";
import { ActionProgress, Notice, PasskeyIcon, RegistrationScreen, registrationMessage, requirePasskeySupport, useAction } from "./registration-screen";
import { safeLoginReturnPath } from "./return-path";
import { useSession } from "./session-provider";

export function Login() {
  const { search } = useLocation();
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

  useEffect(() => {
    if (session === null || returnTo !== null || api === undefined) return;
    let active = true;
    void api.groups().then((groups) => {
      const group = groups.find((item) => item.kind === "shared");
      if (active) setDestination(group ? `/groups/${encodeURIComponent(group.id)}` : "/");
    }).catch((error: unknown) => {
      if (active) setDestinationError(registrationMessage(error));
    });
    return () => { active = false; };
  }, [api, session, returnTo]);

  if (session !== null && (returnTo !== null || destination !== undefined || api === undefined)) {
    return <Navigate replace to={returnTo ?? destination ?? "/"} />;
  }
  if (account?.account?.kind === "provisional" && returnTo !== null && token !== null) return <Navigate replace to={returnTo} />;
  const fromInvite = token !== null && returnTo !== null;
  const provisional = account?.account?.kind === "provisional";
  return (
    <RegistrationScreen title="ログイン" description={fromInvite || provisional ? undefined : "この端末に保存したパスキーでログインします。顔認証や指紋などで確かめるので、パスワードは要りません。"}>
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
          }}>{action.pendingAction === "signIn" ? <ActionProgress>パスキーを確かめています</ActionProgress> : <><PasskeyIcon />パスキーでログイン</>}</Button>
        </>}
        {fromInvite && !provisional
          ? <Link to="/" className="grid min-h-11 place-items-center rounded-lg font-bold text-accent-ink focus-visible:outline-2 focus-visible:outline-ring">トップへ戻る</Link>
          : <Button asChild variant="outline"><Link to="/">トップへ戻る</Link></Button>}
      </div>
    </RegistrationScreen>
  );
}

export function AccountSettings() {
  const account = useAccount();
  const navigate = useNavigate();
  const action = useAction();
  return (
    <RegistrationScreen title="自分の設定" group>
      <div className="grid gap-4">
        {account?.account?.kind === "registered" && (
          <dl className="rounded-md bg-card p-4">
            <dt className="text-[13px] text-muted-foreground">表示名</dt>
            <dd className="mt-1 font-bold wrap-anywhere">{account.account.user.displayName}</dd>
          </dl>
        )}
        <Button asChild variant="outline"><Link to="../push">通知先を確かめる</Link></Button>
        <Button variant="outline" aria-busy={action.pending} disabled={!account || action.pending} onClick={() => {
          if (!account) return;
          void action.run(async () => { await account.signOut(); await navigate("/login", { replace: true }); });
        }}>{action.pending ? <ActionProgress>ログアウトしています</ActionProgress> : "ログアウト"}</Button>
        <Notice message={action.message} />
      </div>
    </RegistrationScreen>
  );
}
