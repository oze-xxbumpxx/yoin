import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Button } from "../components/ui/button";
import { ConcertArt } from "../components/ui/concert-art";
import { StatusBadge } from "../components/ui/status-badge";
import type { StatusBadgeTone } from "../components/ui/status-badge";
import { useAccount } from "./account-provider";
import { appQueryKeys, removeAttendanceCache } from "./app-cache";
import { concertColor, isJapanDateBeforeToday, pastConcertFade, ticketTextColor } from "./concert-utils";
import { concertErrorText, useCatalogApi } from "./concert-screen-utils";
import { HistoryBackButton } from "./history-back-button";
import { memberColor } from "./member-color";
import type { MerchSummary } from "./merch-api";
import { RegistrationError } from "./registration";
import type { ConcertAttendanceList, ConcertChange, ConcertDetail as ConcertDetailResponse, Setlist, TicketApplication } from "./registration";
import { ActionProgress, detailClass, newRequestId, LoadError, Notice, RegistrationScreen, registrationMessage, useAction } from "./registration-screen";
import { useSession } from "./session-provider";
import { concertDaysRemaining, selectSeatApplication, ticketStatusLabels } from "./ticket-utils";
import { useModalDialog } from "./use-modal-dialog";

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
  if (record.hiddenCompanionCount > 0) companions.push(`ほか${record.hiddenCompanionCount}人`);
  return companions.join("、");
}

function isNotFoundError(error: unknown) {
  return error instanceof RegistrationError && error.status === 404 && error.code === "not_found";
}

export function ConcertDetail() {
  const session = useSession();
  return <ConcertDetailContent key={session?.id ?? "pending"} />;
}

