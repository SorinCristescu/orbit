"use client";

import { useCallback } from "react";
import { useAction } from "convex/react";
import { api } from "@orbit/backend/api";
import type { Id } from "@orbit/backend/dataModel";
import type { RecordedAudio } from "../platform/types";
import { useUploadBlob } from "./useImageUpload";

export interface Transcript {
  readonly text: string;
  readonly audioStorageId: Id<"_storage">;
  readonly confidence?: number;
  readonly language?: string;
}

/** PRD §5 F6 tail: upload the clip, run Scribe v2 in an action, keep the storage id. */
export function useTranscribe() {
  const upload = useUploadBlob();
  const transcribe = useAction(api.elevenlabs.transcribe);

  return useCallback(
    async (audio: RecordedAudio): Promise<Transcript> => {
      const audioStorageId = await upload(new Blob([audio.bytes as BlobPart], { type: audio.mimeType }));
      const result = await transcribe({ storageId: audioStorageId });
      return {
        text: result.text,
        audioStorageId,
        ...(result.confidence === undefined ? {} : { confidence: result.confidence }),
        ...(result.detectedLanguage === undefined ? {} : { language: result.detectedLanguage }),
      };
    },
    [upload, transcribe],
  );
}

/**
 * Diacritics for text the user typed, on request.
 *
 * Separate from dictation on purpose: the transcription path corrects
 * automatically because the words were spoken, not written. Typed text is
 * only ever corrected when the user asks.
 */
export function useRestoreDiacritics() {
  return useAction(api.elevenlabs.restoreDiacritics);
}
