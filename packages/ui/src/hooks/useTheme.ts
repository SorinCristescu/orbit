"use client";

import { useEffect } from "react";

export type Theme = "light" | "dark" | "system";

/** Read by the pre-paint script in each shell, written here. */
export const THEME_STORAGE_KEY = "orbit.theme";

/**
 * `theme/tokens.css` already expresses all three states — `:root` is the light
 * palette, `[data-theme="dark"]` forces dark, and the `prefers-color-scheme`
 * block is skipped when `data-theme="light"` is present. Nothing ever set the
 * attribute, so the stored preference changed nothing.
 */
export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  if (theme === "system") root.removeAttribute("data-theme");
  else root.dataset.theme = theme;
}

export function useTheme(theme: Theme | undefined): void {
  useEffect(() => {
    if (theme === undefined) return;
    applyTheme(theme);
    // The preference lives in Convex, so it is unknown until that query
    // resolves. Mirroring it locally lets the shell apply it before the first
    // paint instead of flashing the system theme on every load.
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Private windows and blocked site data: the flash is the only cost.
    }
  }, [theme]);
}

/**
 * Applies the last known choice before the first paint, so the system theme
 * does not render and then swap once the Convex query resolves.
 *
 * Two shapes for two constraints: the Electron renderer calls `bootTheme` from
 * its bundled entry, because the packaged app's CSP is `script-src 'self'` and
 * an inline script would be blocked. The web app inlines the string in <head>,
 * because its bundle only runs after the document has already painted.
 */
export function bootTheme(): void {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "light" || stored === "dark") applyTheme(stored);
  } catch {
    // Blocked site data: fall through to the system theme.
  }
}

export const THEME_BOOT_SCRIPT = `try{var t=localStorage.getItem("${THEME_STORAGE_KEY}");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;
