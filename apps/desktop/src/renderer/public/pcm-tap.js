/**
 * The audio tap for system-audio capture.
 *
 * A real file rather than a blob: URL because worklet modules are fetched under
 * the CSP's `script-src`, which is `'self'` — a blob was rejected with "Unable
 * to load a worklet's module". Loosening `script-src` to allow `blob:` would
 * let any injected script run from a blob, which is a poor trade for saving a
 * static file.
 *
 * A worklet rather than the deprecated ScriptProcessorNode because that one
 * runs on the main thread, which is the thread the composer animates on.
 */

/* global AudioWorkletProcessor, registerProcessor */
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
