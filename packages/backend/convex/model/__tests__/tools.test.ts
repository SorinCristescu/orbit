import { describe, expect, it } from "vitest";
import {
  TOOLS,
  dedupeWebSources,
  formatToolList,
  parseToolList,
  resolveTools,
  toolDefinitions,
} from "../tools.js";

describe("parseToolList", () => {
  it("reads a frontmatter list", () => {
    expect(parseToolList("web_search, web_fetch")).toEqual(["web_search", "web_fetch"]);
  });

  it("tolerates spacing, case and repeats", () => {
    expect(parseToolList("  WEB_SEARCH ,web_search ")).toEqual(["web_search"]);
  });

  it("drops names this deployment does not know instead of rejecting the file", () => {
    // A skill file is portable. One naming a tool added later should still
    // install with the tools that do exist rather than failing to parse.
    expect(parseToolList("web_search, telepathy")).toEqual(["web_search"]);
  });

  it("is empty when the key is absent", () => {
    expect(parseToolList(undefined)).toEqual([]);
  });

  it("round-trips through formatToolList", () => {
    const ids = parseToolList("web_search, web_fetch");
    expect(parseToolList(formatToolList(ids))).toEqual(ids);
  });
});

describe("resolveTools", () => {
  it("uses the skill's tools when the thread has expressed no preference", () => {
    expect(resolveTools(undefined, ["web_search"])).toEqual(["web_search"]);
  });

  it("lets an explicit thread setting override the skill", () => {
    expect(resolveTools(["web_fetch"], ["web_search"])).toEqual(["web_fetch"]);
  });

  it("lets the thread turn everything off, even when a skill asks for tools", () => {
    // The empty array is a decision, not an absence — which is exactly why the
    // thread setting is optional rather than defaulting to [].
    expect(resolveTools([], ["web_search"])).toEqual([]);
  });

  it("ignores unknown names from either source", () => {
    expect(resolveTools(["nonsense"], [])).toEqual([]);
  });
});

describe("toolDefinitions", () => {
  it("emits what the API expects", () => {
    const [search] = toolDefinitions(["web_search"]);
    expect(search).toMatchObject({ type: "web_search_20250305", name: "web_search" });
  });

  it("caps every tool that can spend money or context", () => {
    // An uncapped research turn is real money for search and real tokens for
    // fetch; neither should be possible to reach by accident.
    expect(TOOLS.web_search.definition["max_uses"]).toBeTypeOf("number");
    expect(TOOLS.web_fetch.definition["max_uses"]).toBeTypeOf("number");
    expect(TOOLS.web_fetch.definition["max_content_tokens"]).toBeTypeOf("number");
  });

  it("turns fetch citations on, since the API leaves them off", () => {
    expect(TOOLS.web_fetch.definition["citations"]).toEqual({ enabled: true });
  });
});

describe("dedupeWebSources", () => {
  it("keeps one entry per URL, in first-cited order", () => {
    expect(
      dedupeWebSources([
        { url: "b", title: "B" },
        { url: "a", title: "A" },
        { url: "b", title: "B again" },
      ]),
    ).toEqual([
      { url: "b", title: "B" },
      { url: "a", title: "A" },
    ]);
  });

  it("drops entries with no URL, which cannot be linked", () => {
    expect(dedupeWebSources([{ url: "", title: "nowhere" }])).toEqual([]);
  });
});
