/**
 * The AudioWorklet source, as a string.
 *
 * A worklet must be loaded from a URL, and shipping a separate file through
 * four build setups (Next, Vite, Electron dev, Electron packaged) is four ways
 * for the path to be wrong at runtime. A blob URL built here cannot be.
 *
 * A worklet rather than the deprecated `ScriptProcessorNode` because that one
 * runs on the main thread — the thread the composer animates on.
 */
const SOURCE = `
class PcmTap extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    // A disconnected or silent graph delivers empty arrays; posting them would
    // be a message per render quantum for nothing.
    if (channel && channel.length > 0) {
      this.port.postMessage(new Float32Array(channel));
    }
    return true;
  }
}
registerProcessor("pcm-tap", PcmTap);
`;

export function workletUrl(): string {
  return URL.createObjectURL(new Blob([SOURCE], { type: "application/javascript" }));
}
