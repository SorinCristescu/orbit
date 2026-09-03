import { describe, expect, it } from "vitest";
import { documentXmlToText } from "../docx.js";

/** The shape Word actually writes: runs (`w:r`) inside paragraphs (`w:p`). */
const paragraph = (...runs: string[]) =>
  `<w:p><w:pPr/>${runs.map((r) => `<w:r><w:t>${r}</w:t></w:r>`).join("")}</w:p>`;

describe("documentXmlToText", () => {
  it("joins the runs inside a paragraph without inventing spaces", () => {
    // Word splits a styled word across runs; "hel" + "lo" is one word, not two.
    expect(documentXmlToText(paragraph("hel", "lo"))).toBe("hello");
  });

  it("separates paragraphs with a blank line, which is what the chunker splits on", () => {
    const xml = paragraph("first") + paragraph("second");
    expect(documentXmlToText(xml)).toBe("first\n\nsecond");
  });

  it("keeps whitespace that xml:space marks as significant", () => {
    const xml = `<w:p><w:r><w:t xml:space="preserve">a </w:t></w:r><w:r><w:t>b</w:t></w:r></w:p>`;
    expect(documentXmlToText(xml)).toBe("a b");
  });

  it("turns tabs and breaks into whitespace rather than dropping them", () => {
    const xml = `<w:p><w:r><w:t>a</w:t><w:tab/><w:t>b</w:t><w:br/><w:t>c</w:t></w:r></w:p>`;
    expect(documentXmlToText(xml)).toBe("a\tb\nc");
  });

  it("decodes the entities Word escapes", () => {
    const xml = paragraph("Tom &amp; Jerry &lt;3 &quot;quoted&quot; &apos;a&apos;");
    expect(documentXmlToText(xml)).toBe(`Tom & Jerry <3 "quoted" 'a'`);
  });

  it("drops empty paragraphs instead of emitting runs of blank lines", () => {
    const xml = paragraph("first") + "<w:p/>" + "<w:p><w:pPr/></w:p>" + paragraph("second");
    expect(documentXmlToText(xml)).toBe("first\n\nsecond");
  });

  it("ignores text outside a text run, so field codes do not leak in", () => {
    const xml = `<w:p><w:r><w:instrText>PAGE \\* MERGEFORMAT</w:instrText><w:t>real</w:t></w:r></w:p>`;
    expect(documentXmlToText(xml)).toBe("real");
  });

  it("returns an empty string for a document with no text at all", () => {
    expect(documentXmlToText("<w:document><w:body/></w:document>")).toBe("");
  });
});
