/**
 * Float32 audio to the wire format Scribe realtime expects: `pcm_16000` —
 * 16 kHz, signed 16-bit, little-endian, base64.
 *
 * Small enough to inline and exactly the kind of code that is wrong in ways
 * nothing catches: a sign error or the wrong endianness produces audio that
 * still decodes, still has the right duration, and transcribes as noise. So it
 * lives here with tests rather than inside an audio callback.
 */

/** Full-scale negative is -32768 but full-scale positive is only 32767. */
const MAX_POSITIVE = 0x7fff;
const MAX_NEGATIVE = 0x8000;

/**
 * The Web Audio API nominally produces -1..1 but does not guarantee it — gain,
 * resampling and summed sources all overshoot. Unclamped, a sample just past
 * 1.0 wraps to a large negative number, which is heard as a click.
 */
export function floatToInt16(sample: number): number {
  if (Number.isNaN(sample)) return 0;
  if (sample >= 1) return MAX_POSITIVE;
  if (sample <= -1) return -MAX_NEGATIVE;
  return Math.round(sample * (sample < 0 ? MAX_NEGATIVE : MAX_POSITIVE));
}

export function encodePcm16(frames: Float32Array): Uint8Array {
  const out = new Uint8Array(frames.length * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < frames.length; i++) {
    // `true` is little-endian, which is what pcm_16000 means here.
    view.setInt16(i * 2, floatToInt16(frames[i] ?? 0), true);
  }
  return out;
}

/**
 * `btoa` needs a binary string, and spreading a multi-second buffer into
 * `String.fromCharCode` overflows the argument limit — the same trap as
 * lib/extract.ts, hit here on every audio frame rather than once per document.
 */
export function toBase64(bytes: Uint8Array): string {
  const CHUNK = 8192;
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

export function encodeChunk(frames: Float32Array): string {
  return toBase64(encodePcm16(frames));
}
