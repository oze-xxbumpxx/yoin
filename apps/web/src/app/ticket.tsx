import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { Button } from "../components/ui/button";
import { ConcertArt } from "../components/ui/concert-art";
import { StatusBadge } from "../components/ui/status-badge";
import type { StatusBadgeTone } from "../components/ui/status-badge";
import { useAccount } from "./account-provider";
import { concertColor } from "./concert-utils";
import { NavigationBlocker } from "./navigation-blocker";
import type { LeaveBlocker } from "./navigation-blocker";
import type { Concert, PushSubscription, TicketApplication, TicketApplicationInput } from "./registration";
import { RegistrationError } from "./registration";
import {
  ActionProgress, detailClass, newRequestId, Notice, notifyTicketApplicationsChanged, RegistrationScreen, registrationMessage, useAction,
} from "./registration-screen";
import {
  formTicketDisplayStatus, formatJapanDateTime, formatJapanShortDateTime, japanInputToIso, japanInputValue, nextTicketActions,
  ticketStatusLabels,
} from "./ticket-utils";
import type { NextTicketAction } from "./ticket-utils";

function useApi() {
  const account = useAccount();
  return account?.api ?? null;
}

function ticketError(error: unknown) {
  if (error instanceof RegistrationError) {
    if (error.code === "reminder_conflict") return "リマインドの送信と重なったため保存できませんでした。画面を読み直しました。もう一度やり直してください。";
    if (error.code === "stale_version") return "ほかの画面で申込が変わっています。最新の内容を読み直します。もう一度やり直してください。";
    if (error.code === "invalid_transition") return "その状態には進めません。画面を読み直しました。";
    if (error.code === "invalid_input" && error.errors.length > 0) {
      const labels = new Map([
        ["saleName", "受付名"], ["quantity", "枚数"], ["pickupMethod", "受取方法"], ["resultAnnouncedAt", "結果発表日時"],
        ["paymentDeadline", "入金期限"], ["pickupStartsAt", "受取開始日時"], ["seatOrEntryNumber", "座席・整理番号"],
      ]);
      const paths = error.errors.map((entry) => labels.get(entry.path) ?? entry.path).filter((path) => path !== "");
      if (paths.length > 0) return `${Array.from(new Set(paths)).join("、")}を確かめてください。`;
    }
  }
  return registrationMessage(error);
}

type DetailData = { application: TicketApplication; concert: Concert; pushSubscriptions: PushSubscription[] | null };

export function TicketApplicationScreen() {
  const { groupId = "", applicationId = "" } = useParams();
  const [search] = useSearchParams();
  const api = useApi();
  const account = useAccount();
  const [data, setData] = useState<DetailData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (api === null) return;
    let active = true;
    void api.ticketApplication(groupId, applicationId).then(async (application) => {
      const [concert, pushSubscriptions] = await Promise.all([
        api.concert(groupId, application.concertId),
        api.pushSubscriptions().catch(() => null),
      ]);
      return { application, concert, pushSubscriptions };
    }).then((result) => {
      if (active) { setData(result); setLoadError(null); }
    }).catch((error: unknown) => {
      if (active) setLoadError(error instanceof RegistrationError && error.code === "not_found" ? "申込が見つかりません。" : ticketError(error));
    });
    return () => { active = false; };
  }, [api, groupId, applicationId, version]);

  function reload() {
    setVersion((value) => value + 1);
  }

  if (loadError !== null) return <RegistrationScreen title="申込" group back><Notice message={loadError} /></RegistrationScreen>;
  if (api === null || data === null) return <RegistrationScreen title="申込" group back><p className={detailClass}>読み込んでいます。</p></RegistrationScreen>;
  if (search.get("edit") === "1") {
    const applicant = account?.account?.kind === "registered" && account.account.user.userId === data.application.applicantUserId;
    if (!applicant) return <RegistrationScreen title="申込を直す" group back><Notice message="この操作はできません。" /></RegistrationScreen>;
    return <TicketApplicationForm groupId={groupId} concert={data.concert} initial={data.application} onSaved={reload} />;
  }
  return <TicketApplicationDetail data={data} reload={reload} />;
}

