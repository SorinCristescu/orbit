"use client";

import { useEffect, useRef, useState } from "react";
import { RotateCcw, Trash2, Upload } from "lucide-react";
import type { Doc, Id } from "@orbit/backend/dataModel";
import type { ModelId } from "@orbit/backend/models";
import { cn } from "../lib/cn";
import { Button } from "../components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../components/ui/Dialog";
import { MODELS } from "../chat/ModelPicker";
import { Spinner } from "../state/Spinner";
import { EmptyState } from "../state/EmptyState";
import { HotkeysSection } from "./HotkeysSection";

type Preferences = Doc<"users">["preferences"];

export interface SkillRow {
  readonly _id: Id<"skills">;
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  readonly version: number;
  readonly enabled: boolean;
  readonly autoActivate: boolean;
  readonly hasPreviousVersion: boolean;
  readonly buttonLabel?: string;
}

export interface MemoryRow {
  readonly _id: Id<"memories">;
  readonly text: string;
  readonly confirmedAt: number;
}

export interface LibraryProps {
  readonly skills: readonly SkillRow[] | undefined;
  readonly memories: readonly MemoryRow[] | undefined;
  /** Resolves to an error message to show, or null on success. */
  readonly onUploadSkill: (text: string) => Promise<string | null>;
  readonly onRevertSkill: (id: Id<"skills">) => void;
  readonly onToggleSkill: (id: Id<"skills">, enabled: boolean) => void;
  /** `null` unpins. Resolves to an error message to show, or null on success. */
  readonly onSetSkillButton: (id: Id<"skills">, label: string | null) => Promise<string | null>;
  readonly onDeleteSkill: (id: Id<"skills">) => void;
  readonly onDeleteMemory: (id: Id<"memories">) => void;
}
type Theme = Preferences["theme"];
type SttLanguage = Preferences["sttLanguage"];

const THEMES: ReadonlyArray<{ id: Theme; label: string }> = [
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
  { id: "system", label: "System" },
];

const LANGUAGES: ReadonlyArray<{ id: SttLanguage; label: string; hint: string }> = [
  { id: "auto", label: "Auto", hint: "Detects and switches mid-sentence" },
  { id: "ro", label: "Română", hint: "Pin to Romanian" },
  { id: "en", label: "English", hint: "Pin to English" },
];

