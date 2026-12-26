import { useEffect, useRef, useState } from "react";
import { Button } from "../components/ui/button";
import { InitialAvatar } from "../components/ui/initial-avatar";
import type { Member, RemovalPreview } from "./registration";
import { RegistrationError } from "./registration";
import { memberColor } from "./member-color";
import { ActionProgress, detailClass, Notice, newRequestId, registrationMessage, useAction } from "./registration-screen";

export type RecoveryLinkState = { attemptId: string | null; url: string | null };

export function LinkActions({ url }: { url: string }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  const [shareable, setShareable] = useState(false);
  useEffect(() => {
    setShareable(typeof navigator.share === "function");
  }, []);
  useEffect(() => {
    setCopied(null);
  }, [url]);
  return (
    <div className="grid gap-2">
      <div className="flex gap-2">
        <Button variant="outline" size="sm" className="min-h-11 flex-1" onClick={() => {
          void Promise.resolve(navigator.clipboard?.writeText(url)).then(() => setCopied(navigator.clipboard !== undefined), () => setCopied(false));
        }}>コピー</Button>
        {shareable && <Button variant="outline" size="sm" className="min-h-11 flex-1" onClick={() => { void navigator.share({ url }).catch(() => undefined); }}>共有</Button>}
      </div>
      <p role="status" className="text-[13px] text-muted-foreground empty:hidden">{copied === null ? "" : copied ? "コピーしました。" : "コピーできませんでした。欄を長押ししてください。"}</p>
    </div>
  );
}

function RecoveryLinkIssuer({ issue, link, onLinkChange }: {
  issue: (data: { id: string }) => Promise<{ url: string }>;
  link: RecoveryLinkState;
  onLinkChange: (next: RecoveryLinkState) => void;
}) {
  const action = useAction();
  const inFlightRef = useRef(false);
  return (
    <div className="grid gap-3">
      <button
        type="button"
        aria-busy={action.pending}
        disabled={action.pending}
        onClick={() => {
          if (inFlightRef.current) return;
          inFlightRef.current = true;
          void action.run(async () => {
            try {
              const attemptId = link.attemptId ?? newRequestId();
              if (link.attemptId === null) onLinkChange({ url: link.url, attemptId });
              const result = await issue({ id: attemptId });
              onLinkChange({ url: result.url, attemptId: null });
            } finally {
              inFlightRef.current = false;
            }
          });
        }}
        className="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60"
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6 shrink-0 text-muted-foreground" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></svg>
        <span className="min-w-0 flex-1">
          <span className="block font-bold">{action.pending ? "発行しています" : "再ログイン用のリンクを発行"}</span>
          <span className="mt-1 block text-[13px] text-muted-foreground">端末をなくして、ログインできないとき</span>
        </span>
        {action.pending && <ActionProgress><span className="sr-only">発行しています</span></ActionProgress>}
      </button>
      {link.url !== null && <div className="grid gap-2 px-4 pb-3">
        <label className="grid gap-2 text-[13px] font-bold">再ログイン用のリンク
          <input className="min-h-11 w-full min-w-0 rounded-xl border border-input bg-card px-3 text-base font-normal" value={link.url} readOnly onFocus={(event) => event.currentTarget.select()} />
        </label>
        <LinkActions url={link.url} />
      </div>}
      <div className="px-4 empty:hidden"><Notice message={action.message} /></div>
    </div>
  );
}