export function NewTicketApplicationScreen() {
  const { groupId = "" } = useParams();
  const [search] = useSearchParams();
  const concertId = search.get("concertId") ?? "";
  const api = useApi();
  const [concert, setConcert] = useState<Concert | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  useEffect(() => {
    if (api === null || concertId === "") return;
    let active = true;
    void api.concert(groupId, concertId).then((result) => {
      if (active) { setConcert(result); setLoadError(null); }
    }).catch((error: unknown) => { if (active) setLoadError(ticketError(error)); });
    return () => { active = false; };
  }, [api, groupId, concertId]);
  if (concertId === "") return <RegistrationScreen title="申込を足す" group back><Notice message="公演が見つかりません。" /></RegistrationScreen>;
  if (loadError !== null) return <RegistrationScreen title="申込を足す" group back><Notice message={loadError} /></RegistrationScreen>;
  if (api === null || concert === null) return <RegistrationScreen title="申込を足す" group back><p className={detailClass}>読み込んでいます。</p></RegistrationScreen>;
  return <TicketApplicationForm groupId={groupId} concert={concert} initial={null} />;
}

const applicationFormSteps = ["内容", "日付", "確認"] as const;
const ticketFieldClass = "mt-2 block min-h-12 w-full min-w-0 rounded-[12px] border border-input bg-secondary px-4 text-base font-normal shadow-inner focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-invalid:border-destructive";
const ticketLabelClass = "block min-w-0 text-[13px] font-bold";
const ticketChoiceClass = "flex min-h-11 cursor-pointer items-center justify-center rounded-[12px] border px-3 text-center text-[13px] font-bold focus-within:outline-2 focus-within:outline-ring";
const hourMs = 60 * 60_000;
const dayMs = 24 * hourMs;

function reviewDate(value: string) {
  const iso = japanInputToIso(value);
  return iso === null ? "未入力" : formatJapanDateTime(iso);
}

