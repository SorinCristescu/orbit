"use client";

import { BookOpen } from "lucide-react";
import { EmptyState } from "../state/EmptyState";

/**
 * The second brain lands here (PRD §4): collections, uploads with live
 * ingestion status, per-document type and size, and a capacity gauge against
 * the Convex storage ceilings. The screen exists now so the navigation is
 * settled before the feature arrives.
 */
export function KnowledgeView() {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="border-border/60 flex h-11 shrink-0 items-center gap-2 border-b px-4 sm:px-6">
        <h1 className="text-fg flex-1 text-sm font-medium">Knowledge</h1>
      </header>

      <div className="mx-auto flex w-full max-w-(--container-content) flex-1 items-center justify-center px-4 py-6 sm:px-6">
        <EmptyState
          icon={<BookOpen />}
          title="Not built yet"
          description="Upload PDFs, Markdown and Word documents, and answers will be grounded in them with sources cited. Coming in the next milestone."
        />
      </div>
    </div>
  );
}
