import { describe, expect, it } from "vitest";
import {
  MAX_KEYTERMS,
  MAX_KEYTERM_LENGTH,
  REALTIME_KEYTERMS,
  isUsefulTitle,
  realtimeKeyterms,
  sanitizeKeyterms,
  mergeKeyterms,
  SENT_KEYTERMS,
} from "../keyterms.js";

describe("sanitizeKeyterms", () => {
  it("strips brackets, which the live API rejects outright", () => {
    expect(sanitizeKeyterms(["[Convex]"])).toEqual(["Convex"]);
  });

  it("drops empty and whitespace-only terms, which 400 the whole request", () => {
    // One bad term fails the entire transcription, not just that term.
    expect(sanitizeKeyterms(["", "   ", "Convex"])).toEqual(["Convex"]);
  });

  it("keeps what the API actually accepts: spaces, commas, quotes, diacritics", () => {
    const input = ["custom hook", "Vite, Rollup", '"quoted"', "fișă", "pacient"];
    expect(sanitizeKeyterms(input)).toEqual(input);
  });

  it("truncates to the 50-character limit", () => {
    const [only] = sanitizeKeyterms(["x".repeat(80)]);
    expect(only).toHaveLength(MAX_KEYTERM_LENGTH);
  });

  it("deduplicates so a repeated term does not waste the budget", () => {
    expect(sanitizeKeyterms(["Convex", "Convex", "[Convex]"])).toEqual(["Convex"]);
  });

  it("caps at 1000 terms", () => {
    const many = Array.from({ length: 1200 }, (_, i) => `term${i}`);
    expect(sanitizeKeyterms(many)).toHaveLength(MAX_KEYTERMS);
  });

  it("returns an empty list for empty input, so the field is simply omitted", () => {
    expect(sanitizeKeyterms([])).toEqual([]);
  });
});

describe("mergeKeyterms", () => {
  it("keeps manual terms when the cap forces a choice", () => {
    // 100 slots, and ElevenLabs bills a 20% surcharge plus a 20-second minimum
    // above that — so what gets dropped matters. A term typed by hand wins.
    const derived = Array.from({ length: 200 }, (_, i) => `derived-${i}`);
    const merged = mergeKeyterms(["fișă", "Convex"], derived);
    expect(merged).toHaveLength(SENT_KEYTERMS);
    expect(merged[0]).toBe("fișă");
    expect(merged[1]).toBe("Convex");
  });

  it("does not send a term twice when both sources have it", () => {
    expect(mergeKeyterms(["Convex"], ["Convex", "Orbit"])).toEqual(["Convex", "Orbit"]);
  });

  it("stays under the surcharge threshold", () => {
    const many = Array.from({ length: 500 }, (_, i) => `t${i}`);
    expect(mergeKeyterms(many, many).length).toBeLessThanOrEqual(SENT_KEYTERMS);
  });
});

describe("realtimeKeyterms", () => {
  it("puts manual terms first and caps at the realtime limit of 50", () => {
    const derived = Array.from({ length: 80 }, (_, i) => `term${i}`);
    const out = realtimeKeyterms(["Orbit"], derived);
    expect(out).toHaveLength(REALTIME_KEYTERMS);
    expect(out[0]).toBe("Orbit");
  });

  it("drops terms over 20 characters rather than cutting them into a different word", () => {
    expect(realtimeKeyterms(["Convex", "a very long product name here"], [])).toEqual(["Convex"]);
  });
});

describe("isUsefulTitle", () => {
  it("keeps short proper nouns", () => {
    expect(isUsefulTitle("Fișa pacientului")).toBe(true);
    expect(isUsefulTitle("Convex")).toBe(true);
  });

  it("drops filename-like titles nobody says out loud", () => {
    expect(isUsefulTitle("IMG 20260914 103355")).toBe(false);
    expect(isUsefulTitle("raport final versiune noua pentru client")).toBe(false);
    expect(isUsefulTitle("")).toBe(false);
  });
});