function TicketApplicationForm({ groupId, concert, initial, onSaved }: {
  groupId: string; concert: Concert; initial: TicketApplication | null; onSaved?: () => void;
}) {
  const api = useApi();
  const account = useAccount();
  const navigate = useNavigate();
  const action = useAction<"save">();
  const [step, setStep] = useState(0);
  const [saleName, setSaleName] = useState(initial?.saleName ?? "");
  const [quantity, setQuantity] = useState(String(initial?.quantity ?? 1));
  const [pickupMethod, setPickupMethod] = useState<"convenience" | "smart">(initial?.pickupMethod ?? "convenience");
  const [status, setStatus] = useState<"applied" | "won">(initial?.status === "won" ? "won" : "applied");
  const [resultAnnouncedAt, setResultAnnouncedAt] = useState(japanInputValue(initial?.resultAnnouncedAt ?? null));
  const [paymentDeadline, setPaymentDeadline] = useState(japanInputValue(initial?.paymentDeadline ?? null));
  const [pickupStartsAt, setPickupStartsAt] = useState(japanInputValue(initial?.pickupStartsAt ?? null));
  const [seatOrEntryNumber, setSeatOrEntryNumber] = useState(initial?.seatOrEntryNumber ?? "");
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const stepHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const previousStepRef = useRef(step);
  const [heading, setHeading] = useState<HTMLHeadingElement | null>(null);

  useEffect(() => {
    if (initial === null) return;
    setSaleName(initial.saleName ?? "");
    setQuantity(String(initial.quantity));
    setPickupMethod(initial.pickupMethod);
    setStatus(initial.status === "won" ? "won" : "applied");
    setResultAnnouncedAt(japanInputValue(initial.resultAnnouncedAt));
    setPaymentDeadline(japanInputValue(initial.paymentDeadline));
    setPickupStartsAt(japanInputValue(initial.pickupStartsAt));
    setSeatOrEntryNumber(initial.seatOrEntryNumber ?? "");
  }, [initial]);

  useEffect(() => {
    if (previousStepRef.current === step) return;
    previousStepRef.current = step;
    stepHeadingRef.current?.focus();
  }, [step]);

  const applicantName = account?.account?.kind === "registered" ? account.account.user.displayName : "あなた";
  const previewPaymentDeadline = japanInputToIso(paymentDeadline);
  const previewStatus = formTicketDisplayStatus(initial?.status ?? status, previewPaymentDeadline, Date.now());
  const previewApplication: ApplicationTicketValues = {
    id: initial?.id ?? "00000000-0000-0000-0000-000000000000",
    saleName: saleName.trim() === "" ? "受付名" : saleName.trim(),
    quantity: Math.max(1, Number(quantity) || 1),
    pickupMethod,
    displayStatus: previewStatus,
    seatOrEntryNumber: seatOrEntryNumber.trim() === "" ? null : seatOrEntryNumber.trim(),
    applicantDisplayName: applicantName,
  };
  const dirty = saleName !== (initial?.saleName ?? "") || quantity !== String(initial?.quantity ?? 1) || pickupMethod !== (initial?.pickupMethod ?? "convenience")
    || (initial === null && status !== "applied") || resultAnnouncedAt !== japanInputValue(initial?.resultAnnouncedAt ?? null)
    || paymentDeadline !== japanInputValue(initial?.paymentDeadline ?? null) || pickupStartsAt !== japanInputValue(initial?.pickupStartsAt ?? null)
    || seatOrEntryNumber !== (initial?.seatOrEntryNumber ?? "");

  function goNext(form: HTMLFormElement | null) {
    if (form?.reportValidity() !== false) setStep((value) => Math.min(value + 1, applicationFormSteps.length - 1));
  }

  function payload(): TicketApplicationInput {
    const text = (value: string) => value.trim() === "" ? null : value.trim();
    return {
      saleName: text(saleName),
      quantity: Number(quantity),
      pickupMethod,
      resultAnnouncedAt: japanInputToIso(resultAnnouncedAt),
      paymentDeadline: japanInputToIso(paymentDeadline),
      pickupStartsAt: japanInputToIso(pickupStartsAt),
      seatOrEntryNumber: text(seatOrEntryNumber),
    };
  }

  async function save() {
    if (api === null) return;
    const value = payload();
    if (initial !== null) {
      try {
        await api.updateTicketApplication(groupId, initial.id, { ...value, updatedAt: initial.updatedAt });
      } catch (error) {
        if (error instanceof RegistrationError && error.code === "stale_version") onSaved?.();
        throw error;
      }
      notifyTicketApplicationsChanged();
      onSaved?.();
      await navigate(`/groups/${groupId}/ticket-applications/${initial.id}`);
      return;
    }
    const key = JSON.stringify({ concertId: concert.id, status, ...value });
    if (attempt.current?.key !== key) attempt.current = { key, id: newRequestId() };
    const created = await api.createTicketApplication(groupId, { id: attempt.current.id, concertId: concert.id, status, ...value });
    notifyTicketApplicationsChanged();
    await navigate(`/groups/${groupId}/ticket-applications/${created.id}`);
  }

  return (
    <NavigationBlocker when={dirty && !action.pending}>{(blocker) => (
    <RegistrationScreen title={initial === null ? "申込を足す" : "申込を直す"} headingRef={setHeading} group back>
      <div className="space-y-4">
        <div className="space-y-3">
          <ConcertLine concert={concert} />
          <ApplicationTicket application={previewApplication} compact />
          <ol aria-label="入力の段階" className="flex rounded-2xl bg-card p-1.5 text-[13px]">
            {applicationFormSteps.map((label, index) => <li key={label} aria-current={step === index ? "step" : undefined}
              className={`flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-xl px-2 ${step === index ? "bg-secondary font-bold text-foreground" : "text-muted-foreground"}`}>
              <span aria-hidden="true" className={`grid size-5 place-items-center rounded-full font-latin text-[11px] font-bold ${index < step ? "bg-accent text-accent-foreground" : step === index ? "border border-accent bg-card text-accent" : "bg-secondary text-muted-foreground"}`}>{index < step ? "✓" : index + 1}</span>
              {label}
            </li>)}
          </ol>
        </div>
        <form method="post" className="space-y-3" onSubmit={(event) => {
          event.preventDefault();
          void action.run(save, "save", ticketError);
        }}>
          {step === 0 && <section aria-labelledby="ticket-form-basic" className="space-y-3 rounded-2xl bg-card p-4">
            <div><h2 ref={stepHeadingRef} tabIndex={-1} id="ticket-form-basic" className="text-[15px] font-bold focus-visible:outline-2 focus-visible:outline-ring">受付の内容</h2></div>
            <label className={ticketLabelClass}>受付名<input className={ticketFieldClass} value={saleName} maxLength={100} placeholder="例: FC先行" onChange={(event) => setSaleName(event.currentTarget.value)} /></label>
            <label className={ticketLabelClass}>枚数<input className={ticketFieldClass} type="number" min={1} max={99} inputMode="numeric" value={quantity} onChange={(event) => setQuantity(event.currentTarget.value)} required /></label>
            <fieldset>
              <legend className="text-[13px] font-bold">受取方法</legend>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {([["convenience", "コンビニ発券"], ["smart", "スマートチケット"]] as const).map(([value, label]) => <label key={value}
                  className={`${ticketChoiceClass} ${pickupMethod === value ? "border-accent bg-accent text-accent-foreground" : "border-transparent bg-secondary"}`}>
                  <input type="radio" name="pickup-method" className="sr-only" checked={pickupMethod === value} onChange={() => setPickupMethod(value)} />
                  {label}
                </label>)}
              </div>
            </fieldset>
            {initial === null && <fieldset>
              <legend className="text-[13px] font-bold">今の状態</legend>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {([["applied", "申込済み"], ["won", "当選"]] as const).map(([value, label]) => <label key={value}
                  className={`${ticketChoiceClass} ${status === value ? "border-accent bg-accent text-accent-foreground" : "border-transparent bg-secondary"}`}>
                  <input type="radio" name="ticket-status" className="sr-only" checked={status === value} onChange={() => setStatus(value)} />
                  {label}
                </label>)}
              </div>
            </fieldset>}
          </section>}
          {step === 1 && <section aria-labelledby="ticket-form-dates" className="space-y-3 rounded-2xl bg-card p-4">
            <div><h2 ref={stepHeadingRef} tabIndex={-1} id="ticket-form-dates" className="text-[15px] font-bold focus-visible:outline-2 focus-visible:outline-ring">日付</h2></div>
            <label className={ticketLabelClass}>結果発表日時<input className={ticketFieldClass} type="datetime-local" value={resultAnnouncedAt} onChange={(event) => setResultAnnouncedAt(event.currentTarget.value)} /></label>
            <label className={ticketLabelClass}>入金期限<input className={ticketFieldClass} type="datetime-local" value={paymentDeadline} onChange={(event) => setPaymentDeadline(event.currentTarget.value)} /></label>
            <label className={ticketLabelClass}>受取開始日時<input className={ticketFieldClass} type="datetime-local" value={pickupStartsAt} onChange={(event) => setPickupStartsAt(event.currentTarget.value)} /></label>
          </section>}
          {step === 2 && <section aria-labelledby="ticket-form-review" className="space-y-3 rounded-2xl bg-card p-4">
            <div><h2 ref={stepHeadingRef} tabIndex={-1} id="ticket-form-review" className="text-[15px] font-bold focus-visible:outline-2 focus-visible:outline-ring">確認</h2></div>
            <label className={ticketLabelClass}>座席・整理番号<input className={ticketFieldClass} value={seatOrEntryNumber} maxLength={200} placeholder="分かっていれば入力" onChange={(event) => setSeatOrEntryNumber(event.currentTarget.value)} /></label>
            <dl className="grid gap-2 rounded-2xl bg-secondary p-3 text-[13px]">
              {([
                ["受付名", saleName.trim() === "" ? "未入力" : saleName.trim()],
                ["枚数", quantity.trim() !== "" && Number.isFinite(Number(quantity)) ? String(Number(quantity)) : "未入力"],
                ["受取方法", pickupMethod === "convenience" ? "コンビニ発券" : "スマートチケット"],
                ["状態", ticketStatusLabels[previewStatus]],
                ["座席・整理番号", seatOrEntryNumber.trim() === "" ? "未入力" : seatOrEntryNumber.trim()],
              ] as const).map(([label, value]) => <div key={label} className="grid gap-0.5">
                <dt className="text-muted-foreground">{label}</dt><dd className="min-w-0 font-bold wrap-anywhere">{value}</dd>
              </div>)}
              {([["結果発表", resultAnnouncedAt], ["入金期限", paymentDeadline], ["受取開始", pickupStartsAt]] as const).map(([label, value]) => <div key={label} className="flex justify-between gap-3">
                <dt className="text-muted-foreground">{label}</dt><dd className="font-bold">{reviewDate(value)}</dd>
              </div>)}
            </dl>
          </section>}
          <Notice message={action.message} />
          <div className="flex gap-3">
            {step > 0 && <Button type="button" variant="outline" className="flex-1" onClick={() => setStep((value) => Math.max(0, value - 1))}>戻る</Button>}
            {/* keyで別DOMにし、click中のtype変更による暗黙送信を防ぐ */}
            {step < applicationFormSteps.length - 1
              ? <Button key="next" type="button" className="flex-1" onClick={(event) => goNext(event.currentTarget.form)}>次へ</Button>
              : <Button key="save" type="submit" className="flex-1" aria-busy={action.pending} disabled={action.pending || api === null}>
                {action.pending ? <ActionProgress>保存しています</ActionProgress> : "保存"}
              </Button>}
          </div>
        </form>
      </div>
      <TicketApplicationLeaveDialog blocker={blocker} fallbackFocus={heading} />
    </RegistrationScreen>
    )}</NavigationBlocker>
  );
}

