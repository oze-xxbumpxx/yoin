import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { Button } from "../components/ui/button";
import { useAccount } from "./account-provider";
import { NavigationBlocker } from "./navigation-blocker";
import type { LeaveBlocker } from "./navigation-blocker";
import { concertColor, concertWeekday, shade, ticketSerial, ticketTextColor } from "./concert-utils";
import { usePrefersDark } from "./concert-ticket";
import type { Concert, PushSubscription, TicketApplication, TicketApplicationInput } from "./registration";
import { RegistrationError } from "./registration";
import {
  ActionProgress, detailClass, fieldClass, labelClass, newRequestId, Notice, notifyTicketApplicationsChanged, RegistrationScreen, registrationMessage, useAction,
} from "./registration-screen";
import {
  formTicketDisplayStatus, formatJapanDateTime, formatJapanShortDateTime, japanInputToIso, japanInputValue, nextTicketActions, remainingText,
  ticketStatusLabels,
} from "./ticket-utils";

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
    <RegistrationScreen title={initial === null ? "申込を足す" : "申込を直す"} headingRef={setHeading} eyebrow={concert.title} group back>
      <div className="space-y-3">
        <div className="space-y-1.5">
          <ApplicationTicket application={previewApplication} concert={concert} compact />
          <ol aria-label="入力の段階" className="flex rounded-2xl bg-card p-1.5 text-[13px]">
            {applicationFormSteps.map((label, index) => <li key={label} aria-current={step === index ? "step" : undefined}
              className={`flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-xl px-2 ${step === index ? "bg-secondary font-bold text-foreground" : "text-muted-foreground"}`}>
              <span aria-hidden="true" className={`grid size-5 place-items-center rounded-full font-latin text-[11px] font-bold ${index < step ? "bg-foreground text-background" : step === index ? "border border-current bg-card" : "bg-secondary"}`}>{index < step ? "✓" : index + 1}</span>
              {label}
            </li>)}
          </ol>
        </div>
        <form method="post" className="space-y-3" onSubmit={(event) => {
          event.preventDefault();
          void action.run(save, "save", ticketError);
        }}>
          {step === 0 && <section aria-labelledby="ticket-form-basic" className="space-y-3 rounded-2xl bg-card p-4">
            <div><h2 ref={stepHeadingRef} tabIndex={-1} id="ticket-form-basic" className="text-xl font-bold focus-visible:outline-2 focus-visible:outline-ring">受付の内容</h2></div>
            <label className={labelClass}>受付名<input className={fieldClass} value={saleName} maxLength={100} placeholder="例: FC先行" onChange={(event) => setSaleName(event.currentTarget.value)} /></label>
            <label className={labelClass}>枚数<input className={fieldClass} type="number" min={1} max={99} inputMode="numeric" value={quantity} onChange={(event) => setQuantity(event.currentTarget.value)} required /></label>
            <fieldset>
              <legend className="text-[13px] font-bold">受取方法</legend>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {([["convenience", "コンビニ発券"], ["smart", "スマートチケット"]] as const).map(([value, label]) => <label key={value}
                  className={`flex min-h-11 cursor-pointer items-center justify-center rounded-2xl border px-3 text-center text-[13px] font-bold focus-within:outline-2 focus-within:outline-ring ${pickupMethod === value ? "border-foreground bg-foreground text-background" : "border-transparent bg-secondary"}`}>
                  <input type="radio" name="pickup-method" className="sr-only" checked={pickupMethod === value} onChange={() => setPickupMethod(value)} />
                  {label}
                </label>)}
              </div>
            </fieldset>
            {initial === null && <fieldset>
              <legend className="text-[13px] font-bold">今の状態</legend>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {([["applied", "申込済み"], ["won", "当選"]] as const).map(([value, label]) => <label key={value}
                  className={`flex min-h-11 cursor-pointer items-center justify-center rounded-2xl border px-3 text-center text-[13px] font-bold focus-within:outline-2 focus-within:outline-ring ${status === value ? "border-foreground bg-foreground text-background" : "border-transparent bg-secondary"}`}>
                  <input type="radio" name="ticket-status" className="sr-only" checked={status === value} onChange={() => setStatus(value)} />
                  {label}
                </label>)}
              </div>
            </fieldset>}
          </section>}
          {step === 1 && <section aria-labelledby="ticket-form-dates" className="space-y-3 rounded-2xl bg-card p-4">
            <div><h2 ref={stepHeadingRef} tabIndex={-1} id="ticket-form-dates" className="text-xl font-bold focus-visible:outline-2 focus-visible:outline-ring">日付</h2></div>
            <label className={labelClass}>結果発表日時<input className={fieldClass} type="datetime-local" value={resultAnnouncedAt} onChange={(event) => setResultAnnouncedAt(event.currentTarget.value)} /></label>
            <label className={labelClass}>入金期限<input className={fieldClass} type="datetime-local" value={paymentDeadline} onChange={(event) => setPaymentDeadline(event.currentTarget.value)} /></label>
            <label className={labelClass}>受取開始日時<input className={fieldClass} type="datetime-local" value={pickupStartsAt} onChange={(event) => setPickupStartsAt(event.currentTarget.value)} /></label>
          </section>}
          {step === 2 && <section aria-labelledby="ticket-form-review" className="space-y-3 rounded-2xl bg-card p-4">
            <div><h2 ref={stepHeadingRef} tabIndex={-1} id="ticket-form-review" className="text-xl font-bold focus-visible:outline-2 focus-visible:outline-ring">確認</h2></div>
            <label className={labelClass}>座席・整理番号<input className={fieldClass} value={seatOrEntryNumber} maxLength={200} placeholder="分かっていれば入力" onChange={(event) => setSeatOrEntryNumber(event.currentTarget.value)} /></label>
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

  return (
    <RegistrationScreen title={concert.title} eyebrow="申込" group back>
      <ApplicationTicket application={application} concert={concert} />
      {application.displayStatus !== "lost" && application.displayStatus !== "expired" && <Progress status={application.status} />}
      {next !== null && <section className="relative flex items-center gap-4 overflow-hidden rounded-md bg-accent-soft p-4 shadow-lg shadow-amber-500/10" aria-label="次にすること">
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-bold text-accent-ink">次にすること</p>
          <p className="mt-1 text-xl font-bold">{next.label} <time dateTime={next.at}>{formatJapanDateTime(next.at)}</time></p>
        </div>
        <p aria-label={remainingText(next.timestamp, Date.now())} className="grid size-16 shrink-0 place-items-center rounded-full border-4 border-accent text-center font-latin leading-none">
          <span><span className="block text-[13px] font-bold">{remainingText(next.timestamp, Date.now()).replace(" のこり", "")}</span><span className="mt-1 block text-[10px]">のこり</span></span>
        </p>
      </section>}
      {application.displayStatus === "expired" && <p role="alert" className="rounded-md bg-card p-4 font-bold text-destructive">入金期限を過ぎています。入金済みなら状態を進めてください。</p>}
      {application.pickupAvailable && application.status !== "picked_up" && <p className="rounded-md bg-accent-soft p-4 font-bold text-accent-ink">受取できます。</p>}
      <DeadlineAndReminders application={application} pushSubscriptions={data.pushSubscriptions} />
      <Notice message={action.message} />
      {applicant && <div className="mt-auto grid gap-3 pb-2">
        <div className="flex gap-3">
          <Button asChild variant="outline" className="shrink-0"><Link to="?edit=1">直す</Link></Button>
          {application.status === "won" && <Button className="flex-1" disabled={action.pending} onClick={() => void action.run(() => changeStatus("paid"), "status", ticketError)}>入金済みにする</Button>}
          {application.status === "paid" && <Button className="flex-1" disabled={action.pending} onClick={() => void action.run(() => changeStatus("picked_up"), "status", ticketError)}>受取済みにする</Button>}
        </div>
        {application.status === "applied" && <div className="grid grid-cols-2 gap-3">
          <Button variant="outline" disabled={action.pending} onClick={() => void action.run(() => changeStatus("won"), "status", ticketError)}>当選にする</Button>
          <Button variant="outline" disabled={action.pending} onClick={() => void action.run(() => changeStatus("lost"), "status", ticketError)}>落選にする</Button>
        </div>}
        <Button variant="outline" className="text-destructive" disabled={action.pending} onClick={() => void action.run(remove, "delete", ticketError)}>申込を消す</Button>
      </div>}
    </RegistrationScreen>
  );
}

