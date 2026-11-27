import { app, BrowserWindow, Notification, shell, systemPreferences } from "electron";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { api } from "@orbit/backend/api";
import { TapHold } from "@orbit/ui/dictation/tapHold";
import type { DictationReport } from "@shared/ipc";
import * as auth from "./auth";
import { boundAccelerator } from "./hotkeys";
import { handle, send } from "./ipc";
import { keycodesFor, onKeyRelease, startKeyHook } from "./nativeKeys";
import { pasteText } from "./paste";
import { convexClient } from "./sync";
import { setTrayRecording } from "./tray";
import { log, logPath } from "./dictationLog";

/**
 * Dictation, end to end, as main sees it.
 *
 *   press ─► capture window opens the mic, streams to Scribe Realtime
 *   stop  ─► the recording arrives  ─► batch refinement starts at once
 *         ─► realtime's final text arrives
 *         ─► refined text if it is back within REFINE_BUDGET_MS, else realtime
 *         ─► pasted into the app in front, or into the composer if Orbit is
 *
 * Realtime is what makes the result fast regardless of length: the audio has
 * been transcribed while the user spoke. The batch pass (full keyterm list,
 * diacritics) is what makes it accurate, and it only gets to win if it is not
 * what the user is waiting for.
 */

const DEV_URL = process.env["ELECTRON_RENDERER_URL"];
const SITE_URL = import.meta.env.MAIN_VITE_CONVEX_SITE_URL;

/** How long after stop the refined text may take before realtime's is used instead. */
const REFINE_BUDGET_MS = 1_200;
/** With no realtime text at all, the batch pass is all there is; wait for it. */
const REFINE_HARD_LIMIT_MS = 15_000;
/**
 * After stop, the capture window has this long to report realtime's final
 * text. Past it, the dictation finishes with whatever the batch pass returns:
 * nothing may leave the composer spinning or the hotkey stuck.
 */
const STOP_TIMEOUT_MS = 6_000;
/** Single-use tokens die at 15 minutes; one older than this is replaced, not used. */
const SESSION_TTL_MS = 12 * 60_000;
/** Start and stop tones. */
const SOUND = true;
/**
 * Phase 0 measurement: with ORBIT_SAVE_DICTATIONS=1 every dictation leaves its
 * audio (WebM + 16 kHz WAV), both transcripts and the timings in
 * `<userData>/dictation-samples`, plus a `.ref.txt` to correct by hand.
 * `packages/backend/scripts/stt-eval.ts` scores configurations against them.
 */
const SAVE_SAMPLES = process.env["ORBIT_SAVE_DICTATIONS"] === "1";

type Target = "composer" | "paste";

interface Session {
  token: string;
  languageCode: string | null;
  secondaryLanguages: string[];
  keyterms: string[];
}

interface Refined {
  text: string;
  detectedLanguage?: string;
}

interface Dictation {
  readonly id: number;
  readonly target: Target;
  /** Milliseconds since the press, per milestone; logged at the end. */
  readonly t: Record<string, number>;
  readonly startedAt: number;
  stopped: boolean;
  refine: Promise<Refined | null> | null;
  /** Base path of the saved sample, without extension. */
  sample: string | null;
  finished: boolean;
}

let capture: BrowserWindow | null = null;
let mainWindow: () => BrowserWindow | null = () => null;
let current: Dictation | null = null;
let nextId = 1;
let keys: TapHold | null = null;

// ---------------------------------------------------------------------------
// Sessions: one token is always minted ahead, so the press never waits on it.

let stock: Promise<{ session: Session; mintedAt: number }> | null = null;

async function mintSession(): Promise<Session> {
  const client = convexClient();
  if (client === null) throw new Error("Not connected yet.");
  return await client.action(api.elevenlabs.dictationSession, {});
}

function restock(): void {
  if (auth.getStatus().state !== "signedIn") return;
  const next = mintSession().then((session) => ({ session, mintedAt: Date.now() }));
  // A failed prefetch is not an error yet; the press mints its own.
  next.catch((error: unknown) => {
    if (stock === next) stock = null;
    log("[dictation] could not prefetch a session:", error);
  });
  stock = next;
}

