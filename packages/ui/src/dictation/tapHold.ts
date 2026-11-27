/**
 * One dictation key, two gestures:
 *   - tap  (press and release quickly): start; the next press stops.
 *   - hold (keep it down past HOLD_MS): talk while held; releasing stops.
 *
 * Recording starts on the press either way, so a hold never waits to find
 * out it is a hold. Without key-release events (no native hook), every press
 * toggles.
 */

export const HOLD_MS = 350;
/** Key auto-repeat fires every ~30 ms once it starts; a real second press is never this fast. */
const REPEAT_MS = 150;

export type TapHoldAction = "start" | "stop" | "none";

type State =
  | { readonly kind: "idle" }
  | { readonly kind: "pending"; readonly startedAt: number }
  | { readonly kind: "toggle" };

export class TapHold {
  private state: State = { kind: "idle" };
  private lastPressAt = Number.NEGATIVE_INFINITY;
  private readonly releaseSupported: boolean;

  constructor(releaseSupported: boolean) {
    this.releaseSupported = releaseSupported;
  }

  press(now: number): TapHoldAction {
    const repeat = now - this.lastPressAt < REPEAT_MS;
    this.lastPressAt = now;
    switch (this.state.kind) {
      case "idle":
        this.state = { kind: "pending", startedAt: now };
        return "start";
      case "pending":
        if (this.releaseSupported && repeat) return "none";
        this.state = { kind: "idle" };
        return "stop";
      case "toggle":
        this.state = { kind: "idle" };
        return "stop";
    }
  }

  release(now: number): TapHoldAction {
    if (this.state.kind !== "pending") return "none";
    if (now - this.state.startedAt >= HOLD_MS) {
      this.state = { kind: "idle" };
      return "stop";
    }
    this.state = { kind: "toggle" };
    return "none";
  }

  /** Recording ended for another reason (error, mic button); the next press starts again. */
  reset(): void {
    this.state = { kind: "idle" };
  }

  get active(): boolean {
    return this.state.kind !== "idle";
  }
}