function ConcertDetailContent() {
  const { groupId = "", concertId = "" } = useParams();
  const api = useCatalogApi();
  const account = useAccount();
  const session = useSession();
  const queryClient = useQueryClient();
  const clearedChangeNotices = useRef<Set<string>>(new Set());
  const createAttempt = useRef<{ concertId: string; id: string } | null>(null);
  const attendanceBusy = useRef(false);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const now = Date.now();
  const attendanceAction = useAction();
  const detailQuery = useQuery({
    queryKey: appQueryKeys.concertDetail(session, groupId, concertId),
    retry: false,
    enabled: api !== null && session !== null && groupId !== "" && concertId !== "",
    queryFn: async (): Promise<{ concert: ConcertDetailResponse; applications: TicketApplication[] } | null> => {
      if (api === null) throw new RegistrationError(0, "unauthenticated");
      try {
        const [concert, applications] = await Promise.all([
          api.concert(groupId, concertId),
          api.ticketApplications(groupId, { concertId }),
        ]);
        return { concert, applications };
      } catch (error) {
        if (isNotFoundError(error)) return null;
        throw error;
      }
    },
  });
  const attendancesQuery = useQuery({
    queryKey: appQueryKeys.concertAttendances(session, groupId, concertId),
    retry: false,
    enabled: api !== null && session !== null && groupId !== "" && concertId !== "" && typeof api?.concertAttendances === "function",
    queryFn: async (): Promise<ConcertAttendanceList | null> => {
      if (api === null) throw new RegistrationError(0, "unauthenticated");
      try {
        return await api.concertAttendances(groupId, concertId);
      } catch (error) {
        if (isNotFoundError(error)) return null;
        throw error;
      }
    },
  });
  const merchSummaryQuery = useQuery({
    queryKey: appQueryKeys.merchSummary(session, groupId, concertId),
    retry: false,
    queryFn: () => {
      if (api === null) throw new RegistrationError(0, "unauthenticated");
      return api.merchSummary(groupId, concertId);
    },
    enabled: api !== null && session !== null && groupId !== "" && concertId !== "",
  });
  const detail = detailQuery.data ?? undefined;
  const concert = detail?.concert ?? null;
  const concertIsPast = concert !== null && isJapanDateBeforeToday(concert.date, now);
  const setlistQuery = useQuery({
    queryKey: appQueryKeys.concertSetlist(session, groupId, concertId),
    retry: false,
    enabled: api !== null && session !== null && groupId !== "" && concertId !== "" && concertIsPast,
    queryFn: async (): Promise<Setlist> => {
      if (api === null) throw new RegistrationError(0, "unauthenticated");
      return api.setlist(groupId, concertId);
    },
  });

  const missing = detailQuery.data === null || attendancesQuery.data === null;
  const applications = detail?.applications ?? [];
  const attendanceList = attendancesQuery.data ?? null;
  const loadError = missing || detailQuery.error === null ? null : concertErrorText(detailQuery.error);
  const attendanceLoadError = missing || attendancesQuery.error === null ? null : registrationMessage(attendancesQuery.error);

  useEffect(() => {
    const changedAt = concert?.changedAt ?? null;
    if (api === null || changedAt === null) return;
    const key = `${groupId}:${concertId}:${changedAt}`;
    if (clearedChangeNotices.current.has(key)) return;
    clearedChangeNotices.current.add(key);
    void api.clearChangeNotice(groupId, concertId, changedAt).catch(() => undefined);
  }, [api, groupId, concertId, concert?.changedAt]);

  async function reloadAttendances() {
    await attendancesQuery.refetch();
  }

  async function createAttendance() {
    if (api === null || account?.account?.kind !== "registered" || attendanceBusy.current) return;
    attendanceBusy.current = true;
    const user = account.account.user;
    const attendanceKey = appQueryKeys.concertAttendances(session, groupId, concertId);
    const previous = queryClient.getQueryData<ConcertAttendanceList>(attendanceKey) ?? null;
    if (createAttempt.current?.concertId !== concertId) createAttempt.current = { concertId, id: newRequestId() };
    const attendanceId = createAttempt.current.id;
    if (previous !== null) queryClient.setQueryData(attendanceKey, withCreatedAttendance(previous, user.userId, user.displayName, attendanceId));
    try {
      await api.createAttendance(groupId, concertId, { id: attendanceId });
      createAttempt.current = null;
      if (session !== null) removeAttendanceCache(queryClient, session, groupId, concertId, false);
      await reloadAttendances();
    } catch (error) {
      if (previous !== null) queryClient.setQueryData(attendanceKey, previous);
      throw error;
    } finally {
      attendanceBusy.current = false;
    }
  }

  async function cancelAttendance(attendanceId: string) {
    if (api === null || account?.account?.kind !== "registered" || attendanceBusy.current) return;
    attendanceBusy.current = true;
    const attendanceKey = appQueryKeys.concertAttendances(session, groupId, concertId);
    const previous = queryClient.getQueryData<ConcertAttendanceList>(attendanceKey) ?? null;
    if (previous !== null) queryClient.setQueryData(attendanceKey, withCanceledAttendance(previous, account.account.user.userId));
    try {
      await api.cancelAttendance(groupId, attendanceId);
      createAttempt.current = null;
      if (session !== null) removeAttendanceCache(queryClient, session, groupId, concertId, false);
      await reloadAttendances();
    } catch (error) {
      if (previous !== null) queryClient.setQueryData(attendanceKey, previous);
      throw error;
    } finally {
      attendanceBusy.current = false;
    }
  }

  const changedLabels = concert?.changed?.map((change) => detailChangeLabels[change]) ?? [];
  const currentUser = account?.account?.kind === "registered" ? account.account.user : null;
  const seat = currentUser === null ? null : selectSeatApplication(applications, currentUser.userId)?.seatOrEntryNumber ?? null;
  const daysRemaining = concert === null ? null : concertDaysRemaining(concert.date, now);
  const ownAttendance = currentUser === null || attendanceList === null
    ? null
    : attendanceList.attendances.find((member) => member.userId === currentUser.userId) ?? null;
  const ownAttendanceId = ownAttendance?.attendanceId ?? null;
  const attendingMembers = attendanceList?.attendances.filter((member) => member.attendanceId !== null) ?? [];
  // 公演の当日は、開演するまでは「行く」にする。開演時刻が無ければ翌日まで「行く」。
  const upcoming = daysRemaining !== null && (daysRemaining > 0 ||
    (daysRemaining === 0 && (concert?.startsAt == null || japanTimeOfDay(now) < concert.startsAt)));
  const attendanceLabel = upcoming ? "行く" : "行った";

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

  const ownRecordLabel = ownAttendance?.record === null ? "記録を書く" : "記録を見る・編集";
  const ownRecordTo = ownAttendanceId === null
    ? null
    : `/groups/${encodeURIComponent(groupId)}/attendances/${encodeURIComponent(ownAttendanceId)}/record`;
  const sortedSetlistItems = [...(setlistQuery.data?.items ?? [])].sort((left, right) => left.position - right.position);
  const setlistError = concertIsPast && setlistQuery.error !== null ? registrationMessage(setlistQuery.error) : null;

  const ticketApplicationsSection = concert === null ? null : (
    <section className="space-y-3" aria-labelledby="concert-applications">
      <div className="flex items-center justify-between gap-3">
        <h2 id="concert-applications" className="text-xl font-bold">チケット申込</h2>
        <Link aria-label="申込を追加" to={`../ticket-applications/new?concertId=${encodeURIComponent(concert.id)}`} className="flex min-h-11 shrink-0 items-center gap-1 px-1 text-[15px] font-bold text-accent-ink focus-visible:outline-2 focus-visible:outline-ring">
          <span aria-hidden="true" className="text-xl leading-none">+</span>申込を追加
        </Link>
      </div>
      {applications.length === 0 ? <p className="rounded-2xl bg-card p-4 text-[13px] text-muted-foreground">申込はまだありません。</p> : (
        <ul className="overflow-hidden rounded-2xl bg-card">
          {applications.map((application) => <TicketApplicationRow key={application.id} application={application} />)}
        </ul>
      )}
    </section>
  );

  const concertEntryLinks = concert === null ? null : (
    <section aria-label="公演の操作" className="grid grid-cols-2 gap-3">
      <MerchEntryLink summary={merchSummaryQuery.data ?? null} />
      <ConcertEntryLink to="setlist" label="セトリ" detail={concert.setlistCount > 0 ? `${concert.setlistCount}曲` : null} icon={<SetlistEntryIcon />} />
    </section>
  );

  const attendanceCount = (
    <div className="flex min-w-0 items-center gap-3">
      {attendingMembers.length > 0 && <div className="flex shrink-0 -space-x-2">
        {attendingMembers.slice(0, 5).map((member) => {
          const color = memberColor(member.userId);
          return <span key={member.userId} aria-hidden="true" className="grid size-8 place-items-center rounded-full border-2 border-background text-[13px] font-bold" style={{ backgroundColor: color, color: ticketTextColor(color, false) }}>{firstCharacter(member.displayName)}</span>;
        })}
      </div>}
      <div className="min-w-0">
        {attendingMembers.length === 0
          ? <p className="font-bold">{upcoming ? "行く予定の人はまだいません" : "行った人はまだいません"}</p>
          : <>
            <p className="font-bold">{attendingMembers.length}人が{attendanceLabel}</p>
            <p className="text-[12px] text-muted-foreground wrap-anywhere">{attendingMembers.map((member) => member.displayName).join("、")}</p>
          </>}
      </div>
    </div>
  );

  const attendanceToggleButton = (
    <Button aria-pressed={ownAttendanceId !== null} aria-busy={attendanceAction.pending} disabled={attendanceAction.pending} className="size-14 shrink-0 flex-col gap-0.5 rounded-full px-0 text-[13px]" onClick={pressAttendanceButton}>
      {attendanceAction.pending
        ? <ActionProgress><span className="sr-only">送信中</span></ActionProgress>
        : ownAttendanceId !== null
          ? <><svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg><span className="text-[11px] leading-none">{attendanceLabel}</span></>
          : attendanceLabel}
    </Button>
  );

  const memberRecords = currentUser !== null && daysRemaining !== null && daysRemaining < 0 && attendingMembers.length > 0 ? (
    <section aria-labelledby="concert-attendance-records" className="space-y-3 pt-3">
      <h2 id="concert-attendance-records" className="text-xl font-bold">みんなの参戦記録</h2>
      <ul className="grid gap-px overflow-hidden rounded-md">
        {attendingMembers.map((member) => {
          const color = memberColor(member.userId);
          return <li key={member.userId} className="bg-card px-4 py-3">
            <div className="flex items-center gap-2">
              <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold" style={{ backgroundColor: color, color: ticketTextColor(color, false) }}>{firstCharacter(member.displayName)}</span>
              <p className="min-w-0 font-bold wrap-anywhere">{member.displayName}</p>
            </div>
            {member.record === null && <p className={`${detailClass} mt-2`}>記録はまだありません。</p>}
            {member.record !== null && <div className="mt-2 space-y-2 text-[13px]">
              {member.record.seat !== null && member.record.seat !== "" && <p><span className={detailClass}>座席</span><span className="ml-2 wrap-anywhere">{member.record.seat}</span></p>}
              {companionSummary(member.record) !== "" && <p><span className={detailClass}>同行者</span><span className="ml-2 wrap-anywhere">{companionSummary(member.record)}</span></p>}
              {member.record.comment !== null && member.record.comment !== "" && <p className="wrap-anywhere whitespace-pre-wrap">{member.record.comment}</p>}
            </div>}
          </li>;
        })}
      </ul>
    </section>
  ) : null;

  const attendanceSection = attendanceList !== null && currentUser !== null && daysRemaining !== null ? (
    <section aria-label="参戦" className="space-y-3">
      {attendanceList.invitedBy.length > 0 && <section aria-label="同行者に入れられた知らせ" className="rounded-md bg-accent-soft p-4 text-accent-ink">
        <p className="text-[13px] font-bold wrap-anywhere">{attendanceList.invitedBy.map((member) => member.displayName).join("、")}さんが同行者に入れました</p>
        <Button variant="outline" className="mt-3 w-full" aria-busy={attendanceAction.pending} disabled={attendanceAction.pending} onClick={startCreateAttendance}>
          {attendanceAction.pending ? <ActionProgress>参戦を作っています</ActionProgress> : `${attendanceLabel}にする`}
        </Button>
      </section>}
      {concertIsPast && ownAttendanceId !== null && ownRecordTo !== null ? (
        <section aria-labelledby="concert-own-record" className="space-y-4 rounded-2xl bg-card p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 id="concert-own-record" className="text-xl font-bold">参戦記録</h2>
              <p className={`${detailClass} mt-1`}>ひとことを残せます。</p>
            </div>
            {!attendanceAction.pending && <Button asChild variant="outline" size="sm" className="shrink-0">
              <Link to={ownRecordTo}>{ownRecordLabel}</Link>
            </Button>}
          </div>
          <div className="flex items-center justify-between gap-4 border-t border-border pt-3">
            {attendanceCount}
            {attendanceToggleButton}
          </div>
        </section>
      ) : (
        <div className="flex items-center justify-between gap-4 rounded-2xl bg-card p-4">
          {attendanceCount}
          {attendanceToggleButton}
        </div>
      )}
      {!concertIsPast && daysRemaining <= 0 && ownAttendanceId !== null && ownRecordTo !== null && !attendanceAction.pending && <Button asChild variant="outline" className="w-full">
        <Link to={ownRecordTo}>{ownRecordLabel}</Link>
      </Button>}
      <Notice message={attendanceAction.message} />
    </section>
  ) : null;

  const attendanceBlock = <>
    <LoadError message={attendanceLoadError} onRetry={() => void attendancesQuery.refetch()} />
    {attendanceSection}
  </>;

  const setlistSection = concertIsPast ? (
    <SetlistSummaryCard
      items={setlistError === null ? sortedSetlistItems : []}
      loading={setlistQuery.data === undefined && setlistQuery.error === null}
      errorMessage={setlistError}
    />
  ) : null;

  if (missing) return <MissingConcert groupId={groupId} />;
  return (
    <RegistrationScreen title="公演" group header={<ConcertDetailHeader showEdit={concert !== null} />}>
      <LoadError message={loadError} onRetry={() => void detailQuery.refetch()} />
      {concert === null && loadError === null && <p className={detailClass}>読み込んでいます。</p>}
      {concert !== null && <>
        {concert.changed !== null && concert.changed.length > 0 && <section aria-label="変更あり" className="rounded-md bg-accent-soft px-4 py-3 text-accent-ink">
          <h2 className="text-[15px] font-bold">変更あり</h2>
          <p className="mt-1 text-[13px]">{changedLabels.join("・")}が変わりました</p>
        </section>}
        <ConcertOverview concert={concert} daysRemaining={daysRemaining} seat={seat} />
        {!concertIsPast && <>
          {ticketApplicationsSection}
          {concertEntryLinks}
          {attendanceBlock}
        </>}
        {concertIsPast && <>
          {attendanceBlock}
          {setlistSection}
          {ticketApplicationsSection}
          <MerchEntryLink summary={merchSummaryQuery.data ?? null} />
          {memberRecords}
        </>}
        <CancelAttendanceDialog open={cancelConfirmOpen} pending={attendanceAction.pending} onClose={() => setCancelConfirmOpen(false)} onConfirm={() => {
          setCancelConfirmOpen(false);
          if (ownAttendanceId !== null) void attendanceAction.run(() => cancelAttendance(ownAttendanceId));
        }} />
      </>}
    </RegistrationScreen>
  );
}