function TicketApplicationLeaveDialog({ blocker, fallbackFocus }: { blocker: LeaveBlocker; fallbackFocus: HTMLHeadingElement | null }) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const stayButtonRef = useRef<HTMLButtonElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    if (blocker.state === "blocked") {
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
    if (restoreFocus !== null && restoreFocus.isConnected) restoreFocus.focus();
    else fallbackFocus?.focus();
  }, [blocker.state, fallbackFocus]);

  return (
    <dialog
      ref={dialogRef}
      role="alertdialog"
      aria-labelledby="ticket-application-leave"
      aria-describedby="ticket-application-leave-description"
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-sm overflow-y-auto rounded-lg border-0 bg-card p-4 text-foreground shadow-[0_8px_24px_rgb(0_0_0/0.5)] backdrop:bg-black/60"
      onCancel={(event) => {
        event.preventDefault();
        blocker.reset();
      }}
    >
      <div className="space-y-3">
        <h2 id="ticket-application-leave" className="font-bold">保存していない変更は消えます</h2>
        <p id="ticket-application-leave-description" className="text-[13px]">この画面を離れると、保存していない変更は残りません。離れますか。</p>
        <div className="grid grid-cols-2 gap-3">
          <Button ref={stayButtonRef} onClick={() => blocker.reset()}>この画面に残る</Button>
          <Button variant="outline" onClick={() => blocker.proceed()}>離れる</Button>
        </div>
      </div>
    </dialog>
  );
}

