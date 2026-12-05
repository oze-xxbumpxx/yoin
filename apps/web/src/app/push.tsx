import { useEffect, useState } from "react";
import { Button } from "../components/ui/button";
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

export function PushDevices() {
  const account = useAccount();
  const api = account?.api ?? null;
  const [subscriptions, setSubscriptions] = useState<PushSubscription[] | null>(null);
  const [currentEndpoint, setCurrentEndpoint] = useState<string | null>(null);
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">("unsupported");
  const [loadError, setLoadError] = useState<string | null>(null);
  const action = useAction<"register" | "delete">();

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

  return (
    <RegistrationScreen title="通知先" group back>
      <Notice message={action.message ?? loadError} />
      <section className="space-y-3 rounded-md bg-card p-4">
        <h2 className="text-xl font-bold">この端末</h2>
        <p className={detailClass}>ロック画面に公演名と受付名が出ます。通知はこの端末だけに届きます。</p>
        {permission === "denied" && (
          <p className="rounded-lg bg-secondary p-3 text-[13px]">通知が拒否されています。iPhoneの「設定」→「通知」→「yoin」で通知を許可してから登録してください。</p>
        )}
        {permission === "unsupported" && <p className="rounded-lg bg-secondary p-3 text-[13px]">この端末やブラウザでは通知を使えません。</p>}
        <Button className="w-full" disabled={action.pending || permission === "unsupported"} aria-busy={action.pendingAction === "register"} onClick={() => {
          if (api === null) return;
          void action.run(async () => {
            const result = await registerCurrentPushDevice((subscription) => api.registerPushSubscription(subscription));
            setPermission(pushPermission());
            await reload();
            if (result === "denied") throw new RegistrationError(409, "notification_denied");
          }, "register", pushMessage);
        }}>{action.pendingAction === "register" ? <ActionProgress>登録しています</ActionProgress> : "この端末を登録する"}</Button>
      </section>

      <section className="space-y-3" aria-labelledby="push-device-list">
        <h2 id="push-device-list" className="text-xl font-bold">登録した端末</h2>
        {subscriptions === null ? <p className={detailClass}>読み込んでいます。</p> : subscriptions.length === 0 ? (
          <p className="rounded-md bg-card p-4">登録した端末はありません。</p>
        ) : (
          <ul className="grid gap-px overflow-hidden rounded-md">
            {subscriptions.map((subscription) => <li key={subscription.id} className="flex min-h-16 items-center gap-3 bg-card px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-bold">{subscription.label}{subscription.endpoint === currentEndpoint ? <span className="ml-2 rounded-full bg-secondary px-2 py-0.5 text-[11px]">この端末</span> : null}</p>
                <p className={detailClass}>登録 <time dateTime={subscription.createdAt}>{formatJapanShortDateTime(subscription.createdAt)}</time></p>
                {subscription.lastFailedAt !== null && <p className="text-[13px] text-destructive">最後に送れなかった時刻 <time dateTime={subscription.lastFailedAt}>{formatJapanShortDateTime(subscription.lastFailedAt)}</time></p>}
              </div>
              <Button variant="outline" className="min-h-10 shrink-0 px-3 text-[13px]" disabled={action.pending} onClick={() => {
                if (api === null) return;
                void action.run(async () => {
                  await api.deletePushSubscription(subscription.id);
                  await reload();
                }, "delete", pushMessage);
              }}>外す</Button>
            </li>)}
          </ul>
        )}
      </section>
    </RegistrationScreen>
  );
}
