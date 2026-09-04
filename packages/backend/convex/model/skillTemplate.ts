/**
 * Composing a skill file, and the starter one.
 *
 * The editor round-trips through the same `.md` an upload would produce, so
 * there is one validation path (lib/frontmatter.ts), one checksum, one version
 * bump and one revert — editing in the app and dragging a file in cannot drift
 * apart.
 */

export interface SkillFields {
  readonly name: string;
  readonly slug: string;
  readonly description: string;
  readonly model?: string;
  readonly autoActivate?: boolean;
  /** Collection name this skill leans on; scopes retrieval when it is active. */
  readonly knowledge?: string;
  /** Comma-separated tool ids the skill needs, e.g. "web_search, web_fetch". */
  readonly tools?: string;
  readonly body: string;
}

/** The parser rejects an unquoted value containing `:`, so quote when needed. */
function scalar(value: string): string {
  return /[:#]/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value;
}

export function composeSkillFile(fields: SkillFields): string {
  const lines = [
    "---",
    `name: ${scalar(fields.name)}`,
    `slug: ${fields.slug}`,
    `description: ${scalar(fields.description)}`,
  ];
  if (fields.model !== undefined && fields.model !== "") lines.push(`model: ${fields.model}`);
  if (fields.autoActivate === true) lines.push("auto_activate: true");
  if (fields.knowledge !== undefined && fields.knowledge !== "") {
    lines.push(`knowledge: ${scalar(fields.knowledge)}`);
  }
  if (fields.tools !== undefined && fields.tools !== "") {
    lines.push(`tools: ${fields.tools}`);
  }
  lines.push("---", "", fields.body.trim(), "");
  return lines.join("\n");
}

/**
 * The starter body.
 *
 * Shaped by Anthropic's skill-authoring guidance: the description is what makes
 * the model recognise *when* the skill applies, and the body stays in context
 * for the rest of the thread, so every line is a recurring cost — state what to
 * do rather than narrating why. The headings below are prompts to the author,
 * not decoration; anything left unfilled should be deleted rather than shipped.
 */
export const SKILL_TEMPLATE_BODY = `You are <the role this skill puts Claude in>.

## When this applies

<The situations this skill is for. Delete this section once the description
above says it clearly — the description is what actually triggers the skill.>

## How to answer

- <One instruction per line, in the order they should be applied.>
- <State the rule, not the reasoning. "Quote the failing line" beats "it is
  helpful to be specific because…".>
- <Say what to do when the rule does not apply, so there is no guessing.>

## Never

- <The failure modes worth naming. These earn their tokens: they are the
  behaviours that would otherwise recur.>

## Reference

<Links the answer should lean on. Paste real URLs — they are read as text, so
give each one a sentence saying what it covers and when to open it.>

- [Title](https://example.com) — what it covers, and when it is worth reading.
`;

export const SKILL_TEMPLATE_DESCRIPTION =
  "Describe when to use this skill, in one sentence, from the situation the user is in";

export function starterFields(slug: string): SkillFields {
  return {
    name: "New skill",
    slug,
    description: SKILL_TEMPLATE_DESCRIPTION,
    body: SKILL_TEMPLATE_BODY,
  };
}
