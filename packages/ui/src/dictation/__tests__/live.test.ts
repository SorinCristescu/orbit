import { describe, expect, it } from "vitest";
import { applyLive } from "../live";

describe("applyLive", () => {
  it("inserts at the caret, gluing a space onto the previous word", () => {
    const r = applyLive("Salut", null, 5, "ce mai faci");
    expect(r.value).toBe("Salut ce mai faci");
    expect(r.caret).toBe(r.value.length);
  });

  it("replaces only its own span on each update", () => {
    const first = applyLive("A  B", null, 2, "bun");
    expect(first.value).toBe("A bun B");
    const second = applyLive(first.value, first.span, 0, "Bună ziua");
    expect(second.value).toBe("A Bună ziua B");
  });

  it("shrinks when the final text is shorter than the partial", () => {
    const first = applyLive("", null, 0, "bună ziua ce mai");
    const final = applyLive(first.value, first.span, 0, "Bună ziua.");
    expect(final.value).toBe("Bună ziua.");
  });

  it("removes the span, glue included, for an empty final", () => {
    const first = applyLive("Salut", null, 5, "ceva");
    expect(applyLive(first.value, first.span, 0, "").value).toBe("Salut");
  });
});