/** Each stocked promise goes to exactly one caller: a single-use token used twice is a dead socket. */
async function takeSession(): Promise<Session> {
  log("[dictation] session requested");
  const stocked = stock;
  stock = null;
  let item = stocked === null ? null : await stocked.catch(() => null);
  if (item === null || Date.now() - item.mintedAt > SESSION_TTL_MS) {
    item = { session: await mintSession(), mintedAt: Date.now() };
  }
  restock();
  return item.session;
}

// ---------------------------------------------------------------------------
// The capture window.

function createCaptureWindow(): void {
  const win = new BrowserWindow({
    show: false,
    width: 320,
    height: 200,
    skipTaskbar: true,
    webPreferences: {
      preload: join(__dirname, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Hidden, and must still run its audio graph at full speed.
      backgroundThrottling: false,
      // The start/stop tones play with no user gesture in this page.
      autoplayPolicy: "no-user-gesture-required",
    },
  });
  capture = win;
  // The window is never shown, so its console would otherwise go nowhere.
  win.webContents.on("console-message", (event) => {
    log(`[capture] ${event.message}`);
  });
  win.webContents.on("did-fail-load", (_event, code, description, url) => {
    log(`[capture] failed to load ${url}: ${code} ${description}`);
  });
  win.webContents.on("render-process-gone", (_event, details) => {
    log("[dictation] capture window crashed:", details.reason);
    if (current !== null) abandon("The microphone stopped unexpectedly. Try again.");
    win.destroy();
    if (capture === win) {
      capture = null;
      createCaptureWindow();
    }
  });
  if (DEV_URL !== undefined && !app.isPackaged) void win.loadURL(`${DEV_URL}/dictation.html`);
  else void win.loadFile(join(__dirname, "../renderer/dictation.html"));
}

// ---------------------------------------------------------------------------
// Start, stop, finish.

function mark(d: Dictation, milestone: string): void {
  d.t[milestone] ??= Math.round(performance.now() - d.startedAt);
}

const MICROPHONE_PANE = "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone";

/**
 * The capture window is hidden, and a hidden window cannot show macOS's
 * microphone prompt: its request is simply denied. So main asks first, where
 * the prompt can appear, and only then lets the window open the mic.
 */
async function microphoneAllowed(): Promise<boolean> {
  if (process.platform !== "darwin") return true;
  const status = systemPreferences.getMediaAccessStatus("microphone");
  if (status === "granted") return true;
  if (status === "not-determined") return await systemPreferences.askForMediaAccess("microphone");
  log(`[dictation] microphone access is ${status}`);
  new Notification({
    title: "Microphone access needed",
    body: "Allow Orbit under Privacy & Security → Microphone.",
  }).show();
  void shell.openExternal(MICROPHONE_PANE);
  return false;
}

function start(target?: Target): void {
  if (process.platform === "darwin" && systemPreferences.getMediaAccessStatus("microphone") !== "granted") {
    // Rare (first run, or permission revoked): ask, and start only once allowed.
    keys?.reset();
    void microphoneAllowed().then((allowed) => {
      log(`[dictation] microphone ${allowed ? "allowed" : "not allowed"}`);
      if (allowed) start(target);
    });
    return;
  }
  if (capture === null || capture.isDestroyed()) {
    log("[dictation] start ignored: no capture window");
    return;
  }
  const main = mainWindow();
  const focused = BrowserWindow.getFocusedWindow();
  const d: Dictation = {
    id: nextId++,
    target: target ?? (main !== null && focused === main ? "composer" : "paste"),
    t: {},
    startedAt: performance.now(),
    stopped: false,
    refine: null,
    sample: null,
    finished: false,
  };
  current = d;
  log(`[dictation] #${d.id} start -> ${d.target}`);
  setTrayRecording(true);
  send(capture, "dictation:command", { kind: "start", id: d.id, sound: SOUND, keepPcm: SAVE_SAMPLES });
  if (main !== null && !main.isDestroyed()) send(main, "dictation:state", { recording: true, target: d.target });
}

function stop(): void {
  const d = current;
  if (d === null || d.stopped || capture === null) return;
  d.stopped = true;
  mark(d, "stop");
  setTrayRecording(false);
  send(capture, "dictation:command", { kind: "stop", id: d.id, sound: SOUND, keepPcm: false });
  const main = mainWindow();
  if (main !== null && !main.isDestroyed()) send(main, "dictation:state", { recording: false, target: d.target });
  setTimeout(() => {
    if (d.finished) return;
    log(`[dictation] #${d.id} no final from the capture window after ${STOP_TIMEOUT_MS} ms`);
    void finish(d, { text: "", language: null });
  }, STOP_TIMEOUT_MS).unref();
}

/** End a dictation that cannot produce text, and say why. */
function abandon(message: string): void {
  const d = current;
  if (d === null) return;
  if (!d.stopped && capture !== null) send(capture, "dictation:command", { kind: "cancel", id: d.id, sound: false, keepPcm: false });
  d.finished = true;
  current = null;
  keys?.reset();
  setTrayRecording(false);
  log(`[dictation] #${d.id} abandoned: ${message}`);
  const main = mainWindow();
  if (main !== null && !main.isDestroyed()) {
    send(main, "dictation:state", { recording: false, target: d.target });
    // The composer shows a spinner until a final arrives; an empty one clears it.
    if (d.target === "composer") send(main, "dictation:live", { text: "", final: true });
  }
  new Notification({ title: "Dictation", body: message }).show();
}

async function refine(bytes: Uint8Array, mimeType: string): Promise<Refined | null> {
  const token = await auth.getToken(false);
  if (token === null) return null;
  try {
    const response = await fetch(new URL("/transcribe", SITE_URL), {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": mimeType },
      body: Buffer.from(bytes),
      signal: AbortSignal.timeout(REFINE_HARD_LIMIT_MS),
    });
    if (!response.ok) {
      log("[dictation] refinement failed:", response.status, await response.text().catch(() => ""));
      return null;
    }
    return (await response.json()) as Refined;
  } catch (error) {
    log("[dictation] refinement failed:", error);
    return null;
  }
}

function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([promise, new Promise<null>((resolve) => setTimeout(() => resolve(null), Math.max(0, ms)))]);
}

