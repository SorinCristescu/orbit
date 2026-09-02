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

/** Renderer → main, request/response. */
export const channels = {
  "auth:status": { args: z.tuple([]), result: authStatus },
  "auth:signIn": { args: z.tuple([]), result: z.void() },
  "auth:signOut": { args: z.tuple([]), result: z.void() },
  /** A fresh Clerk JWT for Convex, or null when signed out. Never the refresh token. */
  "auth:token": { args: z.tuple([z.object({ forceRefresh: z.boolean() })]), result: z.string().nullable() },
  "shell:openExternal": { args: z.tuple([z.string().url()]), result: z.void() },
  "app:info": { args: z.tuple([]), result: appInfo },
  "hotkeys:conflicts": { args: z.tuple([]), result: z.array(hotkeyConflict) },
} as const satisfies Record<string, { args: z.ZodTuple<z.ZodType[]>; result: z.ZodType }>;

export type Channel = keyof typeof channels;
export type ChannelArgs<C extends Channel> = z.infer<(typeof channels)[C]["args"]>;
export type ChannelResult<C extends Channel> = z.infer<(typeof channels)[C]["result"]>;

/** Main → renderer, fire-and-forget. */
export const events = {
  "auth:changed": authStatus,
  /** A global hotkey fired; main handles toggleWindow itself, the rest is the renderer's. */
  "hotkey": z.object({ action: z.string() }),
} as const satisfies Record<string, z.ZodType>;

export type Event = keyof typeof events;
export type EventPayload<E extends Event> = z.infer<(typeof events)[E]>;
