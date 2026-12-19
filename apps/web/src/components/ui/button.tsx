import { Slot } from "@radix-ui/react-slot";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "./utils";

const buttonVariants = cva(
  "inline-flex min-h-11 items-center justify-center gap-2 font-bold transition-colors active:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        primary: "bg-primary text-primary-foreground hover:brightness-105",
        default: "bg-primary text-primary-foreground hover:brightness-105",
        secondary: "bg-secondary text-secondary-foreground hover:brightness-110",
        danger: "bg-transparent px-2 text-destructive hover:bg-danger-soft",
        outline: "bg-secondary text-secondary-foreground hover:brightness-110",
      },
      size: {
        default: "rounded-[12px] px-5 text-[15px]",
        sm: "rounded-full px-4 text-[13px]",
      },
    },
    defaultVariants: { variant: "primary", size: "default" },
  },
);

type ButtonProps = ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean };

export function Button({ className, variant, size, asChild = false, type = "button", ...props }: ButtonProps) {
  const classes = cn(buttonVariants({ variant, size, className }));
  return asChild
    ? <Slot data-slot="button" className={classes} {...props} />
    : <button data-slot="button" type={type} className={classes} {...props} />;
}
