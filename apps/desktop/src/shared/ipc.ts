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

export const recordedAudio = z.object({
  bytes: z.instanceof(Uint8Array),
  mimeType: z.string(),
  durationMs: z.number().nonnegative(),
});
export type RecordedAudio = z.infer<typeof recordedAudio>;

export const dictationMode = z.enum(["insert", "send"]);
export type DictationMode = z.infer<typeof dictationMode>;

export const hudInfo = z.object({ mode: dictationMode, startedAt: z.number() });
export type HudInfo = z.infer<typeof hudInfo>;

export const hudResult = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("audio") }).merge(recordedAudio),
  z.object({ kind: z.literal("cancel"), reason: z.enum(["tap", "escape", "denied", "silent"]) }),
]);
export type HudResult = z.infer<typeof hudResult>;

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
  "hud:info": { args: z.tuple([]), result: hudInfo },
  "hud:done": { args: z.tuple([hudResult]), result: z.void() },
  "quickAsk:resize": { args: z.tuple([z.number().positive()]), result: z.void() },
  "quickAsk:close": { args: z.tuple([]), result: z.void() },
  "quickAsk:openThread": { args: z.tuple([z.string().min(1)]), result: z.void() },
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
  /** A push-to-talk clip finished (PRD §5 F6). */
  "dictation:result": recordedAudio.extend({ mode: dictationMode }),
  /** Main asks the window to show a thread (Quick Ask → "Open in Orbit"). */
  "navigate": z.object({ threadId: z.string() }),
  /** macOS hides the traffic lights in full screen; the renderer drops its inset. */
  "window:fullscreen": z.object({ fullscreen: z.boolean() }),
} as const satisfies Record<string, z.ZodType>;

export type Event = keyof typeof events;
export type EventPayload<E extends Event> = z.infer<(typeof events)[E]>;
