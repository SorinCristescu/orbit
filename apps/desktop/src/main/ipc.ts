import { ipcMain, type BrowserWindow } from "electron";
import {
  channels,
  events,
  type Channel,
  type ChannelArgs,
  type ChannelResult,
  type Event,
  type EventPayload,
} from "@shared/ipc";

/**
 * PRD §6.2: the renderer is untrusted. Every payload is parsed against its
 * schema before the handler sees it; a malformed request rejects the promise
 * on the renderer side and leaves main untouched (PLAN task 15).
 */
export function handle<C extends Channel>(
  channel: C,
  fn: (...args: ChannelArgs<C>) => Promise<ChannelResult<C>>,
): void {
  ipcMain.handle(channel, async (_event, ...raw: unknown[]) => {
    const parsed = channels[channel].args.safeParse(raw);
    if (!parsed.success) {
      throw new Error(`ipc ${channel}: rejected payload — ${parsed.error.message}`);
    }
    return fn(...(parsed.data as ChannelArgs<C>));
  });
}

export function send<E extends Event>(win: BrowserWindow, event: E, payload: EventPayload<E>): void {
  if (win.isDestroyed()) return;
  win.webContents.send(event, events[event].parse(payload));
}
