import { describe, expect, it } from "vitest";
import { chunkDocument, CHUNK_OVERLAP_CHARS, MAX_CHUNK_CHARS } from "../chunking.js";

describe("chunkDocument — markdown", () => {
  it("splits on headings, so a chunk is a section rather than an arbitrary window", () => {
    const chunks = chunkDocument("# One\n\nalpha\n\n# Two\n\nbeta", "md");
    expect(chunks).toHaveLength(2);
    expect(chunks[0]?.text).toContain("alpha");
    expect(chunks[1]?.text).toContain("beta");
  });

  it("keeps the heading with its body, which is most of what makes a chunk searchable", () => {
    const chunks = chunkDocument("## Refund policy\n\nWithin 30 days.", "md");
    expect(chunks[0]?.text).toContain("Refund policy");
    expect(chunks[0]?.text).toContain("30 days");
  });

  it("numbers chunks in document order", () => {
    const chunks = chunkDocument("# A\n\na\n\n# B\n\nb\n\n# C\n\nc", "md");
    expect(chunks.map((c) => c.order)).toEqual([0, 1, 2]);
  });

  it("splits a section that is longer than the cap", () => {
    const chunks = chunkDocument(`# Big\n\n${"word ".repeat(2000)}`, "md");
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) expect(chunk.text.length).toBeLessThanOrEqual(MAX_CHUNK_CHARS);
  });

  it("overlaps split pieces, so a sentence on a boundary is not orphaned", () => {
    const chunks = chunkDocument(`# Big\n\n${"alpha beta ".repeat(500)}`, "md");
    expect(chunks.length).toBeGreaterThan(1);
    const [first, second] = chunks;
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    // The tail of one chunk must reappear at the head of the next, or a
    // sentence spanning the cut is retrievable from neither.
    const tail = (first?.text ?? "").slice(-CHUNK_OVERLAP_CHARS / 2).trim();
    expect(second?.text).toContain(tail);
  });

  it("does not emit a chunk for a heading with no body", () => {
    const chunks = chunkDocument("# Empty\n\n# Real\n\ncontent", "md");
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.text).toContain("content");
  });
});

describe("chunkDocument — plain text", () => {
  it("splits on blank lines when there are no headings to lean on", () => {
    const chunks = chunkDocument("first para\n\nsecond para", "txt");
    expect(chunks).toHaveLength(2);
  });

  it("handles CRLF, which is what a Windows-authored file actually contains", () => {
    const chunks = chunkDocument("first\r\n\r\nsecond", "txt");
    expect(chunks).toHaveLength(2);
    expect(chunks[0]?.text).not.toContain("\r");
  });
});

describe("chunkDocument — degenerate input", () => {
  it("returns nothing for an empty or whitespace-only document", () => {
    expect(chunkDocument("", "md")).toEqual([]);
    expect(chunkDocument("   \n\n  \t ", "md")).toEqual([]);
    expect(chunkDocument("#\n\n##\n", "md")).toEqual([]);
  });

  it("still produces a chunk for a document with no structure at all", () => {
    const chunks = chunkDocument("just one line with no markup", "txt");
    expect(chunks).toHaveLength(1);
  });
});

describe("text sitting above a heading", () => {
  it("is attached to the section before it, not the heading below", () => {
    // Not a wish — a constraint the PDF transcription prompt depends on.
    // A CV prints each role's dates and employer above its title; transcribed
    // in that order, the split at the heading tears them apart and every role
    // ends up labelled with its neighbour's dates. The prompt therefore
    // requires each entry to *lead* with its heading, and this test is why.
    const chunks = chunkDocument(
      [
        "## WORK EXPERIENCE",
        "",
        "September 2024 - April 2026",
        "Company: Somewhere Ltd",
        "",
        "### Senior Engineer",
        "",
        "- Did the work described here.",
      ].join("\n"),
      "md",
    );
    const withDates = chunks.find((c) => c.text.includes("September 2024"));
    expect(withDates?.text).not.toContain("### Senior Engineer");
  });
});
