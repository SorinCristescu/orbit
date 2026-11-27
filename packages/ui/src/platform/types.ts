import type { ModelId } from "@orbit/backend/models";

/**
 * Capabilities the *shell* provides. The web shell fills these with null; the
 * Electron shell fills them with real implementations. packages/ui never
 * imports electron — this context is the seam, and it is what keeps the Tauri
 * escape hatch in PRD §0.1 a contained rewrite rather than an aspiration.
 */
/** Raw pixels from the shell, already downscaled (PRD §5 F4: long edge ≤ 1568). */
export interface CapturedImage {
  readonly bytes: Uint8Array;
  readonly mimeType: string;
  readonly width: number;
  readonly height: number;
}

export interface CaptureApi {
  /** Each resolves null when the user cancels or the OS denies capture. */
  readonly region: () => Promise<CapturedImage | null>;
  readonly fullScreen: () => Promise<CapturedImage | null>;
  readonly window: () => Promise<CapturedImage | null>;
  /**
   * Captures that started from a global hotkey (PRD §5 F4) arrive here.
   * `captureOnly` is the ⌥-held variant (F5 AC4): attach, do not send.
   */
  readonly onHotkeyCapture: (
    cb: (image: CapturedImage, options: { captureOnly: boolean }) => void,
  ) => () => void;
}

export interface RecordedAudio {
  readonly bytes: Uint8Array;
  readonly mimeType: string;
  readonly durationMs: number;
}

export interface SystemAudioApi {
  /**
   * Screen Recording gates loopback audio on macOS and cannot be prompted for
   * programmatically, so this may return false having only pointed the user at
   * Settings. Never start a capture without asking.
   */
  readonly ensurePermission: () => Promise<boolean>;
}

/**
 * Desktop dictation runs in the shell (a hidden capture window), not in this
 * page: it has to work with no window open. The composer drives it with the
 * mic button and receives the text live when a dictation is aimed at it.
 */
export interface DictationApi {
  readonly toggle: () => Promise<void>;
  readonly onState: (
    cb: (state: { readonly recording: boolean; readonly target: "composer" | "paste" }) => void,
  ) => () => void;
  /** The text so far (`final: false`, each replacing the last), then the text to keep. */
  readonly onLive: (cb: (live: { readonly text: string; readonly final: boolean }) => void) => () => void;
}

/** The listening assistant runs in the main window; these are the shell's parts of it. */
export interface ListenApi {
  /** Keep the window alive while listening, even when hidden. */
  readonly hold: (on: boolean) => Promise<void>;
  /** Asks macOS for the microphone if it has not been asked yet. */
  readonly ensureMicrophone: () => Promise<boolean>;
}

export interface HotkeyConflict {
  readonly action: string;
  readonly accelerator: string;
  readonly reason: string;
}

export interface PlatformCapabilities {
  readonly kind: "web" | "desktop";
  /** Null on web: only a desktop shell registers anything and can report a failed bind. */
  readonly hotkeys: { readonly conflicts: () => Promise<readonly HotkeyConflict[]> } | null;
  /** Null on web: PRD §0.1 — screen capture is impossible in a browser tab. */
  readonly capture: CaptureApi | null;
  /** Null on web: global hotkeys require a desktop shell. Actions are §6.1 names. */
  readonly onGlobalHotkey: ((cb: (action: string) => void) => () => void) | null;
  /**
   * Loopback capture of whatever the speakers are playing. Desktop only: the
   * browser has no equivalent that reaches other applications.
   */
  readonly systemAudio: SystemAudioApi | null;
  /** Null on web: the page records and transcribes itself (useRecorder). */
  readonly dictation: DictationApi | null;
  /** Null on web: listening needs system audio, which only the desktop shell can capture. */
  readonly listen: ListenApi | null;
  readonly openExternal: (url: string) => void;
}

/**
 * Everything the UI needs that is environment-specific but not a capability:
 * where the backend lives and how to get a token for it. Passed in rather than
 * imported so packages/ui depends on neither Clerk nor Next.
 */
export interface OrbitConfig {
  readonly convexSiteUrl: string;
  readonly getAuthToken: () => Promise<string | null>;
  /** Ends the session for this shell: Clerk on web, the safeStorage token on desktop. */
  readonly signOut: () => Promise<void>;
  readonly defaultModel: ModelId;
}
