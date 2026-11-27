import { describe, expect, it } from "vitest";
import { detectionPrompt, parseDetection } from "../listen.js";

describe("parseDetection", () => {
  it("answers a question asked of the user, with the standalone rewrite", () => {
    const raw = '{"isQuestion": true, "addressedToUser": true, "question": "Cât costă integrarea?"}';
    expect(parseDetection(raw)).toEqual({ answer: true, question: "Cât costă integrarea?" });
  });

  it("reads JSON wrapped in a code fence", () => {
    const raw = '```json\n{"isQuestion": true, "addressedToUser": true, "question": "Când livrați?"}\n```';
    expect(parseDetection(raw)).toEqual({ answer: true, question: "Când livrați?" });
  });

  it("does not answer a question that is not addressed to the user", () => {
    const raw = '{"isQuestion": true, "addressedToUser": false, "question": "Ce mai faci?"}';
    expect(parseDetection(raw).answer).toBe(false);
  });

  it("does not answer an empty rewrite", () => {
    const raw = '{"isQuestion": true, "addressedToUser": true, "question": "  "}';
    expect(parseDetection(raw).answer).toBe(false);
  });

  it("fails closed on anything malformed", () => {
    expect(parseDetection("not json").answer).toBe(false);
    expect(parseDetection('{"isQuestion": "yes"}').answer).toBe(false);
    expect(parseDetection("").answer).toBe(false);
  });
});

describe("detectionPrompt", () => {
  it("separates the conversation from the line under test, and says when a screenshot is attached", () => {
    const text = detectionPrompt({ transcript: "Eu: Bună.\nInterlocutor: Cât costă?", latest: "Cât costă?", hasImage: true });
    expect(text).toContain("<conversation>");
    expect(text).toContain("Interlocutor: Cât costă?");
    expect(text).toContain("<latest>\nCât costă?\n</latest>");
    expect(text).toContain("screenshot");
  });

  it("says nothing about a screenshot when there is none", () => {
    expect(detectionPrompt({ transcript: "x", latest: "x", hasImage: false })).not.toContain("screenshot");
  });

  it("caps the transcript, keeping its most recent end", () => {
    const transcript = `${"a".repeat(10_000)}END`;
    const text = detectionPrompt({ transcript, latest: "q", hasImage: false });
    expect(text.length).toBeLessThan(5_000);
    expect(text).toContain("END");
  });
});