export function SettingsDialog({
  open,
  onOpenChange,
  preferences,
  onSave,
  library,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  preferences: Preferences | undefined;
  onSave: (next: Preferences) => Promise<void>;
  library: LibraryProps;
}) {
  const [draft, setDraft] = useState<Preferences | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open && preferences !== undefined) setDraft(preferences);
  }, [open, preferences]);

  const save = async () => {
    if (draft === null) return;
    setSaving(true);
    setError(null);
    try {
      await onSave(draft);
      onOpenChange(false);
    } catch {
      setError("Could not save your settings. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md p-0">
        <div className="border-border border-b px-5 py-4">
          <DialogTitle className="text-fg text-sm font-semibold">Settings</DialogTitle>
          <DialogDescription className="text-fg-subtle text-xs">
            Stored on your account, so they apply on every device.
          </DialogDescription>
        </div>

        {draft === null ? (
          <div className="flex justify-center py-12">
            <Spinner className="text-fg-subtle" />
          </div>
        ) : (
          <div className="max-h-[60vh] space-y-5 overflow-y-auto px-5 py-4">
            <Field label="Default model" hint="Used for new threads.">
              <SegmentedGroup
                options={MODELS.map((m) => ({ id: m.id, label: m.label }))}
                value={draft.defaultModel}
                onChange={(defaultModel) =>
                  setDraft({ ...draft, defaultModel: defaultModel as ModelId })
                }
              />
            </Field>

            <Field label="Theme">
              <SegmentedGroup
                options={THEMES}
                value={draft.theme}
                onChange={(theme) => setDraft({ ...draft, theme: theme as Theme })}
              />
            </Field>

            <Field label="Dictation language" hint="Auto handles Romanian/English code-switching.">
              <SegmentedGroup
                options={LANGUAGES}
                value={draft.sttLanguage}
                onChange={(sttLanguage) =>
                  setDraft({ ...draft, sttLanguage: sttLanguage as SttLanguage })
                }
              />
            </Field>

            <Field
              label="Dictation keyterms"
              hint="Names and jargon the transcriber should get right. One per line."
            >
              <textarea
                value={(draft.sttKeyterms ?? []).join("\n")}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    sttKeyterms: e.target.value.split("\n").filter((t) => t.trim().length > 0),
                  })
                }
                rows={4}
                className="border-border bg-canvas text-fg focus:border-border-strong w-full resize-none rounded-lg border px-2.5 py-2 text-sm outline-none focus:ring-2 focus:ring-(--ring)"
              />
            </Field>

            <HotkeysSection keymap={draft.hotkeys} onChange={(hotkeys) => setDraft({ ...draft, hotkeys })} />

            <SkillsSection {...library} />
            <MemoriesSection {...library} />

            {error !== null && <p className="text-danger text-sm">{error}</p>}
          </div>
        )}

        <div className="border-border flex justify-end gap-2 border-t px-5 py-3">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void save()} disabled={draft === null || saving}>
            {saving && <Spinner className="size-3.5" />}
            Save
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <div>
        <p className="text-fg text-sm">{label}</p>
        {hint !== undefined && <p className="text-fg-subtle text-xs">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

function SegmentedGroup<T extends string>({
  options,
  value,
  onChange,
}: {
  options: ReadonlyArray<{ id: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div role="radiogroup" className="border-border bg-canvas flex gap-0.5 rounded-lg border p-0.5">
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          role="radio"
          aria-checked={option.id === value}
          onClick={() => onChange(option.id)}
          className={cn(
            "flex-1 rounded-md px-2 py-1 text-xs transition-colors duration-(--duration-fast) ease-(--ease-orbit)",
            option.id === value ? "bg-bubble text-fg" : "text-fg-muted hover:text-fg",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** PRD §5 F8: upload, version, revert, enable. Synced because it lives in Convex. */
function SkillsSection({ skills, onUploadSkill, onRevertSkill, onToggleSkill, onSetSkillButton, onDeleteSkill }: LibraryProps) {
  const input = useRef<HTMLInputElement>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pinnedCount = (skills ?? []).filter((s) => s.buttonLabel !== undefined).length;

  const pick = async (file: File | undefined) => {
    if (file === undefined) return;
    setBusy(true);
    setUploadError(await onUploadSkill(await file.text()));
    setBusy(false);
    if (input.current !== null) input.current.value = "";
  };

  return (
    <Field label="Skills" hint="Markdown with frontmatter. Type /slug in the composer to activate.">
      <input ref={input} type="file" accept=".md,text/markdown" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />
      {skills === undefined ? (
        <Spinner className="text-fg-subtle" />
      ) : skills.length === 0 ? (
        <EmptyState title="No skills yet" description="Upload a .md file with name, slug and description in its frontmatter." action={<Button variant="outline" size="sm" onClick={() => input.current?.click()}><Upload /> Upload skill</Button>} />
      ) : (
        <ul className="border-border divide-border divide-y rounded-lg border">
          {skills.map((s) => (
            <li key={s._id} className="px-3 py-2">
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <p className="text-fg truncate text-sm">
                    /{s.slug} <span className="text-fg-subtle text-xs">v{s.version}{s.autoActivate ? " · auto" : ""}</span>
                  </p>
                  <p className="text-fg-subtle truncate text-xs">{s.description}</p>
                </div>
                {s.hasPreviousVersion && (
                  <Button variant="ghost" size="iconSm" aria-label={`Revert ${s.name}`} onClick={() => onRevertSkill(s._id)}>
                    <RotateCcw />
                  </Button>
                )}
                <Button variant="ghost" size="iconSm" aria-label={`Delete ${s.name}`} onClick={() => onDeleteSkill(s._id)}>
                  <Trash2 />
                </Button>
              </div>
              <SkillButtonRow
                skill={s}
                atCap={pinnedCount >= 4}
                onSet={(label) => onSetSkillButton(s._id, label)}
                onToggleEnabled={(enabled) => onToggleSkill(s._id, enabled)}
              />
            </li>
          ))}
        </ul>
      )}
      {skills !== undefined && skills.length > 0 && (
        <Button variant="outline" size="sm" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? <Spinner className="size-3.5" /> : <Upload />} Upload skill
        </Button>
      )}
      {uploadError !== null && <p className="text-danger text-xs">{uploadError}</p>}
    </Field>
  );
}

/**
 * The pin toggle plus its label. Checking it pins immediately under the skill's
 * own name, so the button exists before you have thought of a label; the input
 * then renames it. Writes are debounced like the composer draft — one mutation
 * per keystroke would be a write per character across every device.
 */
function SkillButtonRow({
  skill,
  atCap,
  onSet,
  onToggleEnabled,
}: {
  skill: SkillRow;
  atCap: boolean;
  onSet: (label: string | null) => Promise<string | null>;
  onToggleEnabled: (enabled: boolean) => void;
}) {
  const pinned = skill.buttonLabel !== undefined;
  const [label, setLabel] = useState(skill.buttonLabel ?? "");
  const [error, setError] = useState<string | null>(null);
  const lastRemote = useRef(skill.buttonLabel ?? "");

  useEffect(() => {
    const remote = skill.buttonLabel ?? "";
    if (remote !== lastRemote.current) {
      lastRemote.current = remote;
      setLabel(remote);
    }
  }, [skill.buttonLabel]);

  // A cap error goes stale the moment a slot frees up elsewhere in the list.
  useEffect(() => {
    if (!atCap) setError(null);
  }, [atCap]);

  useEffect(() => {
    if (!pinned || label === lastRemote.current) return;
    const timer = setTimeout(() => {
      lastRemote.current = label;
      void onSet(label).then(setError);
    }, 400);
    return () => clearTimeout(timer);
  }, [label, pinned, onSet]);

  const toggle = async (checked: boolean) => {
    setError(null);
    lastRemote.current = checked ? skill.name : "";
    setLabel(checked ? skill.name : "");
    setError(await onSet(checked ? skill.name : null));
  };

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
      {/* Two separate ideas, so both are spelled out: whether the skill may be
          used at all, and whether it also gets a shortcut on the empty state. */}
      <label className="text-fg-subtle flex items-center gap-1.5 text-xs">
        <input
          type="checkbox"
          checked={skill.enabled}
          onChange={(e) => onToggleEnabled(e.target.checked)}
          className="accent-accent size-3.5"
        />
        Enabled
      </label>
      <label className="text-fg-subtle flex items-center gap-1.5 text-xs">
        <input
          type="checkbox"
          checked={pinned}
          disabled={!pinned && (atCap || !skill.enabled)}
          onChange={(e) => void toggle(e.target.checked)}
          className="accent-accent size-3.5"
        />
        Show as button
      </label>
      {pinned && (
        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          maxLength={24}
          aria-label={`Button label for ${skill.name}`}
          placeholder={skill.name}
          className="border-border bg-canvas text-fg focus:border-border-strong min-w-0 flex-1 rounded-md border px-2 py-1 text-xs outline-none focus:ring-2 focus:ring-(--ring)"
        />
      )}
      {!pinned && atCap && <span className="text-fg-subtle text-xs">4 buttons max</span>}
      {!pinned && !atCap && !skill.enabled && (
        <span className="text-fg-subtle text-xs">Enable it first</span>
      )}
      {error !== null && <span className="text-danger text-xs">{error}</span>}
    </div>
  );
}

/** PRD §5 F3 AC3: memories are viewable and deletable here. */
function MemoriesSection({ memories, onDeleteMemory }: LibraryProps) {
  return (
    <Field label="Memories" hint="Facts you confirmed. Add one with /remember in the composer.">
      {memories === undefined ? (
        <Spinner className="text-fg-subtle" />
      ) : memories.length === 0 ? (
        <p className="text-fg-subtle text-xs">Nothing remembered yet.</p>
      ) : (
        <ul className="border-border divide-border divide-y rounded-lg border">
          {memories.map((m) => (
            <li key={m._id} className="flex items-start gap-2 px-3 py-2">
              <p className="text-fg min-w-0 flex-1 text-sm">{m.text}</p>
              <Button variant="ghost" size="iconSm" aria-label="Forget" onClick={() => onDeleteMemory(m._id)}>
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Field>
  );
}