function TicketDetailHeader({ applicant }: { applicant: boolean }) {
  return (
    <div className="flex items-center gap-4">
      <Link to=".." aria-label="戻る" className="grid size-11 shrink-0 place-items-center rounded-full bg-secondary focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"><span aria-hidden="true">❮</span></Link>
      <div className="min-w-0 flex-1">
        <h1 tabIndex={-1} className="font-bold text-balance wrap-anywhere text-lg [line-break:strict] focus-visible:outline-none">チケット申込</h1>
      </div>
      {applicant && <Link to="?edit=1" className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-2 text-[14px] font-bold focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring">
        <PencilIcon className="size-4" />編集
      </Link>}
    </div>
  );
}

function TicketApplicationDetail({ data, reload }: { data: DetailData; reload: () => void }) {
  const { groupId = "" } = useParams();
  const api = useApi();
  const account = useAccount();
  const navigate = useNavigate();
  const action = useAction<"status" | "delete">();
  const { application, concert } = data;
  const applicant = account?.account?.kind === "registered" && account.account.user.userId === application.applicantUserId;
  const next = nextTicketActions([application], Date.now())[0] ?? null;

  async function changeStatus(status: TicketApplication["status"]) {
    if (api === null) return;
    try {
      await api.changeTicketApplicationStatus(groupId, application.id, status);
      notifyTicketApplicationsChanged();
    } finally {
      reload();
    }
  }

  async function remove() {
    if (api === null) return;
    await api.deleteTicketApplication(groupId, application.id);
    notifyTicketApplicationsChanged();
    await navigate(`/groups/${groupId}/concerts/${application.concertId}`);
  }

  const now = Date.now();
  const paymentActionInPanel = next?.kind === "payment" && applicant === true;
  const expiredActionInPanel = application.displayStatus === "expired" && applicant === true;
  const paidActionInPanel = paymentActionInPanel || expiredActionInPanel;

  return (
    <RegistrationScreen title="チケット申込" group header={<TicketDetailHeader applicant={applicant} />}>
      <ConcertLine concert={concert} />
      <ApplicationTicket application={application} />
      {application.displayStatus !== "lost" && application.displayStatus !== "expired" && <Progress status={application.status} />}
      {next !== null && next.kind !== "pickup" && application.displayStatus !== "expired" && <NextActionPanel
        next={next}
        now={now}
        applicant={applicant === true}
        pending={action.pending}
        onPaid={() => void action.run(() => changeStatus("paid"), "status", ticketError)}
      />}
      {application.displayStatus === "expired" && <section role="alert" className="rounded-2xl border border-destructive/40 bg-danger-soft p-4">
        <p className="font-bold text-destructive">入金期限を過ぎています。入金済みなら状態を進めてください。</p>
        {applicant && <Button className="mt-4 w-full" disabled={action.pending} onClick={() => void action.run(() => changeStatus("paid"), "status", ticketError)}>入金済みにする</Button>}
      </section>}
      {application.status === "paid" && application.pickupStartsAt !== null && <PickupNotice application={application} />}
      {applicant && application.status === "paid" && <Button className="w-full" disabled={action.pending} onClick={() => void action.run(() => changeStatus("picked_up"), "status", ticketError)}>受取済みにする</Button>}
      {applicant && application.status === "won" && !paidActionInPanel && <Button className="w-full" disabled={action.pending} onClick={() => void action.run(() => changeStatus("paid"), "status", ticketError)}>入金済みにする</Button>}
      <DeadlineAndReminders application={application} pushSubscriptions={data.pushSubscriptions} />
      <Notice message={action.message} />
      {applicant && <div className="mt-auto grid gap-3 pb-2">
        {application.status === "applied" && <div className="grid grid-cols-2 gap-3">
          <Button variant="secondary" disabled={action.pending} onClick={() => void action.run(() => changeStatus("won"), "status", ticketError)}>当選にする</Button>
          <Button variant="secondary" disabled={action.pending} onClick={() => void action.run(() => changeStatus("lost"), "status", ticketError)}>落選にする</Button>
        </div>}
        <div className="border-t border-border pt-3 text-center">
          <Button variant="danger" disabled={action.pending} onClick={() => void action.run(remove, "delete", ticketError)}>申込を消す</Button>
        </div>
      </div>}
    </RegistrationScreen>
  );
}

