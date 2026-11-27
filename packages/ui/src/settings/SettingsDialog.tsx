"use client";

import { VoiceSection } from "./VoiceSection";

import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import type { Doc, Id } from "@orbit/backend/dataModel";
import type { ModelId } from "@orbit/backend/models";
import { cn } from "../lib/cn";
import { Button } from "../components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../components/ui/Dialog";
import { MODELS } from "../chat/ModelPicker";
import { Spinner } from "../state/Spinner";
import { HotkeysSection } from "./HotkeysSection";

type Preferences = Doc<"users">["preferences"];

export interface MemoryRow {
  readonly _id: Id<"memories">;
  readonly text: string;
  readonly confirmedAt: number;
}

export interface LibraryProps {
  readonly memories: readonly MemoryRow[] | undefined;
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
  { id: "ro-en", label: "RO + EN", hint: "Romanian first, English alongside it" },
  { id: "auto", label: "Auto", hint: "Detects any language" },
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

            <Field label="Dictation language" hint="RO + EN handles Romanian/English code-switching best.">
              <SegmentedGroup
                options={LANGUAGES}
                value={draft.sttLanguage}
                onChange={(sttLanguage) =>
                  setDraft({ ...draft, sttLanguage: sttLanguage as SttLanguage })
                }
              />
            </Field>

            <VoiceSection
              voiceId={draft.ttsVoiceId}
              onChange={(ttsVoiceId) => setDraft({ ...draft, ttsVoiceId })}
            />

            <Field
              label="Dictation keyterms"
              hint="Names and jargon the transcriber should get right, on top of your own skill, collection and document names. One per line."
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
