"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAction } from "convex/react";
import { api } from "@orbit/backend/api";
import { encodeChunk } from "../audio/pcm16";

/** Scribe realtime wants pcm_16000; an AudioContext at this rate resamples for free. */
const SAMPLE_RATE = 16_000;
const WS_URL = "wss://api.elevenlabs.io/v1/speech-to-text/realtime";
const MODEL = "scribe_v2_realtime";
/** Must match the AudioContext rate; the field names below are the wire contract. */
const AUDIO_FORMAT = "pcm_16000";
/** A single-use token dies at 15 minutes; reconnect early rather than mid-sentence. */
const RECONNECT_AFTER_MS = 12 * 60 * 1000;
/**
 * How much audio to gather before sending.
 *
 * A worklet's `process` runs once per 128-sample render quantum — eight
 * milliseconds. Shipped as-is that is ~125 websocket frames a second, each
 * holding a fragment far too short to contain a phoneme, and the model does
 * what any model does with meaningless input: it invents. Wrong-language
 * gibberish was the symptom. A quarter second is long enough to recognise and
 * short enough to stay live.
 */
const CHUNK_SAMPLES = SAMPLE_RATE / 4;

export interface SystemAudioState {
  readonly status: "idle" | "starting" | "listening" | "error";
  readonly error: string | null;
  /** The unstable tail, shown but never written into the draft. */
  readonly partial: string;
}

/**
 * Transcribe what the speakers are playing, live.
 *
 * Streams rather than chunks-and-uploads for two reasons that are really one:
 * `transcribe` is capped at 120 calls an hour, so 30-second chunks exhaust the
 * budget in exactly one hour of meeting — and 30 seconds of lag is useless in a
 * conversation anyway.
 *
 * `onCommitted` fires only for text the model has finalised, which is what
 * reaches the composer. Partials update many times a second and would fight the
 * draft's auto-grow animation.
 */
/**
 * A failure here has to name itself, because every cause has a different fix
 * and the raw messages name none of them. The one that actually bit: Vite
 * hot-reloads the renderer but not the Electron main process, so a rebuilt UI
 * calls an IPC channel the running main process has never heard of.
 */
function describe(error: unknown): string {
  // Convex surfaces a thrown ConvexError's payload on `data`, and that carries
  // the sentence written for the user; `message` is the stringified envelope.
  const data = (error as { data?: { message?: string } } | null)?.data;
  if (typeof data?.message === "string" && data.message.length > 0) return data.message;
  const message = error instanceof Error ? error.message : "";
  if (message.includes("video source")) {
    return "macOS refused the capture. Restart the desktop app, then retry.";
  }
  if (message.includes("worklet")) {
    return "The audio worklet could not load. Restart the desktop app.";
  }
  if (message.includes("No handler registered")) {
    return "Restart the desktop app — it is running an older build than this window.";
  }
  if (message.includes("Permission denied") || message.includes("NotAllowedError")) {
    return "macOS denied the capture. Grant Screen Recording, then relaunch.";
  }
  return message.length > 0 ? message : "Could not capture system audio.";
}