const ISO3: Record<string, string> = { ron: "ro", rum: "ro", eng: "en" };
function sameLanguage(a: string | null | undefined, b: string | null | undefined): boolean {
  if (a == null || b == null) return true;
  const norm = (c: string) => ISO3[c.toLowerCase()] ?? c.toLowerCase();
  return norm(a) === norm(b);
}

async function finish(d: Dictation, realtime: { text: string; language: string | null }): Promise<void> {
  if (d.finished) return;
  d.finished = true;
  mark(d, "realtime");
  const heard = realtime.text.trim();
  const waitMs =
    heard.length > 0 ? d.startedAt + (d.t["stop"] ?? 0) + REFINE_BUDGET_MS - performance.now() : REFINE_HARD_LIMIT_MS;
  const refined = d.refine === null ? null : await within(d.refine, waitMs);
  if (refined !== null) mark(d, "refined");

  // A refinement that heard a different language than realtime misheard a
  // short clip; realtime was told which two languages to expect.
  const useRefined =
    refined !== null && refined.text.trim().length > 0 && (heard.length === 0 || sameLanguage(refined.detectedLanguage, realtime.language));
  const text = useRefined ? refined.text.trim() : heard;
  if (current === d) current = null;

  if (text.length > 0) {
    const main = mainWindow();
    if (d.target === "composer" && main !== null && !main.isDestroyed()) {
      send(main, "dictation:live", { text, final: true });
    } else {
      await pasteText(text);
    }
    mark(d, "delivered");
  } else if (d.target === "composer") {
    const main = mainWindow();
    if (main !== null && !main.isDestroyed()) send(main, "dictation:live", { text: "", final: true });
  }
  if (d.sample !== null) {
    const record = { realtime, refined, chosen: useRefined ? "refined" : "realtime", text, timings: d.t };
    void writeFile(`${d.sample}.json`, JSON.stringify(record, null, 2)).catch(() => undefined);
    // Pre-filled with what was delivered; the user corrects it into the reference.
    void writeFile(`${d.sample}.ref.txt`, `${text}\n`, { flag: "wx" }).catch(() => undefined);
  }
  log(
    `[dictation] #${d.id} ${d.target} source=${useRefined ? "refined" : "realtime"} lang=${realtime.language ?? "?"}/${refined?.detectedLanguage ?? "?"} timings=${JSON.stringify(d.t)}`,
  );
}

