import { Button } from "../components/ui/button";
import { StatusBadge } from "../components/ui/status-badge";
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { ConcertArt } from "../components/ui/concert-art";
import { useCatalogApi } from "./concert-screen-utils";
import { defaultConcertColor } from "./concert-utils";
import { HistoryBackButton, myGroupNavigationProps, useMyGroupDestination } from "./my-navigation";
import type { MyGroupDestination, MyGroupNavigationState } from "./my-navigation";
import { RegistrationError } from "./registration";
import type {
  AttendanceYear,
  MyAttendance,
  MyAttendanceListItem,
} from "./registration";
import {
  ActionProgress,
  detailClass,
  LoadError, Notice,
  RegistrationScreen,
  registrationMessage,
} from "./registration-screen";

type AttendanceData = {
  upcoming: MyAttendanceListItem[];
  past: MyAttendanceListItem[];
  years: AttendanceYear[];
};

type AttendanceTab = "upcoming" | "past";
type SnapshotAttendance = Extract<MyAttendance, { snapshot: true }>;

const validYear = /^\d{4}$/u;
const japaneseWeekdays = ["日", "月", "火", "水", "木", "金", "土"] as const;
const rowClass =
  "flex min-h-[88px] min-w-0 items-center gap-3 px-4 py-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring";
const yearButtonClass =
  "min-h-11 shrink-0 rounded-full px-2 font-latin text-[15px] font-bold text-muted-foreground aria-pressed:bg-secondary aria-pressed:px-4 aria-pressed:text-foreground focus-visible:outline-2 focus-visible:outline-ring";

function AttendanceListHeader({ destination }: { destination: MyGroupDestination }) {
  const fallback = destination.groupId === null || destination.groupId === undefined
    ? "/"
    : `/groups/${destination.groupId}`;
  return (
    <div className="flex items-center gap-4">
      <HistoryBackButton fallback={fallback} />
      <h1 tabIndex={-1} className="min-w-0 text-lg font-bold text-balance wrap-anywhere [line-break:strict] focus-visible:outline-none">自分の参戦</h1>
    </div>
  );
}

function attendanceErrorText(error: unknown) {
  if (error instanceof RegistrationError && error.code === "not_found") {
    return "参戦が見つかりません。すでに削除されている可能性があります。";
  }
  return registrationMessage(error);
}

