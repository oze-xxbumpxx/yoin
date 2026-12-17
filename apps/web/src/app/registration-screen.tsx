import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Link, NavLink, useLocation, useParams } from "react-router";
import { RegistrationError } from "./registration";
import { useAccount } from "./account-provider";
import { formatJapanShortDateTime, nextTicketActions, remainingText } from "./ticket-utils";

const messages: Record<string, string> = {
  account_closing: "退会の手続き中です。",
  invite_unusable: "この招待は使えません。新しい招待リンクを受け取ってください。",
  setup_closed: "オーナーはすでに登録されています。",
  recovery_unusable: "このリンクではアカウントを戻せません。新しいリンクを受け取ってください。",
  recovery_pending: "アカウントを戻す手続き中です。完了までお待ちください。",
  too_many_attempts: "1時間たってから、もう一度お試しください。",
  not_registered: "招待リンクから参加してください。",
  unauthenticated: "もう一度ログインしてください。",
  invalid_input: "入力内容を確かめてください。",
  already_exists: "同じ登録がすでにあります。",
  notification_denied: "通知が拒否されています。端末の設定で許可してから登録してください。",
  not_found: "グループが見つかりません。",
  group_closing: "このグループでは書き込めません。",
  forbidden: "この操作はできません。",
  id_conflict: "同じ操作を、別の内容では送れません。",
  invalid_transition: "その状態には進めません。",
  reminder_conflict: "リマインドの送信と重なったため保存できませんでした。もう一度やり直してください。",
  stale_version: "ほかの画面で内容が変わっています。最新の内容を読み直して、もう一度やり直してください。",
  in_use: "ほかのデータが使っているため、いまは消せません。",
  maintenance: "ただいまメンテナンス中です。",
  internal: "処理できませんでした。しばらくしてからやり直してください。",
  AUTH_CANCELLED: "パスキーの操作を取り消しました。もう一度お試しください。",
  REGISTRATION_CANCELLED: "パスキーの操作を取り消しました。もう一度お試しください。",
  ERROR_CEREMONY_ABORTED: "パスキーの操作を取り消しました。もう一度お試しください。",
  passkey_unsupported: "この端末やブラウザではパスキーを使えません。対応する端末でやり直してください。",
};

export function registrationMessage(error: unknown) {
  if (error instanceof RegistrationError && Object.hasOwn(messages, error.code)) return messages[error.code];
  return "時間をおいてやり直してください。";
}

export function requirePasskeySupport() {
  if (typeof window.PublicKeyCredential !== "function") throw new RegistrationError(0, "passkey_unsupported");
}

