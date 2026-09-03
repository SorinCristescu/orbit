"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  BookOpen,
  Folder,
  FolderPlus,
  Pencil,
  RotateCcw,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import type { Id } from "@orbit/backend/dataModel";
import { cn } from "../lib/cn";
import { Button } from "../components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../components/ui/Dialog";
import { EmptyState } from "../state/EmptyState";
import { DocumentReader } from "./DocumentReader";
import { Spinner } from "../state/Spinner";
import {
  useCollections,
  useDocuments,
  useKnowledgeActions,
  useKnowledgeUsage,
  useUploadDocument,
} from "../hooks/useKnowledge";
import {
  bars,
  binding,
  documentsRemaining,
  formatBytes,
  formatEmbedCost,
  PLAN_LABELS,
  type ConvexPlan,
} from "./capacity";

const PLAN_KEY = "orbit.convexPlan";

type DocumentRow = NonNullable<ReturnType<typeof useDocuments>>[number];

export function KnowledgeView() {
  const collections = useCollections();
  const documents = useDocuments();
  const usage = useKnowledgeUsage();
  const actions = useKnowledgeActions();
  const uploadDocument = useUploadDocument();

  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Id<"collections"> | null>(null);
  const [reading, setReading] = useState<Id<"documents"> | null>(null);
  const [search, setSearch] = useState("");
  // One editor for both: `id` null means "create", set means "rename".
  const [editing, setEditing] = useState<{ id: Id<"collections"> | null; name: string } | null>(
    null,
  );
  const [confirmCollectionDelete, setConfirmCollectionDelete] = useState<{
    id: Id<"collections">;
    name: string;
  } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{ id: Id<"documents">; title: string } | null>(
    null,
  );
  // The deployment cannot read its own billing tier, so the ceiling is a
  // per-device choice rather than a guess.
  const [plan, setPlan] = useState<ConvexPlan>("starter");

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(PLAN_KEY);
      if (stored === "starter" || stored === "professional") setPlan(stored);
    } catch {
      // Blocked site data: the default is the conservative one anyway.
    }
  }, []);

  const choosePlan = (next: ConvexPlan) => {
    setPlan(next);
    try {
      window.localStorage.setItem(PLAN_KEY, next);
    } catch {
      /* nothing to do */
    }
  };

  const upload = async (files: FileList | null) => {
    if (files === null || files.length === 0) return;
    setBusy(true);
    setError(null);
    for (const file of Array.from(files)) {
      const failure = await uploadDocument(file, selected);
      if (failure !== null) setError(failure);
    }
    setBusy(false);
    if (fileInput.current !== null) fileInput.current.value = "";
  };

  const selectedCollection = (collections ?? []).find((c) => c._id === selected);
  const term = search.trim().toLowerCase();
  const visible = (documents ?? [])
    .filter((d) => (selected === null ? true : d.collectionId === selected))
    .filter((d) => (term === "" ? true : d.title.toLowerCase().includes(term)));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="border-border/60 flex h-11 shrink-0 items-center gap-2 border-b px-4 sm:px-6">
        <h1 className="text-fg flex-1 text-sm font-medium">Knowledge</h1>
        {usage !== undefined && (
          <span className="text-fg-subtle text-xs">
            {usage.documents} {usage.documents === 1 ? "document" : "documents"} ·{" "}
            {usage.chunks} chunks
          </span>
        )}
      </header>

      <div className="mx-auto flex w-full min-h-0 max-w-(--container-content) flex-1 flex-col px-4 py-5 sm:px-6">
        {usage !== undefined && <Capacity usage={usage} plan={plan} onPlanChange={choosePlan} />}

        <p className="text-fg-muted mt-5 truncate text-sm">
          PDF, Word, Markdown and text files are searchable from any thread, with sources cited.
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <select
            value={selected ?? ""}
            onChange={(e) =>
              setSelected(e.target.value === "" ? null : (e.target.value as Id<"collections">))
            }
            aria-label="Filter by collection"
            className="border-border bg-canvas text-fg-muted rounded-md border px-2 py-1.5 text-xs"
          >
            <option value="">All collections</option>
            {(collections ?? []).map((collection) => (
              <option key={collection._id} value={collection._id}>
                {collection.name}
              </option>
            ))}
          </select>

          {selectedCollection !== undefined && (
            <>
              <Button
                variant="ghost"
                size="iconSm"
                aria-label={`Rename ${selectedCollection.name}`}
                onClick={() =>
                  setEditing({ id: selectedCollection._id, name: selectedCollection.name })
                }
              >
                <Pencil />
              </Button>
              <Button
                variant="ghost"
                size="iconSm"
                aria-label={`Delete ${selectedCollection.name}`}
                className="hover:text-danger"
                onClick={() =>
                  setConfirmCollectionDelete({
                    id: selectedCollection._id,
                    name: selectedCollection.name,
                  })
                }
              >
                <Trash2 />
              </Button>
            </>
          )}

          <div className="relative min-w-0 flex-1 sm:max-w-64">
            <Search className="text-fg-subtle pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by name"
              aria-label="Search documents by name"
              className="border-border bg-canvas text-fg placeholder:text-fg-subtle focus:border-border-strong w-full rounded-md border py-1.5 pr-2 pl-7 text-xs outline-none focus:ring-2 focus:ring-(--ring)"
            />
          </div>

          <div className="ml-auto flex shrink-0 gap-2">
            <Button variant="ghost" size="sm" onClick={() => setEditing({ id: null, name: "" })}>
              <FolderPlus /> New collection
            </Button>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => fileInput.current?.click()}>
              {busy ? <Spinner className="size-3.5" /> : <Upload />} Upload
            </Button>
          </div>
        </div>

        <input
          ref={fileInput}
          type="file"
          multiple
          accept=".md,.markdown,.txt,.pdf,.docx,text/markdown,text/plain,application/pdf"
          className="hidden"
          onChange={(e) => void upload(e.target.files)}
        />

        {error !== null && <p className="text-danger mt-3 text-sm">{error}</p>}

        {/* Only the list scrolls, so the gauge and the actions stay put. */}
        <div className="mt-4 min-h-0 flex-1 overflow-y-auto pb-4">
          {documents === undefined ? (
            <div className="flex justify-center py-12">
              <Spinner className="text-fg-subtle" />
            </div>
          ) : visible.length === 0 ? (
            <EmptyState
              icon={<BookOpen />}
              title={documents.length === 0 ? "Nothing here yet" : "Nothing in this collection"}
              description="Upload a PDF, Word, Markdown or text file and it becomes searchable from every thread."
              action={
                <Button variant="outline" size="sm" onClick={() => fileInput.current?.click()}>
                  <Upload /> Upload
                </Button>
              }
            />
          ) : (
            <ul className="border-border divide-border divide-y rounded-lg border">
              {visible.map((doc) => (
                <DocumentItem
                  key={doc._id}
                  doc={doc}
                  onOpen={() => setReading(doc._id)}
                  collections={collections ?? []}
                  onSetCollection={(collectionId) =>
                    void actions.setDocumentCollection({ documentId: doc._id, collectionId })
                  }
                  onRemove={() => setConfirmDelete({ id: doc._id, title: doc.title })}
                  onRetry={() => void actions.retryDocument({ documentId: doc._id })}
                />
              ))}
            </ul>
          )}
        </div>
      </div>

      <DocumentReader documentId={reading} onClose={() => setReading(null)} />

      {/* A real dialog rather than window.prompt: a native prompt blocks the
          whole renderer, which in a desktop shell freezes the app. */}
      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="max-w-sm p-0" showClose={false}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const name = (editing?.name ?? "").trim();
              if (editing !== null && name.length > 0) {
                if (editing.id === null) void actions.createCollection({ name });
                else void actions.renameCollection({ collectionId: editing.id, name });
              }
              setEditing(null);
            }}
          >
            <div className="border-border border-b px-5 py-4">
              <DialogTitle className="text-fg text-sm font-semibold">
                {editing?.id === null ? "New collection" : "Rename collection"}
              </DialogTitle>
              <DialogDescription className="text-fg-subtle text-xs">
                {editing?.id === null
                  ? "A folder for documents. A thread can search one collection instead of everything."
                  : "Only the label changes — the documents filed here stay where they are."}
              </DialogDescription>
            </div>
            <div className="px-5 py-4">
              <input
                value={editing?.name ?? ""}
                onChange={(e) =>
                  setEditing((c) => (c === null ? c : { ...c, name: e.target.value }))
                }
                placeholder="Contracts"
                aria-label="Collection name"
                autoFocus
                maxLength={60}
                className="border-border bg-canvas text-fg placeholder:text-fg-subtle focus:border-border-strong w-full rounded-lg border px-2.5 py-2 text-sm outline-none focus:ring-2 focus:ring-(--ring)"
              />
            </div>
            <div className="border-border bg-raised flex justify-end gap-2 rounded-b-xl border-t px-5 py-3">
              <Button type="button" variant="ghost" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={(editing?.name ?? "").trim() === ""}>
                {editing?.id === null ? "Create" : "Rename"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={confirmCollectionDelete !== null}
        onOpenChange={(open) => !open && setConfirmCollectionDelete(null)}
      >
        <DialogContent className="max-w-md p-0" showClose={false}>
          <div className="border-border border-b px-5 py-4">
            <DialogTitle className="text-fg text-sm font-semibold">
              Delete “{confirmCollectionDelete?.name ?? ""}”?
            </DialogTitle>
            <DialogDescription className="text-fg-muted text-sm">
              The documents in it are kept and stay searchable — they simply stop being filed
              here. Only the folder goes.
            </DialogDescription>
          </div>
          <div className="border-border bg-raised flex justify-end gap-2 rounded-b-xl border-t px-5 py-3">
            <Button variant="ghost" onClick={() => setConfirmCollectionDelete(null)} autoFocus>
              Cancel
            </Button>
            <Button
              variant="primary"
              className="bg-danger hover:bg-danger/90"
              onClick={() => {
                if (confirmCollectionDelete !== null) {
                  void actions.removeCollection({ collectionId: confirmCollectionDelete.id });
                  if (selected === confirmCollectionDelete.id) setSelected(null);
                }
                setConfirmCollectionDelete(null);
              }}
            >
              Delete collection
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={confirmDelete !== null}
        onOpenChange={(open) => !open && setConfirmDelete(null)}
      >
        <DialogContent className="max-w-md p-0" showClose={false}>
          <div className="border-border flex items-start gap-3 border-b px-6 py-5">
            <span className="bg-danger-soft text-danger flex size-9 shrink-0 items-center justify-center rounded-full">
              <Trash2 className="size-4" aria-hidden />
            </span>
            <div className="min-w-0 space-y-1">
              <DialogTitle className="text-fg text-base font-semibold tracking-tight">
                Delete this document?
              </DialogTitle>
              <DialogDescription className="text-fg-muted text-sm">
                This cannot be undone.
              </DialogDescription>
            </div>
          </div>
          <div className="space-y-3 px-6 py-5">
            <p className="text-fg truncate text-sm font-medium">“{confirmDelete?.title ?? ""}”</p>
            <p className="text-fg-muted text-sm leading-relaxed">
              The file and everything indexed from it are deleted permanently. Threads that already
              cited it keep their answers.
            </p>
          </div>
          <div className="border-border bg-raised flex justify-end gap-2 rounded-b-xl border-t px-6 py-4">
            <Button variant="outline" onClick={() => setConfirmDelete(null)} autoFocus>
              Cancel
            </Button>
            <Button
              variant="primary"
              className="bg-danger hover:bg-danger/90"
              onClick={() => {
                if (confirmDelete !== null) {
                  void actions.removeDocument({ documentId: confirmDelete.id });
                }
                setConfirmDelete(null);
              }}
            >
              Delete permanently
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Capacity({
  usage,
  plan,
  onPlanChange,
}: {
  usage: { documents: number; databaseBytes: number; indexBytes: number; fileBytes: number };
  plan: ConvexPlan;
  onPlanChange: (plan: ConvexPlan) => void;
}) {
  const all = bars(usage, plan);
  const worst = binding(all);
  const remaining = documentsRemaining(usage, plan);

  return (
    <section className="border-border bg-raised mt-5 rounded-lg border p-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-fg text-sm font-medium">Storage</h2>
          <p className="text-fg-subtle mt-0.5 text-xs">
            {worst === undefined || worst.used === 0
              ? "Nothing stored yet."
              : remaining === undefined
                ? `Plenty of room. ${worst.label} is the closest ceiling, under ${Math.max(1, Math.round(worst.ratio * 100))}%.`
                : `${worst.label} is the closest ceiling at ${Math.round(worst.ratio * 100)}% — roughly ${remaining} more documents.`}
          </p>
        </div>
        <select
          value={plan}
          onChange={(e) => onPlanChange(e.target.value as ConvexPlan)}
          aria-label="Convex plan"
          className="border-border bg-canvas text-fg-muted shrink-0 rounded-md border px-2 py-1 text-xs"
        >
          {(Object.keys(PLAN_LABELS) as ConvexPlan[]).map((id) => (
            <option key={id} value={id}>
              {PLAN_LABELS[id]}
            </option>
          ))}
        </select>
      </div>

      <div className="mt-3 space-y-2">
        {all.map((bar) => (
          <div key={bar.key}>
            <div className="text-fg-subtle flex justify-between text-xs">
              <span>{bar.label}</span>
              <span>
                {formatBytes(bar.used)} / {formatBytes(bar.limit)}
              </span>
            </div>
            <div className="bg-canvas mt-1 h-1.5 overflow-hidden rounded-full">
              <div
                className={cn(
                  "h-full rounded-full transition-[width] duration-(--duration-slow)",
                  bar.level === "full"
                    ? "bg-danger"
                    : bar.level === "warn"
                      ? "bg-amber-500"
                      : "bg-accent",
                )}
                style={{ width: `${Math.min(100, Math.max(bar.ratio * 100, bar.used > 0 ? 1 : 0))}%` }}
              />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function DocumentItem({
  doc,
  onOpen,
  onRemove,
  onRetry,
  collections,
  onSetCollection,
}: {
  doc: DocumentRow;
  onOpen: () => void;
  onRemove: () => void;
  onRetry: () => void;
  collections: readonly { _id: Id<"collections">; name: string }[];
  onSetCollection: (collectionId: Id<"collections"> | null) => void;
}) {
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <button
          type="button"
          onClick={onOpen}
          className="text-fg hover:text-accent block max-w-full truncate text-left text-sm font-medium"
        >
          {doc.title}
        </button>
        <p className="text-fg-subtle mt-0.5 flex flex-wrap items-center gap-x-2 text-xs">
          <span className="border-border rounded border px-1 py-px uppercase">{doc.fileType}</span>
          <span>{formatBytes(doc.sizeBytes)}</span>
          {doc.chunkCount !== undefined && <span>· {doc.chunkCount} chunks</span>}
          {doc.indexBytes !== undefined && <span>· {formatBytes(doc.indexBytes)} indexed</span>}
          {doc.embedTokens !== undefined && doc.embedTokens > 0 && (
            <span>· {formatEmbedCost(doc.embedTokens)} to embed</span>
          )}
          {doc.extraction === "vision" && (
            <span title="Read page by page by Claude, because there was no usable text layer">
              · read as images
            </span>
          )}
        </p>

        {collections.length > 0 && (
          <label className="text-fg-subtle mt-1.5 flex items-center gap-1.5 text-xs">
            <Folder className="size-3" aria-hidden />
            <span className="sr-only">Collection for {doc.title}</span>
            <select
              value={doc.collectionId ?? ""}
              onChange={(e) =>
                onSetCollection(
                  e.target.value === "" ? null : (e.target.value as Id<"collections">),
                )
              }
              className="border-border bg-canvas text-fg-muted rounded border px-1.5 py-0.5 text-xs"
            >
              <option value="">No collection</option>
              {collections.map((collection) => (
                <option key={collection._id} value={collection._id}>
                  {collection.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {doc.status === "error" && doc.error !== undefined && (
          <p className="text-danger mt-1 flex items-center gap-1 text-xs">
            <AlertCircle className="size-3 shrink-0" /> {doc.error}
          </p>
        )}
      </div>

      {/* Status shares the title's line with the buttons rather than drifting
          down beside the metadata. */}
      <div className="flex shrink-0 items-center gap-1">
        <Status status={doc.status} />
        {doc.status === "error" && (
          <Button variant="ghost" size="iconSm" aria-label={`Retry ${doc.title}`} onClick={onRetry}>
            <RotateCcw />
          </Button>
        )}
        <Button variant="ghost" size="iconSm" aria-label={`Delete ${doc.title}`} onClick={onRemove}>
          <Trash2 />
        </Button>
      </div>
    </li>
  );
}

function Status({ status }: { status: DocumentRow["status"] }) {
  if (status === "ready") return <span className="text-fg-subtle shrink-0 text-xs">Ready</span>;
  if (status === "error") return <span className="text-danger shrink-0 text-xs">Failed</span>;
  return (
    <span className="text-fg-subtle flex shrink-0 items-center gap-1 text-xs">
      <Spinner className="size-3" />
      {status === "pending" ? "Queued" : "Processing"}
    </span>
  );
}