function formatAttendanceDate(date: string) {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const weekday =
    japaneseWeekdays[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  return `${year}年${month}月${day}日（${weekday}）`;
}

function formatListDate(date: string) {
  return `${date.slice(5, 7)}.${date.slice(8, 10)}`;
}

function decadeOf(year: number) {
  return Math.floor(year / 10) * 10;
}

function yearFilterGroups(
  years: AttendanceYear[],
  selectedYear: number | null,
) {
  const values = new Set(
    years.filter((entry) => entry.pastCount > 0).map((entry) => entry.year),
  );
  if (selectedYear !== null) values.add(selectedYear);
  const sorted = Array.from(values).sort((a, b) => b - a);
  const decades = Array.from(new Set(sorted.map(decadeOf))).sort(
    (a, b) => b - a,
  );
  return decades.map((decade) => ({
    decade,
    years: sorted.filter((year) => decadeOf(year) === decade),
  }));
}

function attendanceGroups(attendances: MyAttendanceListItem[]) {
  const byYear = new Map<number, MyAttendanceListItem[]>();
  for (const attendance of attendances) {
    const year = Number(attendance.date.slice(0, 4));
    byYear.set(year, [...(byYear.get(year) ?? []), attendance]);
  }
  const years = Array.from(byYear.keys()).sort((a, b) => b - a);
  const decades = Array.from(new Set(years.map(decadeOf))).sort(
    (a, b) => b - a,
  );
  return decades.map((decade) => ({
    decade,
    years: years
      .filter((year) => decadeOf(year) === decade)
      .map((year) => ({
        year,
        attendances: byYear.get(year) ?? [],
      })),
  }));
}

export function AttendanceList() {
  const [params, setParams] = useSearchParams();
  const api = useCatalogApi();
  const groupDestination = useMyGroupDestination();
  const tabParam = params.get("tab");
  const yearParam = params.get("year");
  const invalidTab =
    tabParam !== null && tabParam !== "upcoming" && tabParam !== "past";
  const invalidYear = yearParam !== null && !validYear.test(yearParam);
  const tab: AttendanceTab = tabParam === "past" ? "past" : "upcoming";
  const year =
    tab === "past" && yearParam !== null && validYear.test(yearParam)
      ? Number(yearParam)
      : null;
  const attendanceId = params.get("attendance");
  const [data, setData] = useState<AttendanceData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadCount, setReloadCount] = useState(0);

  useEffect(() => {
    if (api === null) return;
    let active = true;
    setData(null);
    setLoadError(null);
    const pastFilter: { when: "past"; year?: number } =
      year === null ? { when: "past" } : { when: "past", year };
    void Promise.all([
      api.myAttendances({ when: "upcoming" }),
      api.myAttendances(pastFilter),
      api.attendanceYears(),
    ])
      .then(([upcoming, past, years]) => {
        if (active) {
          setData({ upcoming, past, years });
          setLoadError(null);
        }
      })
      .catch((error: unknown) => {
        if (active) setLoadError(attendanceErrorText(error));
      });
    return () => {
      active = false;
    };
  }, [api, year, reloadCount]);

  function selectTab(next: AttendanceTab) {
    const target = new URLSearchParams(params);
    target.set("tab", next);
    target.delete("attendance");
    setParams(target, { replace: true, state: groupDestination.navigationState });
  }

  function selectYear(next: number | null) {
    const target = new URLSearchParams(params);
    target.set("tab", "past");
    target.delete("attendance");
    if (next === null) target.delete("year");
    else target.set("year", String(next).padStart(4, "0"));
    setParams(target, { replace: true, state: groupDestination.navigationState });
  }

  function finishSnapshotDelete() {
    const target = new URLSearchParams(params);
    target.delete("attendance");
    setParams(target, { replace: true, state: groupDestination.navigationState });
    setReloadCount((current) => current + 1);
  }

  if (attendanceId !== null)
    return <SnapshotAttendanceDetail attendanceId={attendanceId} destination={groupDestination} onDeleted={finishSnapshotDelete} />;

  const queryMessages = [
    invalidTab
      ? "タブの指定が正しくありません。「これから」を表示しています。"
      : null,
    invalidYear
      ? "年の指定が正しくありません。年の絞り込みを外して表示しています。"
      : null,
  ].filter((message): message is string => message !== null);

  return (
    <RegistrationScreen
      title="自分の参戦"
      header={<AttendanceListHeader destination={groupDestination} />}
      {...myGroupNavigationProps(groupDestination)}
    >
      {queryMessages.map((message) => (
        <Notice key={message} message={message} />
      ))}
      <LoadError message={loadError} />
      <div className="grid gap-3">
        <div
          role="group"
          aria-label="参戦の時期"
          className="grid grid-cols-2 gap-1 rounded-xl bg-card p-1"
        >
          <button
            type="button"
            aria-pressed={tab === "upcoming"}
            onClick={() => selectTab("upcoming")}
            className="min-h-12 rounded-[10px] px-4 text-[15px] font-bold text-muted-foreground aria-pressed:bg-secondary aria-pressed:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            これから
          </button>
          <button
            type="button"
            aria-pressed={tab === "past"}
            onClick={() => selectTab("past")}
            className="min-h-12 rounded-[10px] px-4 text-[15px] font-bold text-muted-foreground aria-pressed:bg-secondary aria-pressed:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            行った
          </button>
        </div>
        <Link
          to="/me/artist-summary"
          state={groupDestination.navigationState}
          className="flex min-h-14 items-center gap-3 rounded-2xl bg-card px-4 font-bold focus-visible:outline-2 focus-visible:outline-ring"
        >
          <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-secondary text-muted-foreground">
            <MusicNoteIcon />
          </span>
          <span className="min-w-0 flex-1">アーティストごとに見る</span>
          <ChevronIcon />
        </Link>
      </div>
      {data === null && loadError === null ? (
        <p className={detailClass}>読み込んでいます。</p>
      ) : null}
      {data !== null && tab === "upcoming" && (
        <UpcomingAttendances attendances={data.upcoming} params={params} navigationState={groupDestination.navigationState} />
      )}
      {data !== null && tab === "past" && (
        <PastAttendances
          attendances={data.past}
          years={data.years}
          selectedYear={year}
          onSelectYear={selectYear}
          params={params}
          navigationState={groupDestination.navigationState}
        />
      )}
    </RegistrationScreen>
  );
}

