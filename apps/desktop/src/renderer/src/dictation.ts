import { encodeChunk, encodePcm16 } from "@orbit/ui/audio/pcm16";
import {
  SAMPLE_RATE,
  TranscriptBuffer,
  audioMessage,
  parseMessage,
  realtimeUrl,
} from "@orbit/ui/dictation/realtime";

/**
 * The dictation engine, in a hidden window that is never shown and never torn
 * down. It owns the microphone, the realtime socket and the recording; main
 * owns everything else (hotkeys, which text wins, where it lands).
 *
 * Living here rather than in the main window is what makes the hotkey
 * instant: the main window is destroyed after five idle minutes and needs a
 * React boot, a sign-in and a Convex handshake before it can listen. This page
 * has nothing to boot.
 *
 * Nothing is lost while the socket connects: the microphone opens on the
 * press, audio is queued, and the queue is flushed the moment the socket is
 * open.
 */

/** A quarter second per frame: long enough to hold a phoneme, short enough to stay live. */
const CHUNK_SAMPLES = SAMPLE_RATE / 4;
/** How long the closing commit may take before the text already seen is used as final. */
const COMMIT_TIMEOUT_MS = 1_500;
/** The detected language arrives in a delayed message after the commit. */
const LANGUAGE_GRACE_MS = 300;
/** Opening the mic or the audio graph never takes this long; past it, say so instead of hanging. */
const OPEN_TIMEOUT_MS = 5_000;

function timeout<T>(promise: Promise<T>, what: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      window.setTimeout(() => reject(new Error(`${what} did not respond within ${OPEN_TIMEOUT_MS / 1000} s`)), OPEN_TIMEOUT_MS),
    ),
  ]);
}

interface Active {
  readonly id: number;
  readonly stream: MediaStream;
  readonly source: MediaStreamAudioSourceNode;
  readonly tap: AudioWorkletNode;
  readonly recorder: MediaRecorder;
  readonly chunks: Blob[];
  readonly buffer: TranscriptBuffer;
  /** Encoded frames waiting for the socket to open. */
  readonly queue: string[];
  socket: WebSocket | null;
  pending: Float32Array[];
  pendingLength: number;
  language: string | null;
  onCommitted: (() => void) | null;
  onLanguage: (() => void) | null;
  /** Every frame, kept only when samples are being saved for the eval set. */
  readonly pcm: Float32Array[] | null;
}

let context: AudioContext | null = null;
let workletReady: Promise<void> | null = null;
let active: Active | null = null;
/** A start still opening the mic. A stop that arrives now is held, not dropped. */
let starting: { id: number; stop: "none" | "stop" | "cancel"; sound: boolean } | null = null;

const api = window.orbit.dictation;

function report(...args: Parameters<typeof api.report>): void {
  void api.report(...args).catch(() => undefined);
}

/** One context for the life of the page: creating it per press costs time and a worklet reload. */
async function audioContext(): Promise<AudioContext> {
  context ??= new AudioContext({ sampleRate: SAMPLE_RATE });
  // A real file, because the CSP's script-src is 'self' and rejects blob: worklets.
  workletReady ??= context.audioWorklet.addModule("./pcm-tap.js");
  await workletReady;
  if (context.state !== "running") await context.resume();
  return context;
}

/** A short, quiet tone: rising to start, falling to stop. Feedback without a window. */
function beep(rising: boolean): void {
  if (context === null) return;
  const now = context.currentTime;
  const osc = context.createOscillator();
  const gain = context.createGain();
  osc.frequency.setValueAtTime(rising ? 660 : 880, now);
  osc.frequency.linearRampToValueAtTime(rising ? 880 : 660, now + 0.08);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.08, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
  osc.connect(gain).connect(context.destination);
  osc.start(now);
  osc.stop(now + 0.13);
}

function send(a: Active, frame: string): void {
  if (a.socket !== null && a.socket.readyState === WebSocket.OPEN) a.socket.send(frame);
  else a.queue.push(frame);
}

function takePending(a: Active): Float32Array {
  const out = new Float32Array(a.pendingLength);
  let offset = 0;
  for (const part of a.pending) {
    out.set(part, offset);
    offset += part.length;
  }
  a.pending = [];
  a.pendingLength = 0;
  return out;
}

