import { z } from "zod";
import { isModelId } from "../model/ids.js";

/**
 * PRD §5 F8. A skill's frontmatter is a flat map of scalars, so a real YAML
 * parser buys nothing but a dependency and worse error messages. This one
 * knows which line every key came from, which is what F8 AC1 demands: an
 * invalid file names the offending line, never fails silently.
 *
 * ponytail: no nested YAML, no block scalars (`>` / `|`). A multi-line
 * description is rejected with a message saying so; add js-yaml if that
 * ever becomes a real limitation.
 */

export const skillFrontmatter = z.object({
  name: z.string().trim().min(1, "name is required").max(80),
  slug: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9-]{0,39}$/, "slug must be lowercase letters, digits and dashes"),
  description: z.string().trim().min(10, "description must say when to use the skill").max(600),
  model: z.string().refine(isModelId, "model is not a known model id").optional(),
  auto_activate: z.boolean().default(false),
  // A collection *name*, not an id: a skill file is portable, and an id from
  // another deployment would be meaningless. Naming it here means the skill
  // declares its own knowledge rather than depending on a dropdown someone
  // remembered to set.
  knowledge: z.string().trim().min(1).max(120).optional(),
  // A comma-separated list, e.g. `tools: web_search, web_fetch`. Parsed
  // leniently in model/tools.ts so an unknown name does not reject the file.
  tools: z.string().trim().max(200).optional(),
});
export type SkillFrontmatter = z.infer<typeof skillFrontmatter>;

export interface FrontmatterError {
  readonly line: number;
  readonly message: string;
}

export type ParseResult =
  | { readonly ok: true; readonly data: SkillFrontmatter; readonly body: string }
  | { readonly ok: false; readonly error: FrontmatterError };

const fail = (line: number, message: string): ParseResult => ({ ok: false, error: { line, message } });

function scalar(raw: string): string | boolean {
  const value = raw.trim();
  if (value === "true") return true;
  if (value === "false") return false;
  const quoted = /^(["'])(.*)\1$/.exec(value);
  return quoted?.[2] ?? value;
}

export function parseSkillFile(text: string): ParseResult {
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== "---") return fail(1, "file must start with a `---` frontmatter line");

  const fields: Record<string, unknown> = {};
  const lineOf: Record<string, number> = {};
  let close = -1;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (line.trim() === "---") {
      close = i;
      break;
    }
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
    if (/^\s/.test(line)) {
      return fail(i + 1, "indented lines are not supported; keep each field on one `key: value` line");
    }
    const match = /^([A-Za-z_][A-Za-z0-9_]*):(.*)$/.exec(line);
    if (match === null) return fail(i + 1, "expected `key: value`");
    const key = match[1] ?? "";
    const raw = match[2] ?? "";
    if (raw.trim() === ">" || raw.trim() === "|") {
      return fail(i + 1, `${key}: block scalars (\`>\`/\`|\`) are not supported; write the value on one line`);
    }
    if (key in fields) return fail(i + 1, `${key} is set twice`);
    fields[key] = scalar(raw);
    lineOf[key] = i + 1;
  }
  if (close === -1) return fail(lines.length, "frontmatter is never closed with `---`");

  const parsed = skillFrontmatter.safeParse(fields);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const key = String(issue?.path[0] ?? "");
    const line = lineOf[key] ?? 1;
    const message = issue?.code === "invalid_type" && key in fields === false ? `${key} is required` : `${key}: ${issue?.message ?? "invalid"}`;
    return fail(line, message);
  }

  const body = lines
    .slice(close + 1)
    .join("\n")
    .trim();
  if (body.length === 0) return fail(close + 1, "skill body is empty");
  return { ok: true, data: parsed.data, body };
}
