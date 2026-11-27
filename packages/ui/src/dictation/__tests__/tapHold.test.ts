import { describe, expect, it } from "vitest";
import { HOLD_MS, TapHold } from "../tapHold";

describe("TapHold with key-release events", () => {
  it("a tap starts, the next press stops", () => {
    const k = new TapHold(true);
    expect(k.press(0)).toBe("start");
    expect(k.release(100)).toBe("none");
    expect(k.press(3000)).toBe("stop");
    expect(k.active).toBe(false);
  });

  it("a hold talks until release", () => {
    const k = new TapHold(true);
    expect(k.press(0)).toBe("start");
    expect(k.release(HOLD_MS + 1)).toBe("stop");
    expect(k.active).toBe(false);
  });

  it("ignores key auto-repeat while held", () => {
    const k = new TapHold(true);
    k.press(0);
    expect(k.press(40)).toBe("none");
    expect(k.press(80)).toBe("none");
    expect(k.release(2000)).toBe("stop");
  });

  it("a second press with the release missed still stops, so the key is never stuck", () => {
    const k = new TapHold(true);
    k.press(0);
    expect(k.press(4000)).toBe("stop");
  });

  it("the release after the stopping press does nothing", () => {
    const k = new TapHold(true);
    k.press(0);
    k.release(100);
    k.press(3000);
    expect(k.release(3100)).toBe("none");
  });
});

describe("TapHold without key-release events", () => {
  it("every press toggles", () => {
    const k = new TapHold(false);
    expect(k.press(0)).toBe("start");
    expect(k.press(100)).toBe("stop");
    expect(k.press(200)).toBe("start");
  });
});

describe("reset", () => {
  it("lets the next press start again", () => {
    const k = new TapHold(true);
    k.press(0);
    k.reset();
    expect(k.press(5000)).toBe("start");
  });
});
