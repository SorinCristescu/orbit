"use client";

import { X } from "lucide-react";

export interface ActiveSkill {
  readonly id: string;
  readonly name: string;
}

/** PRD §5 F8 AC2: active skills are visible chips, removable, Esc clears them. */
export function SkillChips({
  skills,
  onRemove,
  onClearAll,
}: {
  skills: readonly ActiveSkill[];
  onRemove: (id: string) => void;
  onClearAll: () => void;
}) {
  if (skills.length === 0) return null;

  return (
    <div
      className="flex flex-wrap items-center gap-1.5 px-1 pb-2"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClearAll();
        }
      }}
    >
      {skills.map((skill) => (
        <span
          key={skill.id}
          className="bg-accent-soft text-fg inline-flex items-center gap-1 rounded-full py-0.5 pr-1 pl-2.5 text-xs"
        >
          /{skill.name}
          <button
            type="button"
            onClick={() => onRemove(skill.id)}
            aria-label={`Remove ${skill.name} skill`}
            className="hover:bg-active rounded-full p-0.5 transition-colors duration-(--duration-fast)"
          >
            <X className="size-3" />
          </button>
        </span>
      ))}
    </div>
  );
}
