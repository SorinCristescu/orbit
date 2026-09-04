import { describe, expect, it } from "vitest";
import { DEFAULT_HOTKEYS, reconcileHotkeys } from "../hotkeys.js";

describe("reconcileHotkeys", () => {
  it("drops actions that no longer exist", () => {
    // Exactly what was left in the database after hold-to-talk was removed.
    const stale = { quickAsk: "Alt+Space", pushToTalk: "Alt+Space", dictateAndSend: "Alt+Shift+Space" };
    const out = reconcileHotkeys(stale);
    expect(out["pushToTalk"]).toBeUndefined();
    expect(out["dictateAndSend"]).toBeUndefined();
  });

  it("fills in actions added since the keymap was saved", () => {
    const out = reconcileHotkeys({ quickAsk: "Alt+Space" });
    expect(out["dictate"]).toBe(DEFAULT_HOTKEYS["dictate"]);
    expect(out["systemAudio"]).toBe(DEFAULT_HOTKEYS["systemAudio"]);
  });

  it("keeps the user's own rebindings", () => {
    expect(reconcileHotkeys({ dictate: "F13" })["dictate"]).toBe("F13");
  });

  it("treats an empty binding as unset rather than as a dead key", () => {
    expect(reconcileHotkeys({ readAloud: "" })["readAloud"]).toBe(DEFAULT_HOTKEYS["readAloud"]);
  });

  it("returns the full default set for a user who has never customised one", () => {
    expect(reconcileHotkeys(undefined)).toEqual(DEFAULT_HOTKEYS);
  });
});
