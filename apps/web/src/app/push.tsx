import { useEffect, useRef, useState } from "react";
import { Button } from "../components/ui/button";
import { EmptyState } from "../components/ui/empty-state";
import { useAccount } from "./account-provider";
import { currentPushEndpoint, pushPermission, registerCurrentPushDevice, unsubscribeCurrentPushDevice } from "./push-client";
import type { PushSubscription } from "./registration";
import { RegistrationError } from "./registration";
import { ActionProgress, detailClass, Notice, RegistrationScreen, registrationMessage, useAction } from "./registration-screen";
import { formatJapanShortDateTime } from "./ticket-utils";

function pushMessage(error: unknown) {
  if (error instanceof RegistrationError) {
    if (error.code === "push_unsupported") return "この端末やブラウザでは通知を使えません。";
    if (error.code === "push_unconfigured") return "通知の準備ができていません。";
    if (error.code === "already_exists") return "この端末の通知を登録し直せませんでした。もう一度お試しください。";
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
  const [confirmTarget, setConfirmTarget] = useState<PushSubscription | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [removePending, setRemovePending] = useState(false);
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

  function openRemoveConfirm(subscription: PushSubscription) {
    setRemoveError(null);
    setConfirmTarget(subscription);
  }

  async function removeDevice(target: PushSubscription) {
    if (api === null) return;
    setRemoveError(null);
    try {
      await api.removePushSubscription(target.id);
      if (target.endpoint === currentEndpoint) await unsubscribeCurrentPushDevice(target.endpoint);
      setSubscriptions((current) => current === null ? current : current.filter((subscription) => subscription.id !== target.id));
      setConfirmTarget(null);
    } catch (error) {
      setRemoveError(pushMessage(error));
      throw error;
    }
  }

  function confirmRemoval() {
    const target = confirmTarget;
    if (target === null || removePending) return;
    setRemovePending(true);
    void removeDevice(target).catch(() => undefined).finally(() => setRemovePending(false));
  }

  const registrationControls = <>
    <p className={detailClass}>ロック画面に公演名と受付名が出ます。通知は、ここに登録した自分の端末に届きます。</p>
    {permission === "denied" && <p className="rounded-lg bg-secondary p-3 text-[13px]">通知が拒否されています。iPhoneの「設定」→「通知」→「yoin」で通知を許可してから登録してください。</p>}
    {permission === "unsupported" && <p className="rounded-lg bg-secondary p-3 text-[13px]">この端末やブラウザでは通知を使えません。</p>}
    <Notice message={permission === "denied" && action.message === pushMessage(new RegistrationError(409, "notification_denied")) ? loadError : action.message ?? loadError} />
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
                      {failed && <span className="mt-1 block text-[13px] text-destructive">通知を送れませんでした（<time dateTime={subscription.lastFailedAt ?? ""}>{formatJapanShortDateTime(subscription.lastFailedAt ?? "")}</time>）。{subscription.endpoint === currentEndpoint ? "この端末" : "その端末"}で登録し直してください。</span>}
                    </span>
                    <button
                      type="button"
                      aria-label={`${subscription.label}を外す`}
                      className="min-h-11 shrink-0 rounded-full px-3 text-[14px] font-bold text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
                      disabled={action.pending || removePending}
                      onClick={() => openRemoveConfirm(subscription)}
                    >外す</button>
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
      <RemovePushSubscriptionDialog
        target={confirmTarget}
        lastDevice={subscriptions?.length === 1}
        pending={removePending}
        error={removeError}
        onClose={() => setConfirmTarget(null)}
        onConfirm={confirmRemoval}
      />
    </RegistrationScreen>
  );
}

function RemovePushSubscriptionDialog({ target, lastDevice, pending, error, onClose, onConfirm }: {
  target: PushSubscription | null;
  lastDevice: boolean;
  pending: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const stayButtonRef = useRef<HTMLButtonElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    if (target !== null) {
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
    if (restoreFocus?.isConnected) restoreFocus.focus();
  }, [target]);

  return (
    <dialog
      ref={dialogRef}
      role="alertdialog"
      aria-labelledby="remove-push-subscription-title"
      aria-describedby="remove-push-subscription-description"
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-sm overflow-y-auto rounded-lg border-0 bg-card p-4 text-foreground shadow-[0_8px_24px_rgb(0_0_0/0.5)] backdrop:bg-black/60"
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) onClose();
      }}
    >
      <div className="space-y-4">
        <h2 id="remove-push-subscription-title" className="text-xl font-bold">{target?.label ?? "端末"}を外しますか</h2>
        <p id="remove-push-subscription-description" className="text-[15px] leading-7">
          {lastDevice
            ? "最後の1台です。外すとリマインドが届かなくなります。あとで「この端末を登録する」から登録し直せます。"
            : "外した端末には、リマインドが届かなくなります。"}
        </p>
        {error !== null && <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2 text-[13px] text-destructive">{error}</p>}
        <div className="grid grid-cols-2 gap-3">
          <Button ref={stayButtonRef} variant="outline" disabled={pending} onClick={onClose}>やめる</Button>
          <Button className="bg-destructive text-background hover:brightness-105" aria-busy={pending} disabled={pending} onClick={onConfirm}>
            {pending ? <ActionProgress>外しています</ActionProgress> : "外す"}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
