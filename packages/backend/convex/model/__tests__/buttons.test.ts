import { describe, expect, it } from "vitest";
import { canPin, MAX_BUTTONS, MAX_LABEL_LENGTH, normalizeLabel } from "../buttons.js";

describe("normalizeLabel", () => {
  it("falls back to the skill name when the box is left empty", () => {
    expect(normalizeLabel("", "Code review")).toBe("Code review");
    expect(normalizeLabel("   ", "Code review")).toBe("Code review");
  });

  it("trims, so a stray space does not become part of the label", () => {
    expect(normalizeLabel("  Review  ", "Skill")).toBe("Review");
  });

  it("collapses inner whitespace, which a paste from a doc usually carries", () => {
    expect(normalizeLabel("Deep\n  code   review", "Skill")).toBe("Deep code review");
  });

  it("caps length so one paste cannot blow out the button grid", () => {
    const label = normalizeLabel("x".repeat(200), "Skill");
    expect(label).toHaveLength(MAX_LABEL_LENGTH);
  });

  it("does not leave a trailing space when the cap lands mid-gap", () => {
    // Slicing "aaa… b" at the boundary must not yield "aaa… ".
    const label = normalizeLabel(`${"a".repeat(MAX_LABEL_LENGTH - 1)} tail`, "Skill");
    expect(label).toBe("a".repeat(MAX_LABEL_LENGTH - 1));
  });

  it("returns null only for an explicit unpin", () => {
    expect(normalizeLabel(null, "Skill")).toBeNull();
  });
});

describe("canPin", () => {
  it("allows pinning up to the cap", () => {
    expect(canPin(0, false)).toBe(true);
    expect(canPin(MAX_BUTTONS - 1, false)).toBe(true);
  });

  it("refuses one past the cap", () => {
    expect(canPin(MAX_BUTTONS, false)).toBe(false);
  });

  it("still lets an already-pinned skill be renamed at the cap", () => {
    // Otherwise the fourth button becomes uneditable.
    expect(canPin(MAX_BUTTONS, true)).toBe(true);
  });
});
