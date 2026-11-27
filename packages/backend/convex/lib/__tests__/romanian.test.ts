import { describe, expect, it } from "vitest";
import {
  hasRomanianDiacritics,
  isSafeCorrection,
  mergeDiacritics,
  normalizeRomanian,
  skeleton,
} from "../romanian.js";

describe("normalizeRomanian", () => {
  it("maps every cedilla form to its comma-below letter", () => {
    // ş/ţ are Turkish letters that merely look Romanian. Storing them breaks
    // search and sorting against text stored correctly.
    expect(normalizeRomanian("şi aşa ţară Ştefan Ţara")).toBe("și așa țară Ștefan Țara");
  });

  it("folds the decomposed form before substituting", () => {
    // s + U+0327 renders as ş but is two codepoints; without the NFC pass the
    // substitution misses exactly the inputs most likely to be wrong.
    const decomposed = "şi";
    expect(decomposed).not.toBe("și");
    expect(normalizeRomanian(decomposed)).toBe("și");
  });

  it("leaves correct Romanian untouched", () => {
    const correct = "Aș vrea să văd fișierul în care sunt câteva schimbări.";
    expect(normalizeRomanian(correct)).toBe(correct);
  });

  it("leaves English, code and punctuation alone", () => {
    const code = "const x = useEffect(() => {}, []); // don't touch";
    expect(normalizeRomanian(code)).toBe(code);
  });
});

describe("hasRomanianDiacritics", () => {
  it("finds them in either encoding", () => {
    expect(hasRomanianDiacritics("așa")).toBe(true);
    expect(hasRomanianDiacritics("aşa")).toBe(true);
  });

  it("is false for text written without them", () => {
    expect(hasRomanianDiacritics("as vrea sa fac o schimbare")).toBe(false);
  });
});

describe("skeleton", () => {
  it("treats the cedilla and comma forms as the same letter", () => {
    expect(skeleton("şi")).toBe(skeleton("și"));
  });

  it("erases case, punctuation and every diacritic", () => {
    expect(skeleton("Aș vrea, să văd!")).toBe(skeleton("as vrea sa vad"));
  });
});

describe("isSafeCorrection", () => {
  const raw = "as vrea sa fac o schimbare in fisierul asta";

  it("accepts a pure restoration", () => {
    // Diacritics, capitalisation and a full stop: everything the pass is for.
    expect(isSafeCorrection(raw, "Aș vrea să fac o schimbare în fișierul ăsta.")).toBe(true);
  });

  it("rejects a substituted word", () => {
    expect(isSafeCorrection(raw, "Aș dori să fac o schimbare în fișierul ăsta.")).toBe(false);
  });

  it("rejects an inserted word", () => {
    expect(isSafeCorrection(raw, "Aș vrea să fac acum o schimbare în fișierul ăsta.")).toBe(false);
  });

  it("rejects a dropped word", () => {
    expect(isSafeCorrection(raw, "Aș vrea să fac o schimbare în fișierul.")).toBe(false);
  });

  it("rejects a reordering", () => {
    expect(isSafeCorrection("am fost la magazin ieri", "ieri am fost la magazin")).toBe(false);
  });

  it("rejects a dropped filler, which a cleanup model would remove", () => {
    // The most likely real failure: the model helpfully tidies the transcript.
    expect(isSafeCorrection("deci ăăă am terminat", "Am terminat.")).toBe(false);
  });

  it("rejects an empty correction", () => {
    expect(isSafeCorrection(raw, "")).toBe(false);
    expect(isSafeCorrection(raw, "   ")).toBe(false);
  });

  it("tolerates whitespace and line-break differences", () => {
    expect(isSafeCorrection("unu doi   trei", "Unu, doi.\nTrei!")).toBe(true);
  });

  it("leaves code-switched English intact when it is unchanged", () => {
    expect(
      isSafeCorrection(
        "am facut un refactor la componenta useEffect",
        "Am făcut un refactor la componenta useEffect.",
      ),
    ).toBe(true);
  });

  it("catches an English word being translated", () => {
    expect(
      isSafeCorrection(
        "am facut un refactor la componenta",
        "Am făcut o refactorizare la componentă.",
      ),
    ).toBe(false);
  });
});

describe("mergeDiacritics", () => {
  it("takes every restored word when only diacritics and punctuation moved", () => {
    expect(mergeDiacritics("as vrea sa vad fisierul", "Aș vrea să văd fișierul.")).toBe(
      "Aș vrea să văd fișierul.",
    );
  });

  it("keeps the restored words around one the model rewrote", () => {
    // All-or-nothing threw away every diacritic for a single substituted word.
    expect(mergeDiacritics("mi-e foame si sete acum", "mi-e foame și poftă acum")).toBe(
      "mi-e foame și sete acum",
    );
  });

  it("ignores words the model inserted", () => {
    expect(mergeDiacritics("vreau sa plec", "vreau foarte mult să plec")).toBe("vreau să plec");
  });

  it("keeps words the model dropped", () => {
    expect(mergeDiacritics("deci vreau sa plec", "vreau să plec")).toBe("deci vreau să plec");
  });

  it("keeps the original spacing between words", () => {
    expect(mergeDiacritics("sa  vad\nfisierul", "să văd fișierul")).toBe("să  văd\nfișierul");
  });

  it("returns the original for an empty correction", () => {
    expect(mergeDiacritics("sa vad", "")).toBe("sa vad");
  });

  it("normalises cedillas in the result", () => {
    expect(mergeDiacritics("si asa", "şi aşa")).toBe("și așa");
  });
});
