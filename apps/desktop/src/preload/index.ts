import { contextBridge, ipcRenderer } from "electron";
import type {
  Channel,
  ChannelArgs,
  ChannelResult,
  Event,
  EventPayload,
  HudResult,
  OverlayResult,
} from "@shared/ipc";

/**
 * PRD §6.2: explicit named methods, no generic `invoke(channel, args)`.
 * Type-only imports keep this file free of runtime dependencies, which a
 * sandboxed preload cannot load anyway.
 */
function invoke<C extends Channel>(channel: C, ...args: ChannelArgs<C>): Promise<ChannelResult<C>> {
  return ipcRenderer.invoke(channel, ...args) as Promise<ChannelResult<C>>;
}

function on<E extends Event>(event: E, cb: (payload: EventPayload<E>) => void): () => void {
  const listener = (_e: unknown, payload: EventPayload<E>) => cb(payload);
  ipcRenderer.on(event, listener);
  return () => {
    ipcRenderer.off(event, listener);
  };
}

const orbit = {
  auth: {
    status: () => invoke("auth:status"),
    signIn: () => invoke("auth:signIn"),
    signOut: () => invoke("auth:signOut"),
    token: (forceRefresh: boolean) => invoke("auth:token", { forceRefresh }),
    onChange: (cb: (payload: EventPayload<"auth:changed">) => void) => on("auth:changed", cb),
  },
  shell: {
    openExternal: (url: string) => invoke("shell:openExternal", url),
  },
  app: {
    info: () => invoke("app:info"),
    ready: () => invoke("app:ready"),
    onNavigate: (cb: (payload: EventPayload<"navigate">) => void) => on("navigate", cb),
    onFullscreen: (cb: (payload: EventPayload<"window:fullscreen">) => void) => on("window:fullscreen", cb),
  },
  /** Used only by the Quick Ask page. */
  quickAsk: {
    resize: (height: number) => invoke("quickAsk:resize", height),
    close: () => invoke("quickAsk:close"),
    openThread: (threadId: string) => invoke("quickAsk:openThread", threadId),
  },
  hotkeys: {
    conflicts: () => invoke("hotkeys:conflicts"),
    onAction: (cb: (payload: EventPayload<"hotkey">) => void) => on("hotkey", cb),
  },
  capture: {
    region: () => invoke("capture:region"),
    fullScreen: () => invoke("capture:fullScreen"),
    window: () => invoke("capture:window"),
    onResult: (cb: (payload: EventPayload<"capture:result">) => void) => on("capture:result", cb),
  },
  dictation: {
    onResult: (cb: (payload: EventPayload<"dictation:result">) => void) => on("dictation:result", cb),
  },
  /** Used only by the capture overlay page. */
  overlay: {
    info: () => invoke("overlay:info"),
    done: (result: OverlayResult) => invoke("overlay:done", result),
  },
  /** Used only by the push-to-talk HUD page. */
  hud: {
    info: () => invoke("hud:info"),
    done: (result: HudResult) => invoke("hud:done", result),
  },
};

export type OrbitApi = typeof orbit;

contextBridge.exposeInMainWorld("orbit", orbit);