function Progress({ status }: { status: TicketApplication["status"] }) {
  const steps = [
    ["applied", "申込済み"], ["won", "当選"], ["paid", "入金済み"], ["picked_up", "受取済み"],
  ] as const;
  const current = steps.findIndex(([key]) => key === status);
  const next = current + 1;
  return <ol aria-label="申込の段階" className="flex rounded-2xl bg-card px-3 py-4">
    {steps.map(([key, label], index) => <li key={key} className="relative grid flex-1 justify-items-center gap-1 text-center text-[13px]">
      {index > 0 && <span aria-hidden="true" className={`absolute right-1/2 top-3.5 h-0.5 w-full ${index <= next ? "bg-accent" : "bg-secondary"}`} />}
      <span aria-hidden="true" className={`relative z-10 grid size-7 place-items-center rounded-full ${index <= current ? "bg-accent text-accent-foreground" : index === next ? "border-2 border-accent bg-background" : "bg-secondary"}`}>
        {index <= current ? "✓" : ""}
      </span>
      {label}
    </li>)}
  </ol>;
}

type ApplicationTicketValues = Pick<TicketApplication,
  "id" | "saleName" | "quantity" | "pickupMethod" | "displayStatus" | "seatOrEntryNumber" | "applicantDisplayName"
>;