function UpcomingAttendances({
  attendances,
  params,
  navigationState,
}: {
  attendances: MyAttendanceListItem[];
  params: URLSearchParams;
  navigationState: MyGroupNavigationState | null;
}) {
  if (attendances.length === 0)
    return <p className={detailClass}>これからの参戦はありません。</p>;
  return (
    <ul className="overflow-hidden rounded-2xl bg-card">
      {attendances.map((attendance) => (
        <AttendanceRow
          key={attendance.attendanceId}
          attendance={attendance}
          params={params}
          navigationState={navigationState}
          showYear
        />
      ))}
    </ul>
  );
}

function PastAttendances({
  attendances,
  years,
  selectedYear,
  onSelectYear,
  params,
  navigationState,
}: {
  attendances: MyAttendanceListItem[];
  years: AttendanceYear[];
  selectedYear: number | null;
  onSelectYear: (year: number | null) => void;
  params: URLSearchParams;
  navigationState: MyGroupNavigationState | null;
}) {
  const filterGroups = yearFilterGroups(years, selectedYear);
  const [browsedDecade, setBrowsedDecade] = useState<number | null>(null);
  const selectedDecade = selectedYear === null ? null : decadeOf(selectedYear);
  const visibleGroup =
    filterGroups.find((group) => group.decade === browsedDecade)
    ?? filterGroups.find((group) => group.decade === selectedDecade)
    ?? filterGroups[0];
  const visibleDecade = visibleGroup?.decade;
  const filterYears = visibleGroup?.years ?? [];
  const groups = attendanceGroups(attendances);

  function chooseYear(next: number | null) {
    setBrowsedDecade(null);
    onSelectYear(next);
  }

  return (
    <>
      {filterGroups.length > 0 && (
        <nav aria-label="行った公演の年" className="space-y-3">
          {filterGroups.length > 1 && <div className="flex rounded-xl bg-card p-1">
            {filterGroups.map((group) => (
              <button
                key={group.decade}
                type="button"
                aria-pressed={group.decade === visibleDecade}
                aria-controls="attendance-year-filter"
                onClick={() => setBrowsedDecade(group.decade)}
                className={`grid min-h-12 flex-1 place-items-center rounded-[10px] text-[15px] font-bold focus-visible:outline-2 focus-visible:outline-ring ${group.decade === visibleDecade ? "bg-secondary text-foreground" : "text-muted-foreground"}`}
              >
                {group.decade}年代
              </button>
            ))}
          </div>}
          <div id="attendance-year-filter" className="flex gap-12 overflow-x-auto px-1 pb-1">
            <button
              type="button"
              aria-pressed={selectedYear === null}
              onClick={() => chooseYear(null)}
              className={yearButtonClass}
            >
              すべて
            </button>
            {filterYears.map((year) => (
              <button
                key={year}
                type="button"
                aria-pressed={selectedYear === year}
                onClick={() => chooseYear(year)}
                className={yearButtonClass}
              >
                {year}
              </button>
            ))}
          </div>
        </nav>
      )}
      {attendances.length === 0 ? (
        <p className={detailClass}>
          {selectedYear === null
            ? "行った公演はありません。"
            : `${selectedYear}年に行った公演はありません。`}
        </p>
      ) : (
        <div className="space-y-5">
          {groups.map((decade) => (
            <section
              key={decade.decade}
              aria-labelledby={`attendance-decade-${decade.decade}`}
              className="space-y-3"
            >
              <h2
                id={`attendance-decade-${decade.decade}`}
                className="sr-only"
              >
                {decade.decade}年代
              </h2>
              {decade.years.map((year) => (
                <section
                  key={year.year}
                  aria-labelledby={`attendance-year-${year.year}`}
                  className="space-y-3"
                >
                  <h3
                    id={`attendance-year-${year.year}`}
                    className="text-lg font-bold"
                  >
                    {year.year}年
                  </h3>
                  <ul className="overflow-hidden rounded-2xl bg-card">
                    {year.attendances.map((attendance) => (
                      <AttendanceRow
                        key={attendance.attendanceId}
                        attendance={attendance}
                        params={params}
                        navigationState={navigationState}
                      />
                    ))}
                  </ul>
                </section>
              ))}
            </section>
          ))}
        </div>
      )}
    </>
  );
}

