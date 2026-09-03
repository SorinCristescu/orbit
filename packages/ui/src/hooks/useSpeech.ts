"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useOrbitConfig } from "../platform/context";

type Status = "idle" | "loading" | "playing" | "paused";

const READ_ALOUD_KEY = "orbit.readAloudEnabled";

/**
 * Deliberately per-device, not a synced preference: read-aloud only makes
 * sense on the device with speakers you're listening to, so it lives in
 * localStorage instead of `user.preferences`.
 */
export function useReadAloudPreference() {
  const [enabled, setEnabled] = useState(
    () => typeof window !== "undefined" && window.localStorage.getItem(READ_ALOUD_KEY) === "1",
  );
  const toggle = useCallback(() => {
    setEnabled((was) => {
      const next = !was;
      window.localStorage.setItem(READ_ALOUD_KEY, next ? "1" : "0");
      return next;
    });
  }, []);
  return { enabled, toggle };
}

/**
 * PRD §5 F7: read aloud through the /tts proxy. Chromium can play an MP3
 * stream through MediaSource as chunks arrive, which is what gets audio out
 * in under 800 ms; browsers without MSE (iOS Safari) wait for the whole clip.
 * Code blocks are stripped server-side (F7 AC3).
 */
export function useSpeech() {
  const config = useOrbitConfig();
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const abort = useRef<AbortController | null>(null);

  const stop = useCallback(() => {
    abort.current?.abort();
    abort.current = null;
    const el = audio.current;
    if (el !== null) {
      el.pause();
      el.removeAttribute("src");
      el.load();
    }
    setStatus("idle");
  }, []);

  useEffect(() => stop, [stop]);

  const speak = useCallback(
    async (text: string, voiceId?: string) => {
      stop();
      setError(null);
      setStatus("loading");
      const controller = new AbortController();
      abort.current = controller;

      const el = audio.current ?? new Audio();
      audio.current = el;
      el.onended = () => setStatus("idle");
      el.onpause = () => setStatus((s) => (s === "playing" ? "paused" : s));
      el.onplay = () => setStatus("playing");

      try {
        const token = await config.getAuthToken();
        const res = await fetch(`${config.convexSiteUrl}/tts`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token ?? ""}` },
          // Only sent when auditioning a voice in Settings; otherwise the
          // server uses the saved preference.
          body: JSON.stringify({ text, ...(voiceId === undefined ? {} : { voiceId }) }),
          signal: controller.signal,
        });
        if (!res.ok || res.body === null) {
          const detail = (await res.json().catch(() => null)) as { message?: string } | null;
          throw new Error(detail?.message ?? "Could not generate audio.");
        }

        let streamed = false;
        if (typeof MediaSource !== "undefined" && MediaSource.isTypeSupported("audio/mpeg")) {
          const source = new MediaSource();
          el.src = URL.createObjectURL(source);
          // Some browser/media-stack configurations never fire `sourceopen` (seen with
          // no recent user gesture, or a media pipeline that's disabled/restricted) —
          // without a timeout this hangs forever with no error and no sound. Body is
          // still untouched at this point, so a timeout can fall back to the plain path.
          streamed = await new Promise<boolean>((resolve) => {
            const timer = setTimeout(() => resolve(false), 2500);
            source.addEventListener(
              "sourceopen",
              () => {
                clearTimeout(timer);
                resolve(true);
              },
              { once: true },
            );
          });
          if (streamed) {
            const buffer = source.addSourceBuffer("audio/mpeg");
            const reader = res.body.getReader();
            const idle = () =>
              buffer.updating ? new Promise<void>((r) => buffer.addEventListener("updateend", () => r(), { once: true })) : Promise.resolve();
            let started = false;
            let playError: unknown = null;
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              await idle();
              buffer.appendBuffer(value);
              if (!started) {
                started = true;
                // Chunks keep arriving regardless of playback outcome, so this is
                // deliberately not awaited here — the error is surfaced after the loop.
                el.play().catch((e: unknown) => (playError = e));
              }
            }
            await idle();
            if (source.readyState === "open") source.endOfStream();
            if (playError !== null) throw playError;
          }
        }
        if (!streamed) {
          el.src = URL.createObjectURL(await res.blob());
          // A hung play() promise (no audio device, blocked autoplay that never
          // settles) must not leave the UI stuck in "loading" with no feedback.
          await Promise.race([
            el.play(),
            new Promise((_, reject) => setTimeout(() => reject(new Error("Could not start playback.")), 4000)),
          ]);
        }
      } catch (e) {
        if (e instanceof DOMException && e.name === "AbortError") return;
        setError(e instanceof Error ? e.message : "Could not read that aloud.");
        setStatus("idle");
      }
    },
    [config, stop],
  );

  /** ⌘⇧P transport: play/pause when something is loaded, else the caller speaks. */
  const toggle = useCallback((): boolean => {
    const el = audio.current;
    if (el === null || status === "idle" || status === "loading") return false;
    if (el.paused) void el.play();
    else el.pause();
    return true;
  }, [status]);

  return { status, error, speak, toggle, stop };
}
