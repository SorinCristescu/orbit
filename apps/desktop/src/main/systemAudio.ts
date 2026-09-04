import { app, desktopCapturer, session } from "electron";
import { ensureScreenPermission } from "./capture";

/**
 * Loopback capture: what the speakers are playing, which on a call is the other
 * participants and never your own microphone.
 *
 * On macOS this goes through ScreenCaptureKit, available without a signed
 * kernel extension since 13.2, so it needs no native module — only the Screen
 * Recording grant the capture feature already asks for.
 */
/**
 * Chromium hides loopback capture behind feature flags, and they must be set
 * before the app is ready — after that the switch is simply ignored.
 *
 * This is what was missing, and its absence is deceptive: without the flags the
 * handler still runs, the permission still passes, and the capture fails deep
 * inside the media stack as "Could not start video source". Nothing points at a
 * flag.
 *
 * `MacLoopbackAudioForScreenShare` turns loopback on;
 * `MacSckSystemAudioLoopbackOverride` routes it through ScreenCaptureKit, which
 * is what makes it work without a kernel extension on macOS 13+.
 */
export function enableLoopbackFeatures(): void {
  app.commandLine.appendSwitch(
    "enable-features",
    ["MacLoopbackAudioForScreenShare", "MacSckSystemAudioLoopbackOverride"].join(","),
  );
}

export function installLoopbackHandler(): void {
  session.defaultSession.setDisplayMediaRequestHandler(
    (_request, callback) => {
      // A video source *is* named, contrary to what the "audio only" advice
      // suggests: the working combination is a real source plus loopback audio,
      // with the feature flags above enabling it. The renderer stops the video
      // track on arrival, so nothing is ever captured from the screen.
      void desktopCapturer
        .getSources({ types: ["screen"] })
        .then(([screen]) => {
          callback(screen === undefined ? {} : { video: screen, audio: "loopback" });
        })
        .catch(() => callback({}));
    },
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
