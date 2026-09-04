"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RecordedAudio } from "../platform/types";

const MIME = "audio/webm;codecs=opus";

/** Where the audio comes from. Only the stream differs; everything after is shared. */
export type CaptureSource = "mic" | "system";

/**
 * In-window dictation (PRD §5 F6): a stream → MediaRecorder → WebM/Opus →
 * batch Scribe.
 *
 * Both capture modes run through here. They differ only in which stream they
 * open — the microphone, or loopback of whatever the speakers are playing —
 * and everything downstream (upload, transcription, keyterms, the Romanian
 * diacritics pass, the stored clip) is identical. Two implementations of the
 * same pipeline would be two sets of bugs.
 *
 * The stream is stopped on every exit so the OS recording indicator never
 * stays lit.
 */
export function useRecorder() {
  const [isRecording, setIsRecording] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const startedAt = useRef(0);

  /**
   * Stopping a track that has already ended is not harmless on macOS loopback:
   * video and audio share one capture session, so ending one ends both, and the
   * second `stop()` reaches Chromium as "Failed to stop a stream that is
   * already stopped". Checking `readyState` keeps that out of the log — and
   * `release` runs both after a recording and on unmount, so it has to be safe
   * to call twice regardless.
   */
  const release = () => {
    recorder.current?.stream.getTracks().forEach((t) => {
      if (t.readyState === "live") t.stop();
    });
    recorder.current = null;
  };

  const start = useCallback(async (source: CaptureSource = "mic", loopback?: () => Promise<MediaStream>) => {
    setError(null);
    try {
      const stream =
        source === "system" && loopback !== undefined
          ? await loopback()
          : await navigator.mediaDevices.getUserMedia({ audio: true });
      if (stream.getAudioTracks().length === 0) {
        stream.getTracks().forEach((t) => {
          if (t.readyState === "live") t.stop();
        });
        setError("That capture produced no audio.");
        return false;
      }
      const rec = new MediaRecorder(stream, MediaRecorder.isTypeSupported(MIME) ? { mimeType: MIME } : {});
      chunks.current = [];
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.current.push(e.data);
      };
      rec.start(250);
      recorder.current = rec;
      startedAt.current = Date.now();
      setIsRecording(true);
      return true;
    } catch (e) {
      const denied = e instanceof DOMException && e.name === "NotAllowedError";
      setError(
        source === "system"
          ? denied
            ? "macOS denied the capture. Grant Screen Recording, then relaunch."
            : "Could not capture system audio. Restart the desktop app and retry."
          : denied
            ? "Microphone access was denied."
            : "Could not start the microphone.",
      );
      return false;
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
