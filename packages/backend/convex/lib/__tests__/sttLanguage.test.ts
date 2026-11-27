import { describe, expect, it } from "vitest";
import { batchLanguage, realtimeLanguage, toIso1 } from "../sttLanguage.js";

describe("toIso1", () => {
  it("maps Scribe's ISO-639-3 codes to the two-letter ones", () => {
    expect(toIso1("ron")).toBe("ro");
    expect(toIso1("eng")).toBe("en");
    expect(toIso1("ro")).toBe("ro");
    expect(toIso1(undefined)).toBeUndefined();
  });
});

describe("realtimeLanguage", () => {
  it("pins Romanian and allows English alongside it for ro-en", () => {
    expect(realtimeLanguage("ro-en")).toEqual({ languageCode: "ro", secondaryLanguages: ["en"] });
  });

  it("pins a single language", () => {
    expect(realtimeLanguage("en")).toEqual({ languageCode: "en", secondaryLanguages: [] });
  });

  it("sends nothing for auto", () => {
    expect(realtimeLanguage("auto")).toEqual({ languageCode: null, secondaryLanguages: [] });
  });
});

describe("batchLanguage", () => {
  it("follows what realtime heard, for ro-en", () => {
    expect(batchLanguage("ro-en", "eng")).toBe("en");
    expect(batchLanguage("ro-en", "ron")).toBe("ro");
  });

  it("detects rather than forcing Romanian when realtime heard nothing usable", () => {
    expect(batchLanguage("ro-en", undefined)).toBeUndefined();
    expect(batchLanguage("ro-en", "fra")).toBeUndefined();
  });

  it("a pinned language wins over the hint", () => {
    expect(batchLanguage("ro", "eng")).toBe("ro");
  });

  it("auto sends nothing", () => {
    expect(batchLanguage("auto", "ron")).toBeUndefined();
  });
});
