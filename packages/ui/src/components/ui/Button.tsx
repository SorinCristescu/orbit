import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentPropsWithoutRef } from "react";
import { cn } from "../../lib/cn";

const button = cva(
  "inline-flex items-center justify-center gap-1.5 rounded-lg font-medium whitespace-nowrap transition-[background-color,border-color,color,opacity] duration-(--duration-fast) ease-(--ease-orbit) disabled:pointer-events-none disabled:opacity-45 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        // PRD §7: one accent, used sparingly. Only `primary` may use it.
        primary: "bg-accent text-accent-fg hover:opacity-90",
        subtle: "text-fg hover:bg-hover active:bg-active",
        outline: "border-border-strong text-fg hover:bg-hover border",
        // Icon buttons are all ghost, and hover is where the accent belongs:
        // it marks the thing under the cursor without adding a resting colour.
        ghost: "text-fg-muted hover:text-accent hover:bg-accent-soft",
        danger: "text-danger hover:bg-danger-soft",
      },
      size: {
        sm: "h-7 px-2 text-sm [&_svg]:size-3.5",
        md: "h-9 px-3 text-sm [&_svg]:size-4",
        icon: "size-8 [&_svg]:size-4",
        iconSm: "size-7 [&_svg]:size-3.5",
      },
    },
    defaultVariants: { variant: "subtle", size: "md" },
  },
);

export type ButtonProps = ComponentPropsWithoutRef<"button"> &
  VariantProps<typeof button> & { asChild?: boolean };

export function Button({ className, variant, size, asChild, ...props }: ButtonProps) {
  const Comp = asChild === true ? Slot : "button";
  return <Comp className={cn(button({ variant, size }), className)} {...props} />;
}
