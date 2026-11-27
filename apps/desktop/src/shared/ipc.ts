import { z } from "zod";

/**
 * PRD §6.2: the IPC surface is narrow and typed. This file is the single
 * source of truth for both directions — main parses every request against
 * `channels[name].args` before trusting it, preload derives its method
 * signatures from the same table, and the renderer sees only `OrbitApi`.
 *
 * Adding a channel means adding a schema here; there is no other way to give
 * it a name that typechecks on either side (PLAN task 14).
 */

export const authStatus = z.object({
  state: z.enum(["signedOut", "signingIn", "signedIn"]),
  /** Non-null while signingIn or after a failed attempt; surfaced verbatim. */
  error: z.string().nullable(),
});
export type AuthStatus = z.infer<typeof authStatus>;

export const appInfo = z.object({
  version: z.string(),
  platform: z.enum(["darwin", "win32", "linux"]),
  deviceId: z.string(),
});
export type AppInfo = z.infer<typeof appInfo>;

export const hotkeyConflict = z.object({
  action: z.string(),
  accelerator: z.string(),
  reason: z.string(),
});
export type HotkeyConflict = z.infer<typeof hotkeyConflict>;

export const capturedImage = z.object({
  bytes: z.instanceof(Uint8Array),
  mimeType: z.string(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
export type CapturedImage = z.infer<typeof capturedImage>;

const rect = z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() });
export type Rect = z.infer<typeof rect>;

/** What the capture overlay needs to draw itself. Coordinates are DIP. */
export const overlayInfo = z.object({
  mode: z.enum(["region", "window"]),
  /** Overlay window origin, so page coords + origin = screen DIP coords. */
  origin: z.object({ x: z.number(), y: z.number() }),
  displays: z.array(z.object({ id: z.number(), bounds: rect, scaleFactor: z.number() })),
  sources: z.array(z.object({ id: z.string(), name: z.string(), thumbnail: z.string() })),
});
export type OverlayInfo = z.infer<typeof overlayInfo>;

export const overlayResult = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("region"), displayId: z.number(), rect }),
  z.object({ kind: z.literal("window"), sourceId: z.string() }),
  z.object({ kind: z.literal("cancel") }),
]);
export type OverlayResult = z.infer<typeof overlayResult>;

/** What a live dictation socket is opened with (backend `elevenlabs.dictationSession`). */
export const dictationSession = z.object({
  token: z.string(),
  languageCode: z.string().nullable(),
  secondaryLanguages: z.array(z.string()),
  keyterms: z.array(z.string()),
});

/**
 * The hidden capture window reports progress to main, which owns the decision
 * of what text lands where. `id` ties a report to the dictation it belongs to,
 * so a late message from a cancelled one is ignored.
 */
export const dictationReport = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("listening"), id: z.number() }),
  z.object({ kind: z.literal("connected"), id: z.number() }),
  z.object({ kind: z.literal("partial"), id: z.number(), text: z.string() }),
  /** The recording, sent the moment it stops so the refinement pass can start at once. */
  z.object({
    kind: z.literal("audio"),
    id: z.number(),
    bytes: z.instanceof(Uint8Array),
    mimeType: z.string(),
    /** 16 kHz WAV of the same audio, only when samples are being kept for the eval set. */
    wav: z.instanceof(Uint8Array).optional(),
  }),
  /** Realtime's final text, after the closing commit came back (or timed out). */
  z.object({
    kind: z.literal("realtime"),
    id: z.number(),
    text: z.string(),
    language: z.string().nullable(),
  }),
  z.object({ kind: z.literal("error"), id: z.number(), message: z.string() }),
]);
export type DictationReport = z.infer<typeof dictationReport>;