function connect(a: Active, url: string): void {
  const ws = new WebSocket(url);
  a.socket = ws;
  ws.onopen = () => {
    console.info(`dictation #${a.id} socket open, flushing ${a.queue.length} frames`);
    report({ kind: "connected", id: a.id });
    for (const frame of a.queue.splice(0)) ws.send(frame);
  };
  ws.onmessage = (event) => {
    const message = parseMessage(String(event.data));
    a.buffer.apply(message);
    switch (message.kind) {
      case "partial":
        report({ kind: "partial", id: a.id, text: a.buffer.text() });
        break;
      case "committed":
        report({ kind: "partial", id: a.id, text: a.buffer.text() });
        a.onCommitted?.();
        break;
      case "language":
        a.language = message.code;
        a.onLanguage?.();
        break;
      case "warning":
        console.warn("[dictation] scribe warning:", message.message);
        break;
      case "error":
        // Realtime is gone, but the recording is not: main falls back to batch.
        console.warn(`[dictation] scribe ${message.type}: ${message.message}`);
        a.onCommitted?.();
        break;
      default:
        break;
    }
  };
  ws.onerror = () => console.warn("[dictation] socket error");
  ws.onclose = (event) => {
    if (event.code !== 1000) console.warn(`[dictation] socket closed ${event.code} ${event.reason}`);
    a.onCommitted?.();
  };
}

/** 16-bit mono PCM in a WAV container, for the eval harness (it has no decoder for WebM). */
function wavFrom(frames: readonly Float32Array[]): Uint8Array<ArrayBuffer> {
  const samples = frames.reduce((n, f) => n + f.length, 0);
  const out = new Uint8Array(44 + samples * 2);
  const view = new DataView(out.buffer);
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  ascii(0, "RIFF");
  view.setUint32(4, 36 + samples * 2, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, samples * 2, true);
  let offset = 44;
  for (const frame of frames) {
    out.set(encodePcm16(frame), offset);
    offset += frame.length * 2;
  }
  return out;
}

async function start(id: number, sound: boolean, keepPcm: boolean): Promise<void> {
  if (active !== null) teardown(active);
  starting = { id, stop: "none", sound };
  console.info(`dictation #${id} starting`);
  // Ask for the socket config at the same time as the microphone: neither waits on the other.
  const session = api.session();
  // Handled where it is awaited; this only stops an early rejection being reported as unhandled.
  session.catch(() => undefined);
  let stream: MediaStream;
  let source: MediaStreamAudioSourceNode;
  let tap: AudioWorkletNode;
  let recorder: MediaRecorder;
  try {
    let ctx: AudioContext;
    [stream, ctx] = await Promise.all([
      timeout(
        navigator.mediaDevices.getUserMedia({
          audio: { channelCount: 1, echoCancellation: true, autoGainControl: true, noiseSuppression: true },
        }),
        "The microphone",
      ).then((s) => {
        console.info(`dictation #${id} mic open: ${s.getAudioTracks()[0]?.label ?? "?"}`);
        return s;
      }),
      timeout(audioContext(), "The audio engine").then((c) => {
        console.info(`dictation #${id} audio ready (${c.state}, ${c.sampleRate} Hz)`);
        return c;
      }),
    ]);
    source = ctx.createMediaStreamSource(stream);
    tap = new AudioWorkletNode(ctx, "pcm-tap");
    source.connect(tap);
    recorder = new MediaRecorder(stream, { mimeType: "audio/webm;codecs=opus", audioBitsPerSecond: 48_000 });
  } catch (error) {
    console.warn(`dictation #${id} could not start:`, error instanceof Error ? `${error.name}: ${error.message}` : String(error));
    if (starting?.id === id) starting = null;
    report({ kind: "error", id, message: micError(error) });
    return;
  }
  const a: Active = {
    id,
    stream,
    source,
    tap,
    recorder,
    chunks: [],
    buffer: new TranscriptBuffer(),
    queue: [],
    socket: null,
    pending: [],
    pendingLength: 0,
    language: null,
    onCommitted: null,
    onLanguage: null,
    pcm: keepPcm ? [] : null,
  };
  active = a;

  tap.port.onmessage = (event) => {
    const frame = event.data as Float32Array;
    a.pcm?.push(frame);
    a.pending.push(frame);
    a.pendingLength += frame.length;
    if (a.pendingLength >= CHUNK_SAMPLES) send(a, audioMessage(encodeChunk(takePending(a))));
  };
  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) a.chunks.push(event.data);
  };
  recorder.start(250);
  if (sound) beep(true);
  report({ kind: "listening", id });
  console.info(`dictation #${id} listening`);

  // A stop (or cancel) that arrived while the mic was opening runs now.
  const held = starting?.id === id ? starting.stop : "none";
  if (starting?.id === id) starting = null;
  if (held === "cancel") {
    teardown(a);
    return;
  }
  if (held === "stop") {
    void stop(id, sound);
    return;
  }

  try {
    connect(a, realtimeUrl(await session));
  } catch (error) {
    // No live text this time; the recording still goes to the batch pass.
    console.warn(`dictation #${id} no realtime session:`, error instanceof Error ? error.message : String(error));
  }
}

