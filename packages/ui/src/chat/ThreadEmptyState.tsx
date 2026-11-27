"use client";

import {
  Brain,
  Camera,
  Command,
  Headphones,
  Keyboard,
  Mic,
  Monitor,
  PanelLeft,
  Sparkles,
  Volume2,
} from "lucide-react";
import { MOD_LABEL } from "../hooks/useHotkey";
import { usePlatform } from "../platform/context";
import { display } from "../lib/accelerator";

const CARD_CLASS =
  "border-border bg-raised hover:border-border-strong hover:bg-hover flex items-center gap-2 rounded-xl border px-3.5 py-3 text-left text-sm transition-colors duration-(--duration-base) ease-(--ease-orbit)";

const SUGGESTIONS = [
  "Review this diff for production readiness",
  "Explain this stack trace and give me the fix",
  "Draft a Convex schema for a booking flow",
  "Rewrite this in idiomatic TypeScript",
];

export interface SkillButton {
  readonly id: string;
  readonly label: string;
}

/**
 * PRD §7: greeting, four cards, and a visible hotkey legend.
 *
 * The cards are pinned skills when there are any — a card that configures the
 * thread beats a card that types a sentence into it. The hardcoded suggestions
 * stay as the cold-start fallback, so a fresh account still sees something.
 */
export function ThreadEmptyState({
  name,
  onPick,
  skillButtons = [],
  onPickSkill,
  keymap,
}: {
  name: string | undefined;
  onPick: (text: string) => void;
  skillButtons?: readonly SkillButton[];
  onPickSkill?: (id: string) => void;
  /** The user's live keymap; the legend must show what is actually bound. */
  keymap?: Readonly<Record<string, string>>;
}) {
  const platform = usePlatform();
  const showSkills = skillButtons.length > 0 && onPickSkill !== undefined;
  const key = (action: string): string => {
    const bound = keymap?.[action];
    return bound === undefined || bound === "" ? "—" : display(bound);
  };

  return (
    <div className="mx-auto flex min-h-0 w-full max-w-(--container-content) flex-1 flex-col justify-center-safe overflow-y-auto px-4 py-10 sm:px-6">
      <h1 className="text-fg text-2xl font-semibold tracking-tight">
        {name === undefined ? "Ready when you are." : `Ready when you are, ${name.split(" ")[0]}.`}
      </h1>
      <p className="text-fg-muted mt-1 text-sm">
        {showSkills ? "Ask anything, or start in one of your skills." : "Ask anything, or start from one of these."}
      </p>

      <div className="mt-6 grid gap-2 sm:grid-cols-2">
        {showSkills
          ? skillButtons.map((skill) => (
              <button
                key={skill.id}
                type="button"
                onClick={() => onPickSkill(skill.id)}
                className={CARD_CLASS}
              >
                <Sparkles className="text-accent size-3.5 shrink-0" aria-hidden />
                <span className="truncate">{skill.label}</span>
              </button>
            ))
          : SUGGESTIONS.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                onClick={() => onPick(suggestion)}
                className={CARD_CLASS}
              >
                {suggestion}
              </button>
            ))}
      </div>

      <div className="mt-8 space-y-3">
        <p className="text-fg-subtle/70 text-[11px] tracking-wide uppercase">In this window</p>
        <dl className="text-fg-subtle flex flex-wrap gap-x-5 gap-y-2 text-xs">
          <Legend icon={<Keyboard />} keys={`${MOD_LABEL}↵`} label="send" />
          <Legend icon={<Keyboard />} keys="Esc" label="stop" />
          <Legend icon={<Command />} keys={`${MOD_LABEL}K`} label="palette" />
          <Legend icon={<Keyboard />} keys={`${MOD_LABEL}N`} label="new thread" />
          <Legend icon={<PanelLeft />} keys={`${MOD_LABEL}\\`} label="sidebar" />
          <Legend icon={<Keyboard />} keys={`${MOD_LABEL}1–3`} label="model" />
          <Legend icon={<Brain />} keys="⌥↵" label="remember" />
          <Legend icon={<Volume2 />} keys={`${MOD_LABEL}⇧P`} label="read aloud" />
          <Legend icon={<Sparkles />} keys={`${MOD_LABEL}⇧U`} label="upload skill" />
        </dl>

        {/* Read from the live keymap rather than written out here: these are
            rebindable in Settings, and a legend that lies about which key does
            what is worse than no legend. */}
        {platform.kind === "desktop" ? (
          <>
            <p className="text-fg-subtle/70 text-[11px] tracking-wide uppercase">From anywhere</p>
            <dl className="text-fg-subtle flex flex-wrap gap-x-5 gap-y-2 text-xs">
              <Legend icon={<Sparkles />} keys={key("quickAsk")} label="quick ask" />
              <Legend icon={<Mic />} keys={key("dictate")} label="dictate" />
              <Legend icon={<Headphones />} keys={key("systemAudio")} label="system audio" />
              <Legend icon={<Camera />} keys={key("captureRegion")} label="capture region" />
              <Legend icon={<Camera />} keys={key("captureScreen")} label="capture screen" />
              <Legend icon={<Camera />} keys={key("captureWindow")} label="capture window" />
              <Legend icon={<Monitor />} keys={key("toggleWindow")} label="show / hide" />
              <Legend icon={<Volume2 />} keys={key("readAloud")} label="read aloud" />
            </dl>
          </>
        ) : (
          /* Said plainly rather than by omission: the browser cannot register
             a shortcut that works while another app has focus, and screen
             capture and system audio need the desktop shell too. */
          <p className="text-fg-subtle/70 text-xs">
            Global hotkeys, screen capture and system audio need the desktop app. Dictation and
            read-aloud work here, from the buttons in the composer.
          </p>
        )}
      </div>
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
