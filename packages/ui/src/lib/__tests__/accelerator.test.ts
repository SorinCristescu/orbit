import { describe, expect, it } from "vitest";
import { fromKeyboardEvent, normalize, verdict } from "../accelerator";

const keymap = { captureRegion: "CommandOrControl+Shift+2", quickAsk: "Alt+Space", pushToTalk: "Alt+Space" };

describe("accelerator — PLAN task 40", () => {
  it("normalizes modifier order and key case", () => {
    expect(normalize("Shift+CommandOrControl+p")).toBe("CommandOrControl+Shift+P");
  });

  it("rejects an OS-reserved chord with the reason", () => {
    expect(verdict("toggleWindow", "CommandOrControl+Q", keymap)).toMatchObject({ ok: false, reason: expect.stringContaining("quit") });
  });

  it("rejects a chord another Orbit action holds, but allows the quickAsk/pushToTalk overload", () => {
    expect(verdict("toggleWindow", "Alt+Space", keymap)).toMatchObject({ ok: false });
    expect(verdict("pushToTalk", "Alt+Space", keymap)).toEqual({ ok: true });
  });

  it("builds a chord from a keyboard event using e.code for the key", () => {
    const e = { key: "™", code: "Digit2", metaKey: true, ctrlKey: false, altKey: true, shiftKey: false } as KeyboardEvent;
    const out = fromKeyboardEvent(e);
    expect(out === "CommandOrControl+Alt+2" || out === "Alt+2").toBe(true);
    expect(fromKeyboardEvent({ key: "a", code: "KeyA", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false } as KeyboardEvent)).toBeNull();
  });
});