export function MemberManageSheet({ member, canIssueRecoveryLink, issue, recoveryLink, onRecoveryLinkChange, onRemove, onClose }: {
  member: Member;
  canIssueRecoveryLink: boolean;
  issue: (data: { id: string }) => Promise<{ url: string }>;
  recoveryLink: RecoveryLinkState;
  onRecoveryLinkChange: (next: RecoveryLinkState) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    const active = document.activeElement;
    restoreFocusRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
    if (!dialog.open) {
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
    }
    closeButtonRef.current?.focus();
    return () => {
      const restoreFocus = restoreFocusRef.current;
      restoreFocusRef.current = null;
      if (restoreFocus?.isConnected) restoreFocus.focus();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-label={`${member.displayName}の管理`}
      className="fixed inset-x-0 bottom-0 top-auto z-50 mx-auto max-h-[88dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-[28px] border-0 bg-card p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-foreground shadow-[0_-8px_32px_rgb(0_0_0/0.5)] backdrop:bg-black/60"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="space-y-4">
        <div aria-hidden="true" className="mx-auto h-1.5 w-12 rounded-full bg-muted-foreground/30" />
        <div className="flex items-center gap-3 px-1">
          <InitialAvatar name={member.displayName} color={memberColor(member.userId)} />
          <div className="min-w-0">
            <h2 id="member-manage-title" className="text-2xl font-bold wrap-anywhere">{member.displayName}</h2>
            <p className={detailClass}><time className="font-latin" dateTime={member.joinedAt}>{member.joinedAt.slice(0, 10).replaceAll("-", ".")}</time> 参加</p>
          </div>
        </div>
        <div className="overflow-hidden rounded-2xl bg-secondary">
          {canIssueRecoveryLink && <RecoveryLinkIssuer issue={issue} link={recoveryLink} onLinkChange={onRecoveryLinkChange} />}
          <button
            type="button"
            onClick={() => {
              restoreFocusRef.current = null;
              onRemove();
            }}
            className={`flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left text-destructive focus-visible:outline-2 focus-visible:outline-ring ${canIssueRecoveryLink ? "border-t border-border" : ""}`}
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path d="m16 17 5-5-5-5" /><path d="M21 12H9" /></svg>
            <span className="min-w-0 flex-1 font-bold">グループから外す</span>
            <span aria-hidden="true" className="shrink-0 text-xl">›</span>
          </button>
        </div>
        <Button ref={closeButtonRef} variant="outline" className="w-full" onClick={onClose}>閉じる</Button>
      </div>
    </dialog>
  );
}

type RemovalRow = { key: string; label: string; count: number };

function removalRows(member: Member, preview: RemovalPreview): RemovalRow[] {
  return [
    { key: "ticket-applications", label: `${member.displayName}のチケットの申込`, count: preview.lost.ticketApplications },
    { key: "attendances", label: `${member.displayName}のこれからの参戦`, count: preview.lost.attendances },
    {
      key: "merch-and-drafts",
      label: `${member.displayName}が頼んだグッズと下書き`,
      count: preview.lost.merchRequests + preview.lost.merchDrafts + preview.lost.catalogDrafts,
    },
    { key: "ticket-distributions", label: `${member.displayName}に渡す予定のチケット`, count: preview.lost.ticketDistributions },
    { key: "merch-buyer-assignments", label: `${member.displayName}が購入担当のグッズ`, count: preview.lost.merchBuyerAssignments },
    { key: "companions", label: `${member.displayName}が同行者に入っている記録`, count: preview.lost.companions },
  ].filter((row) => row.count > 0);
}

function japanMonthDay(date: string) {
  const [, month, day] = date.split("-");
  return `${Number(month)}/${Number(day)}`;
}

function ActiveTicketWarning({ member, preview }: { member: Member; preview: RemovalPreview }) {
  if (preview.activeTickets.length === 0) return null;
  return (
    <section className="rounded-2xl bg-danger-soft p-4" aria-labelledby="active-ticket-warning-title">
      <h2 id="active-ticket-warning-title" className="font-bold text-destructive">みんなのチケットの記録も消えます</h2>
      <div className="mt-2 space-y-2 text-[15px] leading-6">
        {preview.activeTickets.map((ticket, index) => (
          <p key={`${index}-${ticket.concertName}-${ticket.date}-${ticket.quantity}-${ticket.recipientDisplayName}`}>
            {japanMonthDay(ticket.date)} {ticket.concertName}の{ticket.quantity}枚は、{member.displayName}の申込です。
            {ticket.recipientDisplayName !== "" && `${ticket.recipientDisplayName}に渡す分を含みます。`}
          </p>
        ))}
      </div>
    </section>
  );
}

function RemovalCounts({ member, preview }: { member: Member; preview: RemovalPreview }) {
  const rows = removalRows(member, preview);
  return (
    <section className="rounded-2xl bg-card p-4" aria-label="消えるものと残るもの">
      <h2 className="font-bold text-destructive">消えるもの</h2>
      {rows.length > 0 && <ul className="mt-2">
        {rows.map((row) => <li key={row.key} className="flex min-h-9 items-center gap-3 border-b border-border py-1.5 last:border-b-0">
          <span aria-hidden="true" className="shrink-0 text-destructive">−</span>
          <span className="min-w-0 flex-1">{row.label}</span>
          <span className="shrink-0 font-latin tabular-nums text-muted-foreground">{row.count}件</span>
        </li>)}
      </ul>}
      <h2 className="mt-4 font-bold text-status-success">残るもの</h2>
      <ul className="mt-2">
        {preview.kept.attendances > 0 && <li className="flex min-h-9 items-center gap-3 border-b border-border py-1.5">
          <span aria-hidden="true" className="shrink-0 text-status-success">✓</span>
          <span className="min-w-0 flex-1">行った公演の参戦（{member.displayName}だけが見られます）</span>
          <span className="shrink-0 font-latin tabular-nums text-muted-foreground">{preview.kept.attendances}件</span>
        </li>}
        <li className="flex min-h-9 items-center gap-3 py-1.5">
          <span aria-hidden="true" className="shrink-0 text-status-success">✓</span>
          <span className="min-w-0 flex-1">公演、セトリ、確定したグッズ</span>
        </li>
      </ul>
    </section>
  );
}

function shouldReloadMembers(error: unknown) {
  return error instanceof RegistrationError && (error.code === "forbidden" || error.code === "not_found");
}

export function MemberRemoveConfirmation({ member, previewMember, removeMember, reloadMembers, removePending, onRemovePendingChange, onCancel, onRemoved }: {
  member: Member;
  previewMember: (userId: string) => Promise<RemovalPreview>;
  removeMember: (userId: string) => Promise<{ accepted: boolean }>;
  reloadMembers: () => Promise<void>;
  removePending: boolean;
  onRemovePendingChange: (pending: boolean) => void;
  onCancel: () => void;
  onRemoved: (userId: string) => void;
}) {
  const [state, setState] = useState<
    { status: "loading" } | { status: "error"; message: string } | { status: "ready"; preview: RemovalPreview }
  >({ status: "loading" });
  const [removeError, setRemoveError] = useState<string | null>(null);
  const removePendingRef = useRef(false);

  useEffect(() => {
    let active = true;
    setState({ status: "loading" });
    previewMember(member.userId).then((preview) => {
      if (active) setState({ status: "ready", preview });
    }).catch((error: unknown) => {
      if (shouldReloadMembers(error)) void reloadMembers();
      if (active) setState({ status: "error", message: registrationMessage(error) });
    });
    return () => { active = false; };
  }, [member.userId, previewMember, reloadMembers]);

  async function confirmRemoval() {
    if (removePendingRef.current || removePending) return;
    removePendingRef.current = true;
    onRemovePendingChange(true);
    setRemoveError(null);
    try {
      await removeMember(member.userId);
      await reloadMembers();
      onRemovePendingChange(false);
      removePendingRef.current = false;
      onRemoved(member.userId);
    } catch (error) {
      if (shouldReloadMembers(error)) await reloadMembers();
      setRemoveError(registrationMessage(error));
      onRemovePendingChange(false);
      removePendingRef.current = false;
    }
  }

  return (
    <div className="space-y-3">
      {state.status === "loading" && <p className={detailClass}>消えるものと残るものを確かめています。</p>}
      {state.status === "error" && <>
        <Notice message={state.message} />
        <Button variant="outline" className="w-full" onClick={onCancel}>やめる</Button>
      </>}
      {state.status === "ready" && <>
        <ActiveTicketWarning member={member} preview={state.preview} />
        <RemovalCounts member={member} preview={state.preview} />
        <p className="rounded-2xl bg-accent-soft p-4 leading-6">出してある招待リンクは、すべて使えなくなります。ほかの人を招待するときは、新しく発行してください。</p>
        <Notice message={removeError} />
        <Button
          className="w-full bg-destructive text-background hover:brightness-105"
          aria-busy={removePending}
          disabled={removePending}
          onClick={() => { void confirmRemoval(); }}
        >{removePending ? <ActionProgress>外しています</ActionProgress> : "グループから外す"}</Button>
        <Button variant="outline" className="w-full" disabled={removePending} onClick={onCancel}>やめる</Button>
      </>}
    </div>
  );
}