const concertEntryLinkClass = "flex min-h-16 items-center gap-2 rounded-2xl bg-card px-3 py-2 focus-visible:outline-2 focus-visible:outline-ring";

function ConcertEntryLink({ to, label, detail, icon }: { to: string; label: string; detail: string | null; icon: ReactNode }) {
  return (
    <Link to={to} className={concertEntryLinkClass}>
      {icon}
      <span className="min-w-0 flex-1">
        <span className="block font-bold whitespace-nowrap">{label}</span>
        {detail !== null && <span className="mt-0.5 block text-[12px] leading-4 text-muted-foreground">{detail}</span>}
      </span>
      <ChevronRightIcon />
    </Link>
  );
}

function MerchEntryLink({ summary }: { summary: MerchSummary | null }) {
  const details = summary === null
    ? []
    : [
      summary.itemCount > 0 ? `品目${summary.itemCount}件` : null,
      summary.myPurchaseCount > 0 ? `買う物${summary.myPurchaseCount}件` : null,
    ].filter((detail): detail is string => detail !== null);
  const label = details.length === 0 ? "グッズ" : `グッズ、${details.join("、")}`;
  return (
    <Link to="merch" aria-label={label} className={concertEntryLinkClass}>
      <MerchEntryIcon />
      <span className="min-w-0 flex-1">
        <span className="block font-bold whitespace-nowrap">グッズ</span>
        {summary !== null && summary.itemCount > 0 && <span className="mt-0.5 block text-[12px] leading-4 text-muted-foreground">{summary.itemCount}件</span>}
        {summary !== null && summary.myPurchaseCount > 0 && <span className="mt-0.5 block text-[12px] leading-4 text-muted-foreground">買う物{summary.myPurchaseCount}件</span>}
      </span>
      <ChevronRightIcon />
    </Link>
  );
}

