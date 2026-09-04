"use client";

import { useCallback } from "react";
import { useMutation } from "convex/react";
import { api } from "@orbit/backend/api";
import type { Id } from "@orbit/backend/dataModel";
import type { CapturedImage } from "../platform/types";

export interface ImageBlock {
  readonly type: "image";
  readonly storageId: Id<"_storage">;
  readonly mimeType: string;
  readonly width: number;
  readonly height: number;
}

const WEBP_QUALITY = 0.82;

/**
 * PRD §5 F4 pipeline tail: WebP q82 → Convex storage → image block. The
 * shell hands over raw pixels (PNG from Electron, whose NativeImage has no
 * WebP encoder); the browser's own canvas encoder does the transcode so no
 * shell needs a native image library.
 */
async function toWebp(image: CapturedImage): Promise<Blob> {
  const source = new Blob([image.bytes as BlobPart], { type: image.mimeType });
  if (typeof OffscreenCanvas === "undefined") return source;
  const bitmap = await createImageBitmap(source);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
  bitmap.close();
  return await canvas.convertToBlob({ type: "image/webp", quality: WEBP_QUALITY });
}

/** One blob → one Convex storage id. Shared by screenshots and dictation clips. */
export function useUploadBlob() {
  const generateUploadUrl = useMutation(api.files.generateUploadUrl);
  return useCallback(
    async (blob: Blob): Promise<Id<"_storage">> => {
      const uploadUrl = await generateUploadUrl({});
      const res = await fetch(uploadUrl, {
        method: "POST",
        // An empty `blob.type` becomes a blank Content-Type, which Convex
        // rejects with a 400 — and a MediaRecorder does not always report one.
        ...(blob.type === "" ? {} : { headers: { "Content-Type": blob.type } }),
        body: blob,
      });
      if (!res.ok) {
        // The type and size are the diagnosis; the status alone never was.
        throw new Error(
          `Upload failed (${res.status}): ${blob.size} bytes, type "${blob.type || "none"}".`,
        );
      }
      const { storageId } = (await res.json()) as { storageId: Id<"_storage"> };
      return storageId;
    },
    [generateUploadUrl],
  );
}

export function useImageUpload() {
  const upload = useUploadBlob();
  return useCallback(
    async (image: CapturedImage): Promise<ImageBlock> => {
      const blob = await toWebp(image);
      const storageId = await upload(blob);
      return { type: "image", storageId, mimeType: blob.type, width: image.width, height: image.height };
    },
    [upload],
  );
}
