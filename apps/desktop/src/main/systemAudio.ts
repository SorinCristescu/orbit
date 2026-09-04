import { desktopCapturer, session } from "electron";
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
  session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => {
    void desktopCapturer
      .getSources({ types: ["screen"] })
      .then(([screen]) => {
        // A video source has to be named for the request to resolve, but
        // pairing one with loopback audio hits a long-standing macOS capture
        // bug. The renderer stops the video track the moment it arrives and
        // keeps only the audio one.
        callback(screen === undefined ? {} : { video: screen, audio: "loopback" });
      })
      .catch(() => callback({}));
  });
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
