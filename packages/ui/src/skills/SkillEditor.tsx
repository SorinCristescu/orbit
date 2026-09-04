"use client";

import { useEffect, useState } from "react";
import { RotateCcw, Save } from "lucide-react";
import type { Id } from "@orbit/backend/dataModel";
import { composeSkillFile, starterFields } from "@orbit/backend/skillTemplate";
import { MODELS } from "../chat/ModelPicker";
import { Button } from "../components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../components/ui/Dialog";
import { Spinner } from "../state/Spinner";
import { useSkillActions, useSkillDetail } from "../hooks/useSkills";
import { useCollections } from "../hooks/useKnowledge";

interface Draft {
  name: string;
  slug: string;
  description: string;
  model: string;
  autoActivate: boolean;
  /** Collection *name*, matching the `knowledge:` frontmatter key. */
  knowledge: string;
  /** Tool ids, matching the `tools:` frontmatter key. */
  tools: string[];
  body: string;
}

/**
 * Read and edit a skill, or write one from the template.
 *
 * Saving composes the same `.md` an upload produces and goes through the same
 * action, so validation, checksum, version bump and revert are shared with the
 * file path rather than reimplemented here.
 */
export function SkillEditor({
  skillId,
  creating,
  onClose,
}: {
  skillId: Id<"skills"> | null;
  creating: boolean;
  onClose: () => void;
}) {
  const detail = useSkillDetail(skillId);
  const collections = useCollections();
  const actions = useSkillActions();

  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const open = creating || skillId !== null;

  useEffect(() => {
    if (!open) {
      setDraft(null);
      setError(null);
      return;
    }
    if (creating) {
      const starter = starterFields("");
      setDraft({
        name: "",
        slug: "",
        description: "",
        model: "",
        autoActivate: false,
        knowledge: "",
        tools: [],
        body: starter.body,
      });
      return;
    }
    if (detail === undefined || detail === null) return;
    setDraft({
      name: detail.name,
      slug: detail.slug,
      description: detail.description,
      model: detail.preferredModel ?? "",
      autoActivate: detail.autoActivate,
      knowledge:
        (collections ?? []).find((c) => c._id === detail.collectionId)?.name ?? "",
      tools: [...(detail.tools ?? [])],
      body: detail.body,
    });
  }, [open, creating, detail, collections]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((d) => (d === null ? d : { ...d, [key]: value }));

  const save = async () => {
    if (draft === null) return;
    setSaving(true);
    setError(null);
    try {
      await actions.upload({
        text: composeSkillFile({
          name: draft.name,
          slug: draft.slug,
          description: draft.description,
          ...(draft.model === "" ? {} : { model: draft.model }),
          autoActivate: draft.autoActivate,
          ...(draft.knowledge === "" ? {} : { knowledge: draft.knowledge }),
          ...(draft.tools.length === 0 ? {} : { tools: draft.tools.join(", ") }),
          body: draft.body,
        }),
      });
      onClose();
    } catch (e) {
      const data = (e as { data?: { message?: string } }).data;
      setError(data?.message ?? "Could not save that skill.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !saving && onClose()}>
      <DialogContent className="flex max-h-[88vh] max-w-3xl flex-col p-0">
        <div className="border-border border-b px-5 py-4">
          <DialogTitle className="text-fg text-sm font-semibold">
            {creating ? "New skill" : (detail?.name ?? "Skill")}
          </DialogTitle>
          <DialogDescription className="text-fg-subtle text-xs">
            {creating
              ? "The description is what tells Claude when to reach for this. The body stays in context for the rest of the thread, so keep it short."
              : detail === undefined
                ? "Loading…"
                : `/${detail?.slug ?? ""} · v${detail?.version ?? 1}`}
          </DialogDescription>
        </div>

        {draft === null ? (
          <div className="flex justify-center py-16">
            <Spinner className="text-fg-subtle" />
          </div>
        ) : (
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Name">
                <input
                  value={draft.name}
                  onChange={(e) => set("name", e.target.value)}
                  maxLength={80}
                  className={INPUT}
                />
              </Field>
              <Field
                label="Slug"
                hint={creating ? "Lowercase, used as /slug" : "Changing this creates a new skill"}
              >
                <input
                  value={draft.slug}
                  onChange={(e) => set("slug", e.target.value.toLowerCase())}
                  disabled={!creating}
                  placeholder="review"
                  className={INPUT}
                />
              </Field>
            </div>

            <Field
              label="Description"
              hint="One sentence, from the situation the user is in. This is what triggers the skill."
            >
              <textarea
                value={draft.description}
                onChange={(e) => set("description", e.target.value)}
                rows={2}
                maxLength={600}
                className={`${INPUT} resize-none`}
              />
            </Field>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Model" hint="Optional. Used when this skill opens a thread.">
                <select
                  value={draft.model}
                  onChange={(e) => set("model", e.target.value)}
                  className={INPUT}
                >
                  <option value="">Default</option>
                  {MODELS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </Field>
              {/* Saved as a `knowledge:` line in the file, not as a side effect
                  of the dropdown — the skill declares its own knowledge, so a
                  file dragged in from elsewhere carries it too. */}
              <Field label="Knowledge" hint="Search only this collection while the skill is on.">
                <select
                  value={draft.knowledge}
                  onChange={(e) => set("knowledge", e.target.value)}
                  className={INPUT}
                >
                  <option value="">Whole library</option>
                  {(collections ?? []).map((c) => (
                    <option key={c._id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>

            <Field
              label="Tools"
              hint="Turned on automatically whenever this skill is active, unless the thread overrides it."
            >
              <div className="flex flex-wrap gap-4">
                {SKILL_TOOLS.map((tool) => (
                  <label
                    key={tool.id}
                    className="text-fg-subtle flex items-center gap-1.5 text-xs"
                  >
                    <input
                      type="checkbox"
                      checked={draft.tools.includes(tool.id)}
                      onChange={(e) =>
                        set(
                          "tools",
                          e.target.checked
                            ? [...draft.tools, tool.id]
                            : draft.tools.filter((t) => t !== tool.id),
                        )
                      }
                      className="accent-accent size-3.5"
                    />
                    {tool.label}
                  </label>
                ))}
              </div>
            </Field>

            <label className="text-fg-subtle flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={draft.autoActivate}
                onChange={(e) => set("autoActivate", e.target.checked)}
                className="accent-accent size-3.5"
              />
              Let Claude turn this on by itself when a message looks relevant
            </label>

            <Field label="Instructions">
              <textarea
                value={draft.body}
                onChange={(e) => set("body", e.target.value)}
                rows={18}
                spellCheck={false}
                className={`${INPUT} font-mono text-xs leading-relaxed`}
              />
            </Field>

            {error !== null && <p className="text-danger text-sm">{error}</p>}
          </div>
        )}

        <div className="border-border bg-raised flex items-center justify-between gap-2 rounded-b-xl border-t px-5 py-3">
          <div>
            {detail?.hasPreviousVersion === true && skillId !== null && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void actions.revert({ skillId })}
                disabled={saving}
              >
                <RotateCcw /> Revert to previous
              </Button>
            )}
          </div>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void save()} disabled={saving || draft === null}>
              {saving ? <Spinner className="size-3.5" /> : <Save />}
              {creating ? "Create skill" : "Save"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Ids must match the backend registry in model/tools.ts. */
const SKILL_TOOLS = [
  { id: "web_search", label: "Web search" },
  { id: "web_fetch", label: "Read pages" },
] as const;

const INPUT =
  "border-border bg-canvas text-fg placeholder:text-fg-subtle focus:border-border-strong w-full rounded-lg border px-2.5 py-2 text-sm outline-none focus:ring-2 focus:ring-(--ring) disabled:opacity-60";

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
    <div className="space-y-1">
      <p className="text-fg text-xs font-medium">{label}</p>
      {hint !== undefined && <p className="text-fg-subtle text-xs">{hint}</p>}
      {children}
    </div>
  );
}
