import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useNavigate } from "react-router";
import { BackButton } from "../components/ui/back-button";
import { Button } from "../components/ui/button";
import { useAccount } from "./account-provider";
import { clearAttendanceRecordDrafts } from "./attendance-record-draft";
import { FaqEntryLink, FaqScreen } from "./faq";
import { formatTicketDate } from "./concert-utils";
import { clearLastGroup } from "./group-storage";
import { currentPushEndpoint, unsubscribeCurrentPushDevice } from "./push-client";
import { RegistrationError } from "./registration";
import type { ErasureLostCounts, WithdrawalPreview } from "./registration";
import {
  ActionProgress,
  detailClass,
  fieldClass,
  LoadError,
  Notice,
  RegistrationScreen,
  registrationMessage,
} from "./registration-screen";
import { useSession } from "./session-provider";

const confirmationPhrase = "退会する";
const retryMessage = "退会の応答が届きませんでした。通信を確かめて、もう一度送ってください。";
const uncertainMessage = "退会できたか確かめられません。時間をおいてログインし、「退会の手続き中です」と出るか、パスキーが使えないかを確かめてください。";

type CountRow = {
  label: string;
  count: number;
};

function countRows(lost: ErasureLostCounts): CountRow[] {
  return [
    { label: "参戦と記録", count: lost.attendances },
    { label: "同行者として入っている記録", count: lost.companions },
    { label: "チケットの申込", count: lost.ticketApplications },
    { label: "あなたに渡す予定のチケット", count: lost.ticketDistributions },
    {
      label: "頼んだグッズと下書き",
      count: lost.merchRequests + lost.merchDrafts + lost.merchBuyerAssignments + lost.catalogDrafts,
    },
    { label: "「変更あり」の印", count: lost.changeNotices },
  ].filter((row) => row.count > 0);
}

function unauthenticated(error: unknown): boolean {
  return error instanceof RegistrationError && error.status === 401;
}

async function unsubscribeThisDevice(): Promise<void> {
  const endpoint = await currentPushEndpoint().catch(() => null);
  if (endpoint !== null) await unsubscribeCurrentPushDevice(endpoint).catch(() => false);
}

function WithdrawalHeader({ onBack }: { onBack: () => void }) {
  return (
    <div className="flex items-center gap-4">
      <BackButton onClick={onBack} />
      <div className="min-w-0">
        <h1 tabIndex={-1} className="font-bold text-balance wrap-anywhere [line-break:strict] focus-visible:outline-none text-lg">退会する</h1>
      </div>
    </div>
  );
}

function CountedRow({ label, count }: CountRow) {
  return (
    <li className="flex items-baseline gap-3">
      <span aria-hidden="true" className="w-5 shrink-0 text-destructive">−</span>
      <span className="min-w-0 flex-1">{label}</span>
      <span className="shrink-0 text-muted-foreground">{count}件</span>
    </li>
  );
}

function StaticLostRow({ label, count }: { label: string; count?: number }) {
  return (
    <li className="flex items-baseline gap-3">
      <span aria-hidden="true" className="w-5 shrink-0 text-destructive">−</span>
      <span className="min-w-0 flex-1">{label}</span>
      {count !== undefined && count > 0 && <span className="shrink-0 text-muted-foreground">{count}件</span>}
    </li>
  );
}

