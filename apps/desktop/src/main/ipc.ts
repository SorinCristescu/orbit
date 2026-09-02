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

const ready = new WeakSet<Electron.WebContents>();
const queued = new WeakMap<Electron.WebContents, Array<() => void>>();

/** The renderer calls this once AppShell has mounted its event listeners. */
export function markReady(contents: Electron.WebContents): void {
  ready.add(contents);
  for (const fn of queued.get(contents) ?? []) fn();
  queued.delete(contents);
}

/**
 * Events queue until the renderer says it is listening. Matters after the
 * hidden window was destroyed to save memory (PLAN task 45): a hotkey
 * capture recreates it, and the result must not fire into a blank page.
 */
export function send<E extends Event>(win: BrowserWindow, event: E, payload: EventPayload<E>): void {
  if (win.isDestroyed()) return;
  const contents = win.webContents;
  const deliver = () => {
    if (!contents.isDestroyed()) contents.send(event, events[event].parse(payload));
  };
  if (ready.has(contents)) deliver();
  else queued.set(contents, [...(queued.get(contents) ?? []), deliver]);
}