/** Renderer → main, request/response. */
export const channels = {
  "auth:status": { args: z.tuple([]), result: authStatus },
  "auth:signIn": { args: z.tuple([]), result: z.void() },
  "auth:signOut": { args: z.tuple([]), result: z.void() },
  /** A fresh Clerk JWT for Convex, or null when signed out. Never the refresh token. */
  "auth:token": { args: z.tuple([z.object({ forceRefresh: z.boolean() })]), result: z.string().nullable() },
  "shell:openExternal": { args: z.tuple([z.string().url()]), result: z.void() },
  "app:info": { args: z.tuple([]), result: appInfo },
  "app:ready": { args: z.tuple([]), result: z.void() },
  "hotkeys:conflicts": { args: z.tuple([]), result: z.array(hotkeyConflict) },
  "capture:region": { args: z.tuple([]), result: capturedImage.nullable() },
  "capture:fullScreen": { args: z.tuple([]), result: capturedImage.nullable() },
  "capture:window": { args: z.tuple([]), result: capturedImage.nullable() },
  "overlay:info": { args: z.tuple([]), result: overlayInfo },
  "overlay:done": { args: z.tuple([overlayResult]), result: z.void() },
  /**
   * Screen Recording is what gates loopback audio on macOS, and it cannot be
   * prompted for programmatically — so the renderer asks first rather than
   * starting a capture that silently returns nothing.
   */
  "systemAudio:ensurePermission": { args: z.tuple([]), result: z.boolean() },
  "quickAsk:resize": { args: z.tuple([z.number().positive()]), result: z.void() },
  "quickAsk:close": { args: z.tuple([]), result: z.void() },
  "quickAsk:openThread": { args: z.tuple([z.string().min(1)]), result: z.void() },
  /** Capture window only: a ready socket config, usually minted ahead of time. */
  "dictation:session": { args: z.tuple([]), result: dictationSession },
  /** Capture window only. */
  "dictation:report": { args: z.tuple([dictationReport]), result: z.void() },
  /** The composer's mic button: start or stop a dictation into the composer. */
  "dictation:toggle": { args: z.tuple([]), result: z.void() },
  /** The listening assistant: keep the main window alive while it listens, even hidden. */
  "listen:hold": { args: z.tuple([z.boolean()]), result: z.void() },
  /** The listening assistant opens the microphone in the main window; main asks macOS first. */
  "listen:ensureMicrophone": { args: z.tuple([]), result: z.boolean() },
} as const satisfies Record<string, { args: z.ZodTuple<z.ZodType[]>; result: z.ZodType }>;

export type Channel = keyof typeof channels;
export type ChannelArgs<C extends Channel> = z.infer<(typeof channels)[C]["args"]>;
export type ChannelResult<C extends Channel> = z.infer<(typeof channels)[C]["result"]>;

/** Main → renderer, fire-and-forget. */
export const events = {
  "auth:changed": authStatus,
  /** A global hotkey fired; main handles toggleWindow itself, the rest is the renderer's. */
  "hotkey": z.object({ action: z.string() }),
  /** A hotkey-initiated capture finished (PRD §5 F4); captureOnly is the ⌥ variant (F5 AC4). */
  "capture:result": capturedImage.extend({ captureOnly: z.boolean() }),
  /** Main asks the window to show a thread (Quick Ask → "Open in Orbit"). */
  "navigate": z.object({ threadId: z.string() }),
  /** macOS hides the traffic lights in full screen; the renderer drops its inset. */
  "window:fullscreen": z.object({ fullscreen: z.boolean() }),
  /** Main → capture window. */
  "dictation:command": z.object({
    kind: z.enum(["start", "stop", "cancel"]),
    id: z.number(),
    sound: z.boolean(),
    /** Keep the 16 kHz PCM for a WAV sample (ORBIT_SAVE_DICTATIONS). */
    keepPcm: z.boolean(),
  }),
  /** Main → main window: a dictation started or ended (mic button state, stop read-aloud). */
  "dictation:state": z.object({ recording: z.boolean(), target: z.enum(["composer", "paste"]) }),
  /**
   * Main → main window, for a dictation aimed at the composer: the text so far
   * (`final: false`, replaced by each update) and then the text to keep.
   */
  "dictation:live": z.object({ text: z.string(), final: z.boolean() }),
} as const satisfies Record<string, z.ZodType>;

export type Event = keyof typeof events;
export type EventPayload<E extends Event> = z.infer<(typeof events)[E]>;
