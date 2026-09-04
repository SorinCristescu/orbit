"use client";

import { BookOpen, Check } from "lucide-react";
import { cn } from "../lib/cn";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "../components/ui/DropdownMenu";

export type RetrievalMode = "auto" | "always" | "off";

const MODES: { id: RetrievalMode; label: string; hint: string }[] = [
  { id: "auto", label: "Auto", hint: "Search when the question seems to call for it" },
  { id: "always", label: "Always", hint: "Search your documents on every message" },
  { id: "off", label: "Off", hint: "Never search; answer from the conversation alone" },
];

/**
 * Whether a thread may search the knowledge base.
 *
 * Three states, not a switch. "Auto" is right almost always and stays
 * colourless; the other two exist for the cases where you know better than the
 * router and should not have to phrase the question to persuade it — so those
 * earn colour, the way the language picker does.
 */
export function RetrievalPicker({
  value,
  onChange,
}: {
  value: RetrievalMode;
  onChange: (mode: RetrievalMode) => void;
}) {
  const current = MODES.find((m) => m.id === value) ?? MODES[0];

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Knowledge search"
        className={cn(
          "hover:text-accent hover:bg-accent-soft inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium",
          "transition-colors duration-(--duration-fast) ease-(--ease-orbit)",
          value === "auto" ? "text-fg-muted hover:text-fg" : "text-accent",
        )}
      >
        <BookOpen className="size-3.5" />
        {current?.label ?? "Auto"}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-56">
        <DropdownMenuLabel>Search your documents</DropdownMenuLabel>
        {MODES.map((mode) => (
          <DropdownMenuItem key={mode.id} onSelect={() => onChange(mode.id)}>
            <Check className={cn("size-3.5", mode.id !== value && "invisible")} />
            <span className="flex-1">
              <span className="block">{mode.label}</span>
              <span className="text-fg-subtle block text-xs">{mode.hint}</span>
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
