"use client";

import { useAction } from "convex/react";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { api } from "@orbit/backend/api";
import { encodeChunk } from "../audio/pcm16";
import { audioMessage, parseMessage, realtimeUrl, SAMPLE_RATE, type DictationSession } from "../dictation/realtime";
import type { ImageBlock } from "../hooks/useImageUpload";
import { usePlatform } from "../platform/context";
import { ListenSession, type Speaker } from "./session";

/**
 * The listening assistant's engine: two realtime transcribers (microphone =
 * the user, system audio = the other person), a question detector after each
 * pause, and a queue that hands detected questions to `onQuestion` one at a
 * time.
 *
 * It shares the dictation's wire code (realtime.ts, pcm16.ts, pcm-tap.js) but
 * none of its state: dictation runs in its own hidden window and is untouched
 * by anything here.
 */

/** A quarter second per frame, as dictation sends. */
const CHUNK_SAMPLES = SAMPLE_RATE / 4;
/** After the other person stops, wait this long before asking whether it was a question. */
const DETECT_AFTER_MS = 1_200;
/** Tokens live 15 minutes; a fresh socket is opened before that, between utterances. */
const ROLLOVER_MS = 12 * 60_000;
/** The old socket gets this long to deliver its last commit after a rollover. */
const DRAIN_MS = 3_000;
/** Consecutive failed connections before a channel gives up and says so. */
const MAX_RETRIES = 5;
/** Questions waiting beyond this are stale by the time an answer could come; keep the newest. */
const MAX_WAITING = 2;

export interface PendingShot {
  readonly id: string;
  readonly previewUrl: string;
  readonly block: ImageBlock;
}

export interface OverheardQuestion {
  readonly question: string;
  readonly excerpt: string;
  readonly images: readonly ImageBlock[];
}

export type ListenStatus = "idle" | "starting" | "listening" | "error";
export type ListenActivity = "idle" | "detecting" | "answering";

interface Channel {
  readonly speaker: Speaker;
  readonly stream: MediaStream;
  readonly source: MediaStreamAudioSourceNode;
  readonly tap: AudioWorkletNode;
  socket: WebSocket | null;
  /** Frames waiting for the socket to open. */
  queue: string[];
  pending: Float32Array[];
  pendingLength: number;
  retries: number;
  rollover: ReturnType<typeof setTimeout> | null;
}

function takePending(ch: Channel): Float32Array {
  const out = new Float32Array(ch.pendingLength);
  let offset = 0;
  for (const part of ch.pending) {
    out.set(part, offset);
    offset += part.length;
  }
  ch.pending = [];
  ch.pendingLength = 0;
  return out;
}

function rms(frame: Float32Array): number {
  let sum = 0;
  for (const s of frame) sum += s * s;
  return Math.sqrt(sum / Math.max(1, frame.length));
}

function micMessage(error: unknown): string {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError") return "Orbit cannot use the microphone. Allow it in System Settings → Privacy & Security → Microphone.";
  if (name === "NotFoundError") return "No microphone found.";
  return error instanceof Error ? error.message : "Could not open the microphone.";
}