export function useSystemAudio(onCommitted: (text: string) => void) {
  const mintToken = useAction(api.elevenlabs.mintScribeToken);
  const [state, setState] = useState<SystemAudioState>({
    status: "idle",
    error: null,
    partial: "",
  });

  const stream = useRef<MediaStream | null>(null);
  const context = useRef<AudioContext | null>(null);
  const socket = useRef<WebSocket | null>(null);
  const reconnectAt = useRef<number>(0);
  const committed = useRef(onCommitted);
  committed.current = onCommitted;
  /** The last partial, kept so a stop never discards text the user could see. */
  const pendingPartial = useRef("");

  const teardown = useCallback(() => {
    socket.current?.close();
    socket.current = null;
    void context.current?.close();
    context.current = null;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  }, []);

  /**
   * Stop, but flush first.
   *
   * The server decides when a phrase is final, from silence. Closing the socket
   * the moment the button is pressed throws away whatever it was still holding
   * — which, at the end of a sentence, is the part worth keeping. So: ask it to
   * commit, give it a moment to answer, and only then close.
   *
   * If nothing comes back, the partial already on screen is committed locally.
   * Text the user watched arrive should not vanish because the server never
   * called it final.
   */
  const stop = useCallback(() => {
    const ws = socket.current;
    if (ws !== null && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify({ message_type: "input_audio_chunk", audio_base_64: "", commit: true }));
      } catch {
        // Already closing; the flush below still runs.
      }
    }
    setState((s) => ({ ...s, status: "idle" }));

    const finish = () => {
      const tail = pendingPartial.current.trim();
      if (tail.length > 0) committed.current(tail);
      pendingPartial.current = "";
      teardown();
      setState({ status: "idle", error: null, partial: "" });
    };
    // Long enough for a commit already in flight, short enough that the button
    // feels like it stopped when it was pressed.
    window.setTimeout(finish, 700);
  }, [teardown]);

  useEffect(() => teardown, [teardown]);

  const connect = useCallback(async () => {
    const { token } = await mintToken({});
    const ws = new WebSocket(
      `${WS_URL}?model_id=${MODEL}&audio_format=${AUDIO_FORMAT}&token=${encodeURIComponent(token)}`,
    );
    ws.onmessage = (event) => {
      try {
        // `message_type`, not `type` — and `audio_base_64` on the way out. Both
        // were wrong at first, and the failure was invisible: chunks were
        // ignored and every reply read as an unknown message.
        const message = JSON.parse(String(event.data)) as {
          message_type?: string;
          text?: string;
          error?: string;
        };
        if (message.message_type === "auth_error" || message.message_type === "error") {
          // Auth failures arrive as a *message* on an open socket, not as a
          // rejected handshake, so without this they read as a silent close.
          setState((s) => ({
            ...s,
            status: "error",
            error: message.error ?? "ElevenLabs rejected the session.",
          }));
        } else if (message.message_type === "partial_transcript") {
          setState((s) => ({ ...s, partial: message.text ?? "" }));
        } else if (
          message.message_type === "committed_transcript" ||
          message.message_type === "committed_transcript_with_timestamps"
        ) {
          const text = (message.text ?? "").trim();
          pendingPartial.current = "";
          setState((s) => ({ ...s, partial: "" }));
          if (text.length > 0) committed.current(text);
        }
      } catch {
        // A frame we cannot parse is not worth ending a meeting over.
      }
    };
    // Without these the socket could be rejected on the handshake and the whole
    // feature would sit there looking like it was listening.
    ws.onerror = () => {
      if (socket.current === ws) {
        setState((s) => ({ ...s, status: "error", error: "Lost the transcription connection." }));
      }
    };
    ws.onclose = (event) => {
      // A close we asked for sets socket.current elsewhere first; anything else
      // ended the session and has to say so.
      if (socket.current !== ws) return;
      setState((s) => ({
        ...s,
        status: "error",
        // The code always travels: a normal 1000 after an auth_error looks
        // identical to a clean end-of-session without it.
        error: `The transcription connection closed (${event.code}). ${event.reason}`.trim(),
      }));
    };
    socket.current = ws;
    reconnectAt.current = Date.now() + RECONNECT_AFTER_MS;
    return ws;
  }, [mintToken]);

  const start = useCallback(
    async (api: { workletUrl: string; ensurePermission: () => Promise<boolean> }) => {
      setState({ status: "starting", error: null, partial: "" });
      try {
        if (!(await api.ensurePermission())) {
          setState({
            status: "error",
            error: "Orbit needs Screen Recording permission, then a restart.",
            partial: "",
          });
          return false;
        }

        // Video is requested because getDisplayMedia requires it, and refused
        // by the main process, which supplies loopback audio alone. Pairing the
        // two is the macOS bug that reports "Could not start video source".
        const captured = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: true,
        });
        captured.getVideoTracks().forEach((track) => track.stop());
        if (captured.getAudioTracks().length === 0) {
          captured.getTracks().forEach((t) => t.stop());
          setState({
            status: "error",
            error: "That capture had no audio. Choose a screen, not a window.",
            partial: "",
          });
          return false;
        }
        stream.current = captured;

        const ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
        context.current = ctx;
        await ctx.audioWorklet.addModule(api.workletUrl);

        const tap = new AudioWorkletNode(ctx, "pcm-tap");
        ctx.createMediaStreamSource(captured).connect(tap);
        // Not connected to the destination: routing loopback audio back to the
        // speakers is a feedback loop.

        await connect();

        let pending: Float32Array[] = [];
        let pendingLength = 0;

        tap.port.onmessage = (event) => {
          const ws = socket.current;
          if (ws === null || ws.readyState !== WebSocket.OPEN) return;

          const frame = event.data as Float32Array;
          pending.push(frame);
          pendingLength += frame.length;
          if (pendingLength < CHUNK_SAMPLES) return;

          const batch = new Float32Array(pendingLength);
          let offset = 0;
          for (const part of pending) {
            batch.set(part, offset);
            offset += part.length;
          }
          pending = [];
          pendingLength = 0;

          ws.send(
            JSON.stringify({
              message_type: "input_audio_chunk",
              audio_base_64: encodeChunk(batch),
              sample_rate: SAMPLE_RATE,
            }),
          );
          // Re-mint before the single-use token expires. Committed text is
          // already in the draft, so a reconnect loses nothing.
          if (Date.now() > reconnectAt.current) {
            reconnectAt.current = Number.POSITIVE_INFINITY;
            socket.current = null;
            ws.close();
            void connect().catch(() => undefined);
          }
        };

        setState({ status: "listening", error: null, partial: "" });
        return true;
      } catch (error) {
        teardown();
        setState({ status: "error", error: describe(error), partial: "" });
        return false;
      }
    },
    [connect, teardown],
  );

  return { ...state, start, stop };
}
