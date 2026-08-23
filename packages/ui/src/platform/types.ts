import type { ModelId } from "@orbit/backend/models";

/**
 * Capabilities the *shell* provides. The web shell fills these with null; the
 * Electron shell fills them with real implementations. packages/ui never
 * imports electron — this context is the seam, and it is what keeps the Tauri
 * escape hatch in PRD §0.1 a contained rewrite rather than an aspiration.
 */
export interface CaptureApi {
  readonly region: () => Promise<void>;
  readonly fullScreen: () => Promise<void>;
  readonly window: () => Promise<void>;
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
