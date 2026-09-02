"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useOrbitConfig } from "../platform/context";

type Status = "idle" | "loading" | "playing" | "paused";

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
    async (text: string) => {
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
          body: JSON.stringify({ text }),
          signal: controller.signal,
        });
        if (!res.ok || res.body === null) {
          const detail = (await res.json().catch(() => null)) as { message?: string } | null;
          throw new Error(detail?.message ?? "Could not generate audio.");
        }

        if (typeof MediaSource !== "undefined" && MediaSource.isTypeSupported("audio/mpeg")) {
          const source = new MediaSource();
          el.src = URL.createObjectURL(source);
          await new Promise<void>((r) => source.addEventListener("sourceopen", () => r(), { once: true }));
          const buffer = source.addSourceBuffer("audio/mpeg");
          const reader = res.body.getReader();
          const idle = () =>
            buffer.updating ? new Promise<void>((r) => buffer.addEventListener("updateend", () => r(), { once: true })) : Promise.resolve();
          let started = false;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            await idle();
            buffer.appendBuffer(value);
            if (!started) {
              started = true;
              void el.play();
            }
          }
          await idle();
          if (source.readyState === "open") source.endOfStream();
        } else {
          el.src = URL.createObjectURL(await res.blob());
          await el.play();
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