function AttendanceRow({
  attendance,
  params,
  navigationState,
  showYear = false,
}: {
  attendance: MyAttendanceListItem;
  params: URLSearchParams;
  navigationState: MyGroupNavigationState | null;
  showYear?: boolean;
}) {
  const body = (chevron: boolean) => (
    <>
      <ConcertArt
        shape="thumbnail"
        artistColor={attendance.artistColor ?? defaultConcertColor}
        className="size-14 shrink-0 rounded-xl"
      />
      <span className="w-12 shrink-0 font-latin text-lg font-extrabold tabular-nums">
        {showYear && (
          <span className="block text-[10px] leading-3 text-muted-foreground">
            {attendance.date.slice(0, 4)}
          </span>
        )}
        <time dateTime={attendance.date}>
          {formatListDate(attendance.date)}
        </time>
      </span>
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 font-bold wrap-anywhere">
          {attendance.title}
        </span>
        <span className={`${detailClass} mt-1 block wrap-anywhere`}>{attendance.venueName}</span>
        {attendance.groupName !== null && <span className={`${detailClass} block wrap-anywhere`}>{attendance.groupName}</span>}
        <span className="mt-1 flex flex-wrap gap-1.5">
          {attendance.snapshot && <StatusBadge tone="neutral">以前のグループ</StatusBadge>}
          <StatusBadge tone="neutral">{attendance.hasRecord ? "記録あり" : "記録なし"}</StatusBadge>
        </span>
      </span>
      {chevron && <ChevronIcon />}
    </>
  );
  const itemClass = "border-b border-border last:border-b-0";
  if (attendance.snapshot) {
    const target = new URLSearchParams(params);
    target.set("attendance", attendance.attendanceId);
    return (
      <li className={itemClass}>
        <Link to={`?${target}`} state={navigationState} className={rowClass}>
          {body(true)}
        </Link>
      </li>
    );
  }
  if (attendance.groupId !== null && attendance.concertId !== null) {
    return (
      <li className={itemClass}>
        <Link
          to={`/groups/${encodeURIComponent(attendance.groupId)}/concerts/${encodeURIComponent(attendance.concertId)}`}
          className={rowClass}
        >
          {body(true)}
        </Link>
      </li>
    );
  }
  return (
    <li className={itemClass}>
      <div className={rowClass}>{body(false)}</div>
    </li>
  );
}

function ChevronIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-5 shrink-0 text-muted-foreground"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m9 6 6 6-6 6" />
    </svg>
  );
}

function MusicNoteIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z" />
      <path d="M9 18V5l11-2v12" />
      <path d="M20 15a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z" />
    </svg>
  );
}

function SnapshotAttendanceDetail({ attendanceId, destination, onDeleted }: { attendanceId: string; destination: MyGroupDestination; onDeleted: () => void }) {
  const api = useCatalogApi();
  const [params] = useSearchParams();
  const [detail, setDetail] = useState<MyAttendance | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (api === null) return;
    let active = true;
    setDetail(null);
    setLoadError(null);
    void api
      .myAttendance(attendanceId)
      .then((result) => {
        if (active) {
          setDetail(result);
          setLoadError(null);
        }
      })
      .catch((error: unknown) => {
        if (active) setLoadError(attendanceErrorText(error));
      });
    return () => {
      active = false;
    };
  }, [api, attendanceId]);

  const backParams = new URLSearchParams(params);
  backParams.delete("attendance");
  const backSearch = backParams.toString();
  return (
    <RegistrationScreen title={detail?.title ?? "以前のグループの参戦"} {...myGroupNavigationProps(destination)}>
      <Link
        to={backSearch === "" ? "." : `?${backSearch}`}
        state={destination.navigationState}
        className="flex min-h-11 items-center font-bold text-accent-ink focus-visible:outline-2 focus-visible:outline-ring"
      >
        参戦の一覧へ戻る
      </Link>
      <LoadError message={loadError} />
      {detail === null && loadError === null ? (
        <p className={detailClass}>読み込んでいます。</p>
      ) : null}
      {detail !== null && !detail.snapshot && (
        <NormalAttendanceNotice detail={detail} />
      )}
      {detail !== null && detail.snapshot && (
        <SnapshotAttendanceContent detail={detail} onDeleted={onDeleted} />
      )}
    </RegistrationScreen>
  );
}

function NormalAttendanceNotice({ detail }: { detail: MyAttendance }) {
  return (
    <div className="rounded-md bg-card p-4">
      <p>この参戦は公演の画面で開けます。</p>
      {detail.groupId !== null && detail.concertId !== null && (
        <Link
          to={`/groups/${encodeURIComponent(detail.groupId)}/concerts/${encodeURIComponent(detail.concertId)}`}
          className="mt-3 inline-flex min-h-11 items-center font-bold text-accent-ink focus-visible:outline-2 focus-visible:outline-ring"
        >
          公演の画面へ
        </Link>
      )}
    </div>
  );
}

function snapshotDeleteDescription(detail: SnapshotAttendance) {
  const month = Number(detail.date.slice(5, 7));
  const day = Number(detail.date.slice(8, 10));
  return `${month}/${day} ${detail.venueName}の公演、セトリ、あなたの記録が「自分」から消えます。元には戻せません。`;
}

