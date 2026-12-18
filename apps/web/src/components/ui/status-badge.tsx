import type { ReactNode } from "react";
import { cn } from "./utils";

export type StatusBadgeTone = "success" | "info" | "neutral" | "danger" | "accent";

const toneClasses: Record<StatusBadgeTone, string> = {
  success: "bg-status-success-soft text-status-success",
  info: "bg-status-info-soft text-status-info",
  neutral: "bg-status-neutral-soft text-status-neutral",
  danger: "bg-status-danger-soft text-status-danger",
  accent: "bg-status-accent-soft text-status-accent",
};

export function StatusBadge({ tone, children, className }: { tone: StatusBadgeTone; children: ReactNode; className?: string }) {
  return (
    <span data-slot="status-badge" className={cn("inline-flex items-center rounded-full px-2.5 py-1 text-[11.5px] leading-none font-bold", toneClasses[tone], className)}>
      {children}
    </span>
  );
}
