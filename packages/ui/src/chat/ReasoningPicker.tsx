"use client";

import { Brain, Check } from "lucide-react";
import { cn } from "../lib/cn";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../components/ui/DropdownMenu";

type Thinking = "off" | "adaptive";
type Effort = "low" | "medium" | "high" | "xhigh" | "max";

const EFFORTS: ReadonlyArray<{ id: Effort; label: string }> = [
  { id: "low", label: "Low" },
  { id: "medium", label: "Medium" },
  { id: "high", label: "High" },
  { id: "xhigh", label: "Very high" },
  { id: "max", label: "Maximum" },
];

/**
 * PRD §5 F1 AC1 (fast first token) trades against answer quality, so the
 * choice is the user's. `xhigh`/`max` are hidden while thinking is off: the
 * API rejects that pairing, and the server clamps it — but offering an option
 * that silently becomes something else is worse than not offering it.
 */
export function ReasoningPicker({
  thinking,
  effort,
  isDefault,
  onChange,
}: {
  thinking: Thinking;
  effort: Effort;
  isDefault: boolean;
  onChange: (next: { thinking?: Thinking; effort?: Effort }) => void;
}) {
  const available =
    thinking === "off" ? EFFORTS.filter((e) => e.id !== "xhigh" && e.id !== "max") : EFFORTS;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Reasoning settings"
        className={cn(
          "hover:text-accent hover:bg-accent-soft inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium",
          "transition-colors duration-(--duration-fast) ease-(--ease-orbit)",
          thinking === "adaptive" ? "text-accent" : "text-fg-muted hover:text-fg",
        )}
      >
        <Brain className="size-3.5" />
        {thinking === "adaptive" ? "Thinking" : "Fast"}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-52">
        <DropdownMenuLabel>Reasoning{isDefault ? " · default" : ""}</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => onChange({ thinking: "off" })}>
          <Check className={cn("size-3.5", thinking !== "off" && "invisible")} />
          <span className="flex-1">
            <span className="block">Fast</span>
            <span className="text-fg-subtle block text-xs">Answers start sooner</span>
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onChange({ thinking: "adaptive" })}>
          <Check className={cn("size-3.5", thinking !== "adaptive" && "invisible")} />
          <span className="flex-1">
            <span className="block">Extended thinking</span>
            <span className="text-fg-subtle block text-xs">Reasons first on hard questions</span>
          </span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Effort</DropdownMenuLabel>
        {available.map((level) => (
          <DropdownMenuItem key={level.id} onSelect={() => onChange({ effort: level.id })}>
            <Check className={cn("size-3.5", level.id !== effort && "invisible")} />
            {level.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export type { Effort, Thinking };
