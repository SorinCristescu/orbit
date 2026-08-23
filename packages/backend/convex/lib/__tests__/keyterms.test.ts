import { describe, expect, it } from "vitest";
import { MAX_KEYTERMS, MAX_KEYTERM_LENGTH, sanitizeKeyterms } from "../keyterms.js";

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
