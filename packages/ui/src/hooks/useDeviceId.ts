"use client";

import { useEffect, useState } from "react";

const KEY = "orbit.deviceId";

/**
 * A stable id for this browser or desktop install.
 *
 * Only ever compared against itself: it answers "is the device capturing me, or
 * someone else?", which decides whether the composer shows a button you can
 * press or a dot you can only look at. It identifies nothing about the user.
 *
 * Generated lazily rather than in a `useState` initialiser because the server
 * render has no `localStorage`, and a value that differs between server and
 * client is a hydration mismatch.
 */
export function useDeviceId(): string {
  const [id, setId] = useState("");

  useEffect(() => {
    try {
      const existing = window.localStorage.getItem(KEY);
      if (existing !== null && existing.length > 0) {
        setId(existing);
        return;
      }
      const fresh = crypto.randomUUID();
      window.localStorage.setItem(KEY, fresh);
      setId(fresh);
    } catch {
      // Private mode, or storage disabled. A per-session id still separates
      // this device from the others; it just will not survive a reload.
      setId(crypto.randomUUID());
    }
  }, []);

  return id;
}
