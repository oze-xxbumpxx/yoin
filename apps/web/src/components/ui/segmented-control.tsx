import { useRef } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { cn } from "./utils";

type SegmentedControlOption<T extends string> = {
  value: T;
  label: ReactNode;
};

type SegmentedControlProps<T extends string> = {
  label: string;
  options: readonly [SegmentedControlOption<T>, SegmentedControlOption<T>];
  value: T;
  onValueChange: (value: T) => void;
  className?: string;
};

export function SegmentedControl<T extends string>({ label, options, value, onValueChange, className }: SegmentedControlProps<T>) {
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  function choose(index: number) {
    onValueChange(options[index].value);
    buttonRefs.current[index]?.focus();
  }
  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const index = event.key === "ArrowLeft" || event.key === "Home" ? 0
      : event.key === "ArrowRight" || event.key === "End" ? 1
      : null;
    if (index === null) return;
    event.preventDefault();
    choose(index);
  }
  return (
    <div role="radiogroup" aria-label={label} data-slot="segmented-control" className={cn("grid grid-cols-2 gap-1 rounded-[12px] bg-card p-1 shadow-[inset_0_0_0_1px_var(--line)]", className)}>
      {options.map((option, index) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            ref={(button) => { buttonRefs.current[index] = button; }}
            type="button"
            role="radio"
            data-press-kind="row"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            className={cn("min-h-11 rounded-[10px] px-3 text-[15px] font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring", selected ? "bg-border text-foreground shadow-[inset_0_0_0_1px_var(--field-line)]" : "text-muted-foreground hover:text-foreground")}
            onClick={() => choose(index)}
            onKeyDown={onKeyDown}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
