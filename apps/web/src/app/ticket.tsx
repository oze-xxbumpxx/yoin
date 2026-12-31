import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";
import { Link, useNavigate, useNavigationType, useParams, useSearchParams } from "react-router";
import { Button } from "../components/ui/button";
import { InlineConfirm } from "../components/ui/inline-confirm";
import { ConcertArt } from "../components/ui/concert-art";
import { StatusBadge } from "../components/ui/status-badge";
import type { StatusBadgeTone } from "../components/ui/status-badge";
import { useAccount } from "./account-provider";
import { removeTicketApplicationCache } from "./app-cache";
import { concertColor, ticketTextColor } from "./concert-utils";
import { canReturnWithHistory, HistoryBackButton } from "./history-back-button";
import { memberColor } from "./member-color";
import { NavigationBlocker } from "./navigation-blocker";
import type { LeaveBlocker } from "./navigation-blocker";
import type { Concert, Member, PushSubscription, TicketApplication, TicketApplicationInput } from "./registration";
import { RegistrationError } from "./registration";
import {
  ActionProgress, detailClass, newRequestId, LoadError, Notice, RegistrationScreen, registrationMessage, useAction,
} from "./registration-screen";
import { useSession } from "./session-provider";
import {
  formTicketDisplayStatus, formatJapanDateTime, formatJapanShortDateTime, japanInputToIso, japanInputValue, nextTicketActions,
  ticketDateErrorMessage, ticketStatusLabels, validateTicketDates,
} from "./ticket-utils";
import type { NextTicketAction, TicketDateError } from "./ticket-utils";

function useApi() {
  const account = useAccount();
  return account?.api ?? null;
}

