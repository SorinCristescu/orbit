"use client";

import { useCallback } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@orbit/backend/api";
import type { Id } from "@orbit/backend/dataModel";
import { useUploadBlob } from "./useImageUpload";

export function useCollections() {
  return useQuery(api.knowledge.listCollections, {});
}

export function useDocuments() {
  return useQuery(api.knowledge.listDocuments, {});
}

export function useDocumentDetail(documentId: Id<"documents"> | null) {
  return useQuery(
    api.knowledge.documentDetail,
    documentId === null ? "skip" : { documentId },
  );
}

export function useKnowledgeUsage() {
  return useQuery(api.knowledge.usage, {});
}

export function useKnowledgeActions() {
  return {
    createCollection: useMutation(api.knowledge.createCollection),
    renameCollection: useMutation(api.knowledge.renameCollection),
    removeCollection: useMutation(api.knowledge.removeCollection),
    removeDocument: useMutation(api.knowledge.removeDocument),
    setDocumentCollection: useMutation(api.knowledge.setDocumentCollection),
    retryDocument: useAction(api.knowledge.retryDocument),
  };
}

/** What the file extension tells us, since browsers lie about MIME for .md. */
function fileTypeOf(name: string): "pdf" | "md" | "docx" | "txt" | null {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (ext === "pdf") return "pdf";
  if (ext === "md" || ext === "markdown") return "md";
  if (ext === "docx") return "docx";
  if (ext === "txt" || ext === "text") return "txt";
  return null;
}

/**
 * Upload then register. The mutation schedules ingestion and returns, so the
 * caller never waits on embedding — the row's `status` carries the rest, and
 * the list is a reactive query, so progress arrives without polling.
 */
export function useUploadDocument() {
  const upload = useUploadBlob();
  const register = useMutation(api.knowledge.registerDocument);

  return useCallback(
    async (file: File, collectionId: Id<"collections"> | null): Promise<string | null> => {
      const fileType = fileTypeOf(file.name);
      if (fileType === null) return `${file.name}: unsupported file type.`;
      try {
        const storageId = await upload(file);
        await register({
          storageId,
          title: file.name.replace(/\.[^.]+$/, ""),
          fileType,
          sizeBytes: file.size,
          ...(collectionId === null ? {} : { collectionId }),
        });
        return null;
      } catch (error) {
        const data = (error as { data?: { message?: string } }).data;
        return data?.message ?? `Could not upload ${file.name}.`;
      }
    },
    [upload, register],
  );
}
