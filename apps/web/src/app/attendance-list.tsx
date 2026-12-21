import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useCatalogApi } from "./concert-screen-utils";
import { HistoryBackButton, myGroupNavigationProps, useMyGroupDestination } from "./my-navigation";
import type { MyGroupDestination, MyGroupNavigationState } from "./my-navigation";
import { RegistrationError } from "./registration";
import type {
  AttendanceYear,
  MyAttendance,
  MyAttendanceListItem,
} from "./registration";
import {
  detailClass,
  Notice,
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
  "block min-w-0 rounded-md bg-card px-4 py-3 focus-visible:outline-2 focus-visible:outline-ring";
const filterButtonClass =
  "min-h-11 shrink-0 rounded-full bg-secondary px-4 text-sm font-bold text-foreground aria-pressed:bg-primary aria-pressed:text-primary-foreground focus-visible:outline-2 focus-visible:outline-ring";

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
    return "参戦が見つかりません。すでに消されている可能性があります。";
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
  }, [api, year]);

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

  if (attendanceId !== null)
    return <SnapshotAttendanceDetail attendanceId={attendanceId} destination={groupDestination} />;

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
      <Notice message={loadError} />
      <div className="flex flex-wrap items-center gap-2">
        <div
          aria-label="参戦の時期"
          className="grid min-w-0 flex-1 grid-cols-2 gap-1 rounded-full bg-secondary p-1"
        >
          <button
            type="button"
            aria-pressed={tab === "upcoming"}
            onClick={() => selectTab("upcoming")}
            className="min-h-11 rounded-full px-4 text-sm font-bold text-foreground aria-pressed:bg-primary aria-pressed:text-primary-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            これから
          </button>
          <button
            type="button"
            aria-pressed={tab === "past"}
            onClick={() => selectTab("past")}
            className="min-h-11 rounded-full px-4 text-sm font-bold text-foreground aria-pressed:bg-primary aria-pressed:text-primary-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            行った
          </button>
        </div>
        <Link
          to="/me/artist-summary"
          state={groupDestination.navigationState}
          className="flex min-h-11 shrink-0 items-center rounded-full px-2 font-bold text-accent-ink focus-visible:outline-2 focus-visible:outline-ring"
        >
          アーティストごと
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
    <ul className="grid gap-3">
      {attendances.map((attendance) => (
        <AttendanceRow
          key={attendance.attendanceId}
          attendance={attendance}
          params={params}
          navigationState={navigationState}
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
  const groups = attendanceGroups(attendances);
  return (
    <>
      {filterGroups.length > 0 && (
        <nav
          aria-label="行った公演の年"
          className="space-y-3 rounded-md bg-card p-3"
        >
          <div className="flex gap-2 overflow-x-auto">
            <button
              type="button"
              aria-pressed={selectedYear === null}
              onClick={() => onSelectYear(null)}
              className={filterButtonClass}
            >
              すべて
            </button>
          </div>
          {filterGroups.map((group) => (
            <section
              key={group.decade}
              aria-label={`${group.decade}年代`}
              className="space-y-2"
            >
              <p className="text-[13px] font-bold text-muted-foreground">
                {group.decade}年代
              </p>
              <div className="flex gap-2 overflow-x-auto">
                {group.years.map((year) => (
                  <button
                    key={year}
                    type="button"
                    aria-pressed={selectedYear === year}
                    onClick={() => onSelectYear(year)}
                    className={filterButtonClass}
                  >
                    {year}年
                  </button>
                ))}
              </div>
            </section>
          ))}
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
                className="text-xl font-bold"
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
                    className="text-[15px] font-bold text-muted-foreground"
                  >
                    {year.year}年
                  </h3>
                  <ul className="grid gap-3">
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
}: {
  attendance: MyAttendanceListItem;
  params: URLSearchParams;
  navigationState: MyGroupNavigationState | null;
}) {
  const body = (
    <>
      <span className="flex items-start justify-between gap-2">
        <span className="min-w-0 font-bold wrap-anywhere">
          {attendance.title}
        </span>
        {attendance.snapshot && (
          <span className="shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-bold text-accent-ink">
            写し
          </span>
        )}
      </span>
      <span className={`${detailClass} mt-1 block`}>
        <time dateTime={attendance.date}>
          {formatAttendanceDate(attendance.date)}
        </time>
        ・<span className="wrap-anywhere">{attendance.venueName}</span>
      </span>
      <span className={`${detailClass} mt-1 flex flex-wrap gap-x-2`}>
        {attendance.groupName !== null && (
          <span className="wrap-anywhere">{attendance.groupName}</span>
        )}
        <span>{attendance.hasRecord ? "記録あり" : "記録なし"}</span>
      </span>
    </>
  );
  if (attendance.snapshot) {
    const target = new URLSearchParams(params);
    target.set("attendance", attendance.attendanceId);
    return (
      <li>
        <Link to={`?${target}`} state={navigationState} className={rowClass}>
          {body}
        </Link>
      </li>
    );
  }
  if (attendance.groupId !== null && attendance.concertId !== null) {
    return (
      <li>
        <Link
          to={`/groups/${encodeURIComponent(attendance.groupId)}/concerts/${encodeURIComponent(attendance.concertId)}`}
          className={rowClass}
        >
          {body}
        </Link>
      </li>
    );
  }
  return (
    <li>
      <div className={rowClass}>{body}</div>
    </li>
  );
}

function SnapshotAttendanceDetail({ attendanceId, destination }: { attendanceId: string; destination: MyGroupDestination }) {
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
    <RegistrationScreen title={detail?.title ?? "写しの参戦"} {...myGroupNavigationProps(destination)}>
      <Link
        to={backSearch === "" ? "." : `?${backSearch}`}
        state={destination.navigationState}
        className="flex min-h-11 items-center font-bold text-accent-ink focus-visible:outline-2 focus-visible:outline-ring"
      >
        参戦の一覧へ戻る
      </Link>
      <Notice message={loadError} />
      {detail === null && loadError === null ? (
        <p className={detailClass}>読み込んでいます。</p>
      ) : null}
      {detail !== null && !detail.snapshot && (
        <NormalAttendanceNotice detail={detail} />
      )}
      {detail !== null && detail.snapshot && (
        <SnapshotAttendanceContent detail={detail} />
      )}
    </RegistrationScreen>
  );
}

function NormalAttendanceNotice({ detail }: { detail: MyAttendance }) {
  return (
    <div className="rounded-md bg-card p-4">
      <p>この参戦は写しではありません。公演の画面で開けます。</p>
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

function SnapshotAttendanceContent({ detail }: { detail: SnapshotAttendance }) {
  const record = detail.record;
  return (
    <>
      <section
        aria-label="写しの公演"
        className="space-y-3 rounded-md bg-card p-4"
      >
        <span className="inline-flex rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-bold text-accent-ink">
          写し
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
    </>
  );
}