export function useListenSession({ onQuestion }: { onQuestion: (q: OverheardQuestion) => Promise<void> }) {
  const platform = usePlatform();
  const mint = useAction(api.elevenlabs.dictationSession);
  const detect = useAction(api.listen.detectQuestion);

  const session = useRef(new ListenSession<PendingShot>());
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const [status, setStatus] = useState<ListenStatus>("idle");
  const [activity, setActivity] = useState<ListenActivity>("idle");
  const [error, setError] = useState<string | null>(null);
  /** Non-fatal: e.g. system audio unavailable while the microphone still listens. */
  const [warning, setWarning] = useState<string | null>(null);
  const [partials, setPartials] = useState<Record<Speaker, string>>({ me: "", them: "" });
  const [levels, setLevels] = useState<Record<Speaker, number>>({ me: 0, them: 0 });

  const context = useRef<AudioContext | null>(null);
  /** The worklet is registered once per context; a second addModule would throw. */
  const worklet = useRef<Promise<void> | null>(null);
  const channels = useRef<Channel[]>([]);
  const running = useRef(false);
  const detectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const detecting = useRef(0);

  // --- The question queue -------------------------------------------------
  const waiting = useRef<OverheardQuestion[]>([]);
  const answering = useRef(false);
  const onQuestionRef = useRef(onQuestion);
  onQuestionRef.current = onQuestion;

  const refreshActivity = useCallback(() => {
    setActivity(answering.current ? "answering" : detecting.current > 0 ? "detecting" : "idle");
  }, []);

  const drain = useCallback(async () => {
    if (answering.current) return;
    answering.current = true;
    refreshActivity();
    try {
      for (let next = waiting.current.shift(); next !== undefined; next = waiting.current.shift()) {
        try {
          await onQuestionRef.current(next);
        } catch (e) {
          setWarning(e instanceof Error ? e.message : "Could not answer that question.");
        }
      }
    } finally {
      answering.current = false;
      refreshActivity();
    }
  }, [refreshActivity]);

  const enqueue = useCallback(
    (q: OverheardQuestion) => {
      waiting.current = [...waiting.current, q].slice(-MAX_WAITING);
      void drain();
    },
    [drain],
  );

  const takeShots = useCallback((): ImageBlock[] => {
    const shots = session.current.takeImages();
    for (const shot of shots) URL.revokeObjectURL(shot.previewUrl);
    rerender();
    return shots.map((s) => s.block);
  }, []);

  // --- Detection ----------------------------------------------------------
  const runDetect = useCallback(async () => {
    const candidate = session.current.takeCandidate(Date.now());
    if (candidate === null) return;
    detecting.current++;
    refreshActivity();
    try {
      const result = await detect(candidate);
      if (result.answer) enqueue({ question: result.question, excerpt: candidate.transcript, images: takeShots() });
    } catch (e) {
      // A failed check costs one missed question; "Ask now" covers it.
      console.warn("[listen] detection failed:", e);
    } finally {
      detecting.current--;
      refreshActivity();
    }
  }, [detect, enqueue, refreshActivity, takeShots]);

  const onCommitted = useCallback(
    (speaker: Speaker, text: string) => {
      if (!session.current.add(speaker, text, Date.now())) return;
      rerender();
      if (speaker !== "them") return;
      if (detectTimer.current !== null) clearTimeout(detectTimer.current);
      detectTimer.current = setTimeout(() => void runDetect(), DETECT_AFTER_MS);
    },
    [runDetect],
  );

  // --- Sockets ------------------------------------------------------------
  const connect = useCallback(
    async (ch: Channel): Promise<void> => {
      if (!running.current) return;
      let config: DictationSession;
      try {
        config = await mint();
      } catch (e) {
        retry(ch, e instanceof Error ? e.message : "Could not start live transcription.");
        return;
      }
      if (!running.current) return;
      const url = new URL(realtimeUrl(config));
      // Each utterance is closed by the server at the next pause, which is what
      // turns a stream of speech into lines the detector can judge.
      url.searchParams.set("commit_strategy", "vad");
      const ws = new WebSocket(url);
      const previous = ch.socket;
      ch.socket = ws;
      ws.onopen = () => {
        ch.retries = 0;
        for (const frame of ch.queue.splice(0)) ws.send(frame);
      };
      ws.onmessage = (event) => {
        const message = parseMessage(String(event.data));
        if (message.kind === "partial") {
          setPartials((p) => ({ ...p, [ch.speaker]: message.text }));
        } else if (message.kind === "committed") {
          setPartials((p) => ({ ...p, [ch.speaker]: "" }));
          onCommitted(ch.speaker, message.text);
        } else if (message.kind === "error") {
          console.warn(`[listen] ${ch.speaker} ${message.type}: ${message.message}`);
        }
      };
      ws.onclose = () => {
        // Only the current socket reconnects; a drained one just goes away.
        if (ch.socket === ws && running.current) retry(ch, "The live transcription disconnected.");
      };
      // A rollover: the old socket finishes its last utterance, then closes.
      if (previous !== null && previous.readyState === WebSocket.OPEN) {
        previous.send(audioMessage("", true));
        setTimeout(() => previous.close(1000), DRAIN_MS);
      }
      if (ch.rollover !== null) clearTimeout(ch.rollover);
      ch.rollover = setTimeout(() => void connect(ch), ROLLOVER_MS);
    },
    [mint, onCommitted],
  );

  const retry = (ch: Channel, reason: string) => {
    if (!running.current) return;
    ch.retries++;
    if (ch.retries > MAX_RETRIES) {
      setWarning(`${ch.speaker === "me" ? "Microphone" : "System audio"}: ${reason}`);
      return;
    }
    setTimeout(() => void connect(ch), Math.min(8_000, 500 * 2 ** ch.retries));
  };

  const openChannel = useCallback(
    async (speaker: Speaker, stream: MediaStream, ctx: AudioContext): Promise<Channel> => {
      const source = ctx.createMediaStreamSource(stream);
      const tap = new AudioWorkletNode(ctx, "pcm-tap");
      source.connect(tap);
      const ch: Channel = { speaker, stream, source, tap, socket: null, queue: [], pending: [], pendingLength: 0, retries: 0, rollover: null };
      tap.port.onmessage = (event) => {
        const frame = event.data as Float32Array;
        ch.pending.push(frame);
        ch.pendingLength += frame.length;
        if (ch.pendingLength < CHUNK_SAMPLES) return;
        const chunk = takePending(ch);
        const level = Math.min(1, rms(chunk) * 6);
        setLevels((l) => (Math.abs(l[speaker] - level) < 0.02 ? l : { ...l, [speaker]: level }));
        const frameMessage = audioMessage(encodeChunk(chunk));
        if (ch.socket !== null && ch.socket.readyState === WebSocket.OPEN) ch.socket.send(frameMessage);
        else ch.queue.push(frameMessage);
      };
      await connect(ch);
      return ch;
    },
    [connect],
  );

  const closeChannel = (ch: Channel) => {
    if (ch.rollover !== null) clearTimeout(ch.rollover);
    ch.tap.port.onmessage = null;
    ch.source.disconnect();
    ch.tap.disconnect();
    ch.stream.getTracks().forEach((t) => t.stop());
    const ws = ch.socket;
    ch.socket = null;
    ws?.close(1000);
  };

  const stop = useCallback(() => {
    running.current = false;
    if (detectTimer.current !== null) clearTimeout(detectTimer.current);
    detectTimer.current = null;
    channels.current.forEach(closeChannel);
    channels.current = [];
    void platform.listen?.hold(false);
    setPartials({ me: "", them: "" });
    setLevels({ me: 0, them: 0 });
    setStatus("idle");
  }, [platform]);

  const start = useCallback(async () => {
    if (running.current || platform.listen === null) return;
    running.current = true;
    setStatus("starting");
    setError(null);
    setWarning(null);
    try {
      if (!(await platform.listen.ensureMicrophone())) {
        throw new DOMException("denied", "NotAllowedError");
      }
      context.current ??= new AudioContext({ sampleRate: SAMPLE_RATE });
      const ctx = context.current;
      // A real file, because the CSP's script-src is 'self' and rejects blob: worklets.
      worklet.current ??= ctx.audioWorklet.addModule("./pcm-tap.js");
      await worklet.current;
      if (ctx.state !== "running") await ctx.resume();

      const mic = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, autoGainControl: true, noiseSuppression: true },
      });
      channels.current.push(await openChannel("me", mic, ctx));

      // System audio is best effort: face to face, the microphone is enough.
      try {
        if (platform.systemAudio === null || !(await platform.systemAudio.ensurePermission())) {
          throw new Error("Screen Recording permission is needed for the other side of a call, then a relaunch.");
        }
        const loopback = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
        // getDisplayMedia insists on video; it is never watched.
        loopback.getVideoTracks().forEach((t) => t.stop());
        if (loopback.getAudioTracks().length === 0) throw new Error("No system audio track.");
        channels.current.push(await openChannel("them", loopback, ctx));
      } catch (e) {
        setWarning(`Listening to the microphone only. ${e instanceof Error ? e.message : ""}`.trim());
      }

      if (!running.current) return;
      void platform.listen.hold(true);
      setStatus("listening");
    } catch (e) {
      stop();
      setStatus("error");
      setError(micMessage(e));
    }
  }, [platform, openChannel, stop]);

  /** Send what the other person just said (and any screenshots) without waiting for the detector. */
  const askNow = useCallback(() => {
    const now = Date.now();
    const candidate = session.current.askNow(now);
    const hasShots = session.current.images.length > 0;
    if (candidate === null && !hasShots) return;
    enqueue({
      question: candidate?.latest ?? "What should I know or say right now, given the conversation and the screenshot?",
      excerpt: candidate?.transcript ?? session.current.transcript(now),
      images: takeShots(),
    });
  }, [enqueue, takeShots]);

  const addShot = useCallback((shot: PendingShot) => {
    session.current.addImage(shot);
    rerender();
  }, []);

  const removeShot = useCallback((id: string) => {
    for (const shot of session.current.images) if (shot.id === id) URL.revokeObjectURL(shot.previewUrl);
    session.current.removeImage((shot) => shot.id === id);
    rerender();
  }, []);

  // Leaving the screen for good ends the session; the shell keeps it mounted while listening.
  useEffect(() => () => stop(), [stop]);

  return {
    available: platform.listen !== null,
    status,
    activity,
    error,
    warning,
    dismissWarning: () => setWarning(null),
    utterances: session.current.utterances,
    shots: session.current.images,
    partials,
    levels,
    start,
    stop,
    askNow,
    addShot,
    removeShot,
  };
}
