import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Link } from "react-router";
import { ConcertArt } from "../components/ui/concert-art";
import { EmptyState } from "../components/ui/empty-state";
import { appQueryKeys } from "./app-cache";
import { useCatalogApi } from "./concert-screen-utils";
import { HistoryBackButton, myGroupNavigationProps, useMyGroupDestination } from "./my-navigation";
import type { MyGroupNavigationState } from "./my-navigation";
import { artistBarColor, defaultConcertColor } from "./concert-utils";
import type { ArtistSummary as ArtistSummaryEntry } from "./registration";
import { useSession } from "./session-provider";
import {
  detailClass,
  LoadError,
  RegistrationScreen,
  registrationMessage,
} from "./registration-screen";

const japaneseWeekdays = ["日", "月", "火", "水", "木", "金", "土"] as const;

function formatSummaryDate(date: string) {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const weekday =
    japaneseWeekdays[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  return `${year}年${month}月${day}日（${weekday}）`;
}

function ArtistSummaryHeader({ navigationState }: { navigationState: MyGroupNavigationState | null }) {
  return (
    <div className="flex items-center gap-4">
      <HistoryBackButton
        label="自分の参戦へ戻る"
        fallback="/me/attendances"
        fallbackState={navigationState}
        className="size-11"
      />
      <div className="min-w-0">
        <h1
          tabIndex={-1}
          className="text-lg font-bold text-balance wrap-anywhere [line-break:strict] focus-visible:outline-none"
        >
          アーティストごと
        </h1>
      </div>
    </div>
  );
}

export function ArtistSummary() {
  const session = useSession();
  return <ArtistSummaryContent key={session?.id ?? "pending"} />;
}

function ArtistSummaryContent() {
  const api = useCatalogApi();
  const session = useSession();
  const groupDestination = useMyGroupDestination();
  const summaryQuery = useQuery({
    queryKey: appQueryKeys.artistSummary(session),
    retry: false,
    enabled: api !== null && session !== null,
    queryFn: () => {
      if (api === null) throw new Error("API is unavailable");
      return api.artistSummary();
    },
  });
  const items = summaryQuery.data ?? null;
  const loadError = summaryQuery.error === null ? null : registrationMessage(summaryQuery.error);

  return (
    <RegistrationScreen
      title="アーティストごと"
      header={<ArtistSummaryHeader navigationState={groupDestination.navigationState} />}
      {...myGroupNavigationProps(groupDestination)}
    >
      <LoadError message={loadError} onRetry={() => void summaryQuery.refetch()} />
      <h2 className="text-[15px] font-bold">参戦回数の多い順</h2>
      {items === null && loadError === null ? (
        <p className={detailClass}>読み込んでいます。</p>
      ) : null}
      {items !== null && items.length === 0 && (
        <EmptyState
          icon={<ArtistSummaryEmptyIcon />}
          title="行った公演はまだありません"
          description="行った公演が増えると、アーティストごとの回数がここに出ます。"
        />
      )}
      {items !== null && items.length > 0 && <ArtistSummaryList items={items} />}
    </RegistrationScreen>
  );
}

function ArtistSummaryList({ items }: { items: ArtistSummaryEntry[] }) {
  const [expandedKeys, setExpandedKeys] = useState<ReadonlySet<string>>(new Set());
  const maxCount = Math.max(...items.map((item) => item.count));

  function toggle(nameKey: string) {
    setExpandedKeys((current) => {
      const next = new Set(current);
      if (next.has(nameKey)) next.delete(nameKey);
      else next.add(nameKey);
      return next;
    });
  }

  return (
    <ul aria-label="アーティストごとの参戦回数" className="overflow-hidden rounded-2xl bg-card">
      {items.map((item) => (
        <ArtistSummaryRow
          key={item.nameKey}
          item={item}
          maxCount={maxCount}
          expanded={expandedKeys.has(item.nameKey)}
          onToggle={() => toggle(item.nameKey)}
        />
      ))}
    </ul>
  );
}

function ArtistSummaryRow({
  item,
  maxCount,
  expanded,
  onToggle,
}: {
  item: ArtistSummaryEntry;
  maxCount: number;
  expanded: boolean;
  onToggle: () => void;
}) {
  const datesId = useId();
  const color = item.artistColor ?? defaultConcertColor;
  const barWidth = `${(item.count / maxCount) * 100}%`;

  return (
    <li className="border-b border-border last:border-b-0">
      <div className="flex min-h-[76px] items-center gap-3 px-4 py-3">
        <ConcertArt
          shape="thumbnail"
          artistColor={color}
          className="size-14 shrink-0 rounded-xl"
        />
        <div className="min-w-0 flex-1">
          <p className="font-bold wrap-anywhere [line-break:strict]">
            {item.displayName}
          </p>
          <div
            data-artist-summary-bar=""
            className="mt-2 h-1.5 rounded-full"
            style={{ width: barWidth, backgroundColor: artistBarColor(color) }}
          />
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <span className="whitespace-nowrap font-latin text-[15px] font-bold">
            {item.count} 回
          </span>
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={datesId}
            aria-label={`${item.displayName}の参戦日付を${expanded ? "閉じる" : "開く"}`}
            onClick={onToggle}
            className="grid size-11 place-items-center rounded-full text-muted-foreground transition-colors hover:brightness-125 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <ChevronIcon expanded={expanded} />
          </button>
        </div>
      </div>
      {expanded && (
        <div id={datesId} className="border-t border-border px-4 py-3">
          <ul
            aria-label={`${item.displayName}の参戦日付`}
            className="ml-[4.25rem] grid gap-2 text-[13px] text-muted-foreground"
          >
            {item.attendances.map((attendance, index) => (
              <ArtistSummaryAttendanceRow
                key={`${attendance.date}-${index}`}
                attendance={attendance}
              />
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

function ArtistSummaryAttendanceRow({
  attendance,
}: {
  attendance: ArtistSummaryEntry["attendances"][number];
}) {
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block wrap-anywhere text-foreground">{attendance.title}</span>
        <time dateTime={attendance.date}>{formatSummaryDate(attendance.date)}</time>
      </span>
    </>
  );
  const rowClass =
    "flex min-h-11 items-center gap-2 rounded-lg px-2 py-1.5 focus-visible:outline-2 focus-visible:outline-ring";
  if (attendance.groupId !== null && attendance.concertId !== null) {
    return (
      <li>
        <Link
          to={`/groups/${encodeURIComponent(attendance.groupId)}/concerts/${encodeURIComponent(attendance.concertId)}`}
          className={`${rowClass} transition-colors hover:brightness-125`}
        >
          {body}
          <ChevronRightIcon />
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

function ChevronRightIcon() {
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

function ChevronIcon({ expanded }: { expanded: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={`size-5 transition-transform ${expanded ? "rotate-180" : ""}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function ArtistSummaryEmptyIcon() {
  return (
    <svg
      viewBox="0 0 48 48"
      className="size-10"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M18 34a6 6 0 1 1-12 0 6 6 0 0 1 12 0Z" />
      <path d="M18 34V12l20-4v22" />
      <path d="M38 30a6 6 0 1 1-12 0 6 6 0 0 1 12 0Z" />
    </svg>
  );
}
