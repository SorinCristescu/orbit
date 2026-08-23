"use client";

import { Camera, Command, Keyboard, Mic } from "lucide-react";
import { MOD_LABEL } from "../hooks/useHotkey.js";
import { usePlatform } from "../platform/context.js";

const SUGGESTIONS = [
  "Review this diff for production readiness",
  "Explain this stack trace and give me the fix",
  "Draft a Convex schema for a booking flow",
  "Rewrite this in idiomatic TypeScript",
];

/** PRD §7: greeting, four suggestion cards, and a visible hotkey legend. */
export function ThreadEmptyState({
  name,
  onPick,
}: {
  name: string | undefined;
  onPick: (text: string) => void;
}) {
  const platform = usePlatform();

  return (
    <div className="mx-auto flex w-full max-w-(--container-content) flex-1 flex-col justify-center px-4 py-10 sm:px-6">
      <h1 className="text-fg text-2xl font-semibold tracking-tight">
        {name === undefined ? "Ready when you are." : `Ready when you are, ${name.split(" ")[0]}.`}
      </h1>
      <p className="text-fg-muted mt-1 text-sm">Ask anything, or start from one of these.</p>

      <div className="mt-6 grid gap-2 sm:grid-cols-2">
        {SUGGESTIONS.map((suggestion) => (
          <button
            key={suggestion}
            type="button"
            onClick={() => onPick(suggestion)}
            className="border-border bg-raised hover:border-border-strong hover:bg-hover rounded-xl border px-3.5 py-3 text-left text-sm transition-colors duration-(--duration-base) ease-(--ease-orbit)"
          >
            {suggestion}
          </button>
        ))}
      </div>

      <dl className="text-fg-subtle mt-8 flex flex-wrap gap-x-5 gap-y-2 text-xs">
        <Legend icon={<Keyboard />} keys={`${MOD_LABEL}↵`} label="send" />
        <Legend icon={<Command />} keys={`${MOD_LABEL}K`} label="palette" />
        <Legend icon={<Keyboard />} keys={`${MOD_LABEL}N`} label="new thread" />
        {platform.capture !== null && (
          <Legend icon={<Camera />} keys={`${MOD_LABEL}⇧2`} label="capture region" />
        )}
        {platform.mic !== null && <Legend icon={<Mic />} keys="⌥Space" label="hold to talk" />}
      </dl>
    </div>
  );
}

function Legend({ icon, keys, label }: { icon: React.ReactNode; keys: string; label: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="[&_svg]:size-3">{icon}</span>
      <kbd className="border-border bg-raised rounded border px-1 py-0.5 font-sans">{keys}</kbd>
      <dd>{label}</dd>
    </div>
  );
}
