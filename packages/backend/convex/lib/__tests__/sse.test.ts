import { describe, expect, it } from "vitest";
import { parseSseFrames } from "../sse.js";

describe("parseSseFrames", () => {
  it("extracts complete frames and reports nothing left over", () => {
    const { payloads, rest } = parseSseFrames('data: {"a":1}\n\ndata: {"a":2}\n\n');
    expect(payloads).toEqual(['{"a":1}', '{"a":2}']);
    expect(rest).toBe("");
  });

  it("carries an incomplete trailing frame forward instead of dropping it", () => {
    const { payloads, rest } = parseSseFrames('data: {"a":1}\n\ndata: {"a":2');
    expect(payloads).toEqual(['{"a":1}']);
    expect(rest).toBe('data: {"a":2');
  });

  it("reassembles a payload split across two network chunks", () => {
    // The failure this guards: a token silently lost at a read boundary.
    const first = parseSseFrames('data: {"type":"content_block_del');
    expect(first.payloads).toEqual([]);
    const second = parseSseFrames(first.rest + 'ta","text":"hi"}\n\n');
    expect(second.payloads).toEqual(['{"type":"content_block_delta","text":"hi"}']);
    expect(second.rest).toBe("");
  });

  it("ignores event:/id: lines and keeps the data line", () => {
    const { payloads } = parseSseFrames('event: message_start\ndata: {"ok":true}\n\n');
    expect(payloads).toEqual(['{"ok":true}']);
  });

  it("skips keepalive comments and [DONE] sentinels", () => {
    const { payloads } = parseSseFrames(': keepalive\n\ndata: [DONE]\n\ndata: {"x":1}\n\n');
    expect(payloads).toEqual(['{"x":1}']);
  });

  it("survives a byte-at-a-time feed, which is the worst realistic case", () => {
    const wire = 'data: {"n":1}\n\ndata: {"n":2}\n\ndata: {"n":3}\n\n';
    let carry = "";
    const seen: string[] = [];
    for (const ch of wire) {
      const r = parseSseFrames(carry + ch);
      seen.push(...r.payloads);
      carry = r.rest;
    }
    expect(seen).toEqual(['{"n":1}', '{"n":2}', '{"n":3}']);
    expect(carry).toBe("");
  });
});