export function newRequestId(now = Date.now()) {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  for (let i = 5; i >= 0; --i) {
    bytes[i] = now % 256;
    now = Math.floor(now / 256);
  }
  bytes[6] = (bytes[6] & 15) | 112;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export const fieldClass = "mt-2 block min-h-12 w-full min-w-0 rounded-2xl border border-input bg-secondary px-4 text-base font-normal shadow-inner focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-invalid:border-destructive";
export const labelClass = "block min-w-0 text-[13px] font-bold";
export const detailClass = "text-[13px] text-muted-foreground";
const headingClass = "font-bold text-balance wrap-anywhere [line-break:strict] focus-visible:outline-none";

export function RegistrationScreen({ title, headingRef, eyebrow, description, invitation = false, group = false, back = false, header, children }: {
  title: string; headingRef?: (heading: HTMLHeadingElement | null) => void; eyebrow?: string; description?: string;
  invitation?: boolean; group?: boolean; back?: boolean; header?: ReactNode; children: ReactNode;
}) {
  const { groupId } = useParams();
  const { pathname } = useLocation();
  const groupHome = groupId === undefined ? ".." : `/groups/${groupId}`;
  const groupConcerts = groupId === undefined ? "../concerts" : `/groups/${groupId}/concerts`;
  const groupAccount = groupId === undefined ? "../account" : `/groups/${groupId}/account`;
  const concertsActive = pathname.includes("/concerts") || pathname.includes("/ticket-applications");
  return (
    <section data-registration-screen="" data-group-shell={group ? "" : undefined} className={`flex w-full flex-col gap-6 [&_[data-slot=button]]:min-h-12 [&_[aria-busy=true]:disabled]:opacity-70 ${group ? "pb-36" : ""}`}>
      {header ?? <div className={back ? "flex items-center gap-4" : invitation ? "rounded-md bg-card p-4" : undefined}>
        {back && <Link to=".." aria-label="戻る" className="grid size-11 shrink-0 place-items-center rounded-full bg-secondary focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"><span aria-hidden="true">❮</span></Link>}
        <div className="min-w-0">
          {eyebrow && <p className="mb-2 font-latin text-[11px] font-bold tracking-[0.14em] text-muted-foreground">{eyebrow}</p>}
          <h1 ref={headingRef} tabIndex={-1} className={`${headingClass} ${invitation ? "text-xl" : "text-2xl"}`}>{title}</h1>
          {description && <p className="mt-2 text-muted-foreground">{description}</p>}
        </div>
      </div>}
      {children}
      {group && <div className="fixed inset-x-0 bottom-0 z-40 mx-auto w-full max-w-lg px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <DeadlineRibbon groupId={groupId} />
        <nav aria-label="グループのナビゲーション" className="app-bottom-nav flex justify-around text-[13px]">
          <NavLink to={groupHome} end className={({ isActive }) => `flex min-h-11 min-w-16 flex-col items-center justify-center rounded-lg focus-visible:outline-2 focus-visible:outline-ring ${isActive ? "font-bold" : "text-muted-foreground"}`}>
            <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round"><path d="m3 10 9-7 9 7v10h-6v-6H9v6H3z" /></svg>
            ホーム
          </NavLink>
          <Link to={groupConcerts} aria-current={concertsActive ? "page" : undefined} className={`flex min-h-11 min-w-16 flex-col items-center justify-center rounded-lg focus-visible:outline-2 focus-visible:outline-ring ${concertsActive ? "font-bold" : "text-muted-foreground"}`}>
            <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round"><path d="M3 8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4z" /><path d="M13 6v12" strokeDasharray="2 3" /></svg>
            公演
          </Link>
          <NavLink to={groupAccount} className={({ isActive }) => `flex min-h-11 min-w-16 flex-col items-center justify-center rounded-lg focus-visible:outline-2 focus-visible:outline-ring ${isActive ? "font-bold" : "text-muted-foreground"}`}>
            <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="currentColor"><circle cx="12" cy="7" r="4" /><path d="M4 21a8 8 0 0 1 16 0z" /></svg>
            自分
          </NavLink>
        </nav>
      </div>}
    </section>
  );
}


const ticketApplicationsChangedEvent = "yoin:ticket-applications-changed";

export function notifyTicketApplicationsChanged() {
  window.dispatchEvent(new Event(ticketApplicationsChangedEvent));
}

function DeadlineRibbon({ groupId }: { groupId: string | undefined }) {
  const account = useAccount();
  const api = account?.api ?? null;
  const [action, setAction] = useState<ReturnType<typeof nextTicketActions>[number] | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const listener = () => setRevision((value) => value + 1);
    window.addEventListener(ticketApplicationsChangedEvent, listener);
    return () => window.removeEventListener(ticketApplicationsChangedEvent, listener);
  }, []);
  useEffect(() => {
    if (api === null || groupId === undefined) return;
    let active = true;
    void api.ticketApplications(groupId, { applicant: "me" }).then((applications) => {
      if (active) setAction(nextTicketActions(applications, Date.now())[0] ?? null);
    }).catch(() => { if (active) setAction(null); });
    return () => { active = false; };
  }, [api, groupId, revision]);
  if (action === null || groupId === undefined) return null;
  return (
    <Link to={`/groups/${groupId}/ticket-applications/${action.application.id}`}
      className="mb-2 flex min-h-14 items-center gap-3 rounded-md bg-accent-soft px-4 py-3 focus-visible:outline-2 focus-visible:outline-ring">
      <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-full border-4 border-accent font-latin text-[11px] font-bold leading-none">
        {remainingText(action.timestamp, Date.now()).replace(" のこり", "")}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-bold">{action.label} <time dateTime={action.at}>{formatJapanShortDateTime(action.at)}</time></span>
        <span className="block truncate text-[13px] text-muted-foreground">{action.application.concertTitle}・{action.application.saleName ?? "受付名なし"}</span>
      </span>
      <span aria-hidden="true" className="ml-1 flex h-8 shrink-0 items-center border-l border-dashed border-current/30 pl-2">›</span>
    </Link>
  );
}

export function Notice({ message }: { message: string | null }) {
  return message === null ? null : (
    <p role="alert" className="flex items-start gap-2 rounded-lg bg-secondary px-3 py-2 text-[13px]">
      <svg aria-hidden="true" viewBox="0 0 16 16" className="mt-0.5 size-4 shrink-0 text-destructive" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="8" cy="8" r="6" /><path d="M8 4.5v4m0 1.5v1.5" /></svg>
      <span className="wrap-anywhere">{message}</span>
    </p>
  );
}

export function PasskeyIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="7.5" cy="16.5" r="4" /><path d="m10.3 13.7 9.2-9.2M16 8l2.5 2.5M13.5 10.5 16 13" /></svg>;
}

export function ActionProgress({ children }: { children: ReactNode }) {
  return <>
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5 shrink-0 motion-safe:animate-spin" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
      <circle cx="12" cy="12" r="9" strokeOpacity="0.3" />
      <path d="M21 12a9 9 0 0 0-9-9" />
    </svg>
    {children}
  </>;
}

export function useAction<T extends string = never>() {
  const [active, setActive] = useState<{ name?: T } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  async function run(action: () => Promise<void>, name?: T, formatError: (error: unknown) => string = registrationMessage) {
    setActive({ name });
    setMessage(null);
    try { await action(); }
    catch (error) { setMessage(formatError(error)); }
    finally { setActive(null); }
  }
  return { pending: active !== null, pendingAction: active?.name, message, setMessage, run };
}
