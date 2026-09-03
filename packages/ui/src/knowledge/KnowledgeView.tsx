"use client";

import { useEffect, useRef, useState } from "react";
import { AlertCircle, BookOpen, FolderPlus, RotateCcw, Trash2, Upload } from "lucide-react";
import type { Id } from "@orbit/backend/dataModel";
import { cn } from "../lib/cn";
import { Button } from "../components/ui/Button";
import { EmptyState } from "../state/EmptyState";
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

  const visible = (documents ?? []).filter((d) =>
    selected === null ? true : d.collectionId === selected,
  );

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

      <div className="mx-auto w-full max-w-(--container-content) flex-1 overflow-y-auto px-4 py-6 sm:px-6">
        <div className="flex items-start justify-between gap-4">
          <p className="text-fg-muted max-w-prose text-sm">
            PDF, Word, Markdown and text files are searchable from any thread. Answers cite the
            documents they came from.
          </p>
          <div className="flex shrink-0 gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                const name = window.prompt("Collection name");
                if (name !== null && name.trim().length > 0) {
                  void actions.createCollection({ name });
                }
              }}
            >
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

        {usage !== undefined && <Capacity usage={usage} plan={plan} onPlanChange={choosePlan} />}

        {collections !== undefined && collections.length > 0 && (
          <div className="mt-5 flex flex-wrap items-center gap-1.5">
            <Chip active={selected === null} onClick={() => setSelected(null)}>
              All
            </Chip>
            {collections.map((collection) => (
              <Chip
                key={collection._id}
                active={selected === collection._id}
                onClick={() => setSelected(collection._id)}
                onRemove={() => void actions.removeCollection({ collectionId: collection._id })}
              >
                {collection.name}
              </Chip>
            ))}
          </div>
        )}

        {error !== null && <p className="text-danger mt-3 text-sm">{error}</p>}

        {documents === undefined ? (
          <div className="flex justify-center py-12">
            <Spinner className="text-fg-subtle" />
          </div>
        ) : visible.length === 0 ? (
          <div className="mt-6">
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
          </div>
        ) : (
          <ul className="border-border divide-border mt-5 divide-y rounded-lg border">
            {visible.map((doc) => (
              <DocumentItem
                key={doc._id}
                doc={doc}
                onRemove={() => void actions.removeDocument({ documentId: doc._id })}
                onRetry={() => void actions.retryDocument({ documentId: doc._id })}
              />
            ))}
          </ul>
        )}
      </div>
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
  onRemove,
  onRetry,
}: {
  doc: DocumentRow;
  onRemove: () => void;
  onRetry: () => void;
}) {
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-fg truncate text-sm font-medium">{doc.title}</p>
        <p className="text-fg-subtle mt-0.5 flex flex-wrap items-center gap-x-2 text-xs">
          <span className="border-border rounded border px-1 py-px uppercase">{doc.fileType}</span>
          <span>{formatBytes(doc.sizeBytes)}</span>
          {doc.chunkCount !== undefined && <span>· {doc.chunkCount} chunks</span>}
          {doc.indexBytes !== undefined && <span>· {formatBytes(doc.indexBytes)} indexed</span>}
          {doc.extraction === "vision" && (
            <span title="Read page by page by Claude, because there was no usable text layer">
              · read as images
            </span>
          )}
        </p>
        {doc.status === "error" && doc.error !== undefined && (
          <p className="text-danger mt-1 flex items-center gap-1 text-xs">
            <AlertCircle className="size-3 shrink-0" /> {doc.error}
          </p>
        )}
      </div>

      <Status status={doc.status} />
      {doc.status === "error" && (
        <Button variant="ghost" size="iconSm" aria-label={`Retry ${doc.title}`} onClick={onRetry}>
          <RotateCcw />
        </Button>
      )}
      <Button variant="ghost" size="iconSm" aria-label={`Delete ${doc.title}`} onClick={onRemove}>
        <Trash2 />
      </Button>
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

function Chip({
  active,
  onClick,
  onRemove,
  children,
}: {
  active: boolean;
  onClick: () => void;
  onRemove?: () => void;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs",
        active ? "border-accent text-accent" : "border-border text-fg-muted hover:text-fg",
      )}
    >
      <button type="button" onClick={onClick}>
        {children}
      </button>
      {onRemove !== undefined && (
        <button
          type="button"
          onClick={onRemove}
          aria-label="Delete collection"
          className="hover:text-danger"
        >
          ×
        </button>
      )}
    </span>
  );
}