function ActiveTickets({ tickets }: { tickets: WithdrawalPreview["activeTickets"] }) {
  return (
    <section className="rounded-2xl border border-destructive/50 bg-danger-soft p-4" aria-labelledby="withdrawal-active-tickets">
      <h2 id="withdrawal-active-tickets" className="font-bold text-destructive">これからの公演のチケット</h2>
      <ul className="mt-3 divide-y divide-border">
        {tickets.map((ticket, index) => (
          <li key={`${ticket.concertName}-${ticket.date}-${index}`} className="flex min-w-0 items-baseline gap-3 py-2 first:pt-0 last:pb-0">
            <span className="min-w-0 flex-1">
              <span className="block font-bold wrap-anywhere">{ticket.concertName}</span>
              <span className="mt-0.5 block text-[13px] text-muted-foreground">
                <time dateTime={ticket.date}>{formatTicketDate(ticket.date)}</time>{ticket.recipientDisplayName === "" ? "" : `・${ticket.recipientDisplayName}`}
              </span>
            </span>
            <span className="shrink-0 font-bold">{ticket.quantity}枚</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ErasureSummary({ preview, personalGroupId }: { preview: WithdrawalPreview; personalGroupId: string }) {
  const rows = countRows(preview.lost);
  const notificationCount = preview.lost.reminders + preview.lost.pushSubscriptions;
  const ownerGroups = preview.ownerGroups.filter((group) => group.groupId !== personalGroupId);
  return (
    <>
      {preview.activeTickets.length > 0 && <ActiveTickets tickets={preview.activeTickets} />}
      <section className="overflow-hidden rounded-2xl bg-card" aria-label="消えるものと残るもの">
        <div className="p-4">
          <h2 className="font-bold text-destructive">消えるもの</h2>
          <ul className="mt-4 space-y-4">
            <StaticLostRow label="アカウントとパスキー" />
            {rows.map((row) => <CountedRow key={row.label} {...row} />)}
            <StaticLostRow label="自分用グループと通知先" count={notificationCount} />
          </ul>
        </div>
        <div className="border-t border-border p-4">
          <h2 className="font-bold text-status-success">残るもの</h2>
          <p className="mt-3 flex items-baseline gap-3">
            <span aria-hidden="true" className="w-5 shrink-0 text-status-success">✓</span>
            <span className="min-w-0 flex-1">グループの公演、セトリ、確定したグッズ</span>
          </p>
        </div>
      </section>
      {ownerGroups.length > 0 && (
        <section className="space-y-3" aria-labelledby="withdrawal-owner-groups">
          <h2 id="withdrawal-owner-groups" className="text-[15px] font-bold">オーナーのグループ</h2>
          <ul className="overflow-hidden rounded-2xl bg-card">
            {ownerGroups.map((group) => (
              <li key={group.groupId} className="flex min-h-14 min-w-0 items-center gap-3 border-border px-4 py-3 not-last:border-b">
                <span className="min-w-0 flex-1 font-bold wrap-anywhere [line-break:strict] [word-break:auto-phrase]">{group.groupName}</span>
                {group.nextOwnerDisplayName === null
                  ? <span className="min-w-0 max-w-[54%] text-right text-[13px] font-bold text-destructive wrap-anywhere">ほかに人がいないので解散します</span>
                  : <span className="min-w-0 max-w-[54%] text-right text-[13px] text-muted-foreground wrap-anywhere">{group.nextOwnerDisplayName}に引き継ぎます</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

export function WithdrawalAccepted() {
  const account = useAccount();
  const session = useSession();
  const signingOut = useRef(false);
  useEffect(() => {
    if (account === null || session === null || signingOut.current) return;
    signingOut.current = true;
    void account.signOut().catch(() => {});
  }, [account, session]);
  return (
    <section data-registration-screen="" data-entry-header="" className="flex min-h-[72dvh] w-full flex-col items-center justify-center gap-4 text-center">
      <span aria-hidden="true" className="grid size-24 place-items-center rounded-full bg-card text-status-success">
        <svg viewBox="0 0 24 24" className="size-11" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"><path d="m4.5 12.5 5 5 10-11" /></svg>
      </span>
      <div>
        <h1 tabIndex={-1} className="text-2xl font-bold focus-visible:outline-none">退会を受け付けました</h1>
        <p className="mt-3 leading-7 text-muted-foreground">ログアウトしました。データの削除は、このあと自動で進みます。画面を閉じて大丈夫です。</p>
      </div>
    </section>
  );
}

export function Withdrawal({ onBack }: { onBack: () => void }) {
  const account = useAccount();
  const api = account?.api ?? null;
  const user = account?.account?.kind === "registered" ? account.account.user : null;
  const session = useSession();
  const navigate = useNavigate();
  const [preview, setPreview] = useState<WithdrawalPreview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [phrase, setPhrase] = useState("");
  const [pending, setPending] = useState(false);
  const [retry, setRetry] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [faqOpen, setFaqOpen] = useState(false);

  useEffect(() => {
    if (api === null) return;
    let active = true;
    void api.withdrawalPreview().then((value) => {
      if (active) {
        setPreview(value);
        setLoadError(null);
      }
    }).catch((error: unknown) => {
      if (active) setLoadError(registrationMessage(error));
    });
    return () => { active = false; };
  }, [api]);

  function finishAccepted() {
    if (user !== null) {
      clearLastGroup(user.userId);
      clearAttendanceRecordDrafts(user.userId);
    }
    session?.queryClient.clear();
    navigate("/login", { replace: true, state: { withdrawalAccepted: true } });
  }

  function proceedToLogin() {
    navigate("/login", { replace: true });
    if (account) void account.signOut().catch(() => {});
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (api === null || user === null || pending || uncertain || phrase !== confirmationPhrase) return;
    setPending(true);
    setMessage(null);
    void api.withdraw().then(() => {
      void unsubscribeThisDevice();
      finishAccepted();
    }).catch((error: unknown) => {
      setPending(false);
      if (unauthenticated(error) && retry) {
        setUncertain(true);
        setRetry(false);
        setMessage(uncertainMessage);
        return;
      }
      setRetry(!unauthenticated(error));
      setMessage(error instanceof RegistrationError ? registrationMessage(error) : retryMessage);
    });
  }

  const exact = phrase === confirmationPhrase;
  if (faqOpen) return <FaqScreen onBack={() => setFaqOpen(false)} />;
  return (
    <RegistrationScreen title="退会する" group header={<WithdrawalHeader onBack={onBack} />}>
      <LoadError message={loadError} />
      {preview === null ? (
        loadError === null && <p className={detailClass}>読み込んでいます。</p>
      ) : (
        <>
          <ErasureSummary preview={preview} personalGroupId={user?.personalGroupId ?? ""} />
          <form className="space-y-4" onSubmit={submit}>
            <p className="text-[15px]">元には戻せません。「退会する」と入力してください。</p>
            <input
              aria-label="退会する"
              value={phrase}
              placeholder="退会する"
              autoComplete="off"
              disabled={pending || uncertain}
              className={fieldClass}
              onChange={(event) => {
                setPhrase(event.currentTarget.value);
                if (!uncertain) setMessage(null);
              }}
            />
            <Notice message={message} />
            <FaqEntryLink disabled={pending} onOpen={() => setFaqOpen(true)} />
            {uncertain ? (
              <Button className="w-full" onClick={proceedToLogin}>ログインへ進む</Button>
            ) : (
              <Button
                type="submit"
                className="w-full bg-destructive text-background hover:brightness-105"
                aria-busy={pending}
                disabled={!exact || pending}
              >
                {pending ? <ActionProgress>退会を確かめています</ActionProgress> : retry ? "もう一度送る" : "退会する"}
              </Button>
            )}
          </form>
        </>
      )}
    </RegistrationScreen>
  );
}
