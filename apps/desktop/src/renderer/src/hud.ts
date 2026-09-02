/**
 * PRD §5 F6 / §6.5: the always-on-top push-to-talk HUD. Records from the
 * moment it opens; the key release (Space or ⌥) ends it. Plain DOM: this
 * page has ~1 s to be on screen with the mic already open.
 */

const HOLD_MS = 400;
const MAX_MS = 60_000;
const MIME = "audio/webm;codecs=opus";

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (el === null) throw new Error(`hud: #${id} missing`);
  return el as T;
};

const info = await window.orbit.hud.info();
const status = $("status");
const time = $("time");
const canvas = $<HTMLCanvasElement>("wave");
status.textContent = info.mode === "send" ? "release to send" : "release to insert";

let done = false;
let released = false;
const finish = (result: Parameters<typeof window.orbit.hud.done>[0]) => {
  if (done) return;
  done = true;
  void window.orbit.hud.done(result);
};

// The hold is measured from the hotkey, not from when the mic came up: the
// first getUserMedia in a process can take ~2 s to warm the device, and a
// release during that warm-up is still a release.
const held = () => Date.now() - info.startedAt;
let stopRecording: (() => void) | null = null;

window.addEventListener("keyup", (e) => {
  if (e.key !== " " && e.key !== "Alt" && e.key !== "Meta") return;
  released = true;
  if (stopRecording !== null) stopRecording();
  else if (held() < HOLD_MS) finish({ kind: "cancel", reason: "tap" });
});
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    released = true;
    finish({ kind: "cancel", reason: "escape" });
  }
});

let stream: MediaStream;
try {
  stream = await navigator.mediaDevices.getUserMedia({ audio: true });
} catch {
  finish({ kind: "cancel", reason: "denied" });
  throw new Error("mic denied");
}
if (done) {
  stream.getTracks().forEach((t) => t.stop());
  throw new Error("released before the mic opened");
}

const recorder = new MediaRecorder(stream, MediaRecorder.isTypeSupported(MIME) ? { mimeType: MIME } : {});
const chunks: Blob[] = [];
recorder.ondataavailable = (e) => {
  if (e.data.size > 0) chunks.push(e.data);
};
recorder.start(250);
const recordingSince = Date.now();

// Waveform: raw time-domain samples, drawn as a symmetric bar per bucket.
const ctx = new AudioContext();
const analyser = ctx.createAnalyser();
analyser.fftSize = 512;
ctx.createMediaStreamSource(stream).connect(analyser);
const samples = new Uint8Array(analyser.fftSize);
const g = canvas.getContext("2d");
const draw = () => {
  if (done || g === null) return;
  analyser.getByteTimeDomainData(samples);
  g.clearRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = "rgba(255,255,255,0.85)";
  const bars = 48;
  const step = Math.floor(samples.length / bars);
  const w = canvas.width / bars;
  for (let i = 0; i < bars; i++) {
    let peak = 0;
    for (let j = 0; j < step; j++) peak = Math.max(peak, Math.abs((samples[i * step + j] ?? 128) - 128));
    const h = Math.max(2, (peak / 128) * canvas.height);
    g.fillRect(i * w + 1, (canvas.height - h) / 2, w - 2, h);
  }
  const s = Math.floor(held() / 1000);
  time.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  requestAnimationFrame(draw);
};
draw();

const stop = async (): Promise<void> => {
  if (done) return;
  const holdMs = held();
  await new Promise<void>((resolve) => {
    recorder.onstop = () => resolve();
    recorder.stop();
  });
  stream.getTracks().forEach((t) => t.stop());
  void ctx.close();
  if (holdMs < HOLD_MS) return finish({ kind: "cancel", reason: "tap" });
  const blob = new Blob(chunks, { type: recorder.mimeType || MIME });
  if (blob.size === 0) return finish({ kind: "cancel", reason: "silent" });
  finish({
    kind: "audio",
    bytes: new Uint8Array(await blob.arrayBuffer()),
    mimeType: blob.type,
    durationMs: Date.now() - recordingSince,
  });
};
stopRecording = () => void stop();
if (released) void stop();
setTimeout(() => void stop(), MAX_MS);
