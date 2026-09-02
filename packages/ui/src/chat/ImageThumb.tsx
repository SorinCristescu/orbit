"use client";

import { useQuery } from "convex/react";
import { api } from "@orbit/backend/api";
import type { Id } from "@orbit/backend/dataModel";
import { Camera } from "lucide-react";
import { cn } from "../lib/cn";

/**
 * Storage URLs are minted on read (files.getUrl) and never stored. A purged
 * blob (PRD §10, 180 days) renders as a labelled placeholder, not a broken img.
 */
export function ImageThumb({
  storageId,
  width,
  height,
  className,
}: {
  storageId: Id<"_storage">;
  width: number;
  height: number;
  className?: string;
}) {
  const url = useQuery(api.files.getUrl, { storageId });
  const label = `${width}×${height}`;

  if (url === undefined) {
    return <div className={cn("bg-bubble animate-pulse rounded-lg", className)} aria-label="Loading image" />;
  }
  if (url === null) {
    return (
      <div className={cn("border-border bg-bubble text-fg-muted flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs", className)}>
        <Camera className="size-3.5" /> {label} · expired
      </div>
    );
  }
  return (
    <img
      src={url}
      alt={`Screenshot ${label}`}
      width={width}
      height={height}
      className={cn("border-border max-h-64 w-auto max-w-full rounded-lg border object-contain", className)}
    />
  );
}
