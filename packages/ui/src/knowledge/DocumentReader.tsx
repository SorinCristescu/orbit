"use client";

import { ExternalLink } from "lucide-react";
import type { Id } from "@orbit/backend/dataModel";
import { Button } from "../components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../components/ui/Dialog";
import { Spinner } from "../state/Spinner";
import { useDocumentDetail } from "../hooks/useKnowledge";

/**
 * Shows the text as it was indexed, split at the chunk boundaries retrieval
 * will actually use — not a rendering of the original file. For a PDF read as
 * images this is the only place a bad transcription is visible before it starts
 * quietly degrading answers.
 */
export function DocumentReader({
  documentId,
  onClose,
}: {
  documentId: Id<"documents"> | null;
  onClose: () => void;
}) {
  const detail = useDocumentDetail(documentId);

  return (
    <Dialog open={documentId !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[80vh] max-w-3xl flex-col p-0">
        <div className="border-border flex items-start gap-3 border-b px-5 py-4">
          <div className="min-w-0 flex-1">
            <DialogTitle className="text-fg truncate text-sm font-semibold">
              {detail?.title ?? "Document"}
            </DialogTitle>
            <DialogDescription className="text-fg-subtle text-xs">
              {detail === undefined
                ? "Loading…"
                : detail === null
                  ? "Not found."
                  : `${detail.chunks.length} ${detail.chunks.length === 1 ? "chunk" : "chunks"} as indexed${
                      detail.extraction === "vision" ? " · pages read as images" : ""
                    }`}
            </DialogDescription>
          </div>
          {detail?.originalUrl != null && (
            <Button variant="outline" size="sm" asChild>
              <a href={detail.originalUrl} target="_blank" rel="noreferrer">
                <ExternalLink /> Original
              </a>
            </Button>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {detail === undefined ? (
            <div className="flex justify-center py-12">
              <Spinner className="text-fg-subtle" />
            </div>
          ) : detail === null || detail.chunks.length === 0 ? (
            <p className="text-fg-muted text-sm">
              {detail?.status === "ready"
                ? "No text was extracted from this document."
                : "Nothing indexed yet."}
            </p>
          ) : (
            <div className="space-y-4">
              {detail.chunks.map((chunk) => (
                <div key={chunk.order}>
                  <p className="text-fg-subtle mb-1 text-xs">Chunk {chunk.order + 1}</p>
                  <pre className="border-border bg-canvas text-fg overflow-x-auto rounded-lg border px-3 py-2 text-sm whitespace-pre-wrap">
                    {chunk.text}
                  </pre>
                </div>
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
