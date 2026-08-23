"use client";

import { useEffect } from "react";

/** PRD §5 F12 AC2: installable to the home screen. */
export function RegisterServiceWorker() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    if (process.env.NODE_ENV !== "production") return;
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // Installability is a nicety; a registration failure must never break the app.
    });
  }, []);
  return null;
}
