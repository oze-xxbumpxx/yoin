import { Slot } from "@radix-ui/react-slot";
import type { ComponentProps } from "react";
import { cn } from "./utils";

type BackButtonProps = ComponentProps<"button"> & { asChild?: boolean; label?: string };

export function BackButton({ className, asChild = false, label = "戻る", type = "button", children, ...props }: BackButtonProps) {
  const classes = cn("grid size-11 -m-1 shrink-0 place-items-center rounded-full bg-secondary bg-clip-content p-1 text-secondary-foreground transition-colors hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50", className);
  const content = children ?? <span aria-hidden="true" className="-mt-0.5 text-[26px] leading-none">‹</span>;
  return asChild
    ? <Slot data-slot="back-button" aria-label={label} className={classes} {...props}>{content}</Slot>
    : <button data-slot="back-button" type={type} aria-label={label} className={classes} {...props}>{content}</button>;
}
