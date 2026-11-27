import { describe, expect, it } from "vitest";
import { TranscriptBuffer, audioMessage, parseMessage, realtimeUrl } from "../realtime";

describe("realtimeUrl", () => {
  it("carries the model, token, format, manual commits and the language config", () => {
    const url = new URL(
      realtimeUrl({ token: "t0k", languageCode: "ro", secondaryLanguages: ["en"], keyterms: ["Orbit", "Convex"] }),
    );
    expect(url.origin + url.pathname).toBe("wss://api.elevenlabs.io/v1/speech-to-text/realtime");
    const p = url.searchParams;
    expect(p.get("model_id")).toBe("scribe_v2_realtime");
    expect(p.get("token")).toBe("t0k");
    expect(p.get("audio_format")).toBe("pcm_16000");
    expect(p.get("commit_strategy")).toBe("manual");
    expect(p.get("language_code")).toBe("ro");
    expect(p.getAll("secondary_languages")).toEqual(["en"]);
    expect(p.getAll("keyterms")).toEqual(["Orbit", "Convex"]);
  });

  it("omits the language for auto-detection", () => {
    const url = new URL(realtimeUrl({ token: "t", languageCode: null, secondaryLanguages: [], keyterms: [] }));
    expect(url.searchParams.has("language_code")).toBe(false);
  });
});

describe("audioMessage", () => {
  it("sends every required field, including sample_rate on the final commit", () => {
    // The first client's commit lacked sample_rate, and the final transcript never came.
    expect(JSON.parse(audioMessage("", true))).toEqual({
      message_type: "input_audio_chunk",
      audio_base_64: "",
      commit: true,
      sample_rate: 16000,
    });
    expect(JSON.parse(audioMessage("AAA=")).commit).toBe(false);
  });
});

describe("parseMessage", () => {
  it("reads transcripts by message_type", () => {
    expect(parseMessage('{"message_type":"partial_transcript","text":"buna"}')).toEqual({
      kind: "partial",
      text: "buna",
    });
    expect(parseMessage('{"message_type":"committed_transcript","text":"Bună ziua."}')).toEqual({
      kind: "committed",
      text: "Bună ziua.",
    });
    expect(parseMessage('{"message_type":"session_started","session_id":"x"}')).toEqual({ kind: "started" });
  });

  it("takes the detected language from the delayed timestamps message", () => {
    expect(
      parseMessage('{"message_type":"committed_transcript_with_timestamps","text":"x","language_code":"ron"}'),
    ).toEqual({ kind: "language", code: "ron" });
  });

  it("turns every named error into an error, never a silent ignore", () => {
    expect(parseMessage('{"message_type":"auth_error","error":"bad token"}')).toEqual({
      kind: "error",
      type: "auth_error",
      message: "bad token",
    });
    expect(parseMessage('{"message_type":"invalid_request","error":""}')).toMatchObject({
      kind: "error",
      message: "invalid_request",
    });
  });

  it("ignores garbage and unknown types", () => {
    expect(parseMessage("not json")).toEqual({ kind: "ignored" });
    expect(parseMessage('{"message_type":"committed_transcript_entities"}')).toEqual({ kind: "ignored" });
  });
});

describe("TranscriptBuffer", () => {
  it("shows committed segments followed by the live tail", () => {
    const b = new TranscriptBuffer();
    b.apply({ kind: "partial", text: "bun" });
    expect(b.text()).toBe("bun");
    b.apply({ kind: "committed", text: "Bună ziua." });
    b.apply({ kind: "partial", text: "ce mai" });
    expect(b.text()).toBe("Bună ziua. ce mai");
    expect(b.committed()).toBe("Bună ziua.");
  });
});
