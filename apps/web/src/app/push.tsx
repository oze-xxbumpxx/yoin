import { useEffect, useState } from "react";
import { Button } from "../components/ui/button";
import { EmptyState } from "../components/ui/empty-state";
import { useAccount } from "./account-provider";
import { currentPushEndpoint, pushPermission, registerCurrentPushDevice } from "./push-client";
import type { PushSubscription } from "./registration";
import { RegistrationError } from "./registration";
import { ActionProgress, detailClass, Notice, RegistrationScreen, registrationMessage, useAction } from "./registration-screen";
import { formatJapanShortDateTime } from "./ticket-utils";

function pushMessage(error: unknown) {
  if (error instanceof RegistrationError) {
    if (error.code === "push_unsupported") return "この端末やブラウザでは通知を使えません。";
    if (error.code === "push_unconfigured") return "通知の準備ができていません。";
    if (error.code === "already_exists") return "この端末の購読を取り直せませんでした。もう一度お試しください。";
  }
  return registrationMessage(error);
}

function deviceIcon(label: string) {
  if (/iPad|Tablet/u.test(label)) {
    return <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="2" width="16" height="20" rx="2" /><path d="M11 18h2" /></svg>;
  }
  if (/iPhone|Android/u.test(label)) {
    return <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="7" y="2" width="10" height="20" rx="2" /><path d="M11 18h2" /></svg>;
  }
  return <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="3" width="20" height="14" rx="2" /><path d="M8 21h8" /><path d="M12 17v4" /></svg>;
}

const bellIcon = <svg aria-hidden="true" viewBox="0 0 24 24" className="size-8" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8" /><path d="M13.7 20a2 2 0 0 1-3.4 0" /></svg>;

export function PushDevices() {
  const account = useAccount();
  const api = account?.api ?? null;
  const [subscriptions, setSubscriptions] = useState<PushSubscription[] | null>(null);
  const [currentEndpoint, setCurrentEndpoint] = useState<string | null>(null);
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">("unsupported");
  const [loadError, setLoadError] = useState<string | null>(null);
  const action = useAction<"register">();

  useEffect(() => {
    setPermission(pushPermission());
    if (api === null) return;
    let active = true;
    void Promise.all([api.pushSubscriptions(), currentPushEndpoint()]).then(([rows, endpoint]) => {
      if (!active) return;
      setSubscriptions(rows);
      setCurrentEndpoint(endpoint);
      setLoadError(null);
    }).catch((error: unknown) => { if (active) setLoadError(pushMessage(error)); });
    return () => { active = false; };
  }, [api]);

  async function reload() {
    if (api === null) return;
    const [rows, endpoint] = await Promise.all([api.pushSubscriptions(), currentPushEndpoint()]);
    setSubscriptions(rows);
    setCurrentEndpoint(endpoint);
  }

  function registerDevice() {
    if (api === null) return;
    void action.run(async () => {
      const result = await registerCurrentPushDevice((subscription) => api.registerPushSubscription(subscription));
      setPermission(pushPermission());
      await reload();
      if (result === "denied") throw new RegistrationError(409, "notification_denied");
    }, "register", pushMessage);
  }

  const registrationControls = <>
    <p className={detailClass}>ロック画面に公演名と受付名が出ます。通知はこの端末だけに届きます。</p>
    {permission === "denied" && <p className="rounded-lg bg-secondary p-3 text-[13px]">通知が拒否されています。iPhoneの「設定」→「通知」→「yoin」で通知を許可してから登録してください。</p>}
    {permission === "unsupported" && <p className="rounded-lg bg-secondary p-3 text-[13px]">この端末やブラウザでは通知を使えません。</p>}
    <Notice message={action.message ?? loadError} />
    <Button className="w-full" disabled={action.pending || permission === "unsupported"} aria-busy={action.pendingAction === "register"} onClick={registerDevice}>{action.pendingAction === "register" ? <ActionProgress>登録しています</ActionProgress> : "この端末を登録する"}</Button>
  </>;

  return (
    <RegistrationScreen title="通知先" group back>
      <div className="grid gap-6">
        {subscriptions === null && loadError === null && <p className={detailClass}>読み込んでいます。</p>}
        {subscriptions !== null && subscriptions.length === 0 && (
          <EmptyState icon={bellIcon} title="通知先がありません" description="この端末を登録するとチケットの期限を受け取れます。" action={<div className="grid gap-3">{registrationControls}</div>} />
        )}
        {subscriptions !== null && subscriptions.length > 0 && (
          <>
            <section className="grid gap-3" aria-labelledby="push-device-list">
              <h2 id="push-device-list" className="text-[15px] font-bold">登録済みの端末</h2>
              <ul className="grid overflow-hidden rounded-2xl bg-card">
                {subscriptions.map((subscription) => {
                  const failed = subscription.lastFailedAt !== null;
                  return <li key={subscription.id} className="flex min-h-16 min-w-0 items-center gap-3 border-border px-4 py-3 not-last:border-b">
                    <span aria-hidden="true" className={`grid size-11 shrink-0 place-items-center rounded-full ${failed ? "bg-danger-soft text-destructive" : "bg-secondary text-muted-foreground"}`}>{deviceIcon(subscription.label)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-bold">{subscription.label}</span>
                      {subscription.endpoint === currentEndpoint
                        ? <span className={`mt-1 block ${detailClass}`}>この端末</span>
                        : <span className={`mt-1 block ${detailClass}`}>登録 <time dateTime={subscription.createdAt}>{formatJapanShortDateTime(subscription.createdAt)}</time></span>}
                      {failed && <span className="mt-1 block text-[13px] text-destructive">最後に送れなかった時刻 <time dateTime={subscription.lastFailedAt ?? ""}>{formatJapanShortDateTime(subscription.lastFailedAt ?? "")}</time></span>}
                    </span>
                  </li>;
                })}
              </ul>
            </section>
            <section className="grid gap-3" aria-labelledby="register-push-device">
              <h2 id="register-push-device" className="sr-only">この端末を登録</h2>
              {registrationControls}
            </section>
          </>
        )}
        {subscriptions === null && loadError !== null && <div className="grid gap-3">{registrationControls}</div>}
      </div>
    </RegistrationScreen>
  );
}
