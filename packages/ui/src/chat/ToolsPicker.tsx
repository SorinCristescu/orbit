"use client";

import { Check, Globe, Wrench } from "lucide-react";
import { cn } from "../lib/cn";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "../components/ui/DropdownMenu";

export type ToolId = "web_search" | "web_fetch";

/**
 * Mirrors the backend registry in model/tools.ts. Kept as a plain list rather
 * than imported so the labels can be written for a reader rather than a
 * request body — but the ids must match, and the backend drops anything it
 * does not recognise.
 */
const TOOLS: { id: ToolId; label: string; hint: string }[] = [
  { id: "web_search", label: "Web search", hint: "Look things up online. Billed per search." },
  {
    id: "web_fetch",
    label: "Read pages",
    hint: "Read a URL or PDF in full. Only links already in the conversation.",
  },
];

/**
 * Which tools this thread may use.
 *
 * Colourless while it is following whatever the active skills asked for, and
 * coloured once tools are actually available — the same rule the language and
 * knowledge pickers follow, so a glance along the row says what is unusual
 * about this thread.
 */
export function ToolsPicker({
  value,
  onChange,
}: {
  value: readonly ToolId[];
  onChange: (tools: ToolId[]) => void;
}) {
  const toggle = (id: ToolId) =>
    onChange(value.includes(id) ? value.filter((t) => t !== id) : [...value, id]);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Tools"
        className={cn(
          "hover:text-accent hover:bg-accent-soft inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium",
          "transition-colors duration-(--duration-fast) ease-(--ease-orbit)",
          value.length === 0 ? "text-fg-muted hover:text-fg" : "text-accent",
        )}
      >
        {value.length === 1 && value[0] === "web_search" ? (
          <Globe className="size-3.5" />
        ) : (
          <Wrench className="size-3.5" />
        )}
        {value.length === 0 ? "Tools" : `Tools · ${value.length}`}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-64">
        <DropdownMenuLabel>Tools for this thread</DropdownMenuLabel>
        {TOOLS.map((tool) => (
          <DropdownMenuItem
            key={tool.id}
            onSelect={(e) => {
              // Keep the menu open: turning on two tools is one decision.
              e.preventDefault();
              toggle(tool.id);
            }}
          >
            <Check className={cn("size-3.5", !value.includes(tool.id) && "invisible")} />
            <span className="flex-1">
              <span className="block">{tool.label}</span>
              <span className="text-fg-subtle block text-xs">{tool.hint}</span>
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
