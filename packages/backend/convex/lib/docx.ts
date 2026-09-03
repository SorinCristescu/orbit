import { unzipSync, strFromU8 } from "fflate";

/**
 * A .docx is a zip of XML. `fflate` is pure JavaScript with no Node built-ins,
 * so this runs in Convex's default isolate — which is the whole reason the
 * ingestion path never needs a `"use node"` action.
 *
 * mammoth would be the obvious library, but its entry statically requires
 * `fs`/`path` and its browser build still assumes `Buffer`. That would force
 * the Node runtime for one file format.
 */

const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
};

function decode(text: string): string {
  return text.replace(/&(?:amp|lt|gt|quot|apos);/g, (match) => ENTITIES[match] ?? match);
}

/**
 * Word splits a single word across runs whenever styling changes, so runs are
 * concatenated with nothing between them; only paragraphs become breaks.
 *
 * Exported separately from the unzip so the parsing — the part with the edge
 * cases — is testable without constructing a zip archive.
 */
export function documentXmlToText(xml: string): string {
  const paragraphs: string[] = [];

  // Both <w:p>…</w:p> and the self-closing <w:p/> Word writes for a blank line.
  for (const match of xml.matchAll(/<w:p(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/w:p>)/g)) {
    const body = match[1];
    if (body === undefined) continue;

    let text = "";
    // Only <w:t> is visible text. <w:instrText> holds field codes like
    // "PAGE \* MERGEFORMAT", which would otherwise be indexed as content.
    for (const token of body.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br\/>/g)) {
      if (token[0].startsWith("<w:tab")) text += "\t";
      else if (token[0].startsWith("<w:br")) text += "\n";
      else text += decode(token[1] ?? "");
    }

    if (text.trim().length > 0) paragraphs.push(text);
  }

  return paragraphs.join("\n\n");
}

export function extractDocx(bytes: Uint8Array): string {
  const files = unzipSync(bytes, { filter: (f) => f.name === "word/document.xml" });
  const xml = files["word/document.xml"];
  if (xml === undefined) {
    throw new Error("That .docx has no word/document.xml — it may be corrupt.");
  }
  return documentXmlToText(strFromU8(xml));
}
