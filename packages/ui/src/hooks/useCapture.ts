"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { api } from "@orbit/backend/api";
import { HEARTBEAT_MS, indicatorFor, type CaptureState, type Indicator } from "@orbit/backend/capture";

export type CaptureMode = "off" | "mic" | "system";

/**
 * Which capture is running, published so every device can see it.
 *
 * One mode rather than two booleans: the microphone and system audio are
 * mutually exclusive, and a single value makes that structural instead of an
 * invariant two flags have to be trusted to keep.
 *
 * The heartbeat is what makes the indicator trustworthy. A force-quit or a
 * closed laptop cannot clear the row on its way out, and a pulse that never
 * stops is one people learn to ignore — so the writer refreshes while it runs
 * and readers treat silence as stopped.
 */
export function useCapture(deviceId: string, remote: CaptureState | undefined) {
  const setCapture = useMutation(api.users.setCapture);
  const [mode, setMode] = useState<CaptureMode>("off");
  const [now, setNow] = useState(() => Date.now());

  // Publishing is best-effort: losing the indicator must never stop a
  // recording that is otherwise working.
  const publish = useCallback(
    (next: CaptureMode) => {
      void setCapture({ mode: next === "off" ? null : next, deviceId }).catch(() => undefined);
    },
    [setCapture, deviceId],
  );

  const publishRef = useRef(publish);
  publishRef.current = publish;

  useEffect(() => {
    if (mode === "off") return;
    const beat = setInterval(() => publishRef.current(mode), HEARTBEAT_MS);
    return () => clearInterval(beat);
  }, [mode]);

  // Readers need the clock to move for a stale heartbeat to expire; nothing
  // else would re-render them once the writer goes quiet.
  useEffect(() => {
    if (remote === undefined) return;
    const tick = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(tick);
  }, [remote]);

  useEffect(() => {
    const clear = () => publishRef.current("off");
    window.addEventListener("beforeunload", clear);
    return () => window.removeEventListener("beforeunload", clear);
  }, []);

  const set = useCallback(
    (next: CaptureMode) => {
      setMode(next);
      publish(next);
    },
    [publish],
  );

  const indicator: Indicator = indicatorFor(remote, deviceId, now);

  return { mode, set, indicator };
}
