"use client";

import { useEffect } from "react";

const IS_MAC =
  typeof navigator !== "undefined" &&
  /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent);

export interface HotkeySpec {
  readonly key: string;
  readonly mod?: boolean;
  readonly shift?: boolean;
  readonly alt?: boolean;
}

/**
 * In-window shortcuts only. Global hotkeys need the Electron shell (PRD §0.1)
 * and arrive through PlatformCapabilities instead.
 */
export function useHotkey(spec: HotkeySpec, handler: () => void, enabled = true): void {
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const mod = IS_MAC ? event.metaKey : event.ctrlKey;
      if (event.key.toLowerCase() !== spec.key.toLowerCase()) return;
      if ((spec.mod ?? false) !== mod) return;
      if ((spec.shift ?? false) !== event.shiftKey) return;
      if ((spec.alt ?? false) !== event.altKey) return;
      event.preventDefault();
      handler();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [spec.key, spec.mod, spec.shift, spec.alt, handler, enabled]);
}

export const MOD_LABEL = IS_MAC ? "⌘" : "Ctrl";
