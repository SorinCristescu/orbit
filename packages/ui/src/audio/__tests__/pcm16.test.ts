import { describe, expect, it } from "vitest";
import { encodeChunk, encodePcm16, floatToInt16, toBase64 } from "../pcm16";

const readSamples = (bytes: Uint8Array): number[] => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Array.from({ length: bytes.length / 2 }, (_, i) => view.getInt16(i * 2, true));
};

describe("floatToInt16", () => {
  it("maps silence to zero", () => {
    expect(floatToInt16(0)).toBe(0);
  });

  it("maps full scale to the asymmetric limits", () => {
    // Two's complement is not symmetric: -32768 exists, +32768 does not.
    expect(floatToInt16(1)).toBe(32767);
    expect(floatToInt16(-1)).toBe(-32768);
  });

  it("clamps beyond full scale instead of wrapping", () => {
    // Unclamped this wraps to a large negative number and is heard as a click.
    expect(floatToInt16(1.5)).toBe(32767);
    expect(floatToInt16(-2)).toBe(-32768);
  });

  it("survives NaN, which a starved audio graph can produce", () => {
    expect(floatToInt16(Number.NaN)).toBe(0);
  });

  it("keeps mid-scale roughly proportional", () => {
    expect(floatToInt16(0.5)).toBeCloseTo(16384, -1);
  });
});

describe("encodePcm16", () => {
  it("writes two little-endian bytes per sample", () => {
    const bytes = encodePcm16(new Float32Array([0, 1, -1]));
    expect(bytes).toHaveLength(6);
    // 32767 little-endian is ff 7f, not 7f ff — this failure transcribes as
    // noise rather than erroring.
    expect(Array.from(bytes.subarray(2, 4))).toEqual([0xff, 0x7f]);
  });

  it("round-trips a waveform", () => {
    const input = new Float32Array([0, 0.25, -0.25, 1, -1]);
    expect(readSamples(encodePcm16(input))).toEqual(Array.from(input).map(floatToInt16));
  });

  it("handles an empty frame without throwing", () => {
    expect(encodePcm16(new Float32Array(0))).toHaveLength(0);
  });
});

describe("toBase64", () => {
  it("encodes a buffer far larger than the argument limit", () => {
    // Spreading this into String.fromCharCode overflows the call stack, and a
    // full second of 16 kHz audio is already past that.
    const big = new Uint8Array(200_000).fill(7);
    expect(() => toBase64(big)).not.toThrow();
    expect(toBase64(big).length).toBeGreaterThan(0);
  });

  it("agrees with the encoder end to end", () => {
    const frames = new Float32Array([0, 0.5, -0.5]);
    expect(encodeChunk(frames)).toBe(toBase64(encodePcm16(frames)));
  });
});