function Progress({ status }: { status: TicketApplication["status"] }) {
  const steps = [
    ["applied", "申込済み"], ["won", "当選"], ["paid", "入金済み"], ["picked_up", "受取済み"],
  ] as const;
  const current = steps.findIndex(([key]) => key === status);
  return <ol aria-label="申込の段階" className="flex px-1 py-2">
    {steps.map(([key, label], index) => {
      const completed = index < current;
      const active = index === current;
      return <li key={key} className="relative grid flex-1 justify-items-center gap-1.5 text-center text-[12px] leading-tight">
        {index > 0 && <span aria-hidden="true" className={`absolute right-1/2 top-3.5 h-0.5 w-full ${index <= current ? "bg-accent" : "bg-secondary"}`} />}
        <span aria-hidden="true" className={`relative z-10 grid size-7 place-items-center rounded-full font-latin text-[12px] font-bold ${completed ? "bg-accent text-accent-foreground" : active ? "border-2 border-accent bg-background text-accent" : "bg-secondary text-muted-foreground"}`}>
          {completed ? "✓" : index + 1}
        </span>
        <span className="font-bold">{label}</span>
      </li>;
    })}
  </ol>;
}

type ApplicationTicketValues = Pick<TicketApplication,
  "id" | "saleName" | "quantity" | "pickupMethod" | "displayStatus" | "seatOrEntryNumber" | "applicantDisplayName"
>;

function statusBadgeTone(status: TicketApplication["displayStatus"]): StatusBadgeTone {
  if (status === "applied") return "info";
  if (status === "lost") return "neutral";
  if (status === "expired") return "danger";
  return "success";
}

function ApplicationTicket({ application, compact = false }: { application: ApplicationTicketValues; compact?: boolean }) {
  const pickup = application.pickupMethod === "convenience" ? "コンビニ発券" : "スマートチケット";
  const details = [application.applicantDisplayName, pickup];
  if (application.seatOrEntryNumber !== null && application.seatOrEntryNumber !== "") details.push(`座席 ${application.seatOrEntryNumber}`);
  return (
    <section aria-label="申込の内容" className={`rounded-2xl bg-card ${compact ? "p-3" : "p-4"}`}>
      <div className="flex items-center gap-3">
        <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-xl bg-secondary text-muted-foreground"><TicketIcon className="size-5" /></span>
        <div className="min-w-0 flex-1">
          <p className="font-bold wrap-anywhere [line-break:strict] [word-break:auto-phrase]">
            {application.saleName ?? "受付名なし"} <span className="font-latin">{application.quantity}枚</span>
          </p>
          <p className="mt-1 text-[13px] text-muted-foreground wrap-anywhere">{details.join("・")}</p>
        </div>
        <StatusBadge tone={statusBadgeTone(application.displayStatus)} className="shrink-0">{ticketStatusLabels[application.displayStatus]}</StatusBadge>
      </div>
    </section>
  );
}