async function stop(id: number, sound: boolean): Promise<void> {
  if (starting?.id === id) {
    starting.stop = "stop";
    return;
  }
  const a = active;
  if (a === null || a.id !== id) {
    console.warn(`dictation #${id} stop for a dictation that is not running`);
    return;
  }
  active = null;
  console.info(`dictation #${id} stopping`);

  // Close the commit with whatever audio is still buffered. sample_rate rides
  // along, as the schema requires on every chunk.
  const committed = new Promise<void>((resolve) => {
    a.onCommitted = resolve;
    window.setTimeout(resolve, COMMIT_TIMEOUT_MS);
  });
  send(a, audioMessage(encodeChunk(takePending(a)), true));

  const recorded = new Promise<Blob>((resolve) => {
    a.recorder.onstop = () => resolve(new Blob(a.chunks, { type: a.recorder.mimeType }));
  });
  a.recorder.stop();
  releaseMic(a);
  if (sound) beep(false);

  // The refinement pass starts the moment the recording exists.
  const blob = await recorded;
  report({
    kind: "audio",
    id,
    bytes: new Uint8Array(await blob.arrayBuffer()),
    mimeType: blob.type,
    ...(a.pcm === null ? {} : { wav: wavFrom(a.pcm) }),
  });

  if (a.socket === null) {
    report({ kind: "realtime", id, text: "", language: null });
    return;
  }
  await committed;
  console.info(`dictation #${id} realtime final: ${a.buffer.text().length} chars`);
  if (a.language === null) {
    await new Promise<void>((resolve) => {
      a.onLanguage = resolve;
      window.setTimeout(resolve, LANGUAGE_GRACE_MS);
    });
  }
  report({ kind: "realtime", id, text: a.buffer.text(), language: a.language });
  a.socket.close(1000);
}

/** The orange microphone indicator goes off the moment recording stops, not when the socket closes. */
function releaseMic(a: Active): void {
  a.tap.port.onmessage = null;
  a.source.disconnect();
  a.tap.disconnect();
  a.stream.getTracks().forEach((t) => t.stop());
}

function teardown(a: Active): void {
  if (a.recorder.state !== "inactive") a.recorder.stop();
  releaseMic(a);
  a.socket?.close(1000);
  if (active === a) active = null;
}

function micError(error: unknown): string {
  const name = error instanceof DOMException ? error.name : "";
  if (error instanceof Error && error.message.includes("did not respond")) return error.message;
  if (name === "NotAllowedError") return "Orbit cannot use the microphone. Allow it in System Settings → Privacy & Security → Microphone.";
  if (name === "NotFoundError") return "No microphone found.";
  return error instanceof Error ? error.message : "Could not open the microphone.";
}

api.onCommand(({ kind, id, sound, keepPcm }) => {
  if (kind === "start") void start(id, sound, keepPcm);
  else if (kind === "stop") void stop(id, sound);
  else if (starting?.id === id) starting.stop = "cancel";
  else if (active !== null && active.id === id) teardown(active);
});

// Main queues commands until this page says it is listening.
void window.orbit.app.ready();
console.info("capture window loaded");

// Warm the audio graph now, so the first press does not pay for it.
void audioContext().catch((error: unknown) => console.warn("[dictation] audio warm-up failed:", error));
