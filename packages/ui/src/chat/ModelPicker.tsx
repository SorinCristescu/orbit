"use client";

import { Check, ChevronDown } from "lucide-react";
import type { ModelId } from "@orbit/backend/models";
import { cn } from "../lib/cn";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/DropdownMenu";
import { MOD_LABEL } from "../hooks/useHotkey";

/** PRD §5 F2: what each model is actually for, shown where the choice is made. */
const MODELS: ReadonlyArray<{ id: ModelId; label: string; hint: string; key: string }> = [
  { id: "claude-opus-5", label: "Opus 5", hint: "Hard reasoning, architecture, review", key: "1" },
  { id: "claude-sonnet-5", label: "Sonnet 5", hint: "Default. Everything.", key: "2" },
  { id: "claude-haiku-4-5-20251001", label: "Haiku 4.5", hint: "Fast and cheap", key: "3" },
];

export function ModelPicker({
  value,
  onChange,
  compact,
}: {
  value: ModelId;
  onChange: (model: ModelId) => void;
  compact?: boolean;
}) {
  const current = MODELS.find((m) => m.id === value) ?? MODELS[1];

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Model: ${current?.label ?? ""}`}
        className={cn(
          "text-fg-muted hover:text-accent hover:bg-accent-soft inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium",
          "transition-colors duration-(--duration-fast) ease-(--ease-orbit)",
        )}
      >
        {current?.label}
        {compact !== true && <ChevronDown className="size-3" />}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-56">
        {MODELS.map((model) => (
          <DropdownMenuItem key={model.id} onSelect={() => onChange(model.id)}>
            <Check className={cn("size-3.5", model.id !== value && "invisible")} />
            <span className="flex-1">
              <span className="block">{model.label}</span>
              <span className="text-fg-subtle block text-xs">{model.hint}</span>
            </span>
            <kbd className="text-fg-subtle text-xs">
              {MOD_LABEL}
              {model.key}
            </kbd>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export { MODELS };
