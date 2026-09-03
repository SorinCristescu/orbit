"use client";

import { Check, Sparkles } from "lucide-react";
import { cn } from "../lib/cn";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "../components/ui/DropdownMenu";

export interface PickableSkill {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly description: string;
}

/**
 * The skills that did not earn a button. Pinned ones are deliberately absent —
 * they are already one click away on the empty state — so this list stays the
 * "everything else" drawer rather than a duplicate of the buttons.
 *
 * Selecting does not close the menu: activating two or three skills for one
 * thread is the normal case, and reopening between each would be tedious.
 */
export function SkillPicker({
  skills,
  activeIds,
  onToggle,
}: {
  skills: readonly PickableSkill[];
  activeIds: readonly string[];
  onToggle: (id: string) => void;
}) {
  if (skills.length === 0) return null;
  const activeCount = skills.filter((s) => activeIds.includes(s.id)).length;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Add a skill to this thread"
        className={cn(
          "hover:bg-hover inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium",
          "transition-colors duration-(--duration-fast) ease-(--ease-orbit)",
          activeCount > 0 ? "text-accent" : "text-fg-muted hover:text-fg",
        )}
      >
        <Sparkles className="size-3.5" />
        {activeCount > 0 ? `Skills · ${activeCount}` : "Skills"}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 min-w-64 overflow-y-auto">
        <DropdownMenuLabel>Skills</DropdownMenuLabel>
        {skills.map((skill) => (
          <DropdownMenuItem
            key={skill.id}
            onSelect={(event) => {
              event.preventDefault();
              onToggle(skill.id);
            }}
          >
            <Check
              className={cn("size-3.5 shrink-0", !activeIds.includes(skill.id) && "invisible")}
            />
            <span className="min-w-0 flex-1">
              <span className="block truncate">{skill.name}</span>
              <span className="text-fg-subtle block truncate text-xs">/{skill.slug}</span>
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