const concertWeekdays = ["日", "月", "火", "水", "木", "金", "土"] as const;

function formatConcertDate(date: string) {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const weekday = concertWeekdays[new Date(Date.UTC(year, month - 1, day)).getUTCDay()] ?? "";
  return `${month}月${day}日（${weekday}）`;
}

function ConcertLine({ concert }: { concert: Concert }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <ConcertArt shape="thumbnail" artistColor={concertColor(concert)} className="size-14 shrink-0 rounded-xl" />
      <div className="min-w-0 flex-1">
        <p className="font-bold wrap-anywhere [line-break:strict] [word-break:auto-phrase]">{concert.title}</p>
        <p className="mt-1 text-[13px] text-muted-foreground"><time dateTime={concert.date}>{formatConcertDate(concert.date)}</time></p>
      </div>
    </div>
  );
}

function remainingBadgeText(timestamp: number, now: number) {
  const remaining = timestamp - now;
  if (remaining < dayMs) return `あと${Math.max(1, Math.ceil(remaining / hourMs))}時間`;
  return `あと${Math.ceil(remaining / dayMs)}日`;
}

function bigDateTime(value: string) {
  const formatted = formatJapanDateTime(value);
  const separator = formatted.lastIndexOf(" ");
  const dateWithWeekday = separator === -1 ? formatted : formatted.slice(0, separator);
  const time = separator === -1 ? "" : formatted.slice(separator + 1);
  const weekdayMatch = /（.）$/u.exec(dateWithWeekday);
  const weekday = weekdayMatch?.[0] ?? "";
  const date = weekday === "" ? dateWithWeekday : dateWithWeekday.slice(0, -weekday.length);
  return { date, weekday, time };
}

function NextActionPanel({ next, now, applicant, pending, onPaid }: {
  next: NextTicketAction; now: number; applicant: boolean; pending: boolean; onPaid: () => void;
}) {
  const dateTime = bigDateTime(next.at);
  return (
    <section aria-label="次にすること" className="rounded-2xl border border-accent/40 bg-accent-soft p-4">
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-2 font-bold text-accent-ink"><ClockIcon className="size-5" />{next.label}</p>
        <StatusBadge tone="accent">{remainingBadgeText(next.timestamp, now)}</StatusBadge>
      </div>
      <p className="mt-3 font-latin font-extrabold tracking-tight text-foreground">
        <time dateTime={next.at} className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-[32px] leading-none">{dateTime.date}</span>
          {dateTime.weekday !== "" && <span className="text-[20px] leading-none">{dateTime.weekday}</span>}
          <span className="text-[32px] leading-none">{dateTime.time}</span>
        </time>
      </p>
      {next.kind === "payment" && applicant && <Button className="mt-4 w-full" disabled={pending} onClick={onPaid}><span aria-hidden="true">✓</span>入金済みにする</Button>}
      <p className="mt-3 text-[13px] text-muted-foreground">
        {next.kind === "payment" ? "支払いを済ませたら、ここで記録してください。" : "結果を確かめたら、ここで状態を進めてください。"}
      </p>
    </section>
  );
}

function PickupNotice({ application }: { application: TicketApplication }) {
  return (
    <section aria-label="受取の案内" className="flex items-start gap-3 rounded-2xl bg-card p-4 text-muted-foreground">
      <InfoIcon className="mt-0.5 size-5 shrink-0" />
      <p className="text-[13px] font-bold">
        {application.pickupAvailable
          ? <span>受取できます。</span>
          : <span><time dateTime={application.pickupStartsAt ?? ""}>{formatJapanDateTime(application.pickupStartsAt ?? "")}</time>から受け取れます。</span>}
        {" "}受取後に記録してください。
      </p>
    </section>
  );
}

