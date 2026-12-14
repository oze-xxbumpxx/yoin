import { cn } from "../components/ui/utils";
import type { ConcertChange } from "./registration";

export function ChangeBadge({ changed, className }: { changed: readonly ConcertChange[] | null; className?: string }) {
  if (changed === null || changed.length === 0) return null;
  return (
    <span className={cn("inline-flex items-center rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-bold text-accent-ink", className)}>
      変更あり
    </span>
  );
}