function SetlistSummaryCard({ items, loading, errorMessage }: { items: Setlist["items"]; loading: boolean; errorMessage: string | null }) {
  return (
    <section aria-labelledby="concert-setlist-summary" className="rounded-2xl bg-card p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 id="concert-setlist-summary" className="text-xl font-bold">セトリ</h2>
        <Link to="setlist" aria-label="セトリを直す" className="flex min-h-11 shrink-0 items-center px-1 text-[15px] font-bold text-foreground focus-visible:outline-2 focus-visible:outline-ring">直す</Link>
      </div>
      {items.length > 0 && <ol className="mt-3 space-y-2">
        {items.map((item) => <li key={item.id} className="flex items-baseline gap-3">
          <span className="w-8 shrink-0 font-latin text-[15px] text-muted-foreground tabular-nums">{String(item.position).padStart(2, "0")}</span>
          <span className="min-w-0 text-[15px] wrap-anywhere">{item.title}</span>
        </li>)}
      </ol>}
      {items.length === 0 && <p className={`${detailClass} mt-3`}>{errorMessage ?? (loading ? "読み込んでいます。" : "曲はまだありません。")}</p>}
    </section>
  );
}

function SetlistEntryIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5 shrink-0 text-accent-ink" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M9 18V5l10-2v13" /><circle cx="6.5" cy="18" r="2.5" /><circle cx="16.5" cy="16" r="2.5" /></svg>;
}

function MerchEntryIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5 shrink-0 text-accent-ink" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M6 8h12l1 12H5L6 8Z" /><path d="M9 10V7a3 3 0 0 1 6 0v3" /></svg>;
}

function ConcertDetailHeader({ showEdit }: { showEdit: boolean }) {
  const { groupId = "" } = useParams();
  return (
    <div className="flex items-center gap-3">
      <HistoryBackButton fallback={`/groups/${encodeURIComponent(groupId)}/concerts`} replaceFallback />
      <p className="min-w-0 flex-1 text-xl font-bold">公演</p>
      {showEdit && <Link to="edit" aria-label="編集" className="flex min-h-11 shrink-0 items-center justify-end gap-1.5 px-1 text-[15px] font-bold text-foreground focus-visible:outline-2 focus-visible:outline-ring">
        <PencilIcon className="size-4" />編集
      </Link>}
    </div>
  );
}

const japaneseWeekdays = ["日", "月", "火", "水", "木", "金", "土"] as const;

function japaneseConcertDate(date: string) {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const weekday = japaneseWeekdays[new Date(Date.UTC(year, month - 1, day)).getUTCDay()] ?? "";
  return `${month}月${day}日（${weekday}）`;
}

function japanTimeOfDay(now: number) {
  return new Date(now + 9 * 60 * 60 * 1000).toISOString().slice(11, 16);
}