function TicketIcon({ className }: { className: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><path d="M3 8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4z" /><path d="M13 6v12" strokeDasharray="2 3" /></svg>;
}

function ClockIcon({ className }: { className: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="12" cy="12" r="8" /><path d="M12 8v5l3 2" /></svg>;
}

function InfoIcon({ className }: { className: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="12" cy="12" r="8" /><path d="M12 11v5" /><path d="M12 8v.1" /></svg>;
}

function PencilIcon({ className }: { className: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 20h4l11-11a2.4 2.4 0 0 0-4-4L4 16v4" /><path d="m13 7 4 4" /></svg>;
}

function BellIcon({ className }: { className: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M18 9a6 6 0 1 0-12 0c0 6-2.5 7-2.5 7h17S18 15 18 9" /><path d="M10 20a2.2 2.2 0 0 0 4 0" /></svg>;
}

function DeadlineAndReminders({ application, pushSubscriptions }: {
  application: TicketApplication;
  pushSubscriptions: PushSubscription[] | null;
}) {
  const { groupId = "" } = useParams();
  const rows = [
    { label: "結果発表", at: application.resultAnnouncedAt, kinds: ["result"], inactive: application.status !== "applied" },
    { label: "入金期限", at: application.paymentDeadline, kinds: ["payment:eve", "payment:3h"], inactive: application.status !== "won" },
    { label: "受取開始", at: application.pickupStartsAt, kinds: ["pickup"], inactive: application.status !== "paid" },
  ];
  return <section className="space-y-3">
    <h2 className="text-[15px] font-bold">日程と通知</h2>
    <ul className="overflow-hidden rounded-2xl bg-card">
      {rows.map((row) => {
        const reminders = application.reminders?.filter((reminder) => row.kinds.includes(reminder.kind)) ?? [];
        const stateText = (reminder: NonNullable<TicketApplication["reminders"]>[number]) =>
          reminder.status === "scheduled" ? "予約してあります"
          : reminder.status === "canceled" ? "取り消しました"
          : reminder.sentToAnyDevice ? "届きました" : "送信なし";
        const scheduled = reminders.some((reminder) => reminder.status === "scheduled");
        const healthyPushDevice = pushSubscriptions !== null && pushSubscriptions.length > 0 &&
          pushSubscriptions.every((subscription) => subscription.lastFailedAt === null);
        let reminderText: ReactNode = null;
        if (application.reminders !== undefined) {
          if (row.at === null) reminderText = "期限を入れると予約します。";
          else if (row.label === "入金期限" && reminders.length > 0) {
            reminderText = reminders.every((reminder) => reminder.status === "scheduled") && reminders.length === 2
              ? <>
                <span className="block">前日 20:00 と 3時間前に予約してあります。</span>
                <Link to={`/groups/${groupId}/push`} className="mt-0.5 inline-block font-bold underline">
                  {healthyPushDevice ? "通知が届きます" : "通知先を登録すると届きます"}
                </Link>
              </>
              : row.kinds.map((kind) => {
                const reminder = reminders.find((entry) => entry.kind === kind);
                const label = kind === "payment:eve" ? "前日 20:00" : "3時間前";
                return `${label}は${reminder === undefined ? "予約がありません" : stateText(reminder)}`;
              }).join("、") + "。";
          } else if (reminders.length > 0) {
            const reminder = reminders[0];
            reminderText = reminder.status === "sent" && reminder.sentToAnyDevice ? "リマインドが届きました。"
              : reminder.status === "sent" ? "送信なし。"
              : reminder.status === "canceled" ? "取り消しました。" : "予約してあります。";
          } else reminderText = row.inactive ? "今の状態では予約しません。" : "予約はありません。";
        }
        return <li key={row.label} className="flex gap-3 border-b border-border p-4 last:border-b-0">
          <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-secondary text-muted-foreground">
            {row.label === "入金期限" ? <BellIcon className="size-5" /> : <TicketIcon className="size-5" />}
          </span>
          <div className="flex min-w-0 flex-1 items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="font-bold">{row.label}</p>
              {reminderText !== null && <p className={`mt-1 text-[13px] ${scheduled ? "text-accent-ink" : "text-muted-foreground"}`}>{reminderText}</p>}
            </div>
            <p className="shrink-0 font-latin text-[15px] font-bold tabular-nums">{row.at === null ? "—" : <time dateTime={row.at}>{formatJapanShortDateTime(row.at)}</time>}</p>
          </div>
        </li>;
      })}
    </ul>
  </section>;
}
