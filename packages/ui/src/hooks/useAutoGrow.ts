"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

/** Next.js renders client components on the server too, where layout effects warn. */
const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * How tall the composer may grow before it gives up and scrolls.
 *
 * Half the viewport: enough that a dictated paragraph is visible in one glance,
 * while the conversation it is about stays on screen. A composer that can eat
 * the whole window is worse than one that scrolls.
 */
const MAX_FRACTION = 0.5;

/**
 * Grow a textarea to fit its content, and animate the change.
 *
 * The measurement is the delicate part. Reading `scrollHeight` needs the
 * element collapsed to `auto`, and that read forces a style flush — so done
 * naively, the browser takes the collapsed height as the animation's first
 * frame and every keystroke plays a shrink-then-grow flicker. Measuring with
 * transitions off, restoring the on-screen height, committing it, and only then
 * animating to the target is what makes the growth read as one smooth motion.
 *
 * Nothing here handles reduced motion: `tokens.css` already neutralises
 * transition durations globally under that media query, so honouring it is
 * automatic rather than something each animation has to remember.
 */
export function useAutoGrow(value: string) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [maxHeight, setMaxHeight] = useState(320);

  useEffect(() => {
    const update = () => setMaxHeight(Math.round(window.innerHeight * MAX_FRACTION));
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  useIsomorphicLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;

    const onScreen = el.style.height;
    el.style.transition = "none";
    el.style.height = "auto";
    const content = el.scrollHeight;
    // Put back what the user can see, and commit it, so the transition below
    // starts from there rather than from the collapsed measurement.
    el.style.height = onScreen;
    void el.offsetHeight;
    el.style.transition = "";

    el.style.height = `${Math.min(content, maxHeight)}px`;
    // Only scroll once there is genuinely nothing more to show.
    el.style.overflowY = content > maxHeight ? "auto" : "hidden";
  }, [value, maxHeight]);

  return ref;
}
