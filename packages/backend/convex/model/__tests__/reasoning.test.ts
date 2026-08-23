import { describe, expect, it } from "vitest";
import { defaultReasoningFor, reconcile } from "../reasoning.js";

describe("defaultReasoningFor — PRD §5 F2 taxonomy", () => {
  it("makes Opus the deliberate think-hard choice", () => {
    expect(defaultReasoningFor("claude-opus-5")).toEqual({
      thinking: "adaptive",
      effort: "high",
    });
  });

  it("keeps Sonnet fast, because it is the everyday default (PRD §5 F1 AC1)", () => {
    expect(defaultReasoningFor("claude-sonnet-5")).toEqual({
      thinking: "off",
      effort: "medium",
    });
  });
});

describe("reconcile", () => {
  it("falls back to the model default when nothing is requested", () => {
    expect(reconcile("claude-sonnet-5", {})).toEqual({ thinking: "off", effort: "medium" });
  });

  it("lets the user turn thinking on for Sonnet", () => {
    expect(reconcile("claude-sonnet-5", { thinking: "adaptive" })).toEqual({
      thinking: "adaptive",
      effort: "medium",
    });
  });

  it("lets the user turn thinking off for Opus", () => {
    expect(reconcile("claude-opus-5", { thinking: "off" })).toEqual({
      thinking: "off",
      effort: "high",
    });
  });

  it("clamps effort when thinking is off, because xhigh/max would 400", () => {
    // The API rejects thinking:disabled at effort xhigh or max. The UI can
    // express that pairing, so it is clamped rather than allowed to fail
    // mid-answer.
    expect(reconcile("claude-opus-5", { thinking: "off", effort: "max" }).effort).toBe("high");
    expect(reconcile("claude-opus-5", { thinking: "off", effort: "xhigh" }).effort).toBe("high");
  });

  it("leaves xhigh/max alone when thinking is on", () => {
    expect(reconcile("claude-opus-5", { thinking: "adaptive", effort: "max" }).effort).toBe("max");
  });

  it("does not clamp low/medium/high when thinking is off", () => {
    for (const effort of ["low", "medium", "high"] as const) {
      expect(reconcile("claude-sonnet-5", { thinking: "off", effort }).effort).toBe(effort);
    }
  });
});
