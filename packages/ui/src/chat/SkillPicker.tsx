"use client";

import { Check, Sparkles } from "lucide-react";
import { cn } from "../lib/cn";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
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
  pinnedActive,
  activeIds,
  onToggle,
}: {
  skills: readonly PickableSkill[];
  /**
   * Pinned skills that are currently on. Inactive ones stay out of the list —
   * they have buttons — but an active one must appear, or the picker misreports
   * the thread and there is no way to switch it off once past the empty state.
   */
  pinnedActive: readonly PickableSkill[];
  activeIds: readonly string[];
  onToggle: (id: string) => void;
}) {
  if (skills.length === 0 && pinnedActive.length === 0) return null;
  // Counts every skill on the thread, not just the ones this list happens to show.
  const activeCount = skills.filter((s) => activeIds.includes(s.id)).length + pinnedActive.length;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Add a skill to this thread"
        className={cn(
          "hover:text-accent hover:bg-accent-soft inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium",
          "transition-colors duration-(--duration-fast) ease-(--ease-orbit)",
          activeCount > 0 ? "text-accent" : "text-fg-muted hover:text-fg",
        )}
      >
        <Sparkles className="size-3.5" />
        {activeCount > 0 ? `Skills · ${activeCount}` : "Skills"}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 min-w-64 overflow-y-auto">
        {pinnedActive.length > 0 && (
          <>
            <DropdownMenuLabel>On this thread</DropdownMenuLabel>
            {pinnedActive.map((skill) => (
              <DropdownMenuItem
                key={skill.id}
                onSelect={(event) => {
                  event.preventDefault();
                  onToggle(skill.id);
                }}
              >
                <Check className="size-3.5 shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{skill.name}</span>
                  <span className="text-fg-subtle block truncate text-xs">/{skill.slug}</span>
                </span>
              </DropdownMenuItem>
            ))}
            {skills.length > 0 && <DropdownMenuSeparator />}
          </>
        )}
        {skills.length > 0 && <DropdownMenuLabel>Skills</DropdownMenuLabel>}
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
