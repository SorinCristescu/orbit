import { v } from "convex/values";

/**
 * The tool registry.
 *
 * One entry per tool, and everything else — frontmatter parsing, the composer
 * picker, the request body — reads from here. Adding a tool should be adding a
 * row, not touching six files.
 *
 * Everything here is a **server tool**: Anthropic runs it inside the model's
 * turn and streams the result back, so there is no execute-and-resume loop on
 * our side. A tool we run ourselves (querying Orbit's own data, calling an API
 * with the user's key) needs that loop in `ask` and is deliberately not in this
 * first cut — the registry shape below is what makes adding it a contained
 * change rather than a rewrite.
 */

export const TOOL_IDS = ["web_search", "web_fetch"] as const;
export type ToolId = (typeof TOOL_IDS)[number];

export const toolId = v.union(v.literal("web_search"), v.literal("web_fetch"));

export interface ToolSpec {
  readonly id: ToolId;
  readonly label: string;
  /** One line, shown in the picker. Says what it costs as well as what it does. */
  readonly hint: string;
  readonly definition: Record<string, unknown>;
}

/**
 * Five searches, ten fetches.
 *
 * Search bills at $10 per 1,000 on top of tokens, so an unbounded research turn
 * is real money; the docs put comparative research at ten or more searches,
 * which is more than a chat turn should spend unasked. Fetch is free of
 * surcharge but not of tokens — a research PDF is ~125k of them — so it is
 * bounded by content instead.
 */
const MAX_SEARCHES = 5;
const MAX_FETCHES = 10;
const MAX_FETCH_TOKENS = 30_000;

export const TOOLS: Record<ToolId, ToolSpec> = {
  web_search: {
    id: "web_search",
    label: "Web search",
    hint: "Look things up online. Billed per search.",
    definition: {
      // The basic version on purpose. web_search_20260209 and later default to
      // running search inside code execution, which returns a 400 on models
      // that cannot call tools programmatically (Haiku 4.5 here) unless
      // allowed_callers is set. One version that behaves identically on every
      // model Orbit offers is worth more than the token saving.
      type: "web_search_20250305",
      name: "web_search",
      max_uses: MAX_SEARCHES,
    },
  },
  web_fetch: {
    id: "web_fetch",
    label: "Read pages",
    hint: "Read a URL or PDF in full. Only links already in the conversation.",
    definition: {
      type: "web_fetch_20250910",
      name: "web_fetch",
      max_uses: MAX_FETCHES,
      // Off by default in the API, and the docs require sources be shown to
      // end users, so it is turned on here rather than left to a caller.
      citations: { enabled: true },
      // A large PDF is ~125k tokens. Without a ceiling one fetch can cost more
      // than the rest of the thread put together.
      max_content_tokens: MAX_FETCH_TOKENS,
    },
  },
};

export function isToolId(value: string): value is ToolId {
  return (TOOL_IDS as readonly string[]).includes(value);
}

/**
 * A frontmatter list: `tools: web_search, web_fetch`.
 *
 * Unknown names are dropped rather than rejected. A skill file is portable, and
 * one naming a tool this deployment has not added yet should still install with
 * the tools it does understand.
 */
export function parseToolList(raw: string | undefined): ToolId[] {
  if (raw === undefined) return [];
  const seen = new Set<ToolId>();
  for (const part of raw.split(",")) {
    const name = part.trim().toLowerCase();
    if (isToolId(name)) seen.add(name);
  }
  return [...seen];
}

export function formatToolList(ids: readonly ToolId[]): string {
  return ids.join(", ");
}

/**
 * Which tools this turn gets.
 *
 * A skill declaring a tool turns it on the same way `knowledge:` turns on
 * retrieval — the skill knows it needs to look things up, and the user should
 * not have to remember. An explicit per-thread list, once set, is the user
 * overriding that and wins outright, including when it is empty.
 */
export function resolveTools(
  threadTools: readonly string[] | undefined,
  skillTools: readonly string[],
): ToolId[] {
  const source = threadTools ?? skillTools;
  return [...new Set(source.filter(isToolId))];
}

export function toolDefinitions(ids: readonly ToolId[]): Record<string, unknown>[] {
  return ids.map((id) => TOOLS[id].definition);
}

export interface WebSource {
  readonly url: string;
  readonly title: string;
}

/** One entry per URL, in the order first cited. */
export function dedupeWebSources(sources: readonly WebSource[]): WebSource[] {
  const seen = new Map<string, WebSource>();
  for (const source of sources) {
    if (source.url.length > 0 && !seen.has(source.url)) seen.set(source.url, source);
  }
  return [...seen.values()];
}
