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

export interface MicApi {
  readonly start: () => Promise<void>;
  readonly stop: () => Promise<void>;
  readonly isRecording: boolean;
}

export interface PlatformCapabilities {
  readonly kind: "web" | "desktop";
  /** Null on web: PRD §0.1 — screen capture is impossible in a browser tab. */
  readonly capture: CaptureApi | null;
  /** Null on web: global hotkeys require a desktop shell. */
  readonly globalHotkeys: boolean;
  readonly mic: MicApi | null;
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
  readonly defaultModel: ModelId;
}
