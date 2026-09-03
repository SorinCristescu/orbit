"use client";

import { useEffect, useRef, useState } from "react";
import { Plus, RotateCcw, Sparkles, Trash2, Upload } from "lucide-react";
import type { Id } from "@orbit/backend/dataModel";
import { Button } from "../components/ui/Button";
import { EmptyState } from "../state/EmptyState";
import { Spinner } from "../state/Spinner";
import { MAX_BUTTONS, MAX_LABEL_LENGTH } from "./constants";
import { SkillEditor } from "./SkillEditor";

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

export interface SkillsViewProps {
  readonly skills: readonly SkillRow[] | undefined;
  /** Resolves to an error message to show, or null on success. */
  readonly onUpload: (text: string) => Promise<string | null>;
  readonly onRevert: (id: Id<"skills">) => void;
  readonly onToggleEnabled: (id: Id<"skills">, enabled: boolean) => void;
  /** `null` unpins. Resolves to an error message, or null on success. */
  readonly onSetButton: (id: Id<"skills">, label: string | null) => Promise<string | null>;
  readonly onDelete: (id: Id<"skills">) => void;
}

/**
 * Skills get a screen rather than a section in a modal: a library you curate is
 * not a preference you flip. The room also lets each skill show what it does,
 * which the cramped settings row could only truncate.
 */
export function SkillsView({
  skills,
  onUpload,
  onRevert,
  onToggleEnabled,
  onSetButton,
  onDelete,
}: SkillsViewProps) {
  const input = useRef<HTMLInputElement>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<Id<"skills"> | null>(null);
  const [creating, setCreating] = useState(false);

  const pinnedCount = (skills ?? []).filter((s) => s.buttonLabel !== undefined).length;

  const pick = async (file: File | undefined) => {
    if (file === undefined) return;
    setBusy(true);
    setUploadError(await onUpload(await file.text()));
    setBusy(false);
    if (input.current !== null) input.current.value = "";
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="border-border/60 flex h-11 shrink-0 items-center gap-2 border-b px-4 sm:px-6">
        <h1 className="text-fg flex-1 text-sm font-medium">Skills</h1>
        <span className="text-fg-subtle text-xs">
          {pinnedCount} of {MAX_BUTTONS} shown as buttons
        </span>
      </header>

      <div className="mx-auto w-full max-w-(--container-content) flex-1 overflow-y-auto px-4 py-6 sm:px-6">
        <div className="flex items-start justify-between gap-4">
          <p className="text-fg-muted max-w-prose text-sm">
            Markdown with frontmatter. Type <code className="text-fg">/slug</code> in the composer
            to activate one, or pin up to {MAX_BUTTONS} as buttons on the new-thread screen.
          </p>
          <div className="flex shrink-0 gap-2">
            <Button variant="primary" size="sm" onClick={() => setCreating(true)}>
              <Plus /> New skill
            </Button>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => input.current?.click()}>
              {busy ? <Spinner className="size-3.5" /> : <Upload />} Upload
            </Button>
          </div>
        </div>

        <input
          ref={input}
          type="file"
          accept=".md,text/markdown"
          className="hidden"
          onChange={(e) => void pick(e.target.files?.[0])}
        />

        {skills === undefined ? (
          <div className="flex justify-center py-12">
            <Spinner className="text-fg-subtle" />
          </div>
        ) : skills.length === 0 ? (
          <div className="mt-6">
            <EmptyState
              title="No skills yet"
              description="Start from a template, or upload a .md file with name, slug and description in its frontmatter."
              action={
                <Button variant="primary" size="sm" onClick={() => setCreating(true)}>
                  <Plus /> New skill
                </Button>
              }
            />
          </div>
        ) : (
          <ul className="border-border divide-border mt-6 divide-y rounded-lg border">
            {skills.map((skill) => (
              <SkillItem
                key={skill._id}
                skill={skill}
                atCap={pinnedCount >= MAX_BUTTONS}
                onOpen={() => setEditing(skill._id)}
                onSetButton={(label) => onSetButton(skill._id, label)}
                onToggleEnabled={(enabled) => onToggleEnabled(skill._id, enabled)}
                onRevert={() => onRevert(skill._id)}
                onDelete={() => onDelete(skill._id)}
              />
            ))}
          </ul>
        )}

        {uploadError !== null && <p className="text-danger mt-3 text-sm">{uploadError}</p>}
      </div>

      <SkillEditor
        skillId={editing}
        creating={creating}
        onClose={() => {
          setEditing(null);
          setCreating(false);
        }}
      />
    </div>
  );
}

function SkillItem({
  skill,
  atCap,
  onOpen,
  onSetButton,
  onToggleEnabled,
  onRevert,
  onDelete,
}: {
  skill: SkillRow;
  atCap: boolean;
  onOpen: () => void;
  onSetButton: (label: string | null) => Promise<string | null>;
  onToggleEnabled: (enabled: boolean) => void;
  onRevert: () => void;
  onDelete: () => void;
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

  // Debounced like the composer draft: one mutation per keystroke would be a
  // write per character, echoed to every other device.
  useEffect(() => {
    if (!pinned || label === lastRemote.current) return;
    const timer = setTimeout(() => {
      lastRemote.current = label;
      void onSetButton(label).then(setError);
    }, 400);
    return () => clearTimeout(timer);
  }, [label, pinned, onSetButton]);

  const togglePinned = async (checked: boolean) => {
    setError(null);
    lastRemote.current = checked ? skill.name : "";
    setLabel(checked ? skill.name : "");
    setError(await onSetButton(checked ? skill.name : null));
  };

  return (
    <li className="px-4 py-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={onOpen}
            className="text-fg hover:text-accent block text-left text-sm font-medium"
          >
            {skill.name}{" "}
            <span className="text-fg-subtle font-normal">
              /{skill.slug} · v{skill.version}
              {skill.autoActivate ? " · auto" : ""}
            </span>
          </button>
          <p className="text-fg-muted mt-0.5 text-sm">{skill.description}</p>
        </div>
        {skill.hasPreviousVersion && (
          <Button variant="ghost" size="iconSm" aria-label={`Revert ${skill.name}`} onClick={onRevert}>
            <RotateCcw />
          </Button>
        )}
        <Button variant="ghost" size="iconSm" aria-label={`Delete ${skill.name}`} onClick={onDelete}>
          <Trash2 />
        </Button>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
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
            onChange={(e) => void togglePinned(e.target.checked)}
            className="accent-accent size-3.5"
          />
          <Sparkles className="size-3" aria-hidden />
          Show as button
        </label>
        {pinned && (
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            maxLength={MAX_LABEL_LENGTH}
            aria-label={`Button label for ${skill.name}`}
            placeholder={skill.name}
            className="border-border bg-canvas text-fg focus:border-border-strong w-44 rounded-md border px-2 py-1 text-xs outline-none focus:ring-2 focus:ring-(--ring)"
          />
        )}
        {!pinned && atCap && (
          <span className="text-fg-subtle text-xs">{MAX_BUTTONS} buttons max</span>
        )}
        {!pinned && !atCap && !skill.enabled && (
          <span className="text-fg-subtle text-xs">Enable it first</span>
        )}
        {error !== null && <span className="text-danger text-xs">{error}</span>}
      </div>
    </li>
  );
}