function ticketError(error: unknown) {
  if (error instanceof RegistrationError) {
    if (error.code === "reminder_conflict") return "リマインドの送信と重なったため保存できませんでした。画面を読み直しました。もう一度やり直してください。";
    if (error.code === "stale_version") return "ほかの画面で申込が変わっています。最新の内容を読み直します。もう一度やり直してください。";
    if (error.code === "invalid_transition") return "今の状態からは変えられません。画面を読み直しました。";
    if (error.code === "invalid_input" && error.errors.length > 0) {
      const dateErrors = error.errors.flatMap((entry): TicketDateError[] => {
        if ((entry.path === "paymentDeadline" || entry.path === "pickupStartsAt") &&
          (entry.code === "past" || entry.code === "after_concert" || entry.code === "before_result")) {
          return [{ path: entry.path, reason: entry.code }];
        }
        return [];
      });
      if (dateErrors.length > 0) return ticketDateErrorMessage(dateErrors);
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

  if (loadError !== null) return <RegistrationScreen title="申込" group back="history"><LoadError message={loadError} /></RegistrationScreen>;
  if (api === null || data === null) return <RegistrationScreen title="申込" group back="history"><p className={detailClass}>読み込んでいます。</p></RegistrationScreen>;
  if (search.get("edit") === "1") {
    const applicant = account?.account?.kind === "registered" && account.account.user.userId === data.application.applicantUserId;
    if (!applicant) return <RegistrationScreen title="申込を編集" group back="history"><Notice message="この操作はできません。" /></RegistrationScreen>;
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
  const backFallback = concertId === ""
    ? `/groups/${encodeURIComponent(groupId)}/concerts`
    : `/groups/${encodeURIComponent(groupId)}/concerts/${encodeURIComponent(concertId)}`;
  useEffect(() => {
    if (api === null || concertId === "") return;
    let active = true;
    void api.concert(groupId, concertId).then((result) => {
      if (active) { setConcert(result); setLoadError(null); }
    }).catch((error: unknown) => { if (active) setLoadError(ticketError(error)); });
    return () => { active = false; };
  }, [api, groupId, concertId]);
  if (concertId === "") return <RegistrationScreen title="申込を追加" group back="history" backFallback={backFallback}><Notice message="公演が見つかりません。" /><Button asChild variant="outline" className="w-full"><Link to={`/groups/${groupId}/concerts`}>公演一覧へ</Link></Button></RegistrationScreen>;
  if (loadError !== null) return <RegistrationScreen title="申込を追加" group back="history" backFallback={backFallback}><LoadError message={loadError} /></RegistrationScreen>;
  if (api === null || concert === null) return <RegistrationScreen title="申込を追加" group back="history" backFallback={backFallback}><p className={detailClass}>読み込んでいます。</p></RegistrationScreen>;
  return <TicketApplicationForm groupId={groupId} concert={concert} initial={null} />;
}

const applicationFormSteps = ["内容", "日付", "確認"] as const;
const ticketFieldClass = "mt-2 block min-h-12 w-full min-w-0 rounded-[12px] border border-input bg-secondary px-4 text-base font-normal shadow-inner focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-invalid:border-destructive";
const ticketLabelClass = "block min-w-0 text-[13px] font-bold";
const ticketChoiceClass = "flex min-h-11 cursor-pointer items-center justify-center rounded-[12px] border px-1 text-center text-[13px] font-bold max-[359px]:text-[11px] focus-within:outline-2 focus-within:outline-ring";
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
  const session = useSession();
  const queryClient = useQueryClient();
  const account = useAccount();
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  const action = useAction<"save">();
  const [saved, setSaved] = useState(false);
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
  const [distributionRemovalCount, setDistributionRemovalCount] = useState<number | null>(null);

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
    setSaved(false);
  }, [saleName, quantity, pickupMethod, status, resultAnnouncedAt, paymentDeadline, pickupStartsAt, seatOrEntryNumber]);

  useEffect(() => {
    if (previousStepRef.current === step) return;
    previousStepRef.current = step;
    stepHeadingRef.current?.focus();
  }, [step]);

  const initialDateValues = initial === null ? undefined : {
    resultAnnouncedAt: initial.resultAnnouncedAt,
    paymentDeadline: initial.paymentDeadline,
    pickupStartsAt: initial.pickupStartsAt,
  };
  const initialDateInputs = initial === null ? undefined : {
    resultAnnouncedAt: japanInputValue(initial.resultAnnouncedAt),
    paymentDeadline: japanInputValue(initial.paymentDeadline),
    pickupStartsAt: japanInputValue(initial.pickupStartsAt),
  };

  const applicantName = account?.account?.kind === "registered" ? account.account.user.displayName : "あなた";
  const previewPaymentDeadline = inputDateValue(paymentDeadline, "paymentDeadline");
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

  function inputDateValue(value: string, path: keyof NonNullable<typeof initialDateValues>) {
    if (initialDateValues !== undefined && initialDateInputs !== undefined && value === initialDateInputs[path]) {
      return initialDateValues[path];
    }
    return japanInputToIso(value);
  }

  function dateValues() {
    return {
      resultAnnouncedAt: inputDateValue(resultAnnouncedAt, "resultAnnouncedAt"),
      paymentDeadline: inputDateValue(paymentDeadline, "paymentDeadline"),
      pickupStartsAt: inputDateValue(pickupStartsAt, "pickupStartsAt"),
    };
  }

  function currentDateErrors() {
    return validateTicketDates(dateValues(), {
      concertDate: concert.date,
      now: Date.now(),
      ...(initialDateValues === undefined ? {} : { initial: initialDateValues }),
    });
  }

  const dateErrors = currentDateErrors();
  const paymentDeadlineError = ticketDateErrorMessage(dateErrors.filter((entry) => entry.path === "paymentDeadline"));
  const pickupStartsAtError = ticketDateErrorMessage(dateErrors.filter((entry) => entry.path === "pickupStartsAt"));

  function goNext(form: HTMLFormElement | null) {
    if (form?.reportValidity() === false) return;
    if (step === 1 && currentDateErrors().length > 0) return;
    setStep((value) => Math.min(value + 1, applicationFormSteps.length - 1));
  }

  function payload(): TicketApplicationInput {
    const text = (value: string) => value.trim() === "" ? null : value.trim();
    return {
      saleName: text(saleName),
      quantity: Number(quantity),
      pickupMethod,
      ...dateValues(),
      seatOrEntryNumber: text(seatOrEntryNumber),
    };
  }

  function removedDistributionCount(value: TicketApplicationInput) {
    if (initial === null) return 0;
    const distributions = initial.distributions ?? [];
    if (distributions.length === 0) return 0;
    if (value.pickupMethod === "convenience" && initial.pickupMethod !== "convenience") return distributions.length;
    if (value.quantity < initial.quantity) return distributions.filter((distribution) => distribution.seq > value.quantity).length;
    return 0;
  }

  async function savePayload(value: TicketApplicationInput) {
    if (api === null) return;
    if (initial !== null) {
      try {
        await api.updateTicketApplication(groupId, initial.id, { ...value, updatedAt: initial.updatedAt });
      } catch (error) {
        if (error instanceof RegistrationError && error.code === "stale_version") onSaved?.();
        throw error;
      }
      if (session !== null) removeTicketApplicationCache(queryClient, session, groupId, concert.id);
      setSaved(true);
      onSaved?.();
      if (canReturnWithHistory(navigationType)) await navigate(-1);
      else await navigate(`/groups/${groupId}/ticket-applications/${initial.id}`, { replace: true });
      return;
    }
    const key = JSON.stringify({ concertId: concert.id, status, ...value });
    if (attempt.current?.key !== key) attempt.current = { key, id: newRequestId() };
    const created = await api.createTicketApplication(groupId, { id: attempt.current.id, concertId: concert.id, status, ...value });
    if (session !== null) removeTicketApplicationCache(queryClient, session, groupId, concert.id);
    await navigate(`/groups/${groupId}/ticket-applications/${created.id}`, { replace: true });
  }

  async function save() {
    const value = payload();
    if (validateTicketDates(value, {
      concertDate: concert.date,
      now: Date.now(),
      ...(initialDateValues === undefined ? {} : { initial: initialDateValues }),
    }).length > 0) {
      setStep(1);
      return;
    }
    const removed = removedDistributionCount(value);
    if (removed > 0) {
      setDistributionRemovalCount(removed);
      return;
    }
    await savePayload(value);
  }

  const backFallback = initial === null
    ? `/groups/${encodeURIComponent(groupId)}/concerts/${encodeURIComponent(concert.id)}`
    : `/groups/${encodeURIComponent(groupId)}/ticket-applications/${encodeURIComponent(initial.id)}`;

  return (
    <NavigationBlocker when={dirty && !action.pending && !saved}>{(blocker) => (
    <RegistrationScreen title={initial === null ? "申込を追加" : "申込を編集"} headingRef={setHeading} group back="history" backFallback={backFallback}>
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
                {([["convenience", "コンビニ発券"], ["smart", "スマチケ"]] as const).map(([value, label]) => <label key={value}
                  data-press-kind="filled"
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
                  data-press-kind="filled"
                  className={`${ticketChoiceClass} ${status === value ? "border-accent bg-accent text-accent-foreground" : "border-transparent bg-secondary"}`}>
                  <input type="radio" name="ticket-status" className="sr-only" checked={status === value} onChange={() => setStatus(value)} />
                  {label}
                </label>)}
              </div>
            </fieldset>}
          </section>}
          {step === 1 && <section aria-labelledby="ticket-form-dates" className="space-y-3 rounded-2xl bg-card p-4">
            <div><h2 ref={stepHeadingRef} tabIndex={-1} id="ticket-form-dates" className="text-[15px] font-bold focus-visible:outline-2 focus-visible:outline-ring">日付</h2><p className="mt-1 text-[13px] text-muted-foreground">分かるものだけ入れます。申込の状態に合わせて通知します。</p></div>
            <label className={ticketLabelClass}>結果発表日時<input className={ticketFieldClass} type="datetime-local" value={resultAnnouncedAt} onChange={(event) => setResultAnnouncedAt(event.currentTarget.value)} /></label>
            <div>
              <label className={ticketLabelClass}>入金期限<input className={ticketFieldClass} type="datetime-local" value={paymentDeadline}
                aria-invalid={paymentDeadlineError !== ""} aria-describedby={paymentDeadlineError === "" ? undefined : "payment-deadline-error"}
                onChange={(event) => setPaymentDeadline(event.currentTarget.value)} /></label>
              {paymentDeadlineError !== "" && <p id="payment-deadline-error" className="mt-1 text-[13px] font-bold text-destructive">{paymentDeadlineError}</p>}
            </div>
            <div>
              <label className={ticketLabelClass}>受取開始日時<input className={ticketFieldClass} type="datetime-local" value={pickupStartsAt}
                aria-invalid={pickupStartsAtError !== ""} aria-describedby={pickupStartsAtError === "" ? undefined : "pickup-starts-at-error"}
                onChange={(event) => setPickupStartsAt(event.currentTarget.value)} /></label>
              {pickupStartsAtError !== "" && <p id="pickup-starts-at-error" className="mt-1 text-[13px] font-bold text-destructive">{pickupStartsAtError}</p>}
            </div>
          </section>}
          {step === 2 && <section aria-labelledby="ticket-form-review" className="space-y-3 rounded-2xl bg-card p-4">
            <div><h2 ref={stepHeadingRef} tabIndex={-1} id="ticket-form-review" className="text-[15px] font-bold focus-visible:outline-2 focus-visible:outline-ring">確認</h2></div>
            <label className={ticketLabelClass}>座席・整理番号<input className={ticketFieldClass} value={seatOrEntryNumber} maxLength={200} placeholder="分かっていれば入力" onChange={(event) => setSeatOrEntryNumber(event.currentTarget.value)} /></label>
            <dl className="grid gap-2 rounded-2xl bg-secondary p-3 text-[13px]">
              {([
                ["受付名", saleName.trim() === "" ? "未入力" : saleName.trim()],
                ["枚数", quantity.trim() !== "" && Number.isFinite(Number(quantity)) ? String(Number(quantity)) : "未入力"],
                ["受取方法", pickupMethod === "convenience" ? "コンビニ発券" : "スマチケ"],
                ["状態", ticketStatusLabels[previewStatus]],
              ] as const).map(([label, value]) => <div key={label} className="flex justify-between gap-3">
                <dt className="shrink-0 text-muted-foreground">{label}</dt><dd className="min-w-0 text-right font-bold wrap-anywhere">{value}</dd>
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
      <DistributionRemovalDialog
        count={distributionRemovalCount}
        pending={action.pending}
        onCancel={() => setDistributionRemovalCount(null)}
        onConfirm={() => {
          const value = payload();
          setDistributionRemovalCount(null);
          if (validateTicketDates(value, {
            concertDate: concert.date,
            now: Date.now(),
            ...(initialDateValues === undefined ? {} : { initial: initialDateValues }),
          }).length > 0) {
            setStep(1);
            return;
          }
          void action.run(() => savePayload(value), "save", ticketError);
        }}
      />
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

function TicketDetailHeader({ applicant, groupId, concertId }: { applicant: boolean; groupId: string; concertId: string }) {
  return (
    <div className="flex items-center gap-4">
      <HistoryBackButton fallback={`/groups/${encodeURIComponent(groupId)}/concerts/${encodeURIComponent(concertId)}`} replaceFallback className="m-0 p-0">
        <span aria-hidden="true">❮</span>
      </HistoryBackButton>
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
  const session = useSession();
  const queryClient = useQueryClient();
  const account = useAccount();
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  const action = useAction<"status" | "delete">();
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [confirmingLost, setConfirmingLost] = useState(false);
  const { application, concert } = data;
  const applicant = account?.account?.kind === "registered" && account.account.user.userId === application.applicantUserId;
  const currentUserId = account?.account?.kind === "registered" ? account.account.user.userId : null;
  const stopsUnsentReminders = (application.reminders ?? []).some((reminder) => reminder.status === "scheduled");
  const lostConfirmationMessage = stopsUnsentReminders
    ? "落選にするとあとから戻せず、まだ届いていない通知は止まります。"
    : "落選にするとあとから戻せません。";
  const next = nextTicketActions([application], Date.now())[0] ?? null;
  const [distributionSheetOpen, setDistributionSheetOpen] = useState(false);
  const [distributionSheetResetKey, setDistributionSheetResetKey] = useState(0);
  const [distributionNotice, setDistributionNotice] = useState<string | null>(null);
  const staleDistributionVersionRef = useRef<string | null>(null);

  useEffect(() => {
    const staleVersion = staleDistributionVersionRef.current;
    if (staleVersion === null || application.updatedAt === staleVersion) return;
    staleDistributionVersionRef.current = null;
    setDistributionSheetResetKey((value) => value + 1);
    setDistributionSheetOpen(true);
  }, [application.updatedAt]);

  function reloadDistributionsAndReopen() {
    staleDistributionVersionRef.current = application.updatedAt;
    setDistributionSheetOpen(false);
    setDistributionNotice("申込が変わっていました。最新の内容を読み直しました。");
    reload();
  }

  function reloadDistributionsForState() {
    setDistributionSheetOpen(false);
    setDistributionNotice("申込の状態か受取方法が変わっています。最新の内容を読み直しました。");
    reload();
  }

  async function changeStatus(status: TicketApplication["status"]) {
    if (api === null) return;
    try {
      await api.changeTicketApplicationStatus(groupId, application.id, status);
      if (session !== null) removeTicketApplicationCache(queryClient, session, groupId, application.concertId);
    } finally {
      reload();
    }
  }

  async function remove() {
    if (api === null) return;
    await api.deleteTicketApplication(groupId, application.id);
    if (session !== null) removeTicketApplicationCache(queryClient, session, groupId, application.concertId);
    if (canReturnWithHistory(navigationType)) await navigate(-1);
    else await navigate(`/groups/${groupId}/concerts/${application.concertId}`, { replace: true });
  }

  const now = Date.now();
  const paymentActionInPanel = next?.kind === "payment" && applicant === true;
  const expiredActionInPanel = application.displayStatus === "expired" && applicant === true;
  const paidActionInPanel = paymentActionInPanel || expiredActionInPanel;
  const distributionSheetVisible = distributionSheetOpen && canRecordDistributions(application);

  return (
    <RegistrationScreen title="チケット申込" group header={<TicketDetailHeader applicant={applicant} groupId={groupId} concertId={application.concertId} />}>
      <ConcertLine concert={concert} />
      <ApplicationTicket application={application} />
      {application.displayStatus !== "lost" && application.displayStatus !== "expired" && <Progress status={application.status} />}
      {next !== null && next.kind !== "pickup" && application.displayStatus !== "expired" && <NextActionPanel
        next={next}
        now={now}
        applicant={applicant === true}
        applicantName={application.applicantDisplayName}
        pending={action.pending}
        onPaid={() => void action.run(() => changeStatus("paid"), "status", ticketError)}
      />}
      {application.displayStatus === "expired" && <section role="alert" className="rounded-2xl border border-destructive/40 bg-danger-soft p-4">
        <p className="font-bold text-destructive">入金期限を過ぎています。{applicant ? "入金が済んでいたら「入金済みにする」を押してください。" : `${application.applicantDisplayName}さんが入金を記録します。`}</p>
        {applicant && <Button className="mt-4 w-full" disabled={action.pending} onClick={() => void action.run(() => changeStatus("paid"), "status", ticketError)}>入金済みにする</Button>}
      </section>}
      {application.status === "paid" && application.pickupStartsAt !== null && <PickupNotice application={application} />}
      {applicant && application.status === "paid" && <Button className="w-full" disabled={action.pending} onClick={() => void action.run(() => changeStatus("picked_up"), "status", ticketError)}>受取済みにする</Button>}
      {applicant && application.status === "won" && !paidActionInPanel && <Button className="w-full" disabled={action.pending} onClick={() => void action.run(() => changeStatus("paid"), "status", ticketError)}>入金済みにする</Button>}
      <DeadlineAndReminders application={application} pushSubscriptions={data.pushSubscriptions} />
      {canRecordDistributions(application) && <TicketDistributionEntry application={application} currentUserId={currentUserId} onOpen={() => {
        setDistributionNotice(null);
        setDistributionSheetOpen(true);
      }} />}
      {!distributionSheetVisible && <Notice message={distributionNotice} />}
      <TicketDistributionSheet
        key={`${application.id}:${distributionSheetResetKey}`}
        open={distributionSheetVisible}
        application={application}
        editable={applicant}
        currentUserId={currentUserId}
        notice={distributionSheetVisible ? distributionNotice : null}
        onClose={() => setDistributionSheetOpen(false)}
        onSaved={() => {
          setDistributionNotice(null);
          setDistributionSheetOpen(false);
          reload();
        }}
        onStaleVersion={reloadDistributionsAndReopen}
        onApplicationStateChanged={reloadDistributionsForState}
      />
      <Notice message={action.message} />
      {applicant && <div className="mt-auto grid gap-3 pb-2">
        {application.status === "applied" && (confirmingLost ? (
          <InlineConfirm
            message={lostConfirmationMessage}
            confirmLabel="確定"
            pending={action.pending && action.pendingAction === "status"}
            pendingLabel={<ActionProgress>確定しています</ActionProgress>}
            disabled={action.pending}
            onCancel={() => setConfirmingLost(false)}
            onConfirm={() => void action.run(() => changeStatus("lost"), "status", ticketError)}
          />
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <Button variant="secondary" disabled={action.pending} onClick={() => void action.run(() => changeStatus("won"), "status", ticketError)}>当選にする</Button>
            <Button variant="secondary" disabled={action.pending} onClick={() => setConfirmingLost(true)}>落選にする</Button>
          </div>
        ))}
        <div className="border-t border-border pt-3 text-center">
          {confirmingDelete ? (
            <InlineConfirm
              message="この申込と分配の記録が消え、まだ届いていない通知は取り消します。元に戻せません。"
              confirmLabel="削除する"
              pending={action.pending && action.pendingAction === "delete"}
              pendingLabel={<ActionProgress>削除しています</ActionProgress>}
              disabled={action.pending}
              onCancel={() => setConfirmingDelete(false)}
              onConfirm={() => void action.run(remove, "delete", ticketError)}
            />
          ) : (
            <Button variant="danger" disabled={action.pending} onClick={() => setConfirmingDelete(true)}>申込を削除</Button>
          )}
        </div>
      </div>}
    </RegistrationScreen>
  );
}

type DistributionDraft = {
  seq: number;
  userId: string | null;
  displayName: string | null;
  guestName: string;
  distributed: boolean;
};

function canRecordDistributions(application: TicketApplication) {
  return application.pickupMethod === "smart" &&
    (application.status === "won" || application.status === "paid" || application.status === "picked_up");
}

function distributionDrafts(application: TicketApplication): DistributionDraft[] {
  const bySeq = new Map((application.distributions ?? []).map((distribution) => [distribution.seq, distribution]));
  return Array.from({ length: application.quantity }, (_, index) => {
    const seq = index + 1;
    const distribution = bySeq.get(seq);
    return {
      seq,
      userId: distribution?.userId ?? null,
      displayName: distribution?.displayName ?? null,
      guestName: distribution?.guestName ?? "",
      distributed: (distribution?.distributedAt ?? null) !== null,
    };
  });
}

function sameDistributionInputs(left: DistributionDraft[], right: DistributionDraft[]) {
  return left.length === right.length && left.every((row, index) => {
    const other = right[index];
    return other !== undefined && row.userId === other.userId && row.guestName === other.guestName && row.distributed === other.distributed;
  });
}

function distributionRecipientName(distribution: NonNullable<TicketApplication["distributions"]>[number], currentUserId: string | null) {
  if (distribution.userId !== null) {
    if (distribution.userId === currentUserId) return "自分";
    return distribution.displayName;
  }
  return distribution.guestName;
}

function distributionSummary(application: TicketApplication, currentUserId: string | null) {
  const names: string[] = [];
  for (const distribution of application.distributions ?? []) {
    const name = distributionRecipientName(distribution, currentUserId);
    if (name !== null && name !== "" && !names.includes(name)) names.push(name);
  }
  return names.length === 0 ? `${application.quantity}枚` : `${application.quantity}枚・${names.join("、")}`;
}

function firstCharacter(value: string) {
  return Array.from(value)[0] ?? "";
}

function recipientView(row: DistributionDraft, currentUserId: string | null) {
  if (row.userId !== null) {
    const self = row.userId === currentUserId;
    const displayName = row.displayName ?? "メンバー";
    return {
      primary: self ? "自分" : displayName,
      secondary: self ? displayName : "メンバー",
      avatar: firstCharacter(displayName),
      color: memberColor(row.userId),
      empty: false,
    };
  }
  if (row.guestName.trim() !== "") {
    return {
      primary: row.guestName.trim(),
      secondary: "yoinを使っていない人",
      avatar: firstCharacter(row.guestName.trim()),
      color: memberColor(`guest:${row.seq}`),
      empty: false,
    };
  }
  return {
    primary: "渡し先を選ぶ",
    secondary: "未入力",
    avatar: "",
    color: "",
    empty: true,
  };
}

function DistributionAvatar({ row, currentUserId }: { row: DistributionDraft; currentUserId: string | null }) {
  const view = recipientView(row, currentUserId);
  if (view.empty) {
    return <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-card text-muted-foreground"><DistributionPersonIcon className="size-4" /></span>;
  }
  return <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full text-[13px] font-bold" style={{ backgroundColor: view.color, color: ticketTextColor(view.color, false) }}>{view.avatar}</span>;
}

function DistributionPersonIcon({ className }: { className: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="3.2" /><path d="M5.5 20a6.5 6.5 0 0 1 13 0" /></svg>;
}

function DistributionEntryIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="8" r="3" /><path d="M3.5 19a5.5 5.5 0 0 1 11 0" /><circle cx="17" cy="9" r="2.4" /><path d="M14.5 19a4.5 4.5 0 0 1 7 0" /></svg>;
}

function TicketDistributionEntry({ application, currentUserId, onOpen }: {
  application: TicketApplication;
  currentUserId: string | null;
  onOpen: () => void;
}) {
  return (
    <section className="space-y-3">
      <h2 className="text-[15px] font-bold">スマチケの分配</h2>
      <button type="button" onClick={onOpen} className="flex min-h-20 w-full items-center gap-3 rounded-2xl bg-card p-4 text-left focus-visible:outline-2 focus-visible:outline-ring">
        <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-secondary text-muted-foreground"><DistributionEntryIcon /></span>
        <span className="min-w-0 flex-1">
          <span className="block font-bold">分配先を記録</span>
          <span className="mt-1 block text-[13px] text-muted-foreground">{distributionSummary(application, currentUserId)}</span>
        </span>
        <span aria-hidden="true" className="shrink-0 text-xl leading-none text-muted-foreground">›</span>
      </button>
    </section>
  );
}

function DistributionRecipientPicker({ row, members, currentUserId, onSelectMember, onGuestName, onClear }: {
  row: DistributionDraft;
  members: Member[];
  currentUserId: string | null;
  onSelectMember: (member: Member) => void;
  onGuestName: (value: string) => void;
  onClear: () => void;
}) {
  return (
    <div className="space-y-3 border-t border-border px-4 py-3">
      <div role="radiogroup" aria-label={`${row.seq}枚目の渡し先`} className="grid gap-2">
        {members.map((member) => {
          const selected = row.userId === member.userId;
          const self = member.userId === currentUserId;
          const label = self ? `自分（${member.displayName}）` : member.displayName;
          return (
            <button
              key={member.userId}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onSelectMember(member)}
              className={`flex min-h-11 items-center justify-between rounded-xl px-3 text-left font-bold focus-visible:outline-2 focus-visible:outline-ring ${selected ? "bg-accent-soft text-accent-ink" : "bg-card"}`}
            >
              <span>{label}</span>
              {selected && <StatusBadge tone="info">選択中</StatusBadge>}
            </button>
          );
        })}
      </div>
      <label className={ticketLabelClass}>
        yoinを使っていない人の名前
        <input
          value={row.guestName}
          maxLength={50}
          placeholder="50字まで"
          onChange={(event) => onGuestName(event.currentTarget.value)}
          className={ticketFieldClass}
        />
      </label>
      <Button type="button" variant="outline" className="w-full" onClick={onClear}>空に戻す</Button>
    </div>
  );
}

function DistributedControl({ row, editable, disabled, onToggle }: {
  row: DistributionDraft;
  editable: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  const box = <>
    <span aria-hidden="true" className={`grid size-8 place-items-center rounded-lg border-2 ${row.distributed ? "border-status-success bg-status-success text-primary-foreground" : "border-muted-foreground/60 text-transparent"}`}>
      <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="m5 13 4 4L19 7" /></svg>
    </span>
    <span className="text-[11px] text-muted-foreground">渡した</span>
  </>;
  if (!editable) return <div className="grid w-14 shrink-0 justify-items-center gap-1">{box}</div>;
  return (
    <button
      type="button"
      aria-label={`${row.seq}枚目の「渡した」`}
      aria-pressed={row.distributed}
      disabled={disabled}
      onClick={onToggle}
      className="grid min-h-11 w-14 shrink-0 justify-items-center gap-1 rounded-lg focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
    >
      {box}
    </button>
  );
}

function distributionSheetTitleDetail(application: TicketApplication) {
  return `${application.saleName ?? "受付名なし"} ${application.quantity}枚`;
}

function distributionSaveItems(rows: DistributionDraft[]) {
  return rows.map((row) => ({
    seq: row.seq,
    userId: row.userId,
    guestName: row.userId === null && row.guestName.trim() !== "" ? row.guestName.trim() : null,
    distributed: row.distributed,
  }));
}

function DistributionSheetHeader({ titleDetail, savePending, closeButtonRef, onClose }: {
  titleDetail: string;
  savePending: boolean;
  closeButtonRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
}) {
  return (
    <>
      <div aria-hidden="true" className="mx-auto h-1.5 w-12 rounded-full bg-muted-foreground/30" />
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="ticket-distribution-sheet-title" className="text-2xl font-bold">スマチケの分配</h2>
          <p className="mt-1 text-[13px] text-muted-foreground">1枚ずつ、誰に渡すかを選びます。渡したら印を付けます。</p>
        </div>
        <div className="grid shrink-0 justify-items-end gap-1">
          <p className="max-w-36 truncate text-[13px] font-bold text-muted-foreground">{titleDetail}</p>
          <button ref={closeButtonRef} type="button" aria-label="閉じる" disabled={savePending} onClick={onClose} className="grid size-8 place-items-center rounded-full bg-secondary text-xl leading-none focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50">
            <span aria-hidden="true">×</span>
          </button>
        </div>
      </div>
    </>
  );
}

function DistributionSheetRow({
  row, editable, currentUserId, members, pickerOpen, inputsEnabled, savePending,
  onTogglePicker, onToggleDistributed, onSelectMember, onGuestName, onClear,
}: {
  row: DistributionDraft;
  editable: boolean;
  currentUserId: string | null;
  members: Member[];
  pickerOpen: boolean;
  inputsEnabled: boolean;
  savePending: boolean;
  onTogglePicker: () => void;
  onToggleDistributed: () => void;
  onSelectMember: (member: Member) => void;
  onGuestName: (value: string) => void;
  onClear: () => void;
}) {
  const view = recipientView(row, currentUserId);
  const recipient = <>
    <DistributionAvatar row={row} currentUserId={currentUserId} />
    <span className="min-w-0 flex-1">
      <span className={`block truncate text-[15px] font-bold ${view.empty ? "text-muted-foreground" : ""}`}>{view.primary}</span>
      <span className="mt-0.5 block truncate text-[12px] text-muted-foreground">{view.secondary}</span>
    </span>
  </>;
  return (
    <li className="border-b border-border last:border-b-0">
      <div className="flex min-h-16 items-center gap-3 px-4 py-2">
        <span className="w-11 shrink-0 text-[13px] font-bold text-muted-foreground">{row.seq}枚目</span>
        {editable ? (
          <button
            type="button"
            aria-label={`${row.seq}枚目の渡し先を選ぶ`}
            aria-expanded={pickerOpen}
            disabled={!inputsEnabled || savePending}
            onClick={onTogglePicker}
            className="flex min-w-0 flex-1 items-center gap-3 rounded-lg py-1 text-left focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60"
          >
            {recipient}
          </button>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-3 py-1">{recipient}</div>
        )}
        <DistributedControl
          row={row}
          editable={editable}
          disabled={!inputsEnabled || savePending}
          onToggle={onToggleDistributed}
        />
      </div>
      {pickerOpen && <DistributionRecipientPicker
        row={row}
        members={members}
        currentUserId={currentUserId}
        onSelectMember={onSelectMember}
        onGuestName={onGuestName}
        onClear={onClear}
      />}
    </li>
  );
}

function DistributionCloseConfirmDialog({ dialogRef, stayButtonRef, open, onStay, onDiscard }: {
  dialogRef: RefObject<HTMLDialogElement | null>;
  stayButtonRef: RefObject<HTMLButtonElement | null>;
  open: boolean;
  onStay: () => void;
  onDiscard: () => void;
}) {
  return (
    <dialog
      ref={dialogRef}
      role="alertdialog"
      aria-labelledby="ticket-distribution-close-title"
      aria-describedby="ticket-distribution-close-description"
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-sm overflow-y-auto rounded-lg border-0 bg-card p-4 text-foreground shadow-[0_8px_24px_rgb(0_0_0/0.5)] backdrop:bg-black/60"
      onCancel={(event) => {
        event.preventDefault();
        onStay();
      }}
      onClose={() => {
        if (open) onStay();
      }}
    >
      <div className="space-y-3">
        <h2 id="ticket-distribution-close-title" className="font-bold">入力を捨てて閉じますか</h2>
        <p id="ticket-distribution-close-description" className="text-[13px]">シートを閉じると、保存していない渡し先や「渡した」の入力は残りません。</p>
        <div className="grid grid-cols-2 gap-3">
          <Button ref={stayButtonRef} onClick={onStay}>シートに残る</Button>
          <Button variant="outline" onClick={onDiscard}>捨てて閉じる</Button>
        </div>
      </div>
    </dialog>
  );
}

function TicketDistributionSheet({ open, application, editable, currentUserId, notice, onClose, onSaved, onStaleVersion, onApplicationStateChanged }: {
  open: boolean;
  application: TicketApplication;
  editable: boolean;
  currentUserId: string | null;
  notice: string | null;
  onClose: () => void;
  onSaved: () => void;
  onStaleVersion: () => void;
  onApplicationStateChanged: () => void;
}) {
  const { groupId = "" } = useParams();
  const api = useApi();
  const session = useSession();
  const queryClient = useQueryClient();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const closeConfirmDialogRef = useRef<HTMLDialogElement | null>(null);
  const closeConfirmStayButtonRef = useRef<HTMLButtonElement | null>(null);
  const closeConfirmRestoreFocusRef = useRef<HTMLElement | null>(null);
  const [rows, setRows] = useState<DistributionDraft[]>(() => distributionDrafts(application));
  const [activeSeq, setActiveSeq] = useState<number | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [membersError, setMembersError] = useState<string | null>(null);
  const [savePending, setSavePending] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [closeConfirmOpen, setCloseConfirmOpen] = useState(false);

  const loadMembers = useCallback(async () => {
    if (api === null) return;
    setMembersLoading(true);
    setMembersError(null);
    try {
      setMembers(await api.members(groupId));
    } catch {
      setMembersError("メンバー一覧を読み込めませんでした。閉じて開き直すと読み直します。");
    } finally {
      setMembersLoading(false);
    }
  }, [api, groupId]);

  useEffect(() => {
    const dialog = closeConfirmDialogRef.current;
    if (dialog === null) return;
    if (closeConfirmOpen && open) {
      if (!dialog.open) {
        const active = document.activeElement;
        closeConfirmRestoreFocusRef.current = active instanceof HTMLElement && dialogRef.current?.contains(active) === true ? active : null;
        if (typeof dialog.showModal === "function") dialog.showModal();
        else dialog.setAttribute("open", "");
      }
      closeConfirmStayButtonRef.current?.focus();
      return;
    }
    if (!dialog.open) return;
    if (typeof dialog.close === "function") dialog.close();
    else dialog.removeAttribute("open");
    const restoreFocus = closeConfirmRestoreFocusRef.current;
    closeConfirmRestoreFocusRef.current = null;
    if (restoreFocus !== null && restoreFocus.isConnected) restoreFocus.focus();
    else closeButtonRef.current?.focus();
  }, [closeConfirmOpen, open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    if (open) {
      if (!dialog.open) {
        const active = document.activeElement;
        restoreFocusRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
        if (typeof dialog.showModal === "function") dialog.showModal();
        else dialog.setAttribute("open", "");
      }
      closeButtonRef.current?.focus();
      return;
    }
    if (!dialog.open) return;
    if (typeof dialog.close === "function") dialog.close();
    else dialog.removeAttribute("open");
    const restoreFocus = restoreFocusRef.current;
    restoreFocusRef.current = null;
    if (restoreFocus?.isConnected) restoreFocus.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setRows(distributionDrafts(application));
    setActiveSeq(null);
    setSaveError(null);
  }, [open, application]);

  useEffect(() => {
    if (!open || !editable) return;
    void loadMembers();
  }, [open, editable, loadMembers]);

  function updateRow(seq: number, patch: Partial<Omit<DistributionDraft, "seq">>) {
    setRows((current) => current.map((row) => row.seq === seq ? { ...row, ...patch } : row));
  }

  const dirty = editable && !sameDistributionInputs(rows, distributionDrafts(application));

  function requestClose() {
    if (savePending || closeConfirmOpen) return;
    if (dirty) {
      setCloseConfirmOpen(true);
      return;
    }
    onClose();
  }

  function stayOnSheet() {
    setCloseConfirmOpen(false);
  }

  function discardChangesAndClose() {
    setCloseConfirmOpen(false);
    onClose();
  }

  async function save() {
    if (api === null || !editable || savePending || membersLoading || membersError !== null) return;
    setSavePending(true);
    setSaveError(null);
    try {
      await api.saveTicketDistributions(groupId, application.id, {
        updatedAt: application.updatedAt,
        items: distributionSaveItems(rows),
      });
      if (session !== null) removeTicketApplicationCache(queryClient, session, groupId, application.concertId);
      onSaved();
    } catch (error) {
      if (error instanceof RegistrationError && error.code === "stale_version") {
        onStaleVersion();
      } else if (error instanceof RegistrationError && error.code === "invalid_input" &&
        error.errors.some((entry) => entry.path === "status" || entry.path === "pickupMethod")) {
        onApplicationStateChanged();
      } else if (error instanceof RegistrationError && error.code === "not_found") {
        setSaveError("選んだメンバーが見つかりません。");
        void loadMembers();
      } else if (error instanceof RegistrationError && error.code === "invalid_input") {
        setSaveError("入力内容を確かめてください。直してからもう一度保存できます。");
      } else {
        setSaveError(registrationMessage(error));
      }
    } finally {
      setSavePending(false);
    }
  }

  const inputsEnabled = editable && !membersLoading && membersError === null;
  const titleDetail = distributionSheetTitleDetail(application);

  return (
    <>
    <dialog
      ref={dialogRef}
      aria-labelledby="ticket-distribution-sheet-title"
      className="fixed inset-x-0 bottom-0 top-auto z-50 mx-auto max-h-[88dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-[28px] border-0 bg-card p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-foreground shadow-[0_-8px_32px_rgb(0_0_0/0.5)] backdrop:bg-black/60"
      onCancel={(event) => {
        event.preventDefault();
        if (!event.cancelable) return;
        requestClose();
      }}
      onClose={() => {
        if (!open) return;
        if (dirty || savePending) {
          const dialog = dialogRef.current;
          if (dialog !== null && !dialog.open) {
            if (typeof dialog.showModal === "function") dialog.showModal();
            else dialog.setAttribute("open", "");
          }
          return;
        }
        onClose();
      }}
    >
      <div className="space-y-4">
        <DistributionSheetHeader titleDetail={titleDetail} savePending={savePending} closeButtonRef={closeButtonRef} onClose={requestClose} />
        <Notice message={membersError ?? saveError ?? notice} />
        {membersLoading && editable && <p className="text-[13px] text-muted-foreground">メンバー一覧を読み込んでいます。</p>}
        <ul className="overflow-hidden rounded-2xl bg-secondary">
          {rows.map((row) => (
            <DistributionSheetRow
              key={row.seq}
              row={row}
              editable={editable}
              currentUserId={currentUserId}
              members={members}
              pickerOpen={activeSeq === row.seq && inputsEnabled}
              inputsEnabled={inputsEnabled}
              savePending={savePending}
              onTogglePicker={() => setActiveSeq((current) => current === row.seq ? null : row.seq)}
              onToggleDistributed={() => updateRow(row.seq, { distributed: !row.distributed })}
              onSelectMember={(member) => updateRow(row.seq, { userId: member.userId, displayName: member.displayName, guestName: "" })}
              onGuestName={(value) => updateRow(row.seq, { userId: null, displayName: null, guestName: value })}
              onClear={() => updateRow(row.seq, { userId: null, displayName: null, guestName: "", distributed: false })}
            />
          ))}
        </ul>
        {editable && <div className="rounded-2xl border border-dashed border-muted-foreground/50 px-4 py-3">
          <p className="font-bold">行を押して渡し先を選ぶ</p>
          <p className="mt-1 text-[13px] text-muted-foreground">メンバーか、yoinを使っていない人の名前（50字まで）を入れられます。</p>
        </div>}
        {editable && <Button type="button" className="w-full" disabled={savePending || !inputsEnabled} onClick={() => void save()}>
          {savePending ? <ActionProgress>保存しています</ActionProgress> : "保存"}
        </Button>}
      </div>
    </dialog>
    <DistributionCloseConfirmDialog
      dialogRef={closeConfirmDialogRef}
      stayButtonRef={closeConfirmStayButtonRef}
      open={closeConfirmOpen}
      onStay={stayOnSheet}
      onDiscard={discardChangesAndClose}
    />
    </>
  );
}

function DistributionRemovalDialog({ count, pending, onCancel, onConfirm }: {
  count: number | null;
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const stayButtonRef = useRef<HTMLButtonElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const open = count !== null;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    if (open) {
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
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      role="alertdialog"
      aria-labelledby="distribution-removal-title"
      aria-describedby="distribution-removal-description"
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-sm overflow-y-auto rounded-lg border-0 bg-card p-4 text-foreground shadow-[0_8px_24px_rgb(0_0_0/0.5)] backdrop:bg-black/60"
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
    >
      <div className="space-y-3">
        <h2 id="distribution-removal-title" className="font-bold">記録した分配が消えます</h2>
        <p id="distribution-removal-description" className="text-[13px]">この変更では、記録した分配{count ?? 0}件が消えます。保存しますか。</p>
        <div className="grid grid-cols-2 gap-3">
          <Button ref={stayButtonRef} variant="outline" disabled={pending} onClick={onCancel}>やめる</Button>
          <Button disabled={pending} onClick={onConfirm}>{pending ? <ActionProgress>保存しています</ActionProgress> : "保存"}</Button>
        </div>
      </div>
    </dialog>
  );
}

function Progress({ status }: { status: TicketApplication["status"] }) {
  const steps = [
    ["applied", "申込済み"], ["won", "当選"], ["paid", "入金済み"], ["picked_up", "受取済み"],
  ] as const;
  const current = steps.findIndex(([key]) => key === status);
  return <ol aria-label="申込の段階" className="flex px-1 py-2">
    {steps.map(([key, label], index) => {
      // 最後の段まで来たら、終わったことが分かるように全部に印を付ける。
      const completed = index < current || status === "picked_up";
      const active = !completed && index === current;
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
  const pickup = application.pickupMethod === "convenience" ? "コンビニ発券" : "スマチケ";
  const details = [application.applicantDisplayName, pickup];
  if (application.seatOrEntryNumber !== null && application.seatOrEntryNumber !== "") details.push(`座席 ${application.seatOrEntryNumber}`);
  return (
    <section aria-label="申込の内容" className={`rounded-2xl bg-card ${compact ? "p-3" : "p-4"}`}>
      <div className="flex items-center gap-3">
        <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-xl bg-secondary text-muted-foreground"><TicketIcon className="size-5" /></span>
        <div className="min-w-0 flex-1">
          <p className="font-bold wrap-anywhere [line-break:strict] [word-break:auto-phrase]">
            {application.saleName ?? (compact ? <span className="opacity-60">受付名なし</span> : "受付名なし")} <span className="font-latin">{application.quantity}枚</span>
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

function NextActionPanel({ next, now, applicant, applicantName, pending, onPaid }: {
  next: NextTicketAction; now: number; applicant: boolean; applicantName: string; pending: boolean; onPaid: () => void;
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
        {!applicant ? `${applicantName}さんが記録します。`
          : next.kind === "payment" ? "支払いを済ませたら、ここで記録してください。" : "結果を確かめたら、ここで記録してください。"}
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
    { label: "結果発表", at: application.resultAnnouncedAt, kinds: ["result"], inactive: application.status !== "applied", over: application.status !== "applied" },
    { label: "入金期限", at: application.paymentDeadline, kinds: ["payment:eve", "payment:3h"], inactive: application.status !== "won", over: !["applied", "won"].includes(application.status) },
    { label: "受取開始", at: application.pickupStartsAt, kinds: ["pickup"], inactive: application.status !== "paid", over: ["picked_up", "lost"].includes(application.status) },
  ];
  return <section className="space-y-3">
    <h2 className="text-[15px] font-bold">日程と通知</h2>
    <ul className="overflow-hidden rounded-2xl bg-card">
      {rows.map((row) => {
        const reminders = application.reminders?.filter((reminder) => row.kinds.includes(reminder.kind)) ?? [];
        const stateText = (reminder: NonNullable<TicketApplication["reminders"]>[number]) =>
          reminder.status === "scheduled" ? "通知します"
          : reminder.status === "canceled" ? "取り消しました"
          : reminder.sentToAnyDevice ? "届きました" : "送信なし";
        const scheduled = reminders.some((reminder) => reminder.status === "scheduled");
        const healthyPushDevice = pushSubscriptions !== null && pushSubscriptions.length > 0 &&
          pushSubscriptions.every((subscription) => subscription.lastFailedAt === null);
        // 通知先が無いのに「通知します」とだけ出すと、届くと思って期限を逃す。
        const withTargetLink = (text: ReactNode) => pushSubscriptions === null || healthyPushDevice ? text : <>
          <span className="block">{text}</span>
          <Link to={`/groups/${groupId}/push`} className="mt-0.5 inline-block font-bold underline">通知先を登録すると届きます</Link>
        </>;
        let reminderText: ReactNode = null;
        if (application.reminders !== undefined) {
          if (row.at === null) reminderText = row.over ? "未入力" : "期限を入れると通知します。";
          else if (row.label === "入金期限" && reminders.length > 0) {
            reminderText = reminders.every((reminder) => reminder.status === "scheduled") && reminders.length === 2
              ? <>
                <span className="block">前日20:00と3時間前に通知します。</span>
                <Link to={`/groups/${groupId}/push`} className="mt-0.5 inline-block font-bold underline">
                  {healthyPushDevice ? "通知が届きます" : "通知先を登録すると届きます"}
                </Link>
              </>
              : row.kinds.map((kind) => {
                const reminder = reminders.find((entry) => entry.kind === kind);
                const label = kind === "payment:eve" ? "前日20:00" : "3時間前";
                return `${label}は${reminder === undefined ? "通知がありません" : stateText(reminder)}`;
              }).join("、") + "。";
            if (scheduled && !(reminders.length === 2 && reminders.every((reminder) => reminder.status === "scheduled"))) {
              reminderText = withTargetLink(reminderText);
            }
          } else if (reminders.length > 0) {
            const reminder = reminders[0];
            reminderText = reminder.status === "sent" && reminder.sentToAnyDevice ? "通知が届きました。"
              : reminder.status === "sent" ? "送信なし。"
              : reminder.status === "canceled" ? "取り消しました。" : "通知します。";
            if (reminder.status === "scheduled") reminderText = withTargetLink(reminderText);
          } else reminderText = row.inactive ? "今の状態では通知しません。" : "通知の予定はありません。";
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