function SnapshotAttendanceContent({ detail, onDeleted }: { detail: SnapshotAttendance; onDeleted: () => void }) {
  const api = useCatalogApi();
  const record = detail.record;
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  function openDeleteConfirm() {
    setDeleteError(null);
    setConfirmOpen(true);
  }

  async function confirmDelete() {
    if (api === null || deletePending) return;
    setDeletePending(true);
    setDeleteError(null);
    try {
      await api.deleteSnapshotAttendance(detail.attendanceId);
      onDeleted();
    } catch (error) {
      if (error instanceof RegistrationError && error.status === 404) {
        onDeleted();
      } else {
        setDeleteError("通信を確かめて、時間をおいてもう一度お試しください。");
      }
    } finally {
      setDeletePending(false);
    }
  }

  return (
    <>
      <section
        aria-label="以前のグループの公演"
        className="space-y-3 rounded-md bg-card p-4"
      >
        <span className="inline-flex rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-bold text-accent-ink">
          以前のグループ
        </span>
        <dl className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-y-3 text-[15px]">
          <dt className={detailClass}>日付</dt>
          <dd>
            <time dateTime={detail.date}>
              {formatAttendanceDate(detail.date)}
            </time>
          </dd>
          <dt className={detailClass}>会場</dt>
          <dd className="wrap-anywhere">{detail.venueName}</dd>
          {detail.artistNames.length > 0 && (
            <>
              <dt className={detailClass}>アーティスト</dt>
              <dd className="wrap-anywhere">{detail.artistNames.join("・")}</dd>
            </>
          )}
        </dl>
      </section>
      <section aria-labelledby="snapshot-setlist" className="space-y-3">
        <h2 id="snapshot-setlist" className="text-xl font-bold">
          セトリ
        </h2>
        {detail.setlist.length === 0 ? (
          <p className={detailClass}>セトリはありません。</p>
        ) : (
          <ol className="grid gap-px overflow-hidden rounded-md">
            {detail.setlist.map((item) => (
              <li
                key={item.position}
                className="flex min-h-12 items-center gap-3 bg-card px-4 py-2"
              >
                <span className="w-7 shrink-0 font-latin text-[13px] font-bold text-muted-foreground">
                  {item.position}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-bold wrap-anywhere">
                    {item.title}
                  </span>
                  {(item.artistName !== null || item.note !== null) && (
                    <span
                      className={`${detailClass} mt-0.5 block wrap-anywhere`}
                    >
                      {[item.artistName, item.note]
                        .filter((value): value is string => value !== null)
                        .join("・")}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>
      <section aria-labelledby="snapshot-record" className="space-y-3">
        <h2 id="snapshot-record" className="text-xl font-bold">
          自分の記録
        </h2>
        {record === null ? (
          <p className={detailClass}>記録はまだありません。</p>
        ) : (
          <dl className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-y-3 rounded-md bg-card p-4 text-[15px]">
            {record.seat !== null && (
              <>
                <dt className={detailClass}>座席</dt>
                <dd className="wrap-anywhere">{record.seat}</dd>
              </>
            )}
            <dt className={detailClass}>同行者</dt>
            <dd>{record.companionCount}人</dd>
            {record.comment !== null && (
              <>
                <dt className={detailClass}>ひとこと</dt>
                <dd className="wrap-anywhere whitespace-pre-wrap">
                  {record.comment}
                </dd>
              </>
            )}
          </dl>
        )}
      </section>
      <div className="border-t border-border">
        <Button
          variant="danger"
          className="w-full"
          disabled={deletePending}
          onClick={openDeleteConfirm}
        >
          この公演の記録を消す
        </Button>
      </div>
      <SnapshotDeleteDialog
        open={confirmOpen}
        detail={detail}
        pending={deletePending}
        error={deleteError}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => void confirmDelete()}
      />
    </>
  );
}

function SnapshotDeleteDialog({ open, detail, pending, error, onClose, onConfirm }: {
  open: boolean;
  detail: SnapshotAttendance;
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
      aria-labelledby="snapshot-delete-title"
      aria-describedby="snapshot-delete-description"
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-sm overflow-y-auto rounded-lg border-0 bg-card p-4 text-foreground shadow-[0_8px_24px_rgb(0_0_0/0.5)] backdrop:bg-black/60"
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) onClose();
      }}
    >
      <div className="space-y-4">
        <h2 id="snapshot-delete-title" className="text-xl font-bold">この公演の記録を消しますか</h2>
        <p id="snapshot-delete-description" className="text-[15px] leading-7">
          {snapshotDeleteDescription(detail)}
        </p>
        {error !== null && <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2 text-[13px] text-destructive">{error}</p>}
        <div className="grid grid-cols-2 gap-3">
          <Button ref={stayButtonRef} variant="outline" disabled={pending} onClick={onClose}>やめる</Button>
          <Button className="bg-destructive text-background hover:brightness-105" aria-busy={pending} disabled={pending} onClick={onConfirm}>
            {pending ? <ActionProgress>消しています</ActionProgress> : "消す"}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
