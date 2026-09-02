"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RecordedAudio } from "../platform/types";

const MIME = "audio/webm;codecs=opus";

/**
 * In-window dictation (PRD §5 F6): getUserMedia → MediaRecorder → WebM/Opus.
 * Batch Scribe accepts WebM, so no PCM path exists until P6 realtime
 * (PLAN §4.12). The stream is stopped on every exit so the OS mic indicator
 * never stays lit.
 */
export function useRecorder() {
  const [isRecording, setIsRecording] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const startedAt = useRef(0);

  const release = () => {
    recorder.current?.stream.getTracks().forEach((t) => t.stop());
    recorder.current = null;
  };

  const start = useCallback(async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream, MediaRecorder.isTypeSupported(MIME) ? { mimeType: MIME } : {});
      chunks.current = [];
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.current.push(e.data);
      };
      rec.start(250);
      recorder.current = rec;
      startedAt.current = Date.now();
      setIsRecording(true);
    } catch (e) {
      setError(
        e instanceof DOMException && e.name === "NotAllowedError"
          ? "Microphone access was denied."
          : "Could not start the microphone.",
      );
    }
  }, []);

  const stop = useCallback(async (): Promise<RecordedAudio | null> => {
    const rec = recorder.current;
    if (rec === null) return null;
    const durationMs = Date.now() - startedAt.current;
    await new Promise<void>((resolve) => {
      rec.onstop = () => resolve();
      rec.stop();
    });
    release();
    setIsRecording(false);
    const blob = new Blob(chunks.current, { type: rec.mimeType || MIME });
    chunks.current = [];
    if (blob.size === 0) return null;
    return { bytes: new Uint8Array(await blob.arrayBuffer()), mimeType: blob.type, durationMs };
  }, []);

  useEffect(() => release, []);

  return { isRecording, error, start, stop };
}
