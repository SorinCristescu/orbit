/**
 * Splitting a document into retrievable pieces.
 *
 * Deliberately simple. `voyage-context-4` embeds each chunk with the rest of
 * its document in view, so a chunk that starts mid-thought is far less damaging
 * than it would be with per-chunk embeddings — which is what the PRD's §4.4
 * recursive-splitter design was defending against. Headings where they exist,
 * blank lines otherwise, and a hard cap with overlap as the backstop.
 */

/** ~800 tokens of English at roughly 4 chars per token. */
export const MAX_CHUNK_CHARS = 3200;
/** Enough to carry a sentence across a boundary without duplicating a paragraph. */
export const CHUNK_OVERLAP_CHARS = 200;

export interface Chunk {
  readonly text: string;
  readonly order: number;
}

/** A markdown ATX heading: up to six #, then a space and a title. */
const HEADING = /^#{1,6}\s+\S/;

function sections(text: string, kind: "md" | "txt"): string[] {
  if (kind !== "md") return text.split(/\n\s*\n/);

  const out: string[] = [];
  let current: string[] = [];
  for (const line of text.split("\n")) {
    if (HEADING.test(line) && current.length > 0) {
      out.push(current.join("\n"));
      current = [];
    }
    current.push(line);
  }
  if (current.length > 0) out.push(current.join("\n"));
  return out;
}

/** Hard-split anything still over the cap, overlapping so boundaries are not cliffs. */
function capped(section: string): string[] {
  if (section.length <= MAX_CHUNK_CHARS) return [section];
  const pieces: string[] = [];
  let start = 0;
  while (start < section.length) {
    pieces.push(section.slice(start, start + MAX_CHUNK_CHARS));
    if (start + MAX_CHUNK_CHARS >= section.length) break;
    start += MAX_CHUNK_CHARS - CHUNK_OVERLAP_CHARS;
  }
  return pieces;
}

/** A heading with nothing under it carries no information worth an embedding. */
function hasBody(section: string): boolean {
  return section
    .split("\n")
    .filter((line) => !HEADING.test(line) && line.trim() !== "#" && line.trim() !== "##")
    .join("")
    .trim().length > 0;
}

export function chunkDocument(raw: string, kind: "md" | "txt"): Chunk[] {
  // CRLF would otherwise ride along into the embedding and the rendered source.
  const text = raw.replace(/\r\n/g, "\n").trim();
  if (text.length === 0) return [];

  return sections(text, kind)
    .filter((section) => section.trim().length > 0 && hasBody(section))
    .flatMap(capped)
    .map((piece) => piece.trim())
    .filter((piece) => piece.length > 0)
    .map((text, order) => ({ text, order }));
}
