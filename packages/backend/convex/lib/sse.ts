/**
 * SSE frames are delimited by a blank line, and a chunk from the network is not
 * guaranteed to end on one — a `data:` line routinely arrives split across two
 * reads. Parsing is pure and buffer-carrying so that boundary case is testable
 * without a socket.
 */
export interface SseParseResult {
  readonly payloads: string[];
  readonly rest: string;
}

export function parseSseFrames(buffer: string): SseParseResult {
  const payloads: string[] = [];
  let rest = buffer;

  for (;;) {
    const boundary = rest.indexOf("\n\n");
    if (boundary === -1) break;

    const frame = rest.slice(0, boundary);
    rest = rest.slice(boundary + 2);

    // A frame may carry `event:` and `id:` lines too; only `data:` matters here.
    const dataLine = frame.split("\n").find((line) => line.startsWith("data:"));
    if (dataLine === undefined) continue;

    const payload = dataLine.slice(5).trim();
    if (payload.length === 0 || payload === "[DONE]") continue;
    payloads.push(payload);
  }

  return { payloads, rest };
}
