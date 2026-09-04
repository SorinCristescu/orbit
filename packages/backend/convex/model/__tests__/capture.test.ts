import { describe, expect, it } from "vitest";
import { HEARTBEAT_MS, STALE_AFTER_MS, indicatorFor } from "../capture.js";

const now = 1_000_000;
const live = { mode: "mic" as const, deviceId: "laptop", startedAt: now - 5_000, beatAt: now };

describe("indicatorFor", () => {
  it("is off when nothing is capturing", () => {
    expect(indicatorFor(undefined, "laptop", now)).toEqual({ kind: "off" });
  });

  it("marks the capturing device as local, so its button can stop it", () => {
    expect(indicatorFor(live, "laptop", now)).toEqual({ kind: "local", mode: "mic" });
  });

  it("marks every other device as remote, which renders a dot and not a button", () => {
    // A pulsing button on a machine that is not holding the microphone invites
    // a click that cannot do anything.
    expect(indicatorFor(live, "phone", now)).toEqual({
      kind: "remote",
      mode: "mic",
      deviceId: "laptop",
    });
  });

  it("goes off once the heartbeat stops, even though the row still exists", () => {
    // The case this exists for: a force-quit cannot clear the row on its way
    // out, and a pulse that never stops is one people learn to ignore.
    const dead = { ...live, beatAt: now - STALE_AFTER_MS - 1 };
    expect(indicatorFor(dead, "phone", now)).toEqual({ kind: "off" });
  });

  it("tolerates a couple of missed beats before giving up", () => {
    const late = { ...live, beatAt: now - HEARTBEAT_MS * 2 };
    expect(indicatorFor(late, "phone", now).kind).toBe("remote");
  });
});
