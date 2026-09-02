"use client";

import * as Primitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { cn } from "../../lib/cn";

export const Dialog = Primitive.Root;
export const DialogTrigger = Primitive.Trigger;
export const DialogClose = Primitive.Close;
export const DialogTitle = Primitive.Title;
export const DialogDescription = Primitive.Description;

/**
 * `side` turns the same primitive into a centred dialog or a mobile sheet.
 * PRD §5 F12 wants the sidebar to become a sheet under 768px — same component,
 * different anchor, so behaviour and focus management stay identical.
 */
export function DialogContent({
  className,
  children,
  side = "center",
  showClose = true,
  ...props
}: ComponentPropsWithoutRef<typeof Primitive.Content> & {
  side?: "center" | "left" | "bottom";
  showClose?: boolean;
  children: ReactNode;
}) {
  return (
    <Primitive.Portal>
      <Primitive.Overlay className="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-[color-mix(in_srgb,var(--fg)_28%,transparent)] backdrop-blur-[2px] duration-(--duration-base)" />
      <Primitive.Content
        className={cn(
          "bg-overlay border-border shadow-(--shadow-raised) fixed z-50 border duration-(--duration-base) ease-(--ease-orbit)",
          "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
          side === "center" &&
            "top-1/2 left-1/2 w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 rounded-xl data-[state=closed]:zoom-out-97 data-[state=open]:zoom-in-97",
          side === "left" &&
            "inset-y-0 left-0 w-[min(20rem,85vw)] border-y-0 border-l-0 data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left",
          side === "bottom" &&
            "inset-x-0 bottom-0 max-h-[85vh] rounded-t-xl border-x-0 border-b-0 pb-[env(safe-area-inset-bottom)] data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom",
          className,
        )}
        {...props}
      >
        {children}
        {showClose && (
          <Primitive.Close
            aria-label="Close"
            className="text-fg-subtle hover:text-fg hover:bg-hover absolute top-3 right-3 rounded-md p-1.5 transition-colors duration-(--duration-fast)"
          >
            <X className="size-4" />
          </Primitive.Close>
        )}
      </Primitive.Content>
    </Primitive.Portal>
  );
}
