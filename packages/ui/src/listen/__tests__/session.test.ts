import { describe, expect, it } from "vitest";
import { ListenSession } from "../session";

const S = 1_000;

describe("ListenSession", () => {
  it("keeps both speakers' utterances in order, labelled for the model", () => {
    const s = new ListenSession<string>();
    s.add("them", "Bună, mulțumesc că ai venit.", 0);
    s.add("me", "Mulțumesc pentru invitație.", 3 * S);
    expect(s.utterances.map((u) => u.speaker)).toEqual(["them", "me"]);
    expect(s.transcript(4 * S)).toBe("Interlocutor: Bună, mulțumesc că ai venit.\nEu: Mulțumesc pentru invitație.");
  });

  it("ignores empty utterances", () => {
    const s = new ListenSession<string>();
    expect(s.add("them", "   ", 0)).toBe(false);
    expect(s.utterances).toHaveLength(0);
  });

  it("drops the microphone's echo of what the speakers just played", () => {
    const s = new ListenSession<string>();
    s.add("them", "Cât ar costa integrarea cu sistemul nostru?", 10 * S);
    expect(s.add("me", "cât ar costa integrarea cu sistemul nostru", 11 * S)).toBe(false);
    expect(s.utterances).toHaveLength(1);
  });

  it("drops an echo that arrived on the microphone before the system copy", () => {
    const s = new ListenSession<string>();
    s.add("me", "Cât ar costa integrarea cu sistemul nostru", 10 * S);
    s.add("them", "Cât ar costa integrarea cu sistemul nostru?", 10.5 * S);
    expect(s.utterances.map((u) => u.speaker)).toEqual(["them"]);
  });

  it("keeps the user's own words even when they repeat the other person, once the moment has passed", () => {
    const s = new ListenSession<string>();
    s.add("them", "Cât ar costa integrarea?", 0);
    s.add("me", "Cât ar costa integrarea?", 20 * S);
    expect(s.utterances).toHaveLength(2);
  });

  it("a candidate is everything the other person said since the last one", () => {
    const s = new ListenSession<string>();
    s.add("them", "Am văzut prezentarea.", 0);
    s.add("them", "Cât ar costa integrarea?", 2 * S);
    const c = s.takeCandidate(3 * S);
    expect(c?.latest).toBe("Am văzut prezentarea. Cât ar costa integrarea?");
    expect(s.takeCandidate(4 * S)).toBeNull();
    s.add("them", "Și în cât timp?", 5 * S);
    expect(s.takeCandidate(6 * S)?.latest).toBe("Și în cât timp?");
  });

  it("the user's own speech is never a candidate", () => {
    const s = new ListenSession<string>();
    s.add("me", "Voi ce limbaj folosiți?", 0);
    expect(s.takeCandidate(S)).toBeNull();
  });

  it("asking now falls back to the other person's last utterance", () => {
    const s = new ListenSession<string>();
    s.add("them", "Ce zici de asta?", 0);
    s.takeCandidate(S);
    expect(s.askNow(2 * S)?.latest).toBe("Ce zici de asta?");
  });

  it("the transcript keeps only the recent conversation, most recent end first to survive", () => {
    const s = new ListenSession<string>();
    s.add("them", "vechi", 0);
    s.add("them", "nou", 200 * S);
    expect(s.transcript(201 * S)).toBe("Interlocutor: nou");
    const long = new ListenSession<string>();
    for (let i = 0; i < 100; i++) long.add("them", `${"x".repeat(80)} ${i}`, i * 100);
    const t = long.transcript(10 * S);
    expect(t.length).toBeLessThanOrEqual(4_000);
    expect(t.endsWith(" 99")).toBe(true);
  });

  it("pending screenshots go with the first question after them, and only that one", () => {
    const s = new ListenSession<string>();
    s.addImage("img-1");
    s.add("them", "Ce zici de graficul ăsta?", 0);
    const c = s.takeCandidate(S);
    expect(c?.hasImage).toBe(true);
    expect(s.takeImages()).toEqual(["img-1"]);
    expect(s.takeImages()).toEqual([]);
  });

  it("a screenshot can be removed before it is sent", () => {
    const s = new ListenSession<string>();
    s.addImage("a");
    s.addImage("b");
    s.removeImage((img) => img === "a");
    expect(s.images).toEqual(["b"]);
  });
});
