import { session } from "electron";
import { ensureScreenPermission } from "./capture";

/**
 * Loopback capture: what the speakers are playing, which on a call is the other
 * participants and never your own microphone.
 *
 * On macOS this goes through ScreenCaptureKit, available without a signed
 * kernel extension since 13.2, so it needs no native module — only the Screen
 * Recording grant the capture feature already asks for.
 */
export function installLoopbackHandler(): void {
  session.defaultSession.setDisplayMediaRequestHandler(
    (_request, callback) => {
      // Audio and nothing else. Naming a video source alongside loopback audio
      // is the documented macOS capture bug, and it surfaces as "Could not
      // start video source" — the audio never gets a chance. The renderer still
      // asks for video because getDisplayMedia requires it in the request; the
      // handler simply declines to supply one.
      callback({ audio: "loopback" });
    },
    // Orbit picks the source itself, so the OS picker would only be a dialog
    // the user has to dismiss before a meeting.
    { useSystemPicker: false },
  );
}

/**
 * Screen Recording cannot be prompted for programmatically on macOS: the OS
 * grants it out of band and applies it on next launch. `ensureScreenPermission`
 * already opens the right pane and says so, so a capture never starts silently
 * returning nothing.
 */
export async function ensurePermission(): Promise<boolean> {
  return await ensureScreenPermission();
}