function saveSample(webm: Uint8Array, wav: Uint8Array | undefined): string {
  const dir = join(app.getPath("userData"), "dictation-samples");
  const base = join(dir, new Date().toISOString().replace(/[:.]/g, "-"));
  log(`[dictation] sample saved to ${base}.*`);
  void mkdir(dir, { recursive: true })
    .then(() =>
      Promise.all([writeFile(`${base}.webm`, webm), wav === undefined ? null : writeFile(`${base}.wav`, wav)]),
    )
    .catch((error: unknown) => log("[dictation] could not save the sample:", error));
  return base;
}

function onReport(report: DictationReport): void {
  const d = current;
  if (report.kind !== "partial") log(`[dictation] #${report.id} report ${report.kind}${report.kind === "error" ? `: ${report.message}` : ""}`);
  if (d === null || report.id !== d.id) return;
  switch (report.kind) {
    case "listening":
    case "connected":
      mark(d, report.kind);
      return;
    case "partial": {
      mark(d, "firstPartial");
      // Lengths only: enough to tell text the server dropped from text the box lost.
      log(`[dictation] #${d.id} partial ${report.text.length} chars`);
      const main = mainWindow();
      if (d.target === "composer" && main !== null && !main.isDestroyed()) {
        send(main, "dictation:live", { text: report.text, final: false });
      }
      return;
    }
    case "audio":
      mark(d, "audio");
      d.refine = report.bytes.length > 0 ? refine(report.bytes, report.mimeType) : null;
      if (SAVE_SAMPLES) d.sample = saveSample(report.bytes, report.wav);
      return;
    case "realtime":
      void finish(d, report);
      return;
    case "error":
      abandon(report.message);
      return;
  }
}

// ---------------------------------------------------------------------------
// The dictation hotkey: tap to toggle, hold to talk.

function tapHold(): TapHold {
  keys ??= new TapHold(startKeyHook());
  return keys;
}

/** The dictation hotkey went down. */
export function press(): void {
  const action = tapHold().press(performance.now());
  log(`[dictation] hotkey press -> ${action}`);
  if (action === "start" && current !== null && !current.stopped) {
    // A dictation started outside the key's state (after the mic prompt, or
    // from the mic button): this press means stop.
    keys?.reset();
    stop();
    return;
  }
  if (action === "start") start();
  else if (action === "stop") stop();
}

/** The composer's mic button. Always toggles, always into the composer. */
function toggle(): void {
  log(`[dictation] mic button (current: ${current === null ? "none" : current.stopped ? "finishing" : "recording"})`);
  keys?.reset();
  if (current !== null && !current.stopped) stop();
  else if (current === null) start("composer");
}

export function startDictation(getMainWindow: () => BrowserWindow | null): void {
  mainWindow = getMainWindow;
  log(`[dictation] ready; log at ${logPath()}`);
  createCaptureWindow();

  handle("dictation:session", takeSession);
  handle("dictation:report", async (report) => onReport(report));
  handle("dictation:toggle", async () => toggle());

  onKeyRelease((keycode) => {
    const accelerator = boundAccelerator("dictate");
    if (accelerator === undefined || !keycodesFor(accelerator).has(keycode)) return;
    if (keys?.release(performance.now()) === "stop") stop();
  });

  restock();
  auth.onStatusChange((status) => {
    if (status.state === "signedIn") restock();
    else stock = null;
  });
  // Keep the stocked token fresh, so a press after a long idle still connects at once.
  setInterval(() => {
    void stock?.then((item) => {
      if (Date.now() - item.mintedAt > SESSION_TTL_MS) restock();
    });
  }, 60_000).unref();
}
