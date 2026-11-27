import { app } from "electron";
import { hostname } from "node:os";
import { ConvexClient } from "convex/browser";
import { api } from "@orbit/backend/api";
import { DEFAULT_HOTKEYS } from "@orbit/backend/defaults";
import * as auth from "./auth";
import { applyHotkeys, releaseHotkeys, type HotkeyHandler } from "./hotkeys";
import { setTrayPaused } from "./tray";

/**
 * Main's own reactive Convex client. Two consumers today: the hotkey keymap
 * (task 18b — rebinds on either laptop the moment `preferences.hotkeys`
 * changes) and the device heartbeat (task 20). Both belong in main because
 * both must work with no window open.
 */

const HEARTBEAT_MS = 60_000;

let shared: ConvexClient | null = null;

/** The same authenticated client, for main's one-off calls (dictation sessions). */
export function convexClient(): ConvexClient | null {
  return shared;
}

export function startSync(deviceId: string, onAction: HotkeyHandler): void {
  const client = new ConvexClient(import.meta.env.MAIN_VITE_CONVEX_URL);
  shared = client;
  client.setAuth(({ forceRefreshToken }) => auth.getToken(forceRefreshToken));

  // Defaults are live before the first query result, and remain the answer
  // while signed out.
  applyHotkeys(DEFAULT_HOTKEYS, onAction);
  let lastKeymap = "";

  client.onUpdate(
    api.users.current,
    {},
    (user) => {
      // PRD §6.5: paused = no hotkeys at all and a greyed tray, until resumed.
      const paused = user?.preferences.paused === true;
      const keymap = user === null ? DEFAULT_HOTKEYS : { ...DEFAULT_HOTKEYS, ...user.preferences.hotkeys };
      const fingerprint = JSON.stringify({ paused, keymap });
      if (fingerprint === lastKeymap) return;
      lastKeymap = fingerprint;
      setTrayPaused(paused);
      if (paused) releaseHotkeys();
      else applyHotkeys(keymap, onAction);
    },
    (error) => console.warn("[sync] users.current failed:", error.message),
  );

  const beat = () => {
    if (auth.getStatus().state !== "signedIn") return;
    void client
      .mutation(api.devices.heartbeat, {
        deviceId,
        name: hostname(),
        platform: process.platform,
        appVersion: app.getVersion(),
      })
      .catch((error: unknown) => console.warn("[sync] heartbeat failed:", error));
  };
  setInterval(beat, HEARTBEAT_MS).unref();

  auth.onStatusChange((status) => {
    // Re-arm the token fetcher so the socket re-authenticates immediately
    // after sign-in instead of at its next scheduled refresh.
    client.setAuth(({ forceRefreshToken }) => auth.getToken(forceRefreshToken));
    if (status.state === "signedIn") beat();
  });
  if (auth.getStatus().state === "signedIn") beat();
}
