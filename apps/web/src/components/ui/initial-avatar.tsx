import type { CSSProperties } from "react";
import { cn } from "./utils";

export function InitialAvatar({ name, color, className }: { name: string; color: string; className?: string }) {
  const style = { "--avatar-color": color } as CSSProperties;
  return (
    <span aria-hidden="true" data-slot="initial-avatar" style={style} className={cn("ui-initial-avatar grid size-8 shrink-0 place-items-center rounded-full text-[13px] font-bold", className)}>
      {Array.from(name.trim())[0] ?? ""}
    </span>
  );
}