function ApplicationTicket({ application, concert, compact = false }: { application: ApplicationTicketValues; concert: Concert; compact?: boolean }) {
  const color = concertColor(concert);
  const dark = usePrefersDark();
  const style = {
    "--ticket-light": shade(color, 0.25), "--ticket-color": color, "--ticket-dark": shade(color, -0.32),
    "--ticket-stub": shade(color, -0.18), "--ticket-ink": ticketTextColor(color, dark),
  } as CSSProperties;
  const pickup = application.pickupMethod === "convenience" ? "コンビニ発券" : "スマートチケット";
  const hasSeat = application.seatOrEntryNumber !== null && application.seatOrEntryNumber !== "";
  return (
    <section aria-label="申込の券" style={style} className="concert-ticket rounded-[1.125rem] font-latin shadow-lg">
      <div className={`grid ${compact ? "min-h-20" : "min-h-40"} grid-cols-[minmax(0,1fr)_var(--ticket-stub-width)]`}>
        <div className={`min-w-0 ${compact ? "p-2.5" : "p-4"}`}>
          <div className={`flex items-center justify-between gap-3 border-b border-current/30 text-[11px] font-bold tracking-[0.14em] ${compact ? "pb-1.5" : "pb-2"}`}>
            <span>APPLICATION</span><span>{`${Number(concert.date.slice(5, 7))}/${Number(concert.date.slice(8, 10))} ${concertWeekday(concert.date)}`}</span>
          </div>
          <p className={`${compact ? "mt-1.5 line-clamp-1 text-base" : "mt-3 text-[1.375rem]"} leading-snug font-bold wrap-anywhere [line-break:strict] [word-break:auto-phrase]`}>{application.saleName ?? "受付名なし"}</p>
          {compact ? <>
            <dl className="mt-1.5 flex flex-wrap gap-x-3 border-t border-current/30 pt-1.5 text-[11px] font-bold">
              <div className="flex min-w-0 gap-1"><dt>申込者</dt><dd className="min-w-0 truncate">{application.applicantDisplayName}</dd></div>
              <div className="flex gap-1"><dt>枚数</dt><dd>{application.quantity}</dd></div>
              <div className="flex gap-1"><dt>受取</dt><dd>{pickup}</dd></div>
            </dl>
          </> : <>
            <dl className="mt-4 grid grid-cols-[minmax(0,1fr)_auto_auto] gap-3 border-t border-current/30 pt-3">
              <div><dt className="text-[11px] font-bold">申込者</dt><dd className="mt-1 font-bold wrap-anywhere [line-break:strict] [word-break:auto-phrase]">{application.applicantDisplayName}</dd></div>
              <div><dt className="text-[11px] font-bold">枚数</dt><dd className="mt-1 font-latin text-lg font-extrabold">{application.quantity}</dd></div>
              <div><dt className="text-[11px] font-bold">受取</dt><dd className="mt-1 text-[13px] font-bold whitespace-nowrap">{pickup}</dd></div>
              {hasSeat && <div className="col-span-3 min-w-0 border-t border-current/30 pt-2">
                <dt className="font-latin text-[11px] font-bold tracking-[0.08em]">SEAT</dt><dd className="mt-1 font-bold wrap-anywhere text-pretty [line-break:strict] [word-break:auto-phrase]">{application.seatOrEntryNumber}</dd>
              </div>}
            </dl>
            <p className="mt-3 font-latin text-[11px] font-bold tracking-[0.08em]">No. {ticketSerial(application.id, concert.date)}</p>
          </>}
        </div>
        <div className={`concert-ticket-stub flex min-w-0 flex-col items-center justify-center border-l border-current/60 border-dotted text-center ${compact ? "gap-1 p-1.5" : "gap-2 p-2"}`}>
          <p data-status-stamp="" className={`grid place-items-center rounded-full border-accent px-1 text-center font-bold leading-tight ${compact ? "h-10 min-w-14 border-[3px] text-[9px] whitespace-nowrap" : "size-16 border-4 text-xs"} ${application.displayStatus === "expired" || application.displayStatus === "lost" ? "text-destructive" : ""}`}>
            {ticketStatusLabels[application.displayStatus]}
          </p>
          <div aria-hidden="true" className={`ticket-barcode ${compact ? "h-4 w-9" : "h-7 w-14"}`} />
        </div>
      </div>
    </section>
  );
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
    <h2 className="text-xl font-bold">期限とリマインド</h2>
    <ul className="grid gap-2">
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
        return <li key={row.label} className="flex items-start justify-between gap-3 rounded-2xl bg-card p-4">
          <div className="min-w-0">
            <p className="font-bold">{row.label}</p>
            {reminderText !== null && <p className={`mt-1 text-[13px] ${scheduled ? "text-accent-ink" : "text-muted-foreground"}`}>{reminderText}</p>}
          </div>
          <p className="shrink-0 font-latin text-lg font-bold tabular-nums">{row.at === null ? "—" : <time dateTime={row.at}>{formatJapanShortDateTime(row.at)}</time>}</p>
        </li>;
      })}
    </ul>
  </section>;
}
