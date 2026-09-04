import type Anthropic from "@anthropic-ai/sdk";
import { ConvexError } from "convex/values";
import { generateText } from "./anthropic.js";
import { extractDocx } from "./docx.js";

/**
 * Turning an uploaded file into text.
 *
 * The PDF path deliberately has no parser. Claude accepts a PDF as a first
 * class `document` content block and does the text-layer read *and* per-page
 * vision itself, so the PRD's two-path design — parse, detect a near-empty
 * result, then render pages for vision — collapses into one call that is
 * strictly better on scans. It also avoids `@napi-rs/canvas`, a native module
 * that could not run here at all.
 */

/** Claude caps a request at 32 MB and base64 inflates by 4/3. */
export const MAX_PDF_BYTES = 20 * 1024 * 1024;

/** Sonnet's 1M context covers far more pages than Haiku's 200k. */
const TRANSCRIBE_MODEL = "claude-sonnet-5" as const;

/**
 * Reading order is the whole problem.
 *
 * A CV, a report with a sidebar, a two-column paper: read column-by-column,
 * every entry ends up carrying the neighbouring entry's metadata. That damage
 * is invisible downstream — the text is fluent, the dates are real, and only
 * the pairing is wrong — so a later answer states a job title against the wrong
 * employer with total confidence. Naming the failure explicitly is what stops
 * it; "preserve the structure" does not.
 */
const TRANSCRIBE_PROMPT = `Transcribe this document to Markdown.

Reading order comes first. Pages are often laid out in columns, sidebars or side-by-side blocks. Do not read a column from top to bottom when doing so would separate a heading from the text that belongs to it. Follow the order a person reads in: finish one complete entry — its heading, its dates, its organisation, and its body — before starting the next.

**Begin every entry with its heading.** Pages usually print a date, an employer or a label above or beside the title; in the Markdown it must come *after* the heading. Nothing that belongs to an entry may appear before that entry's heading — the text is later split at headings, so anything left above one is silently attached to the entry before it.

Keep everything belonging to one entry together, in this order: heading, then dates, then organisation, then the body. A date, a company name or a technology list must stay with the entry it is physically aligned with on the page. If you cannot tell which entry a line belongs to, attach it to the one it sits alongside, never to the one that happens to follow it in a column.

Preserve the heading structure with #, ## and ### — the headings are what makes the result searchable later. Keep tables as Markdown tables and lists as lists.

Transcribe what is on the page. Do not reorder, summarise, merge or invent anything.

Output only the document's text. No preamble, no commentary, no summary.`;

/**
 * `btoa` needs a binary string, and building one with spread would blow the
 * stack on a multi-megabyte file. `Buffer` does not exist in this runtime.
 */
export function toBase64(bytes: Uint8Array): string {
  const CHUNK = 8192;
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

export function pdfMessage(base64: string): Anthropic.MessageParam[] {
  return [
    {
      role: "user",
      content: [
        // The document must precede the instruction, per the API's guidance.
        {
          type: "document",
          source: { type: "base64", media_type: "application/pdf", data: base64 },
        } as unknown as Anthropic.ContentBlockParam,
        { type: "text", text: TRANSCRIBE_PROMPT },
      ],
    },
  ];
}

export interface Extracted {
  readonly text: string;
  readonly method: "text" | "vision";
}

export async function extractDocument(
  blob: Blob,
  fileType: "pdf" | "md" | "docx" | "txt",
): Promise<Extracted> {
  if (fileType === "md" || fileType === "txt") {
    return { text: await blob.text(), method: "text" };
  }

  const bytes = new Uint8Array(await blob.arrayBuffer());

  if (fileType === "docx") {
    try {
      return { text: extractDocx(bytes), method: "text" };
    } catch (error) {
      throw new ConvexError({
        code: "EXTRACTION_FAILED",
        message: error instanceof Error ? error.message : "Could not read that .docx.",
      });
    }
  }

  if (bytes.byteLength > MAX_PDF_BYTES) {
    throw new ConvexError({
      code: "TOO_LARGE",
      message: `PDFs must be under ${Math.round(MAX_PDF_BYTES / 1024 / 1024)} MB.`,
    });
  }

  const text = await generateText({
    model: TRANSCRIBE_MODEL,
    system: [
      {
        type: "text",
        text: "You transcribe documents verbatim. You never summarise, and you never add commentary.",
      },
    ],
    messages: pdfMessage(toBase64(bytes)),
    maxTokens: 64_000,
  });

  // Claude read the pages as images where there was no text layer, so this is
  // the vision path whether or not it needed to be.
  return { text, method: "vision" };
}