function ConcertOverview({ concert, daysRemaining, seat }: { concert: ConcertDetailResponse; daysRemaining: number | null; seat: string | null }) {
  const tour = concert.tour;
  const merchSalesInfo = tour === null ? null : filled(tour.merchSalesInfo);
  const tourOfficialUrl = tour === null ? null : filled(tour.officialUrl);
  const hasTourInformation = tour !== null && (merchSalesInfo !== null || tourOfficialUrl !== null);
  const eyebrow = daysRemaining === 0 ? "TODAY" : daysRemaining !== null && daysRemaining > 0 ? "NEXT LIVE" : null;
  const remainingText = daysRemaining === 0 ? "本日" : daysRemaining !== null && daysRemaining > 0 ? `あと${daysRemaining}日` : null;
  const hasTime = concert.doorsOpenAt !== null || concert.startsAt !== null;
  return (
    <section aria-label="公演の概要" className="overflow-hidden rounded-2xl bg-card">
      <ConcertArt shape="banner" artistColor={concertColor(concert)} overlay fade={pastConcertFade(concert.date)} className="h-auto rounded-b-none">
        <div className="flex min-h-[140px] flex-col justify-between gap-5 p-4">
          <div className="flex min-h-6 items-center justify-between gap-3">
            <p className="flex items-center gap-2 font-latin text-[13px] font-extrabold tracking-[0.14em] text-white/90">
              {eyebrow !== null && <><SmallWaveformIcon />{eyebrow}</>}
            </p>
            {remainingText !== null && <StatusBadge tone="accent" className="shrink-0 bg-black/60 text-white">{remainingText}</StatusBadge>}
          </div>
          <h1 className="text-[26px] leading-tight font-extrabold tracking-tight text-balance text-white wrap-anywhere [word-break:auto-phrase]">{concert.title}</h1>
        </div>
      </ConcertArt>
      <div className="space-y-4 p-4">
        <div className="space-y-2">
          <time dateTime={concert.date} className="block text-[15px] font-bold">{japaneseConcertDate(concert.date)}</time>
          <div className="flex min-w-0 items-start gap-2">
            <LocationIcon className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
            <div className="min-w-0">
              <p className="font-bold wrap-anywhere text-pretty [word-break:auto-phrase]">{concert.venue.name}</p>
              {concert.venue.nearestStation !== null && <p className={`${detailClass} mt-0.5`}>{concert.venue.nearestStation}</p>}
            </div>
          </div>
        </div>
        {hasTime && <dl className="grid auto-cols-fr grid-flow-col divide-x divide-border border-t border-border py-2">
          {concert.doorsOpenAt !== null && <OverviewFact label="開場" value={concert.doorsOpenAt} />}
          {concert.startsAt !== null && <OverviewFact label="開演" value={concert.startsAt} />}
        </dl>}
        {seat !== null && <dl className="border-t border-border pt-3">
          <dt className="text-[13px] font-bold text-muted-foreground">座席・整理番号</dt>
          <dd className="mt-0.5 text-lg font-bold wrap-anywhere">{seat}</dd>
        </dl>}
        {concert.artists.length > 0 && <ul aria-label="アーティスト" className="flex flex-wrap gap-2 border-t border-border pt-3">
          {concert.artists.map((artist) => <li key={artist.id} className="flex items-center gap-2 rounded-full bg-secondary px-3 py-2 text-[13px] font-bold">
            <span aria-hidden="true" className="size-3 rounded-full" style={{ backgroundColor: artist.color }} />
            {artist.name}
          </li>)}
        </ul>}
        {hasTourInformation && tour !== null && <div className="rounded-xl bg-secondary p-4">
          <p className={detailClass}>ツアー</p>
          <p className="mt-1 font-bold wrap-anywhere">{tour.name}</p>
          {merchSalesInfo !== null && <p className="mt-2 text-[13px]">グッズ販売: {merchSalesInfo}</p>}
          {tourOfficialUrl !== null && <a href={tourOfficialUrl} className="mt-1 inline-flex min-h-11 items-center gap-1 font-bold text-accent-ink focus-visible:outline-2 focus-visible:outline-ring">ツアーの公式サイト<ExternalLinkIcon /></a>}
        </div>}
        {concert.officialUrl !== null && <a href={concert.officialUrl} className="inline-flex min-h-11 items-center gap-1 font-bold text-accent-ink focus-visible:outline-2 focus-visible:outline-ring">公式サイト<ExternalLinkIcon /></a>}
      </div>
    </section>
  );
}

function OverviewFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 items-baseline justify-center gap-2 px-2">
      <dt className="shrink-0 text-[13px] font-bold text-muted-foreground">{label}</dt>
      <dd className="min-w-0 font-latin text-xl font-bold wrap-anywhere tabular-nums">{value}</dd>
    </div>
  );
}

function ticketApplicationBadgeTone(status: TicketApplication["displayStatus"]): StatusBadgeTone {
  if (status === "applied") return "info";
  if (status === "lost") return "neutral";
  if (status === "expired") return "danger";
  return "success";
}

function TicketApplicationRow({ application }: { application: TicketApplication }) {
  const color = memberColor(application.applicantUserId);
  return (
    <li className="border-b border-border last:border-b-0">
      <Link to={`../ticket-applications/${application.id}`} className="flex min-h-[72px] items-center gap-3 px-4 py-3 focus-visible:outline-2 focus-visible:outline-ring">
        <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full text-[13px] font-bold" style={{ backgroundColor: color, color: ticketTextColor(color, false) }}>{firstCharacter(application.applicantDisplayName)}</span>
        <span className="min-w-0 flex-1">
          <span className="block font-bold wrap-anywhere text-pretty [line-break:strict] [word-break:auto-phrase]">{application.saleName ?? "受付名なし"}</span>
          <span className={`${detailClass} mt-1 block`}>{application.applicantDisplayName}・{application.quantity}枚</span>
          {(application.myDistributionCount ?? 0) > 0 && <span className="mt-1.5 inline-flex w-fit items-center rounded-full bg-primary px-2.5 py-1 text-[11.5px] leading-none font-bold text-primary-foreground">あなたに{application.myDistributionCount}枚</span>}
        </span>
        <StatusBadge tone={ticketApplicationBadgeTone(application.displayStatus)} className="shrink-0">{ticketStatusLabels[application.displayStatus]}</StatusBadge>
        <ChevronRightIcon />
      </Link>
    </li>
  );
}

function ChevronRightIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5 shrink-0 text-muted-foreground" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m9 6 6 6-6 6" /></svg>;
}

function ExternalLinkIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 5h5v5" /><path d="M19 5 10 14" /><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" /></svg>;
}

function PencilIcon({ className = "size-5" }: { className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 20h4l11-11a2.4 2.4 0 0 0-4-4L4 16v4" /><path d="m13 7 4 4" /></svg>;
}

function SmallWaveformIcon() {
  return <svg aria-hidden="true" width="18" height="15" viewBox="0 0 19 17" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round"><path d="M1.5 7v3m4-6v9m4-12v15m4-11v7m4-5v3" /></svg>;
}

function LocationIcon({ className }: { className: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 21s-7-5.5-7-11a7 7 0 1 1 14 0c0 5.5-7 11-7 11" /><circle cx="12" cy="10" r="2.5" /></svg>;
}

function CancelAttendanceDialog({ open, pending, onClose, onConfirm }: {
  open: boolean;
  pending: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const stayButtonRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useModalDialog(open, stayButtonRef);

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
          <Button className="bg-destructive text-background hover:brightness-105" disabled={pending} onClick={onConfirm}>{pending ? <ActionProgress>削除しています</ActionProgress> : "参戦をやめる"}</Button>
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
      <Notice message="公演が見つかりません。すでに削除されている可能性があります。公演一覧へ戻ります。" />
      <Button asChild className="w-full"><Link to={`/groups/${groupId}/concerts`}>公演一覧へ戻る</Link></Button>
    </RegistrationScreen>
  );
}
