import type { ReactNode } from "react";
import { cn } from "./utils";

export function EmptyState({ icon, title, description, action = null, className }: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div data-slot="empty-state" className={cn("grid gap-4", className)}>
      <div className="grid justify-items-center gap-3 rounded-2xl border border-dashed border-border px-6 py-8 text-center">
        <div aria-hidden="true" className="text-muted-foreground">{icon}</div>
        <h2 className="text-[15px] font-bold text-balance">{title}</h2>
        <p className="max-w-72 text-[13px] leading-6 text-muted-foreground text-pretty">{description}</p>
      </div>
      {action}
    </div>
  );
}
