import { describe, expect, it } from "vitest";
import { parseSkillFile } from "../../lib/frontmatter.js";
import {
  composeSkillFile,
  SKILL_TEMPLATE_BODY,
  starterFields,
} from "../skillTemplate.js";

describe("composeSkillFile", () => {
  const base = { name: "Code review", slug: "review", description: "Reviews a diff before it ships", body: "Do the thing." };

  it("round-trips through the parser the upload path uses", () => {
    // The whole point: the editor and a dragged-in file must produce the same
    // shape, or in-app edits and uploads drift apart.
    const parsed = parseSkillFile(composeSkillFile(base));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.data.name).toBe("Code review");
    expect(parsed.data.slug).toBe("review");
    expect(parsed.body).toBe("Do the thing.");
  });

  it("quotes a value containing a colon, which the parser would otherwise split", () => {
    const parsed = parseSkillFile(
      composeSkillFile({ ...base, description: "Reviews a diff: correctness first" }),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.data.description).toBe("Reviews a diff: correctness first");
  });

  it("omits optional keys rather than writing empty ones", () => {
    const file = composeSkillFile(base);
    expect(file).not.toContain("model:");
    expect(file).not.toContain("auto_activate:");
  });

  it("writes the optional keys when they are set", () => {
    const parsed = parseSkillFile(
      composeSkillFile({ ...base, model: "claude-opus-5", autoActivate: true }),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.data.model).toBe("claude-opus-5");
    expect(parsed.data.auto_activate).toBe(true);
  });
});

describe("the starter template", () => {
  it("is itself a valid skill, so a new skill saves before it is edited", () => {
    const parsed = parseSkillFile(composeSkillFile(starterFields("my-skill")));
    expect(parsed.ok).toBe(true);
  });

  it("keeps the author's placeholders visible rather than pretending to be finished", () => {
    expect(SKILL_TEMPLATE_BODY).toContain("<");
  });
});
