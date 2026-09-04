"use client";

import { Check, Languages } from "lucide-react";
import { ANSWER_LANGUAGES, type AnswerLanguage } from "@orbit/backend/languages";
import { cn } from "../lib/cn";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "../components/ui/DropdownMenu";

/**
 * The language answers come back in, per thread. "Auto" is the default and
 * mirrors whatever language the message was written in, so the button only
 * earns colour once it is actively overriding that.
 */
export function LanguagePicker({
  value,
  onChange,
}: {
  value: AnswerLanguage;
  onChange: (language: AnswerLanguage) => void;
}) {
  const current = ANSWER_LANGUAGES.find((l) => l.id === value) ?? ANSWER_LANGUAGES[0];

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Answer language"
        className={cn(
          "hover:text-accent hover:bg-accent-soft inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium",
          "transition-colors duration-(--duration-fast) ease-(--ease-orbit)",
          value === "auto" ? "text-fg-muted hover:text-fg" : "text-accent",
        )}
      >
        <Languages className="size-3.5" />
        {current?.label ?? "Auto"}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-52">
        <DropdownMenuLabel>Answer language</DropdownMenuLabel>
        {ANSWER_LANGUAGES.map((language) => (
          <DropdownMenuItem key={language.id} onSelect={() => onChange(language.id)}>
            <Check className={cn("size-3.5", language.id !== value && "invisible")} />
            <span className="flex-1">
              <span className="block">{language.label}</span>
              {language.id === "auto" && (
                <span className="text-fg-subtle block text-xs">Match the language you write in</span>
              )}
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
