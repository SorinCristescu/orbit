import { v } from "convex/values";

/**
 * Which capture is running, and where.
 *
 * One value rather than two booleans: the microphone and system audio are
 * mutually exclusive, and a single mode makes that structural instead of an
 * invariant two flags have to be trusted to maintain.
 */
export const captureMode = v.union(v.literal("mic"), v.literal("system"));
export type CaptureMode = "mic" | "system";

export const captureState = v.object({
  mode: captureMode,
  /** Which device is holding the microphone; every other device only watches. */
  deviceId: v.string(),
  startedAt: v.number(),
  /** Refreshed while capture runs, so a dead writer stops pulsing on its own. */
  beatAt: v.number(),
});

export interface CaptureState {
  readonly mode: CaptureMode;
  readonly deviceId: string;
  readonly startedAt: number;
  readonly beatAt: number;
}

/** Written every 30s while capturing. */
export const HEARTBEAT_MS = 30_000;

/**
 * How long a missing heartbeat is tolerated before the state is treated as
 * dead.
 *
 * Three beats. A force-quit or a crashed tab cannot clear the row on its way
 * out, and an indicator that pulses forever after that is one people learn to
 * ignore — which is worse than no indicator at all. Long enough to survive a
 * slow write or a laptop briefly asleep, short enough that a stuck pulse
 * disappears while the user is still looking at it.
 */
export const STALE_AFTER_MS = 90_000;

export type Indicator =
  | { readonly kind: "off" }
  /** This device is capturing: its own button pulses and stopping works. */
  | { readonly kind: "local"; readonly mode: CaptureMode }
  /** Another device is: a dot, not a button, because stop is not ours to offer. */
  | { readonly kind: "remote"; readonly mode: CaptureMode; readonly deviceId: string };

export function indicatorFor(
  state: CaptureState | undefined,
  localDeviceId: string,
  now: number,
): Indicator {
  if (state === undefined) return { kind: "off" };
  if (now - state.beatAt > STALE_AFTER_MS) return { kind: "off" };
  if (state.deviceId === localDeviceId) return { kind: "local", mode: state.mode };
  return { kind: "remote", mode: state.mode, deviceId: state.deviceId };
}
