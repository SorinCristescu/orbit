import { describe, expect, it } from "vitest";
import { tidyTitle } from "../../threads.js";

describe("tidyTitle", () => {
  it("keeps a good title untouched", () => {
    expect(tidyTitle("Convex company analysis")).toBe("Convex company analysis");
  });

  it("takes only the first line when the model answers instead of titling", () => {
    // Observed: asked for six words, it returned its own opening paragraph,
    // heading markup and all, which then filled the header and sidebar.
    expect(tidyTitle("# Convex — Company Analysis\n\n**What they do** Convex is…")).toBe(
      "Convex — Company Analysis",
    );
  });

  it("strips markdown emphasis and surrounding quotes", () => {
    expect(tidyTitle('"**Release notes**"')).toBe("Release notes");
  });

  it("cuts long titles on a word boundary", () => {
    const long = tidyTitle("a".repeat(20) + " " + "b".repeat(80));
    expect(long.length).toBeLessThanOrEqual(61);
    expect(long.endsWith("…")).toBe(true);
  });

  it("never returns an empty title", () => {
    expect(tidyTitle("   \n  ")).toBe("New thread");
  });
});
