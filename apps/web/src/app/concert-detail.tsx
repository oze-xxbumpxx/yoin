import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Button } from "../components/ui/button";
import { useAccount } from "./account-provider";
import { ConcertTicket } from "./concert-ticket";
import { countdownParts, countdownTarget, formatConcertDate, ticketTextColor } from "./concert-utils";
import { concertErrorText, useCatalogApi } from "./concert-screen-utils";
import { memberColor } from "./member-color";
import { RegistrationError } from "./registration";
import type { ConcertAttendanceList, ConcertChange, ConcertDetail as ConcertDetailResponse, TicketApplication } from "./registration";
import { ActionProgress, detailClass, newRequestId, Notice, RegistrationScreen, registrationMessage, useAction } from "./registration-screen";
import { concertDaysRemaining, selectSeatApplication, ticketStatusLabels } from "./ticket-utils";

const detailChangeLabels: Record<ConcertChange, string> = {
  date: "日付",
  time: "時刻",
  venue: "会場",
};

function filled(value: string | null) {
  return value !== null && value.trim() !== "" ? value : null;
}

function withCreatedAttendance(list: ConcertAttendanceList, userId: string, displayName: string, attendanceId: string): ConcertAttendanceList {
  let found = false;
  const attendances = list.attendances.map((member) => {
    if (member.userId !== userId) return member;
    found = true;
    return { ...member, attendanceId, record: null };
  });
  if (!found) attendances.push({ userId, displayName, attendanceId, record: null });
  return { attendances, invitedBy: [] };
}

function withCanceledAttendance(list: ConcertAttendanceList, userId: string): ConcertAttendanceList {
  return {
    ...list,
    attendances: list.attendances.map((member) => member.userId === userId ? { ...member, attendanceId: null, record: null } : member),
  };
}

function firstCharacter(value: string) {
  return Array.from(value)[0] ?? "";
}

function companionSummary(record: NonNullable<ConcertAttendanceList["attendances"][number]["record"]>) {
  const companions = record.companions.map((companion) => "userId" in companion ? companion.displayName : companion.name);
  if (record.hiddenCompanionCount > 0) companions.push(`ほか${record.hiddenCompanionCount}名`);
  return companions.join("、");
}

