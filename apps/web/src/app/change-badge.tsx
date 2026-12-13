import type { ConcertChange } from "./registration";

const changeLabels: Record<ConcertChange, string> = {
  date: "日付",
  time: "時刻",
  venue: "会場",
};

export function ChangeBadge({ changed }: { changed: readonly ConcertChange[] | null }) {
  if (changed === null || changed.length === 0) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {changed.map((change) => (
        <span key={change} className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-bold text-accent-ink">
          {changeLabels[change]}
        </span>
      ))}
    </span>
  );
}
