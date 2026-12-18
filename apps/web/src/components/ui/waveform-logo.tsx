import { cn } from "./utils";

export function WaveformLogo({ className }: { className?: string }) {
  return (
    <span data-slot="waveform-logo" className={cn("inline-flex items-center gap-2 font-latin text-2xl font-extrabold tracking-tight text-foreground", className)}>
      <svg aria-hidden="true" viewBox="0 0 24 24" className="h-[1em] w-auto" fill="none" stroke="var(--accent)" strokeWidth="3" strokeLinecap="round">
        <path d="M2 9v6" />
        <path d="M7 5v14" />
        <path d="M12 2v20" />
        <path d="M17 7v10" />
        <path d="M22 10v4" />
      </svg>
      <span className="leading-none">yoin</span>
    </span>
  );
}
