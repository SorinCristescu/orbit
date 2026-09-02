import { describe, expect, it } from "vitest";
import { parseSkillFile } from "../frontmatter.js";

const valid = `---
name: Code Review
slug: review
description: Use when the user shares a diff or a PR and wants critique.
model: claude-opus-5
auto_activate: true
---

You are reviewing code. Skip praise.
`;

describe("parseSkillFile — PRD F8 AC1", () => {
  it("parses the PRD example", () => {
    const r = parseSkillFile(valid);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data).toEqual({
      name: "Code Review",
      slug: "review",
      description: "Use when the user shares a diff or a PR and wants critique.",
      model: "claude-opus-5",
      auto_activate: true,
    });
    expect(r.body).toBe("You are reviewing code. Skip praise.");
  });

  it("names the line of a bad slug", () => {
    const r = parseSkillFile(valid.replace("slug: review", "slug: Code Review"));
    expect(r).toMatchObject({ ok: false, error: { line: 3 } });
  });

  it("names the line of an unknown model", () => {
    const r = parseSkillFile(valid.replace("claude-opus-5", "gpt-9"));
    expect(r).toMatchObject({ ok: false, error: { line: 5, message: expect.stringContaining("model") } });
  });

  it("reports a missing required key on line 1", () => {
    const r = parseSkillFile(valid.replace("slug: review\n", ""));
    expect(r).toMatchObject({ ok: false, error: { line: 1, message: "slug is required" } });
  });

  it("rejects block scalars with the line and a fix", () => {
    const r = parseSkillFile(valid.replace(/description: .*/, "description: >\n  long text"));
    expect(r).toMatchObject({ ok: false, error: { line: 4, message: expect.stringContaining("one line") } });
  });

  it("rejects an unclosed frontmatter and an empty body", () => {
    expect(parseSkillFile("---\nname: x\nslug: x\ndescription: when to use this thing")).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("never closed") },
    });
    expect(parseSkillFile(valid.split("---\n\n")[0] + "---\n")).toMatchObject({
      ok: false,
      error: { message: "skill body is empty" },
    });
  });

  it("defaults auto_activate to false and strips quotes", () => {
    const r = parseSkillFile(`---\nname: "Quoted"\nslug: q\ndescription: 'Use for quoting things properly.'\n---\nbody`);
    expect(r).toMatchObject({ ok: true, data: { name: "Quoted", auto_activate: false, description: "Use for quoting things properly." } });
  });
});