export function ConcertDetail() {
  const { groupId = "", concertId = "" } = useParams();
  const api = useCatalogApi();
  const account = useAccount();
  const clearedChangeNotices = useRef<Set<string>>(new Set());
  const createAttempt = useRef<{ concertId: string; id: string } | null>(null);
  const attendanceBusy = useRef(false);
  const attendanceViewKey = useRef("");
  const [concert, setConcert] = useState<ConcertDetailResponse | null>(null);
  const [applications, setApplications] = useState<TicketApplication[]>([]);
  const [attendanceList, setAttendanceList] = useState<ConcertAttendanceList | null>(null);
  const [attendanceLoadError, setAttendanceLoadError] = useState<string | null>(null);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const attendanceAction = useAction();
  useEffect(() => {
    if (api === null) return;
    let active = true;
    setMissing(false);
    void Promise.all([api.concert(groupId, concertId), api.ticketApplications(groupId, { concertId })]).then(([result, tickets]) => {
      if (active) { setConcert(result); setApplications(tickets); setLoadError(null); }
    }).catch((error: unknown) => {
      if (!active) return;
      if (error instanceof RegistrationError && error.status === 404 && error.code === "not_found") {
        setMissing(true);
        return;
      }
      setLoadError(concertErrorText(error));
    });
    return () => { active = false; };
  }, [api, groupId, concertId]);
  useEffect(() => {
    if (api === null || typeof api.concertAttendances !== "function") return;
    const viewKey = `${groupId}:${concertId}`;
    attendanceViewKey.current = viewKey;
    let active = true;
    setAttendanceList(null);
    setAttendanceLoadError(null);
    void api.concertAttendances(groupId, concertId).then((result) => {
      if (active && attendanceViewKey.current === viewKey) { setAttendanceList(result); setAttendanceLoadError(null); }
    }).catch((error: unknown) => {
      if (active && attendanceViewKey.current === viewKey) setAttendanceLoadError(registrationMessage(error));
    });
    return () => { active = false; };
  }, [api, groupId, concertId]);
  useEffect(() => {
    const changedAt = concert?.changedAt ?? null;
    if (api === null || changedAt === null) return;
    const key = `${groupId}:${concertId}:${changedAt}`;
    if (clearedChangeNotices.current.has(key)) return;
    clearedChangeNotices.current.add(key);
    void api.clearChangeNotice(groupId, concertId, changedAt).catch(() => undefined);
  }, [api, groupId, concertId, concert?.changedAt]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const reloadAttendances = useCallback(async () => {
    if (api === null || typeof api.concertAttendances !== "function") return;
    const viewKey = `${groupId}:${concertId}`;
    try {
      const result = await api.concertAttendances(groupId, concertId);
      if (attendanceViewKey.current !== viewKey) return;
      setAttendanceList(result);
      setAttendanceLoadError(null);
    } catch (error) {
      if (attendanceViewKey.current === viewKey) setAttendanceLoadError(registrationMessage(error));
    }
  }, [api, groupId, concertId]);

  async function createAttendance() {
    if (api === null || account?.account?.kind !== "registered" || attendanceBusy.current) return;
    attendanceBusy.current = true;
    const user = account.account.user;
    const viewKey = `${groupId}:${concertId}`;
    const previous = attendanceList;
    if (createAttempt.current?.concertId !== concertId) createAttempt.current = { concertId, id: newRequestId() };
    const attendanceId = createAttempt.current.id;
    if (previous !== null) setAttendanceList(withCreatedAttendance(previous, user.userId, user.displayName, attendanceId));
    try {
      await api.createAttendance(groupId, concertId, { id: attendanceId });
      createAttempt.current = null;
      await reloadAttendances();
    } catch (error) {
      if (attendanceViewKey.current !== viewKey) return;
      setAttendanceList(previous);
      throw error;
    } finally {
      attendanceBusy.current = false;
    }
  }

  async function cancelAttendance(attendanceId: string) {
    if (api === null || account?.account?.kind !== "registered" || attendanceBusy.current) return;
    attendanceBusy.current = true;
    const viewKey = `${groupId}:${concertId}`;
    const previous = attendanceList;
    if (previous !== null) setAttendanceList(withCanceledAttendance(previous, account.account.user.userId));
    try {
      await api.cancelAttendance(groupId, attendanceId);
      createAttempt.current = null;
      await reloadAttendances();
    } catch (error) {
      if (attendanceViewKey.current !== viewKey) return;
      setAttendanceList(previous);
      throw error;
    } finally {
      attendanceBusy.current = false;
    }
  }

  const countdown = concert === null ? null : countdownParts(countdownTarget(concert), now);
  const tour = concert?.tour ?? null;
  const merchSalesInfo = tour === null ? null : filled(tour.merchSalesInfo);
  const tourOfficialUrl = tour === null ? null : filled(tour.officialUrl);
  const hasTourInformation = tour !== null && (merchSalesInfo !== null || tourOfficialUrl !== null);
  const changedLabels = concert?.changed?.map((change) => detailChangeLabels[change]) ?? [];
  const currentUser = account?.account?.kind === "registered" ? account.account.user : null;
  const daysRemaining = concert === null ? null : concertDaysRemaining(concert.date, now);
  const ownAttendance = currentUser === null || attendanceList === null
    ? null
    : attendanceList.attendances.find((member) => member.userId === currentUser.userId) ?? null;
  const ownAttendanceId = ownAttendance?.attendanceId ?? null;
  const attendingMembers = attendanceList?.attendances.filter((member) => member.attendanceId !== null) ?? [];
  const attendanceLabel = daysRemaining !== null && daysRemaining > 0 ? "行く" : "行った";

  function startCreateAttendance() {
    if (attendanceBusy.current) return;
    void attendanceAction.run(createAttendance);
  }

  function pressAttendanceButton() {
    if (attendanceBusy.current) return;
    if (ownAttendanceId !== null) {
      if (ownAttendance?.record !== null) setCancelConfirmOpen(true);
      else void attendanceAction.run(() => cancelAttendance(ownAttendanceId));
      return;
    }
    startCreateAttendance();
  }

  if (missing) return <MissingConcert groupId={groupId} />;
  return (
    <RegistrationScreen title={concert?.title ?? "公演"} group back>
      <Notice message={loadError} />
      {concert !== null && <>
        {countdown !== null && <section aria-label="開演まで" className="relative overflow-hidden rounded-md bg-accent-soft p-4">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-[15px] font-bold text-accent-ink">{concert.startsAt !== null ? "開演まで" : concert.doorsOpenAt !== null ? "開場まで" : "公演日まで"}</h2>
            <p className="font-latin text-[13px]">{formatConcertDate(concert.date)}{(concert.startsAt ?? concert.doorsOpenAt) !== null ? ` ${concert.startsAt ?? concert.doorsOpenAt}` : ""}</p>
          </div>
          <p className="mt-2 flex items-end gap-2 font-latin font-extrabold">
            <span className="text-[64px] leading-none tracking-[-0.05em] text-accent-ink">{countdown.days}</span><span className="pb-1 text-accent-ink">日</span>
            <span className="text-[40px] leading-none tabular-nums">
              {String(countdown.hours).padStart(2, "0")}<span data-countdown-separator="" className="text-accent-ink">:</span>
              {String(countdown.minutes).padStart(2, "0")}<span data-countdown-separator="" className="text-accent-ink">:</span>
              {String(countdown.seconds).padStart(2, "0")}
            </span>
          </p>
          <div aria-hidden="true" className="mt-3 grid grid-cols-7 gap-2">
            {Array.from({ length: 7 }, (_, index) => <span key={index} data-countdown-tick="" className={`h-1.5 rounded-full ${index < countdown.ticks ? "bg-accent" : "bg-foreground/20"}`} />)}
          </div>
        </section>}
        {concert.changed !== null && concert.changed.length > 0 && <section aria-label="変更あり" className="rounded-md bg-accent-soft px-4 py-3 text-accent-ink">
          <h2 className="text-[15px] font-bold">変更あり</h2>
          <p className="mt-1 text-[13px]">{changedLabels.join("・")}が変わりました</p>
        </section>}
        <ConcertTicket concert={concert} seat={account?.account?.kind === "registered" ? selectSeatApplication(applications, account.account.user.userId)?.seatOrEntryNumber ?? null : null} />
        <Notice message={attendanceLoadError} />
        {attendanceList !== null && currentUser !== null && daysRemaining !== null && <section aria-label="参戦" className="space-y-3">
          {attendanceList.invitedBy.length > 0 && <section aria-label="同行者に入れられた知らせ" className="rounded-md bg-accent-soft p-4 text-accent-ink">
            <p className="text-[13px] font-bold wrap-anywhere">{attendanceList.invitedBy.map((member) => member.displayName).join("、")}さんが同行者に入れました</p>
            <Button variant="outline" className="mt-3 w-full" aria-busy={attendanceAction.pending} disabled={attendanceAction.pending} onClick={startCreateAttendance}>
              {attendanceAction.pending ? <ActionProgress>参戦を作っています</ActionProgress> : "行ったにする"}
            </Button>
          </section>}
          <div className="flex items-center justify-between gap-4">
            <div className="flex min-w-0 items-center gap-3">
              {attendingMembers.length > 0 && <div className="flex shrink-0 -space-x-2">
                {attendingMembers.slice(0, 5).map((member) => {
                  const color = memberColor(member.userId);
                  return <span key={member.userId} aria-hidden="true" className="grid size-8 place-items-center rounded-full border-2 border-background text-[13px] font-bold" style={{ backgroundColor: color, color: ticketTextColor(color, false) }}>{firstCharacter(member.displayName)}</span>;
                })}
              </div>}
              <p className="min-w-0 font-bold">{attendingMembers.length}人が{attendanceLabel}</p>
            </div>
            <Button aria-pressed={ownAttendanceId !== null} aria-busy={attendanceAction.pending} disabled={attendanceAction.pending} className="size-14 shrink-0 rounded-full px-0 text-[13px]" onClick={pressAttendanceButton}>
              {attendanceAction.pending
                ? <ActionProgress><span className="sr-only">送信中</span></ActionProgress>
                : ownAttendanceId !== null
                  ? <><svg aria-hidden="true" viewBox="0 0 24 24" className="size-7" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg><span className="sr-only">{attendanceLabel}</span></>
                  : attendanceLabel}
            </Button>
          </div>
          {daysRemaining <= 0 && ownAttendanceId !== null && !attendanceAction.pending && <Button asChild variant="outline" className="w-full">
            <Link to={`/groups/${encodeURIComponent(groupId)}/attendances/${encodeURIComponent(ownAttendanceId)}/record`}>{ownAttendance?.record === null ? "記録を書く" : "記録を見る・直す"}</Link>
          </Button>}
          {daysRemaining < 0 && attendingMembers.length > 0 && <section aria-labelledby="concert-attendance-records" className="space-y-3 pt-3">
            <h2 id="concert-attendance-records" className="text-xl font-bold">参戦記録</h2>
            <ul className="grid gap-px overflow-hidden rounded-md">
              {attendingMembers.map((member) => {
                const color = memberColor(member.userId);
                return <li key={member.userId} className="bg-card px-4 py-3">
                  <div className="flex items-center gap-2">
                    <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold" style={{ backgroundColor: color, color: ticketTextColor(color, false) }}>{firstCharacter(member.displayName)}</span>
                    <p className="min-w-0 font-bold wrap-anywhere">{member.displayName}</p>
                  </div>
                  {member.record !== null && <div className="mt-2 space-y-2 text-[13px]">
                    {member.record.seat !== null && member.record.seat !== "" && <p><span className={detailClass}>座席</span><span className="ml-2 wrap-anywhere">{member.record.seat}</span></p>}
                    {companionSummary(member.record) !== "" && <p><span className={detailClass}>同行者</span><span className="ml-2 wrap-anywhere">{companionSummary(member.record)}</span></p>}
                    {member.record.comment !== null && member.record.comment !== "" && <p className="wrap-anywhere whitespace-pre-wrap">{member.record.comment}</p>}
                  </div>}
                </li>;
              })}
            </ul>
          </section>}
          <Notice message={attendanceAction.message} />
        </section>}
        <CancelAttendanceDialog open={cancelConfirmOpen} pending={attendanceAction.pending} onClose={() => setCancelConfirmOpen(false)} onConfirm={() => {
          setCancelConfirmOpen(false);
          if (ownAttendanceId !== null) void attendanceAction.run(() => cancelAttendance(ownAttendanceId));
        }} />
        <section aria-label="公演の操作" className="grid grid-cols-2 gap-2">
          <Link to="setlist" className="flex min-h-16 items-center justify-between gap-3 rounded-2xl bg-card px-4 py-3 focus-visible:outline-2 focus-visible:outline-ring">
            <span className="flex min-w-0 items-center gap-3">
              <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-secondary"><svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M5 8v8m4-11v14m4-10v6m4-9v12m4-7v4" /></svg></span>
              <span className="font-bold">セトリ</span>
            </span>
            {concert.setlistCount > 0 ? <span className={detailClass}>{concert.setlistCount}曲</span> : <span aria-hidden="true" className={detailClass}>›</span>}
          </Link>
          <Link to="edit" className="flex min-h-16 items-center justify-between gap-3 rounded-2xl bg-card px-4 py-3 focus-visible:outline-2 focus-visible:outline-ring">
            <span className="flex min-w-0 items-center gap-3">
              <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-secondary"><svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m14 5 5 5L8 21H3v-5z" /><path d="m12 7 5 5" /></svg></span>
              <span className="font-bold">編集</span>
            </span>
            <span aria-hidden="true" className={detailClass}>›</span>
          </Link>
        </section>
        <section className="space-y-3" aria-labelledby="concert-applications">
          <div className="flex items-center justify-between gap-3">
            <h2 id="concert-applications" className="text-xl font-bold">申込</h2>
            <Button asChild variant="outline" className="min-h-9 px-3 text-[13px]"><Link to={`../ticket-applications/new?concertId=${encodeURIComponent(concert.id)}`}>申込を足す</Link></Button>
          </div>
          {applications.length === 0 ? <p className="rounded-md bg-card p-4 text-[13px] text-muted-foreground">申込はまだありません。</p> : (
            <ul className="grid gap-2">
              {applications.map((application) => <li key={application.id}>
                <Link to={`../ticket-applications/${application.id}`} className="flex min-h-14 items-center gap-3 rounded-2xl bg-card px-4 py-3 focus-visible:outline-2 focus-visible:outline-ring">
                  <span className="min-w-0 flex-1">
                    <span className="block font-bold wrap-anywhere text-pretty [line-break:strict] [word-break:auto-phrase]">{application.saleName ?? "受付名なし"}</span>
                    <span className={`${detailClass} mt-1 block`}>{application.applicantDisplayName}・{application.quantity}枚</span>
                  </span>
                  <span className={`shrink-0 rounded-full px-2.5 py-1 text-[13px] font-bold ${application.displayStatus === "expired" || application.displayStatus === "lost" ? "bg-secondary text-destructive" : "bg-accent-soft text-accent-ink"}`}>
                    {ticketStatusLabels[application.displayStatus]}
                  </span>
                </Link>
              </li>)}
            </ul>
          )}
        </section>
        <section className="space-y-4 rounded-md bg-card p-4">
          <div>
            <p className="font-bold wrap-anywhere">{concert.venue.name}</p>
            {concert.venue.nearestStation !== null && <p className={detailClass}>{concert.venue.nearestStation}</p>}
          </div>
          {concert.artists.length > 0 && <ul className="flex flex-wrap gap-2">
            {concert.artists.map((artist) => <li key={artist.id} className="flex items-center gap-2 rounded-full bg-secondary px-3 py-2 text-[13px] font-bold">
              <span aria-hidden="true" className="size-3 rounded-full" style={{ backgroundColor: artist.color }} />
              {artist.name}
            </li>)}
          </ul>}
          <div className="grid grid-cols-2 gap-2">
            {concert.doorsOpenAt !== null && <TimeCard label="開場" value={concert.doorsOpenAt} />}
            {concert.startsAt !== null && <TimeCard label="開演" value={concert.startsAt} />}
          </div>
          {hasTourInformation && tour !== null && <div className="rounded-xl bg-secondary p-4">
            <p className={detailClass}>ツアー</p>
            <p className="mt-1 font-bold wrap-anywhere">{tour.name}</p>
            {merchSalesInfo !== null && <p className="mt-2 text-[13px]">グッズ販売: {merchSalesInfo}</p>}
            {tourOfficialUrl !== null && <a href={tourOfficialUrl} className="mt-3 block font-bold text-accent-ink focus-visible:outline-2 focus-visible:outline-ring">ツアーの公式サイト</a>}
          </div>}
          {concert.officialUrl !== null && <a href={concert.officialUrl} className="block rounded-xl bg-secondary px-4 py-3 font-bold text-accent-ink focus-visible:outline-2 focus-visible:outline-ring">公式サイト</a>}
        </section>
      </>}
    </RegistrationScreen>
  );
}

function CancelAttendanceDialog({ open, pending, onClose, onConfirm }: {
  open: boolean;
  pending: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const stayButtonRef = useRef<HTMLButtonElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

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
      aria-labelledby="cancel-attendance-title"
      aria-describedby="cancel-attendance-description"
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-sm overflow-y-auto rounded-lg border-0 bg-card p-4 text-foreground shadow-[0_8px_24px_rgb(0_0_0/0.5)] backdrop:bg-black/60"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="space-y-3">
        <h2 id="cancel-attendance-title" className="font-bold">書いた記録も消えます</h2>
        <p id="cancel-attendance-description" className="text-[13px]">参戦をやめると、書いた記録と同行者も消えます。やめますか。</p>
        <div className="grid grid-cols-2 gap-3">
          <Button ref={stayButtonRef} variant="outline" disabled={pending} onClick={onClose}>戻る</Button>
          <Button disabled={pending} onClick={onConfirm}>{pending ? <ActionProgress>消しています</ActionProgress> : "参戦をやめる"}</Button>
        </div>
      </div>
    </dialog>
  );
}

function MissingConcert({ groupId }: { groupId: string }) {
  const navigate = useNavigate();
  useEffect(() => {
    const timer = window.setTimeout(() => void navigate(`/groups/${groupId}/concerts`, { replace: true }), 1200);
    return () => window.clearTimeout(timer);
  }, [navigate, groupId]);
  return (
    <RegistrationScreen title="公演" group back>
      <Notice message="公演が見つかりません。すでに消されている可能性があります。公演一覧へ戻ります。" />
      <Button asChild className="w-full"><Link to={`/groups/${groupId}/concerts`}>公演一覧へ戻る</Link></Button>
    </RegistrationScreen>
  );
}

function TimeCard({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl bg-secondary p-3"><p className={detailClass}>{label}</p><p className="font-latin text-xl font-bold tabular-nums">{value}</p></div>;
}
